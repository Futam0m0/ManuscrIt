import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type MessageBoxOptions
} from 'electron'
import { join } from 'node:path'
import {
  applyResize,
  beginResize,
  closeNote,
  createNote,
  deleteNote,
  endResize,
  flushPending,
  focusNote,
  getState,
  isResizeDirection,
  libraryNotes,
  listDeletedNotes,
  listNotes,
  moveNoteBy,
  noteIdForWindow,
  noteMeta,
  onNotesChanged,
  openNote,
  purgeDeletedNote,
  renameNote,
  restoreDeletedNote,
  setDisplayOnStartup,
  setNoteContent,
  setNoteInitials,
  setNoteInk,
  setNotePaper,
  setNoteRepository
} from './windows/noteManager'
import { openDashboard, releaseDashboard } from './windows/dashboard'
import { createNoteStore, isSafeNoteId, type NoteStore } from './storage/noteStore'
import { createNoteRepository, type NoteRepository } from './storage/noteRepository'
import { resolveStorageBaseDir, isDevelopmentLaunch } from './storage/storageDir'
import { createLoginItemController, isStartupLaunch } from './startup/loginItem'
import { reconcileStartupPreference } from './startup/preferences'
import { createDeferredActivator } from './startup/secondInstance'
import { createStartupSettings, type StartupSettings } from './startup/settings'
import { createStartupRestorer, planStartup } from './startup/restore'
import type { DeleteNoteResult, NotePaths, PurgeNoteResult, SetPaperResult } from '../shared/notes'
import type { StartupSettingChange, StartupSettingState } from '../shared/startup'
import { normalizeDoc } from '../shared/noteFile'
import { normalizeInitials } from '../shared/illuminatedInitials'
import { normalizeInk } from '../shared/richText'

/** Longest title we will store; the renderer input is clamped to the same length. */
const MAX_TITLE_LENGTH = 120
const FALLBACK_TITLE = 'Untitled parchment'
/** Caption of the native dialog the user confirms a deletion in. */
const DELETE_DIALOG_TITLE = 'Delete note'

let repository: NoteRepository | null = null
let store: NoteStore | null = null
/** The dashboard's global startup setting, built once the login item is known (Phase 9B3). */
let startupSettings: StartupSettings | null = null

function hardenWebContents(): void {
  // Follow Electron's security checklist: the renderer must never navigate away or
  // open extra windows; it may only talk to the main process through the preload API.
  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', (event) => event.preventDefault())
  })
}

/**
 * Resolve which note sent an IPC message. The note is looked up from the sender's
 * window, so a renderer can only ever affect its own note - it never supplies an id.
 */
function noteIdForEvent(event: IpcMainEvent | IpcMainInvokeEvent): string | null {
  return noteIdForWindow(BrowserWindow.fromWebContents(event.sender))
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** Collapse whitespace and clamp a user-supplied title, falling back when it is empty. */
function normalizeTitle(value: string): string {
  const trimmed = value.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE_LENGTH)
  return trimmed.length > 0 ? trimmed : FALLBACK_TITLE
}

