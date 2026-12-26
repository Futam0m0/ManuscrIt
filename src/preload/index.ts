import { contextBridge, ipcRenderer } from 'electron'
import type {
  DeleteNoteResult,
  DeletedNote,
  NoteMeta,
  NotePaths,
  NoteReports,
  NoteState,
  PurgeNoteResult,
  ResizeDirection,
  RestoreNoteResult,
  SetPaperResult
} from '../shared/notes'
import type { IlluminatedInitialsStyle, TipTapDoc } from '../shared/noteFile'
import type { PaperMaterialId } from '../shared/paper'
import type { LibraryNote } from '../shared/library'
import type { StartupSettingChange, StartupSettingState } from '../shared/startup'

/**
 * The single, explicit bridge between the sandboxed renderer and the main process.
 *
 * Only these operations are exposed - no Node.js, no filesystem, no shell. There are four
 * small surfaces:
 *
 *  - `noteApi`, used by a note window. Every message is resolved to the calling note in
 *    the main process, so the renderer never supplies (and can never forge) a note id.
 *  - `devApi`, used only by the temporary development-control panel. It may name a note by
 *    id, but the main process validates that id against the note-id rules before it ever
 *    reaches the filesystem, and it can never supply a path.
 *  - `libraryApi`, used by the dashboard (Phase 6B3). It may also name a note by id, with the
 *    same validation, and it can only ever read note *summaries* back.
 *  - `startupApi`, used by the dashboard (Phase 9B3) for the one application-wide setting -
 *    whether Windows launches the app at sign-in. It names no note and carries only a boolean.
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
  /**
   * Tell the main process that the user has pressed inside this note, so it can give the note
   * the keyboard. A desktop note is a child of `Progman` and a click does not activate it by
   * itself, so this is what makes real typing work; it is sent on a genuine pointer-down only,
   * never on show, so opening a note still does not steal focus.
   */
  focus: (): void => {
    ipcRenderer.send('note:focus')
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
  /**
   * Change this note's paper material. The material is untrusted, so the main process
   * normalises it and writes only `style.paperMaterial`, leaving the note's legacy edge and
   * detail fields exactly as they are; only the accepted material comes back, never the note
   * or its file.
   */
  setPaper: (paper: PaperMaterialId): Promise<SetPaperResult> =>
    ipcRenderer.invoke('note:set-paper', { paper }),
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

/**
 * The library surface (Phase 6B2), used by the dashboard.
 *
 * Like `devApi` it names a note by id, because the dashboard lists notes that have no window;
 * unlike `devApi` it can only ever *read* summaries, and the one destructive operation asks
 * the user through a native dialog in the main process. Note documents, file paths and the
 * registry itself are not reachable from here.
 */
const libraryApi = {
  /** The notes whose title or text contains `query`; a blank query lists the whole library. */
  list: (query: string): Promise<LibraryNote[]> => ipcRenderer.invoke('notes:list', { query }),
  /** Create a note and open it, returning enough for the caller to follow it. */
  create: (): Promise<NoteMeta> => ipcRenderer.invoke('notes:create'),
  /** Show a stored note on the desktop again. Null when the id is unusable or unknown. */
  open: (id: string): Promise<NoteMeta | null> => ipcRenderer.invoke('notes:open', { id }),
  /** Close a note's window only. Its data and its file are kept. */
  close: (id: string): Promise<boolean> => ipcRenderer.invoke('notes:close', { id }),
  /**
   * Delete a note. The user is asked with a native confirmation dialog first, so there is no
   * flag to pass: `cancelled` reports a declined prompt, `error` a failed deletion. From
   * Phase 10A this is *recoverable*: the note moves to the Deleted area.
   */
  remove: (id: string): Promise<DeleteNoteResult> => ipcRenderer.invoke('notes:delete', { id }),
  /** Every note held in the Deleted area, newest deletion first. */
  listDeleted: (): Promise<DeletedNote[]> => ipcRenderer.invoke('notes:list-deleted'),
  /** Restore a deleted note into the active library. Refuses an id that is already active. */
  restoreDeleted: (id: string): Promise<RestoreNoteResult> =>
    ipcRenderer.invoke('notes:restore-deleted', { id }),
  /**
   * Permanently remove a note from the Deleted area. The user is asked with a native
   * confirmation dialog first, so `cancelled` reports a declined prompt and `error` a failure.
   */
  purgeDeleted: (id: string): Promise<PurgeNoteResult> =>
    ipcRenderer.invoke('notes:purge-deleted', { id }),
  /** Subscribe to library changes. Returns the function that unsubscribes. */
  onChanged: (listener: () => void): (() => void) => {
    const wrapped = (): void => listener()
    ipcRenderer.on('notes:changed', wrapped)
    return () => {
      ipcRenderer.removeListener('notes:changed', wrapped)
    }
  }
}

/**
 * The global startup surface (Phase 9B3), used by the dashboard.
 *
 * "Launch when Windows starts" is one setting for the whole application - the Windows login
 * item - so there is no note id here and nothing to validate beyond the single boolean.
 * `getState` reports what Windows will actually do; `setEnabled` reports what Windows did
 * *afterwards*, so a change the machine refuses is never mistaken for success.
 */
const startupApi = {
  /** The effective Windows login-item state: whether the app will start at sign-in. */
  getState: (): Promise<StartupSettingState> => ipcRenderer.invoke('startup:get-state'),
  /** Ask Windows to add or remove the login item, and report the state it confirms. */
  setEnabled: (enabled: boolean): Promise<StartupSettingChange> =>
    ipcRenderer.invoke('startup:set-enabled', { enabled })
}

const bridge = { noteApi, devApi, libraryApi, startupApi }

const isContextIsolated =
  typeof process !== 'undefined' &&
  (process as { contextIsolated?: boolean }).contextIsolated === true

if (isContextIsolated) {
  contextBridge.exposeInMainWorld('noteApi', bridge.noteApi)
  contextBridge.exposeInMainWorld('devApi', bridge.devApi)
  contextBridge.exposeInMainWorld('libraryApi', bridge.libraryApi)
  contextBridge.exposeInMainWorld('startupApi', bridge.startupApi)
} else {
  Object.assign(window as unknown as typeof bridge, bridge)
}
