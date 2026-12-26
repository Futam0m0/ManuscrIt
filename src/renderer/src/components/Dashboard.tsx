import { useCallback, useEffect, useRef, useState } from 'react'
import type { LibraryNote } from '../../../shared/library'
import type { DeletedNote } from '../../../shared/notes'
import type { StartupSettingState } from '../../../shared/startup'
import DeletedNoteCard from './DeletedNoteCard'
import EmptyState from './EmptyState'
import NoteCard from './NoteCard'
import SearchField from './SearchField'
import {
  SEARCH_DEBOUNCE_MS,
  deleteOutcome,
  libraryView,
  purgeOutcome,
  restoreOutcome
} from './dashboardModel'

/** A readable message from whatever an IPC call rejected with. */
function describe(error: unknown): string {
  if (error instanceof Error) return error.message
  return typeof error === 'string' ? error : 'the request failed'
}

/**
 * The one line under the "Launch when Windows starts" setting.
 *
 * It states what Windows will actually do, and names the Task Manager case explicitly when it
 * can: a login item the user switched off there reads as off, and the reason matters, so the
 * hint explains it instead of implying the application was never registered.
 */
function startupHint(state: StartupSettingState | null): string {
  if (!state) return 'Reading the Windows setting...'
  if (!state.supported) return 'Only available on Windows.'
  if (state.enabled) return 'Medieval Sticky Notes starts when you sign in to Windows.'
  if (state.disabledByUser) {
    return 'The Windows startup item is switched off (for example in Task Manager).'
  }
  return 'Medieval Sticky Notes will not start with Windows.'
}

/**
 * The library window (Phase 6B3).
 *
 * It is a *view* of the note repository, never a second one: everything it draws comes from
 * `notes:list`, every action goes through the Phase 6B2 library API, and it holds no note
 * data of its own. Because the main process keeps every note in memory, listing, searching,
 * previewing and re-reading after a change are all cheap and local.
 *
 * Refreshing happens three ways and no more: the first listing on mount, the `notes:changed`
 * push the main process broadcasts after every create/open/close/rename/delete, and a refresh
 * when the window regains focus (the backstop for anything that changed while it was not
 * looking). Typing announces nothing - `setNoteContent` deliberately does not broadcast - so
 * no refresh arrives per keystroke, and there is no polling.
 */