function report(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** The renderer's copy of the storage folder layout - display only, never a request. */
function storagePaths(): NotePaths | null {
  return store ? { ...store.paths } : null
}

function registerNoteIpc(): void {
  ipcMain.handle('note:get-state', (event) => {
    const noteId = noteIdForEvent(event)
    return noteId ? getState(noteId) : null
  })

  ipcMain.on('note:close', (event) => {
    const noteId = noteIdForEvent(event)
    if (noteId) closeNote(noteId)
  })

  ipcMain.on('note:move-by', (event, payload: unknown) => {
    const noteId = noteIdForEvent(event)
    if (!noteId || !payload || typeof payload !== 'object') return
    const { dx, dy } = payload as { dx?: unknown; dy?: unknown }
    if (!isFiniteNumber(dx) || !isFiniteNumber(dy)) return
    moveNoteBy(noteId, dx, dy)
  })

  ipcMain.on('note:resize-start', (event, payload: unknown) => {
    const noteId = noteIdForEvent(event)
    if (!noteId || !payload || typeof payload !== 'object') return
    const { direction } = payload as { direction?: unknown }
    if (!isResizeDirection(direction)) return
    beginResize(noteId, direction)
  })

  ipcMain.on('note:resize-move', (event, payload: unknown) => {
    const noteId = noteIdForEvent(event)
    if (!noteId || !payload || typeof payload !== 'object') return
    const { direction, dx, dy } = payload as { direction?: unknown; dx?: unknown; dy?: unknown }
    if (!isResizeDirection(direction) || !isFiniteNumber(dx) || !isFiniteNumber(dy)) return
    applyResize(noteId, direction, dx, dy)
  })

  ipcMain.on('note:resize-end', (event) => {
    const noteId = noteIdForEvent(event)
    if (noteId) endResize(noteId)
  })

  // Phase 8B: the user has pressed inside an exposed note, so give it the keyboard. A note is
  // a child of the desktop and a click does not activate it on its own, so real keystrokes are
  // otherwise lost. This is only sent on a genuine pointer-down inside the note, never on open
  // or show - which is what keeps opening a note from stealing focus.
  ipcMain.on('note:focus', (event) => {
    const noteId = noteIdForEvent(event)
    if (noteId) focusNote(noteId)
  })

  ipcMain.handle('note:rename', (event, payload: unknown) => {
    const noteId = noteIdForEvent(event)
    if (!noteId || !payload || typeof payload !== 'object') return null
    const { title } = payload as { title?: unknown }
    if (typeof title !== 'string') return null
    return renameNote(noteId, normalizeTitle(title))
  })

  ipcMain.handle('note:set-display-on-startup', (event, payload: unknown) => {
    const noteId = noteIdForEvent(event)
    if (!noteId || !payload || typeof payload !== 'object') return null
    const { value } = payload as { value?: unknown }
    if (typeof value !== 'boolean') return null
    return setDisplayOnStartup(noteId, value)
  })

  // Temporary Phase 2 development control: create an additional note for testing.
  ipcMain.on('note:create', () => {
    createNote()
  })

  // Phase 4: the rich-text body. The document is validated and coerced into a shape the
  // editor can open before it is stored - a payload that is not a document at all is
  // refused outright, and one that merely uses an unfamiliar node keeps its text.
  ipcMain.on('note:set-content', (event, payload: unknown) => {
    const noteId = noteIdForEvent(event)
    if (!noteId || !payload || typeof payload !== 'object') return
    const content = normalizeDoc((payload as { content?: unknown }).content)
    if (!content) return
    setNoteContent(noteId, content)
  })

  // Phase 4: the whole-note default ink. Anything outside the palette falls back to the
  // default ink rather than being written through.
  ipcMain.on('note:set-ink', (event, payload: unknown) => {
    const noteId = noteIdForEvent(event)
    if (!noteId || !payload || typeof payload !== 'object') return
    setNoteInk(noteId, normalizeInk((payload as { ink?: unknown }).ink))
  })

  // Phase 5: the illuminated initial. The settings are normalised field by field, so an
  // unusable payload can never lose the rest of the note's choices - and, because the
  // decoration is only ever a rendering, the document itself is not touched here.
  ipcMain.on('note:set-initials', (event, payload: unknown) => {
    const noteId = noteIdForEvent(event)
    if (!noteId || !payload || typeof payload !== 'object') return
    setNoteInitials(noteId, normalizeInitials((payload as { initials?: unknown }).initials))
  })

  // Phase 7D3: the paper material only. The payload is untrusted, so it is handed to the
  // manager *unread*: normalisation happens inside the manager, through the same shared helper
  // the vocabulary lives in, so an unknown or malformed value falls back to the approved default
  // instead of being written through. The note's legacy edge and detail fields are left exactly
  // as they are. Only the accepted material comes back - never the note, its document or its file.
  ipcMain.handle('note:set-paper', (event, payload: unknown): SetPaperResult => {
    const noteId = noteIdForEvent(event)
    if (!noteId) return { ok: false, error: 'not a note window' }
    if (!payload || typeof payload !== 'object') return { ok: false, error: 'invalid request' }
    return setNotePaper(noteId, (payload as { paper?: unknown }).paper)
  })
}

/** Read the note id out of an untrusted IPC payload, rejecting anything unusable. */
function noteIdFrom(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null
  const { id } = payload as { id?: unknown }
  return isSafeNoteId(id) ? id : null
}

/**
 * Tell every window that is *not* a note that the library changed.
 *
 * Note windows are skipped on purpose: they are sent their own `note:state` and have no
 * library to refresh. Today the only such window is the development panel; from Phase 6B3
 * the dashboard is the intended recipient. The message carries no payload - the dashboard
 * re-reads the list through `notes:list` - so there is nothing here to validate or forge.
 */
function broadcastLibraryChanged(): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed()) continue
    if (noteIdForWindow(window)) continue
    window.webContents.send('notes:changed')
  }
}

