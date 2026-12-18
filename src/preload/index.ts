import { contextBridge, ipcRenderer } from 'electron'

/**
 * The single, explicit bridge between the sandboxed renderer and the main process.
 * Only these four operations are exposed - no Node.js, no filesystem, no shell.
 */
const noteApi = {
  /** Ask the main process to close the note window. */
  close: (): void => {
    ipcRenderer.send('note:close')
  },
  /** Move the note by a CSS-pixel delta (handled natively in the main process). */
  moveBy: (dx: number, dy: number): void => {
    ipcRenderer.send('note:move-by', { dx, dy })
  },
  /** Read the current desktop-attachment state. */
  getAttachment: (): Promise<unknown> => ipcRenderer.invoke('note:get-attachment'),
  /** Subscribe to desktop-attachment updates pushed from the main process. */
  onAttachment: (listener: (attachment: unknown) => void): void => {
    ipcRenderer.on('note:attachment', (_event, value) => listener(value))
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