export default function Dashboard() {
  // `null` means "the first listing has not arrived yet". An empty array means the main
  // process answered and the library really is empty, which is a different thing to show.
  const [notes, setNotes] = useState<LibraryNote[] | null>(null)
  const [query, setQuery] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<{ note: LibraryNote; message: string } | null>(null)

  // The Deleted Notes area (Phase 10A). `null` means its first listing has not arrived yet;
  // an empty array means the store answered and nothing has been deleted. A failure to read
  // the area is reported on its own, so it never hides the library itself.
  const [deleted, setDeleted] = useState<DeletedNote[] | null>(null)
  const [deletedError, setDeletedError] = useState<string | null>(null)
  const [deletedProblem, setDeletedProblem] = useState<string | null>(null)

  // The one application-wide setting (Phase 9B3): whether Windows launches the app at sign-in.
  // `null` means the state has not been read yet; `startupError` reports a failed read or a
  // change Windows refused. The value shown is always the *effective* login-item state the
  // main process reported - never a guess - so success is only ever shown once Windows confirms.
  const [startup, setStartup] = useState<StartupSettingState | null>(null)
  const [startupError, setStartupError] = useState<string | null>(null)
  const [startupBusy, setStartupBusy] = useState(false)

  // The subscriptions below close over one stable function, so the *current* query is read
  // through a ref rather than by re-subscribing on every keystroke.
  const queryRef = useRef(query)
  queryRef.current = query

  /** What the search box currently means to the main process: trimmed and case-folded. */
  const currentQuery = useCallback(() => queryRef.current.trim().toLowerCase(), [])

  // Monotonic sequence number for overlapping library reads so a stale response can never
  // overwrite newer search results or error state.
  const loadSequenceRef = useRef(0)

  /** Re-read the library. Never clears what is already on screen when it fails. */
  const load = useCallback(async (search: string) => {
    const requestId = ++loadSequenceRef.current
    try {
      const listing = await window.libraryApi.list(search)
      if (requestId !== loadSequenceRef.current) return
      setNotes(Array.isArray(listing) ? listing : [])
      setError(null)
    } catch (failure) {
      if (requestId !== loadSequenceRef.current) return
      setError(describe(failure))
    }
  }, [])

  // The search. Reruns when the *meaning* of the query changes, so trailing spaces and a
  // change of letter case cost no request at all.
  const folded = query.trim().toLowerCase()
  useEffect(() => {
    const timer = window.setTimeout(() => void load(folded), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [folded, load])

  /**
   * Re-read the Deleted Notes area.
   *
   * It is not searched, so it is a separate read from the library list - and it is kept apart
   * so a damaged deleted file (which the store still lists) can never stop the library from
   * appearing. On failure the area is reported on its own and the library is left untouched.
   */
  const loadDeleted = useCallback(async () => {
    try {
      const listing = await window.libraryApi.listDeleted()
      setDeleted(Array.isArray(listing) ? listing : [])
      setDeletedError(null)
    } catch (failure) {
      setDeletedError(describe(failure))
    }
  }, [])

  // The two live updates: the main process's change notification, and regaining focus. Both
  // refresh the library *and* the Deleted area, since either can change from one action.
  useEffect(() => {
    const refresh = () => {
      void load(currentQuery())
      void loadDeleted()
    }
    const unsubscribe = window.libraryApi.onChanged(refresh)
    window.addEventListener('focus', refresh)
    // The first listing of the Deleted area, read once at mount.
    void loadDeleted()
    return () => {
      unsubscribe()
      window.removeEventListener('focus', refresh)
    }
  }, [currentQuery, load, loadDeleted])

  /** Run an action, keeping the window usable and reporting a failure rather than hiding it. */
  const perform = useCallback(async (work: () => Promise<void>) => {
    setBusy(true)
    try {
      await work()
    } catch (failure) {
      setError(describe(failure))
    } finally {
      setBusy(false)
    }
  }, [])

  /**
   * Read the effective Windows login-item state. It is a fact about the operating system, so
   * it is re-read rather than cached - the user can change it in Task Manager at any time.
   */
  const loadStartup = useCallback(async () => {
    try {
      const state = await window.startupApi.getState()
      setStartup(state)
      setStartupError(null)
    } catch (failure) {
      setStartupError(describe(failure))
    }
  }, [])

  useEffect(() => {
    void loadStartup()
  }, [loadStartup])

  /**
   * Re-read the login-item state when the window regains focus.
   *
   * The dashboard is a singleton that minimises rather than closing, so it never remounts:
   * without this, a change the user made outside the app (for example in Task Manager) would
   * leave the switch and its hint showing a stale state every time the window is brought back.
   * Focus is the same signal the library already refreshes on, so the two settings always agree.
   */
  useEffect(() => {
    const onFocus = () => void loadStartup()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [loadStartup])

  /**
   * Ask Windows to change the login item, then show only what it reports back.
   *
   * `change.accepted` is false whenever the machine refused the change, so the reply is the
   * confirmation step: the switch follows the *effective* state it carries (not the requested
   * one) and a refusal is explained instead of being shown as success. A failed IPC re-reads
   * the state so the control can never be left showing something Windows is not doing.
   */
  const changeStartup = useCallback(
    async (enabled: boolean) => {
      setStartupBusy(true)
      setStartupError(null)
      try {
        const change = await window.startupApi.setEnabled(enabled)
        setStartup({
          enabled: change.enabled,
          supported: change.supported,
          disabledByUser: change.disabledByUser
        })
        if (!change.accepted) {
          setStartupError(change.error ?? 'Windows did not apply the change.')
        }
      } catch (failure) {
        setStartupError(describe(failure))
        void loadStartup()
      } finally {
        setStartupBusy(false)
      }
    },
    [loadStartup]
  )

  /** Re-read the state after a failure, so the setting can be seen and tried again. */
  const retryStartup = () => {
    setStartupError(null)
    void loadStartup()
  }

  const create = () =>
    perform(async () => {
      const meta = await window.libraryApi.create()
      // `notes:create` already opens the new parchment; asking again is the same idempotent
      // call and simply makes sure it is the window in front.
      if (meta?.id) await window.libraryApi.open(meta.id)
      await load(currentQuery())
    })

  const open = (id: string) =>
    perform(async () => {
      await window.libraryApi.open(id)
      await load(currentQuery())
    })

  const close = (id: string) =>
    perform(async () => {
      // Closing only closes the window. The note and its file are kept, which is why the
      // entry stays in the library afterwards.
      await window.libraryApi.close(id)
      await load(currentQuery())
    })

  const remove = (note: LibraryNote) =>
    perform(async () => {
      setProblem(null)
      // The main process asks the user itself, with a native Windows dialog. There is
      // deliberately no second confirmation here.
      const outcome = deleteOutcome(await window.libraryApi.remove(note.meta.id))
      if (outcome.kind === 'deleted') {
        await load(currentQuery())
        return
      }
      // Cancelling is a decision, not a failure: the note and its file are untouched, so
      // there is nothing to report.
      if (outcome.kind === 'cancelled') return
      setProblem({ note, message: outcome.message })
    })

  /**
   * Restore a deleted note into the library.
   *
   * There is no confirmation step - the click is the decision - so a refusal (for example an
   * id that is already active) is reported plainly. The main process announces the change on
   * success, but the two lists are re-read here too so the move is visible at once.
   */
  const restore = (item: DeletedNote) =>
    perform(async () => {
      setDeletedProblem(null)
      const outcome = restoreOutcome(await window.libraryApi.restoreDeleted(item.id))
      if (outcome.kind === 'restored') {
        await load(currentQuery())
        await loadDeleted()
        return
      }
      setDeletedProblem(`\u201c${item.title}\u201d could not be restored: ${outcome.message}`)
    })

  /**
   * Permanently remove a note from Deleted Notes.
   *
   * The main process asks the user with a native Windows confirmation, so a cancelled result
   * is a decision rather than a failure and there is deliberately no second prompt here.
   */
  const purge = (item: DeletedNote) =>
    perform(async () => {
      setDeletedProblem(null)
      const outcome = purgeOutcome(await window.libraryApi.purgeDeleted(item.id))
      if (outcome.kind === 'purged') {
        await loadDeleted()
        return
      }
      if (outcome.kind === 'cancelled') return
      setDeletedProblem(`\u201c${item.title}\u201d could not be removed: ${outcome.message}`)
    })

  const view = libraryView(notes, query)

  return (
    <div className="dashboard">
      <div className="dashboard__inner">
        <header className="dashboard__header">
          <h1 className="dashboard__title">Medieval Sticky Notes</h1>
          <p className="dashboard__subtitle">Your library of parchments</p>
        </header>

        <div className="dashboard__toolbar">
          <SearchField value={query} busy={busy} onChange={setQuery} />
          <button
            type="button"
            className="dash-button dash-button--primary"
            disabled={busy}
            aria-label="Create a new note"
            onClick={() => void create()}
          >
            New note
          </button>
        </div>

        {/* The one application-wide setting (Phase 9B3). It is a plain row in the dashboard, not
            a settings page: the switch follows the effective Windows login-item state, and its
            label says what Windows will actually do. The switch is absent off Windows, where
            there is nothing to change. */}
        <div className="dash-setting">
          <div className="dash-setting__text">
            <span className="dash-setting__label">Launch when Windows starts</span>
            <span className="dash-setting__hint">{startupHint(startup)}</span>
          </div>
          {startup && startup.supported ? (
            <button
              type="button"
              className={`dash-switch${startup.enabled ? ' is-on' : ''}`}
              role="switch"
              aria-checked={startup.enabled}
              aria-label="Launch when Windows starts"
              disabled={startupBusy}
              onClick={() => void changeStartup(!startup.enabled)}
            >
              <span className="dash-switch__knob" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        {startupError ? (
          <div className="dash-notice dash-notice--error" role="alert">
            <p className="dash-notice__text">The startup setting could not be changed: {startupError}</p>
            <div className="dash-notice__actions">
              <button type="button" className="dash-button" disabled={startupBusy} onClick={retryStartup}>
                Try again
              </button>
            </div>
          </div>
        ) : null}

        {error ? (
          <div className="dash-notice dash-notice--error" role="alert">
            <p className="dash-notice__text">The library could not be read: {error}</p>
            <button
              type="button"
              className="dash-button"
              disabled={busy}
              onClick={() => void load(currentQuery())}
            >
              Try again
            </button>
          </div>
        ) : null}

        {problem ? (
          <div className="dash-notice dash-notice--error" role="alert">
            <p className="dash-notice__text">
              &ldquo;{problem.note.meta.title}&rdquo; could not be deleted: {problem.message}
            </p>
            <div className="dash-notice__actions">
              <button
                type="button"
                className="dash-button"
                disabled={busy}
                onClick={() => void remove(problem.note)}
              >
                Try again
              </button>
              <button type="button" className="dash-button" onClick={() => setProblem(null)}>
                Dismiss
              </button>
            </div>
          </div>
        ) : null}

        <main className="dashboard__library">
          {view.kind === 'loading' && !error ? (
            <p className="dashboard__status">Unrolling the archive&hellip;</p>
          ) : null}

          {view.kind === 'empty-library' ? <EmptyState busy={busy} onCreate={() => void create()} /> : null}

          {view.kind === 'no-results' ? (
            <p className="dashboard__status dashboard__status--muted" role="status">
              No notes match &ldquo;{view.query}&rdquo;. Clear the search to see the whole library.
            </p>
          ) : null}

          {view.kind === 'notes' ? (
            <ul className="dash-grid">
              {view.notes.map((note) => (
                <NoteCard
                  key={note.meta.id}
                  note={note}
                  busy={busy}
                  onOpen={open}
                  onClose={close}
                  onDelete={remove}
                />
              ))}
            </ul>
          ) : null}
        </main>

        {/* The Deleted Notes area (Phase 10A). Deleting is recoverable, so the notes removed
            from the library are kept here - separate from the library list itself - where they
            can be restored or removed for good. A damaged file is still listed so it can be
            cleared away, and it never stops the notes beside it from appearing. */}
        <section className="dashboard__deleted" aria-labelledby="dashboard-deleted-heading">
          <h2 id="dashboard-deleted-heading" className="dashboard__deleted-title">
            Deleted notes
          </h2>
          <p className="dashboard__deleted-hint">
            Notes you delete are kept here, so a mistake can be undone. Restore one to bring it
            back into your library, or remove it for good when you are sure.
          </p>

          {deletedError ? (
            <div className="dash-notice dash-notice--error" role="alert">
              <p className="dash-notice__text">Deleted notes could not be read: {deletedError}</p>
              <button
                type="button"
                className="dash-button"
                disabled={busy}
                onClick={() => void loadDeleted()}
              >
                Try again
              </button>
            </div>
          ) : null}

          {deletedProblem ? (
            <div className="dash-notice dash-notice--error" role="alert">
              <p className="dash-notice__text">{deletedProblem}</p>
              <div className="dash-notice__actions">
                <button type="button" className="dash-button" onClick={() => setDeletedProblem(null)}>
                  Dismiss
                </button>
              </div>
            </div>
          ) : null}

          {deleted && deleted.length > 0 ? (
            <ul className="dash-grid">
              {deleted.map((item) => (
                <DeletedNoteCard
                  key={item.id}
                  item={item}
                  busy={busy}
                  onRestore={restore}
                  onPurge={purge}
                />
              ))}
            </ul>
          ) : deleted ? (
            <p className="dashboard__status dashboard__status--muted">
              Nothing has been deleted. Notes you delete will be kept here.
            </p>
          ) : null}
        </section>
      </div>
    </div>
  )
}