/**
 * The library API (Phase 6B2): the dashboard's view of every note in the registry.
 *
 * These channels name a note by id, exactly as the development controls do and for the same
 * reason: the dashboard lists notes that have no window. The differences are deliberate -
 * deletion is confirmed through Electron's native dialog rather than a caller-supplied flag,
 * and only `LibraryNote` summaries ever cross back to the renderer, never note documents.
 * No request can carry a path, and no id reaches the manager or the filesystem unvalidated.
 */
function registerLibraryIpc(): void {
  ipcMain.handle('notes:list', (_event, payload: unknown) => {
    const query =
      payload && typeof payload === 'object' ? (payload as { query?: unknown }).query : undefined
    // A query that is not a string is treated as "no query" rather than being rejected:
    // an empty search box and a malformed one mean the same thing to the user.
    return libraryNotes(typeof query === 'string' ? query : '')
  })

  ipcMain.handle('notes:create', () => createNote())

  ipcMain.handle('notes:open', (_event, payload: unknown) => {
    const id = noteIdFrom(payload)
    // Null covers both "not a usable id" and "no such note": neither can be opened.
    return id ? openNote(id) : null
  })

  ipcMain.handle('notes:close', (_event, payload: unknown) => {
    const id = noteIdFrom(payload)
    if (!id) return false
    if (!noteMeta(id)) return false
    // Closing only closes the window; the note and its file are kept, so it can be opened
    // again. True means "this note has no window now", whether or not it had one before.
    closeNote(id)
    return true
  })

  ipcMain.handle('notes:delete', async (event, payload: unknown): Promise<DeleteNoteResult> => {
    const id = noteIdFrom(payload)
    if (!id) return { deleted: false, error: 'not a valid note id' }
    const note = noteMeta(id)
    if (!note) return { deleted: false, error: 'no such note' }

    // Deleting is recoverable (Phase 10A), but it still removes the note from the library, so
    // the user is asked with a real, modal Windows dialog rather than through a flag the caller
    // could simply set. The default button is the safe one, so Enter keeps the note and the
    // destructive button has to be chosen deliberately; Escape, the window close button and the
    // "Keep note" button all cancel. The wording says where the note goes, so it is accurate.
    const options: MessageBoxOptions = {
      type: 'warning',
      noLink: true,
      title: DELETE_DIALOG_TITLE,
      message: `Delete "${note.title}"?`,
      detail: 'The note is moved to Deleted Notes, where you can restore it or remove it for good.',
      buttons: ['Delete note', 'Keep note'],
      defaultId: 1,
      cancelId: 1
    }

    const parent = BrowserWindow.fromWebContents(event.sender)
    const { response } =
      parent && !parent.isDestroyed()
        ? await dialog.showMessageBox(parent, options)
        : await dialog.showMessageBox(options)

    if (response !== 0) {
      // Cancelling is a decision, not a failure: the note and its file are untouched, and
      // the caller is told which of the two happened so it does not report an error.
      return { deleted: false, cancelled: true }
    }

    try {
      await deleteNote(id)
      console.log(`[medieval-sticky-notes] deleted note ${id}`)
      return { deleted: true }
    } catch (error) {
      const message = report(error)
      console.error(`[medieval-sticky-notes] could not delete ${id}: ${message}`)
      if (parent && !parent.isDestroyed()) {
        void dialog.showMessageBox(parent, {
          type: 'error',
          title: 'Could not delete the note',
          message: 'The note could not be moved to Deleted Notes.',
          detail: `${message}\n\nThe note has been kept in the registry so nothing is lost.`
        })
      }
      return { deleted: false, error: message }
    }
  })

  // Phase 10A: the Deleted Notes area. Listing names no note and reads the store directly;
  // restore and permanent removal name a note by id and validate it, exactly like every other
  // library channel. Permanent removal - unlike the recoverable `notes:delete` above - really
  // destroys the file, so it is confirmed with its own native modal, never a caller flag.
  ipcMain.handle('notes:list-deleted', () => listDeletedNotes())

  ipcMain.handle('notes:restore-deleted', (_event, payload: unknown) => {
    const id = noteIdFrom(payload)
    // Null/handled by the caller: an unusable id cannot match any deleted note.
    if (!id) return { restored: false, error: 'not a valid note id' }
    return restoreDeletedNote(id)
  })

  ipcMain.handle('notes:purge-deleted', async (event, payload: unknown): Promise<PurgeNoteResult> => {
    const id = noteIdFrom(payload)
    if (!id) return { purged: false, error: 'not a valid note id' }

    // Name the note in the prompt from the store's own list, so the wording is authoritative
    // and the caller cannot put words in the dialog.
    const item = (await listDeletedNotes()).find((candidate) => candidate.id === id)
    if (!item) return { purged: false, error: 'no such deleted note' }

    const options: MessageBoxOptions = {
      type: 'warning',
      noLink: true,
      title: 'Delete permanently',
      message: `Delete "${item.title}" permanently?`,
      detail: 'The note and its file are removed for good. This cannot be undone.',
      buttons: ['Delete permanently', 'Keep note'],
      defaultId: 1,
      cancelId: 1
    }

    const parent = BrowserWindow.fromWebContents(event.sender)
    const { response } =
      parent && !parent.isDestroyed()
        ? await dialog.showMessageBox(parent, options)
        : await dialog.showMessageBox(options)

    if (response !== 0) return { purged: false, cancelled: true }

    try {
      await purgeDeletedNote(id)
      console.log(`[medieval-sticky-notes] permanently removed deleted note ${id}`)
      return { purged: true }
    } catch (error) {
      const message = report(error)
      console.error(`[medieval-sticky-notes] could not permanently remove ${id}: ${message}`)
      return { purged: false, error: message }
    }
  })
}

