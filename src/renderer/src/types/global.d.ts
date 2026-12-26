import type {
  DeleteNoteResult,
  NoteMeta,
  NotePaths,
  NoteReports,
  NoteState,
  ResizeDirection,
  SetPaperResult
} from '../../../shared/notes'
import type { IlluminatedInitialsStyle, TipTapDoc } from '../../../shared/noteFile'
import type { PaperMaterialId } from '../../../shared/paper'
import type { LibraryNote } from '../../../shared/library'

/** Shape of the `noteApi` bridge exposed by `src/preload/index.ts`. */
export interface NoteApi {
  getState: () => Promise<NoteState | null>
  close: () => void
  moveBy: (dx: number, dy: number) => void
  resizeStart: (direction: ResizeDirection) => void
  resizeMove: (direction: ResizeDirection, dx: number, dy: number) => void
  resizeEnd: () => void
  /** Give this note the keyboard in response to a real pointer-down inside it. */
  focus: () => void
  rename: (title: string) => Promise<NoteMeta | null>
  setDisplayOnStartup: (value: boolean) => Promise<NoteMeta | null>
  /** Store the note's rich-text document as TipTap JSON. */
  setContent: (content: TipTapDoc) => void
  /** Change the whole-note default ink. */
  setInk: (ink: string) => void
  /** Change the note's illuminated-initial settings. */
  setInitials: (initials: IlluminatedInitialsStyle) => void
  /** Change the note's paper material; resolves to the material the main process accepted. */
  setPaper: (paper: PaperMaterialId) => Promise<SetPaperResult>
  createNote: () => void
  onState: (listener: (state: NoteState) => void) => void
}

/**
 * Shape of the temporary `devApi` bridge, used only by the development-control panel.
 *
 * It may name a note by id, but it can never supply a filesystem path: every id is
 * validated in the main process before it reaches the filesystem.
 */
export interface DevApi {
  createNote: () => Promise<NoteMeta | null>
  listNotes: () => Promise<NoteMeta[]>
  openNote: (id: string) => Promise<NoteMeta | null>
  closeNote: (id: string) => Promise<boolean>
  deleteNote: (id: string, confirmed: boolean) => Promise<DeleteNoteResult>
  getPaths: () => Promise<NotePaths | null>
  getReports: () => Promise<NoteReports>
  flush: () => Promise<void>
}

/**
 * Shape of the `libraryApi` bridge, used by the dashboard (Phase 6B2).
 *
 * It names notes by id - the library includes notes that have no window - so every id is
 * validated in the main process before it reaches the note manager, and only `LibraryNote`
 * summaries are ever returned. Deletion takes no confirmation flag: the main process asks
 * the user itself, so `remove` resolves to which of the three things happened.
 */
export interface LibraryApi {
  list: (query: string) => Promise<LibraryNote[]>
  create: () => Promise<NoteMeta>
  open: (id: string) => Promise<NoteMeta | null>
  close: (id: string) => Promise<boolean>
  remove: (id: string) => Promise<DeleteNoteResult>
  /** Subscribe to library changes; the returned function unsubscribes. */
  onChanged: (listener: () => void) => () => void
}

declare global {
  interface Window {
    noteApi: NoteApi
    devApi: DevApi
    libraryApi: LibraryApi
  }
}
