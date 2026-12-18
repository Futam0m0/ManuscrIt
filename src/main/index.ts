import { app, BrowserWindow, ipcMain, Menu, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import {
  applyResize,
  beginResize,
  closeNote,
  createNote,
  endResize,
  getState,
  isResizeDirection,
  moveNoteBy,
  noteIdForWindow
} from './windows/noteManager'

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

function registerIpc(): void {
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

  // Temporary Phase 2 development control: create an additional note for testing.
  ipcMain.on('note:create', () => {
    createNote()
  })
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null)
  hardenWebContents()
  registerIpc()
  createNote()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createNote()
  })
})

// Phase 2: closing the last note must NOT terminate the application. Listening for
// this event overrides Electron's default "quit when every window is closed", so the
// process stays resident and can keep managing the desktop layer.
app.on('window-all-closed', () => {
  console.log('[medieval-sticky-notes] all notes closed - staying resident')
})