/** What the dashboard is told when the startup setting could not be built at all. */
const STARTUP_UNAVAILABLE: StartupSettingState = {
  enabled: false,
  supported: false,
  disabledByUser: false
}
const STARTUP_UNAVAILABLE_ERROR = 'the startup setting is unavailable'

/**
 * The dashboard's global startup setting (Phase 9B3).
 *
 * It reuses the Phase 9B1 login-item controller that `reconcileStartup` already built, so the
 * dashboard reads and writes exactly the Windows login item the rest of the application knows
 * about - no second controller and no second preferences system. The setting is one value for
 * the whole application rather than one per note, so there is no id to validate: the only
 * payload is a single boolean, and the reply is the state Windows reports afterwards.
 */
function registerStartupIpc(): void {
  ipcMain.handle('startup:get-state', (): StartupSettingState =>
    startupSettings ? startupSettings.read() : STARTUP_UNAVAILABLE
  )

  ipcMain.handle(
    'startup:set-enabled',
    (_event, payload: unknown): Promise<StartupSettingChange> => {
      const enabled =
        payload && typeof payload === 'object'
          ? (payload as { enabled?: unknown }).enabled
          : undefined
      if (typeof enabled !== 'boolean' || !startupSettings) {
        return Promise.resolve({
          ...STARTUP_UNAVAILABLE,
          requested: enabled === true,
          accepted: false,
          error: STARTUP_UNAVAILABLE_ERROR
        })
      }
      return startupSettings.setEnabled(enabled)
    }
  )
}

