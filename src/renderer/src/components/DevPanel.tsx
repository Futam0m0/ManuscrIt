import { useCallback, useEffect, useState } from 'react'
import type { NoteMeta, NotePaths, NoteReports } from '../../../shared/notes'

const EMPTY_REPORTS: NoteReports = { loadErrors: [], saveErrors: [] }

/** Short, readable form of a UUID-ish note id. */
function shortId(id: string): string {
  return id.length <= 14 ? id : `${id.slice(0, 8)}…${id.slice(-4)}`
}

function time(value: string): string {
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleTimeString()
}

/**
 * Temporary Phase 3 development controls.
 *
 * A deliberately plain, unstyled-by-the-parchment-theme panel that exercises the storage
 * layer by hand: create a note, close it (its file stays), reopen it, list every note in
 * memory, and delete one. It is **not** the future dashboard and will be removed when the
 * dashboard, search and startup restoration exist.
 */
export default function DevPanel() {
  const [notes, setNotes] = useState<NoteMeta[]>([])
  const [paths, setPaths] = useState<NotePaths | null>(null)
  const [reports, setReports] = useState<NoteReports>(EMPTY_REPORTS)
  const [status, setStatus] = useState('starting…')
  const [pendingDelete, setPendingDelete] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    const [nextNotes, nextPaths, nextReports] = await Promise.all([
      window.devApi.listNotes(),
      window.devApi.getPaths(),
      window.devApi.getReports()
    ])
    setNotes(nextNotes)
    setPaths(nextPaths)
    setReports(nextReports)
    setStatus(`updated ${new Date().toLocaleTimeString()}`)
  }, [])

  useEffect(() => {
    void refresh()
    // The list changes when a note window is opened or closed elsewhere, so poll it.
    const timer = window.setInterval(() => void refresh(), 2000)
    return () => window.clearInterval(timer)
  }, [refresh])

  const handleCreate = useCallback(async () => {
    const created = await window.devApi.createNote()
    setStatus(created ? `created ${created.title}` : 'could not create a note')
    await refresh()
  }, [refresh])

  const handleOpen = useCallback(
    async (id: string) => {
      const opened = await window.devApi.openNote(id)
      setStatus(opened ? `opened ${opened.title}` : `could not open ${shortId(id)}`)
      await refresh()
    },
    [refresh]
  )

  const handleClose = useCallback(
    async (id: string) => {
      const closed = await window.devApi.closeNote(id)
      setStatus(closed ? `closed ${shortId(id)} (its file is kept)` : 'could not close the note')
      await refresh()
    },
    [refresh]
  )

  const handleDelete = useCallback(
    async (id: string) => {
      if (pendingDelete !== id) {
        // First click only arms the deletion; nothing is removed until it is confirmed.
        setPendingDelete(id)
        setStatus(`press again to delete ${shortId(id)} permanently`)
        return
      }
      setPendingDelete(null)
      const result = await window.devApi.deleteNote(id, true)
      setStatus(result.deleted ? `deleted ${shortId(id)}` : `delete failed: ${result.error}`)
      await refresh()
    },
    [pendingDelete, refresh]
  )

  const handleFlush = useCallback(async () => {
    await window.devApi.flush()
    setStatus('pending changes written to disk')
    await refresh()
  }, [refresh])

  const openCount = notes.filter((note) => note.open).length
  const problems = reports.loadErrors.length + reports.saveErrors.length

  return (
    <div className="dev">
      <header className="dev__header">
        <h1 className="dev__title">Development controls</h1>
        <p className="dev__subtitle">
          Temporary Phase 3 surface for testing local JSON storage. Not the dashboard.
        </p>
      </header>

      <section className="dev__row">
        <button className="dev__button dev__button--primary" type="button" onClick={handleCreate}>
          Create note
        </button>
        <button className="dev__button" type="button" onClick={handleFlush}>
          Flush pending
        </button>
        <button className="dev__button" type="button" onClick={() => void refresh()}>
          Refresh
        </button>
      </section>

      <p className="dev__status">{status}</p>

      <section className="dev__section">
        <h2 className="dev__heading">
          Notes in memory: {notes.length} &middot; windows open: {openCount}
        </h2>
        {notes.length === 0 ? (
          <p className="dev__empty">
            No notes yet. &quot;Create note&quot; makes one and shows it on the desktop.
          </p>
        ) : (
          <ul className="dev__notes">
            {notes.map((note) => (
              <li className="dev__note" key={note.id}>
                <div className="dev__note-main">
                  <span className="dev__note-title">{note.title}</span>
                  <span className="dev__note-id">{shortId(note.id)}</span>
                </div>
                <div className="dev__note-meta">
                  {note.open ? <span className="dev__badge">on desktop</span> : null}
                  <span>
                    {note.width}&times;{note.height} @ {note.x},{note.y}
                  </span>
                  <span>startup: {note.displayOnStartup ? 'on' : 'off'}</span>
                  <span>saved {time(note.updatedAt)}</span>
                </div>
                <div className="dev__note-actions">
                  <button
                    className="dev__button dev__button--small"
                    type="button"
                    disabled={note.open}
                    onClick={() => void handleOpen(note.id)}
                  >
                    Reopen
                  </button>
                  <button
                    className="dev__button dev__button--small"
                    type="button"
                    disabled={!note.open}
                    onClick={() => void handleClose(note.id)}
                  >
                    Close
                  </button>
                  <button
                    className={
                      pendingDelete === note.id
                        ? 'dev__button dev__button--small dev__button--danger'
                        : 'dev__button dev__button--small'
                    }
                    type="button"
                    onClick={() => void handleDelete(note.id)}
                    onBlur={() => setPendingDelete(null)}
                  >
                    {pendingDelete === note.id ? 'Confirm delete' : 'Delete'}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="dev__section">
        <h2 className="dev__heading">Storage</h2>
        {paths ? (
          <dl className="dev__paths">
            <dt>Folder</dt>
            <dd>{paths.root}</dd>
            <dt>Notes</dt>
            <dd>{paths.notes}</dd>
            <dt>Settings</dt>
            <dd>{paths.settings}</dd>
            <dt>Backups</dt>
            <dd>{paths.backups}</dd>
          </dl>
        ) : (
          <p className="dev__empty">Storage paths are not available.</p>
        )}
      </section>

      <section className="dev__section">
        <h2 className="dev__heading">Problems: {problems}</h2>
        {problems === 0 ? (
          <p className="dev__empty">No load or save problems reported.</p>
        ) : (
          <ul className="dev__reports">
            {reports.loadErrors.map((report, index) => (
              <li key={`load-${index}`}>
                <strong>load {report.code}</strong> {report.file} - {report.message}
              </li>
            ))}
            {reports.saveErrors.map((report, index) => (
              <li key={`save-${index}`}>
                <strong>save {report.code}</strong> {report.file} - {report.message}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
