import { contextBridge, ipcRenderer } from 'electron'
import type {
  DeleteNoteResult,
  NoteMeta,
  NotePaths,
  NoteReports,
  NoteState,
  ResizeDirection
} from '../shared/notes'
import type { IlluminatedInitialsStyle, TipTapDoc } from '../shared/noteFile'

/**
 * The single, explicit bridge between the sandboxed renderer and the main process.
 *
 * Only these operations are exposed - no Node.js, no filesystem, no shell. There are two
 * small surfaces:
 *
 *  - `noteApi`, used by a note window. Every message is resolved to the calling note in
 *    the main process, so the renderer never supplies (and can never forge) a note id.
 *  - `devApi`, used only by the temporary development-control panel. It may name a note by
 *    id, but the main process validates that id against the note-id rules before it ever
 *    reaches the filesystem, and it can never supply a path.
 */
const noteApi = {
  /** Read this note's data and desktop-attachment state. */
  getState: (): Promise<NoteState | null> => ipcRenderer.invoke('note:get-state'),
  /** Ask the main process to close this note (its file and registry entry survive). */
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
  /** Rename this note (its id, and therefore its file, does not change). */
  rename: (title: string): Promise<NoteMeta | null> =>
    ipcRenderer.invoke('note:rename', { title }),
  /** Change whether a later phase should show this note when the application starts. */
  setDisplayOnStartup: (value: boolean): Promise<NoteMeta | null> =>
    ipcRenderer.invoke('note:set-display-on-startup', { value }),
  /**
   * Store the note's rich-text document (TipTap JSON, never HTML). Fire-and-forget: the
   * main process debounces and serialises the write, so no reply is needed.
   */
  setContent: (content: TipTapDoc): void => {
    ipcRenderer.send('note:set-content', { content })
  },
  /** Change the whole-note default ink, leaving individual text colours alone. */
  setInk: (ink: string): void => {
    ipcRenderer.send('note:set-ink', { ink })
  },
  /**
   * Change the note's illuminated-initial settings. These only describe how the first
   * letter is *drawn*; the document's text is never part of the payload.
   */
  setInitials: (initials: IlluminatedInitialsStyle): void => {
    ipcRenderer.send('note:set-initials', { initials })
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

/** Temporary Phase 3 development controls. Not the future dashboard. */
const devApi = {
  /** Create a note and show it on the desktop. */
  createNote: (): Promise<NoteMeta | null> => ipcRenderer.invoke('dev:create-note'),
  /** Every note in the registry, whether or not it is on the desktop. */
  listNotes: (): Promise<NoteMeta[]> => ipcRenderer.invoke('dev:list-notes'),
  /** Show a stored note on the desktop again. */
  openNote: (id: string): Promise<NoteMeta | null> => ipcRenderer.invoke('dev:open-note', { id }),
  /** Close a note window, keeping its file and registry entry. */
  closeNote: (id: string): Promise<boolean> => ipcRenderer.invoke('dev:close-note', { id }),
  /** Delete a note permanently. Requires an explicit confirmation flag. */
  deleteNote: (id: string, confirmed: boolean): Promise<DeleteNoteResult> =>
    ipcRenderer.invoke('dev:delete-note', { id, confirmed }),
  /** Where notes are stored on this machine. */
  getPaths: (): Promise<NotePaths | null> => ipcRenderer.invoke('dev:get-paths'),
  /** Every load/save problem met so far. */
  getReports: (): Promise<NoteReports> => ipcRenderer.invoke('dev:get-reports'),
  /** Write every pending change now (instead of waiting for the autosave delay). */
  flush: (): Promise<void> => ipcRenderer.invoke('dev:flush')
}

const bridge = { noteApi, devApi }

const isContextIsolated =
  typeof process !== 'undefined' &&
  (process as { contextIsolated?: boolean }).contextIsolated === true

if (isContextIsolated) {
  contextBridge.exposeInMainWorld('noteApi', bridge.noteApi)
  contextBridge.exposeInMainWorld('devApi', bridge.devApi)
} else {
  Object.assign(window as unknown as typeof bridge, bridge)
}