/**
 * Development controls for the diagnostic panel.
 *
 * These name a note by id rather than by sender, because a note that is only in memory
 * has no window. Ids are validated before they reach the filesystem, deletion requires an
 * explicit confirmation flag, and no request can ever carry a path.
 */
function registerDevIpc(): void {
  ipcMain.handle('dev:create-note', () => createNote())

  ipcMain.handle('dev:list-notes', () => listNotes())

  ipcMain.handle('dev:open-note', (_event, payload: unknown) => {
    if (!payload || typeof payload !== 'object') return null
    const { id } = payload as { id?: unknown }
    return isSafeNoteId(id) ? openNote(id) : null
  })

  ipcMain.handle('dev:close-note', (_event, payload: unknown) => {
    if (!payload || typeof payload !== 'object') return false
    const { id } = payload as { id?: unknown }
    if (!isSafeNoteId(id)) return false
    closeNote(id)
    return true
  })

  ipcMain.handle('dev:delete-note', async (event, payload: unknown) => {
    if (!payload || typeof payload !== 'object') {
      return { deleted: false, error: 'invalid deletion request' }
    }
    const { id, confirmed } = payload as { id?: unknown; confirmed?: unknown }
    if (!isSafeNoteId(id)) return { deleted: false, error: 'not a valid note id' }
    // Deletion is destructive and irreversible, so it is only ever performed after the
    // caller has explicitly confirmed it (the development panel asks first).
    if (confirmed !== true) return { deleted: false, error: 'the deletion was not confirmed' }
    if (!noteMeta(id)) return { deleted: false, error: 'no such note' }

    const parent = BrowserWindow.fromWebContents(event.sender)
    try {
      await deleteNote(id)
      console.log(`[medieval-sticky-notes] deleted note ${id}`)
      return { deleted: true }
    } catch (error) {
      const message = report(error)
      console.error(`[medieval-sticky-notes] could not delete ${id}: ${message}`)
      if (parent && !parent.isDestroyed()) {
        void dialog.showMessageBox(parent, {
          type: 'error',
          title: 'Could not delete the note',
          message: `The note file could not be removed.`,
          detail: `${message}\n\nThe note has been kept in the registry so nothing is lost.`
        })
      }
      return { deleted: false, error: message }
    }
  })

  ipcMain.handle('dev:get-paths', () => storagePaths())

  ipcMain.handle('dev:get-reports', () => ({
    loadErrors: repository ? [...repository.loadErrors] : [],
    saveErrors: repository ? [...repository.saveErrors] : []
  }))

  ipcMain.handle('dev:flush', () => flushPending())
}

