import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  type IpcMainEvent,
  type IpcMainInvokeEvent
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
  getState,
  isResizeDirection,
  listNotes,
  moveNoteBy,
  noteIdForWindow,
  noteMeta,
  openNote,
  renameNote,
  setDisplayOnStartup,
  setNoteContent,
  setNoteInitials,
  setNoteInk,
  setNoteRepository
} from './windows/noteManager'
import { createNoteStore, isSafeNoteId, type NoteStore } from './storage/noteStore'
import { createNoteRepository, type NoteRepository } from './storage/noteRepository'
import type { NotePaths } from '../shared/notes'
import { normalizeDoc } from '../shared/noteFile'
import { normalizeInitials } from '../shared/illuminatedInitials'
import { normalizeInk } from '../shared/richText'

/** Longest title we will store; the renderer input is clamped to the same length. */
const MAX_TITLE_LENGTH = 120
const FALLBACK_TITLE = 'Untitled parchment'

let repository: NoteRepository | null = null
let store: NoteStore | null = null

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
}

/**
 * Temporary Phase 3 development controls (see `PHASE3_REPORT.md`).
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
    title: 'Medieval Sticky Notes - development controls (temporary)',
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
  // Never hard-code a path: the OS tells us where the user's Documents folder is.
  const nextStore = createNoteStore(app.getPath('documents'))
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

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null)
  hardenWebContents()

  await initialiseStorage()

  registerNoteIpc()
  registerDevIpc()
  openDevPanel()

  // Phase 3: saved notes are loaded *into memory* only. Displaying notes on startup is a
  // later phase, so no note windows are opened here - use the development panel to open
  // one. (`noteManager.createNote` is still available from the panel and the note `+`.)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) openDevPanel()
  })
})

// Phase 2: closing the last note must NOT terminate the application. Listening for
// this event overrides Electron's default "quit when every window is closed", so the
// process stays resident and can keep managing the desktop layer.
app.on('window-all-closed', () => {
  console.log('[medieval-sticky-notes] all notes closed - staying resident')
})

// Autosave is debounced, so a change made moments before quitting may still be waiting.
// Hold the quit open until every pending write has landed, then let it continue.
let flushStarted = false
app.on('before-quit', (event) => {
  if (flushStarted) return
  flushStarted = true
  event.preventDefault()
  console.log('[medieval-sticky-notes] flushing pending notes before quitting')
  void flushPending()
    .catch((error) => {
      console.error(`[medieval-sticky-notes] flush on quit failed: ${report(error)}`)
    })
    .finally(() => app.quit())
})
