import { contextBridge, ipcRenderer } from 'electron'
import type { NoteState, ResizeDirection } from '../shared/notes'

/**
 * The single, explicit bridge between the sandboxed renderer and the main process.
 *
 * Only these operations are exposed - no Node.js, no filesystem, no shell. Every
 * message is resolved to the calling note in the main process, so the renderer never
 * supplies (and therefore can never forge) a note id.
 */
const noteApi = {
  /** Read this note's data and desktop-attachment state. */
  getState: (): Promise<NoteState | null> => ipcRenderer.invoke('note:get-state'),
  /** Ask the main process to close this note. */
  close: (): void => {
    ipcRenderer.send('note:close')
  },
  /** Move this note by a CSS-pixel delta (applied natively in the main process). */
  moveBy: (dx: number, dy: number): void => {
    ipcRenderer.send('note:move-by', { dx, dy })
  },
  /** Begin a resize drag from the given edge/corner. */
  resizeStart: (direction: ResizeDirection): void => {
    ipcRenderer.send('note:resize-start', { direction })
  },
  /** Continue a resize drag; `dx`/`dy` are the total movement since the drag began. */
  resizeMove: (direction: ResizeDirection, dx: number, dy: number): void => {
    ipcRenderer.send('note:resize-move', { direction, dx, dy })
  },
  /** Finish a resize drag. */
  resizeEnd: (): void => {
    ipcRenderer.send('note:resize-end')
  },
  /** Temporary Phase 2 development control: create another note. */
  createNote: (): void => {
    ipcRenderer.send('note:create')
  },
  /** Subscribe to note-state updates pushed from the main process. */
  onState: (listener: (state: NoteState) => void): void => {
    ipcRenderer.on('note:state', (_event, value) => listener(value))
  }
}

const isContextIsolated =
  typeof process !== 'undefined' &&
  (process as { contextIsolated?: boolean }).contextIsolated === true

if (isContextIsolated) {
  contextBridge.exposeInMainWorld('noteApi', noteApi)
} else {
  ;(window as unknown as { noteApi: typeof noteApi }).noteApi = noteApi
}