/** The temporary development-control panel: an ordinary window, not a desktop note. */
function openDevPanel(): void {
  const panel = new BrowserWindow({
    width: 520,
    height: 660,
    minWidth: 420,
    minHeight: 360,
    title: 'ManuscrIt - development controls (temporary)',
    backgroundColor: '#f6ecd4',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  panel.setMenu(null)
  // The page carries the application's own title, which would otherwise overwrite the panel's
  // distinct development title; keep this window's declared title so it stays unambiguous.
  panel.on('page-title-updated', (event) => event.preventDefault())
  panel.once('ready-to-show', () => panel.show())

  const devServerUrl = process.env['ELECTRON_RENDERER_URL']
  if (devServerUrl) {
    void panel.loadURL(`${devServerUrl}?panel=1`)
  } else {
    void panel.loadFile(join(__dirname, '../renderer/index.html'), { query: { panel: '1' } })
  }
}

/**
 * Storage is initialised before anything else, because the window manager refuses to
 * create a note until it has a registry. Failures are reported rather than fatal: the app
 * still runs, and every failed save is reported through `dev:get-reports` instead of
 * being swallowed.
 */
async function initialiseStorage(): Promise<void> {
  // Never hard-code a path: the OS tells us where the user's Documents folder is. A *declared*
  // verification run may point the whole storage layer at a throwaway folder instead (see
  // `scripts/verify`), so an automated test can seed, read and remove notes without ever
  // touching the real note library. The redirect is guarded (see `resolveStorageBaseDir`): it
  // needs both `MSN_VERIFY_MODE=1` and a development launch, and a genuinely packaged build is
  // never a development launch - so neither a packaged release nor a normal development launch
  // can be redirected by an inherited environment variable. (`app.isPackaged` is not a usable
  // signal here - on this Electron version it is `true` even for `electron .` - so
  // `isDevelopmentLaunch` keys off the app path (`app.asar`) and `process.defaultApp`.)
  const baseDir = resolveStorageBaseDir({
    documents: app.getPath('documents'),
    env: process.env,
    development: isDevelopmentLaunch({
      defaultApp: process.defaultApp,
      isPackaged: app.isPackaged,
      appPath: app.getAppPath()
    })
  })
  const nextStore = createNoteStore(baseDir)
  store = nextStore

  try {
    await nextStore.ensureLayout()
  } catch (error) {
    console.error(`[medieval-sticky-notes] could not create the storage folder: ${report(error)}`)
  }

  const nextRepository = createNoteRepository(nextStore)
  try {
    await nextRepository.init()
  } catch (error) {
    console.error(`[medieval-sticky-notes] could not load saved notes: ${report(error)}`)
  }

  repository = nextRepository
  setNoteRepository(nextRepository)

  console.log(`[medieval-sticky-notes] storage: ${nextStore.paths.root}`)
  console.log(`[medieval-sticky-notes] loaded ${nextRepository.all().length} note(s) into memory`)
  for (const problem of nextRepository.loadErrors) {
    console.warn(
      `[medieval-sticky-notes] load problem (${problem.code}) ${problem.file}: ${problem.message}`
    )
  }
}

/**
 * Whether this run wants the temporary development panel.
 *
 * Phase 6B3 makes the dashboard the startup window, so the panel is no longer opened by
 * default: it is a diagnostic tool, not part of the user's application. It stays reachable
 * through the mechanism the project already uses for development and diagnostics - a launch
 * that asks for a remote debugging port (which the Windows verification harnesses do), or an
 * explicit `MSN_DEV_PANEL=1` - and is then opened *alongside* the dashboard. Nothing about
 * the panel itself changed.
 */
function devPanelRequested(): boolean {
  return (
    process.env['MSN_DEV_PANEL'] === '1' ||
    app.commandLine.hasSwitch('remote-debugging-port') ||
    process.argv.some((argument) => argument.startsWith('--remote-debugging-port'))
  )
}

/** True when this process was started by the Windows login item rather than by the user. */
function launchedAtLogin(): boolean {
  return isStartupLaunch(process.argv)
}

/**
 * Bring the stored `startup.openAtLogin` mirror into line with Windows (Phase 9B1).
 *
 * The OS is authoritative: the user can disable the login item from Task Manager without the
 * application ever seeing it, so the stored flag is corrected rather than trusted. The
 * preference file is only written when it actually disagrees with Windows, and a corrupt file
 * is left untouched (see `reconcileStartupPreference`).
 *
 * The same controller is kept in `startupSettings` (Phase 9B3), so the dashboard reads and
 * writes exactly the login item this reconciliation measured - one identity, one owner.
 */
async function reconcileStartup(): Promise<void> {
  if (!store) return
  const loginItem = createLoginItemController(app, {
    platform: process.platform,
    isPackaged: app.isPackaged,
    execPath: process.execPath,
    argv: process.argv
  })
  startupSettings = createStartupSettings({
    controller: loginItem,
    platform: process.platform,
    store
  })
  const state = loginItem.getEffectiveState()
  console.log(
    `[medieval-sticky-notes] login item: openAtLogin=${state.openAtLogin} ` +
      `executableWillLaunch=${state.executableWillLaunchAtLogin} effective=${state.effective}`
  )
  await reconcileStartupPreference(store, state.effective)
}

// Autosave is debounced, so a change made moments before quitting may still be waiting.
// Hold the quit open until every pending write has landed, then let it continue.
let flushStarted = false

/**
 * The normal startup sequence, run only by the process that owns the single-instance lock.
 *
 * Everything that used to sit at module scope lives here so a losing second instance can
 * leave before it registers any window or quit behaviour.
 */
async function startApplication(): Promise<void> {
  // A second launch of the same application must not create a second dashboard. The request
  // is queued until startup has finished, then replayed against the one dashboard that exists.
  const secondInstance = createDeferredActivator(() => openDashboard({ focus: true }))
  app.on('second-instance', () => secondInstance.request())

  // Phase 2: closing the last note must NOT terminate the application. Listening for
  // this event overrides Electron's default "quit when every window is closed", so the
  // process stays resident and can keep managing the desktop layer.
  app.on('window-all-closed', () => {
    console.log('[medieval-sticky-notes] all notes closed - staying resident')
  })

  app.on('before-quit', (event) => {
    if (flushStarted) return
    flushStarted = true
    // The application is definitely going. Release the dashboard's "minimise instead of
    // close" rule first, or the final `app.quit()` would be cancelled by its own close
    // handler and the process would never exit.
    releaseDashboard()
    event.preventDefault()
    console.log('[medieval-sticky-notes] flushing pending notes before quitting')
    void flushPending()
      .catch((error) => {
        console.error(`[medieval-sticky-notes] flush on quit failed: ${report(error)}`)
      })
      .finally(() => app.quit())
  })

  await app.whenReady()

  Menu.setApplicationMenu(null)
  hardenWebContents()

  await initialiseStorage()
  await reconcileStartup()

  registerNoteIpc()
  registerDevIpc()
  registerLibraryIpc()
  registerStartupIpc()

  // Phase 9B1: how this process was launched decides two things and only two - whether the
  // eligible notes are put back on the desktop, and whether the dashboard may take the
  // keyboard. A manual launch focuses the dashboard; a Windows sign-in launch shows it
  // without pulling focus. (`planStartup` states both decisions explicitly so they can be
  // tested; the login-item preference that *launched* the app has no say over the notes.)
  const plan = planStartup(launchedAtLogin())

  // Phase 9B2: put back every saved note the user asked to see on startup, *before* the
  // dashboard opens, so its first view already reflects the restored desktop. The restorer
  // opens each note through the one existing pathway (`openNote`), so the saved geometry,
  // the Progman desktop attachment and the non-activating reveal are exactly what the user
  // gets when opening a note by hand. A note that fails is reported against its id and the
  // remaining notes still restore - and it is never deleted, rewritten or re-configured.
  if (plan.restoreNotes) {
    const restorer = createStartupRestorer({ source: () => repository, open: openNote })
    restorer.restore()
  }

  // Phase 6B3: the dashboard is the application's normal entry point. It now shows the
  // library that `initialiseStorage` loaded *and* the notes restoration has just reopened.
  openDashboard({ focus: plan.focusDashboard })

  // ...and the development panel only when this run actually asked for diagnostics.
  if (devPanelRequested()) openDevPanel()

  // The dashboard is told that the library changed rather than being polled: the manager
  // already announces every create/open/close/rename/delete, so one subscription here is
  // enough. Typing does not announce anything (see `setNoteContent`), which is what keeps a
  // refresh from arriving on every keystroke.
  onNotesChanged(broadcastLibraryChanged)

  // Phase 9B2: notes are now restored from the registry during startup (above), through
  // `openNote` - so the desktop shows the notes the user asked for before the dashboard
  // appears. Creating a *new* note still only happens from the dashboard or the note `+`.

  // Windows delivers a taskbar click, and a second launch attempt, as `activate`. Focusing
  // the existing dashboard (or creating the first one) is exactly what should happen.
  app.on('activate', () => openDashboard({ focus: true }))

  // Startup is done and the dashboard exists: replay any second launch that arrived early.
  secondInstance.markReady()
}

// Phase 9B1: only one copy of the application may run. The process that wins the lock owns
// storage and the dashboard; a losing copy forwards the launch to the winner (as the
// `second-instance` event the winner handles) and leaves without starting up, so a login
// launch racing a manual launch can never produce two libraries.
if (app.requestSingleInstanceLock()) {
  void startApplication()
} else {
  app.quit()
}
