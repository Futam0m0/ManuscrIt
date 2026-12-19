import type {
  DeleteNoteResult,
  NoteMeta,
  NotePaths,
  NoteReports,
  NoteState,
  ResizeDirection
} from '../../../shared/notes'
import type { IlluminatedInitialsStyle, TipTapDoc } from '../../../shared/noteFile'

/** Shape of the `noteApi` bridge exposed by `src/preload/index.ts`. */
export interface NoteApi {
  getState: () => Promise<NoteState | null>
  close: () => void
  moveBy: (dx: number, dy: number) => void
  resizeStart: (direction: ResizeDirection) => void
  resizeMove: (direction: ResizeDirection, dx: number, dy: number) => void
  resizeEnd: () => void
  rename: (title: string) => Promise<NoteMeta | null>
  setDisplayOnStartup: (value: boolean) => Promise<NoteMeta | null>
  /** Store the note's rich-text document as TipTap JSON. */
  setContent: (content: TipTapDoc) => void
  /** Change the whole-note default ink. */
  setInk: (ink: string) => void
  /** Change the note's illuminated-initial settings. */
  setInitials: (initials: IlluminatedInitialsStyle) => void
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

declare global {
  interface Window {
    noteApi: NoteApi
    devApi: DevApi
  }
}
