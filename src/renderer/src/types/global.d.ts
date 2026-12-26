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
} from '../../../shared/notes'
import type { IlluminatedInitialsStyle, TipTapDoc } from '../../../shared/noteFile'
import type { PaperMaterialId } from '../../../shared/paper'
import type { LibraryNote } from '../../../shared/library'
import type { StartupSettingChange, StartupSettingState } from '../../../shared/startup'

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
 * Shape of the `libraryApi` bridge, used by the dashboard (Phase 6B2, extended Phase 10A).
 *
 * It names notes by id - the library includes notes that have no window - so every id is
 * validated in the main process before it reaches the note manager, and only `LibraryNote`
 * summaries are ever returned. Deletion takes no confirmation flag: the main process asks
 * the user itself, so `remove` resolves to which of the three things happened. Deleting is
 * recoverable: `listDeleted` / `restoreDeleted` / `purgeDeleted` manage the Deleted area, and
 * permanent removal is confirmed in the main process too.
 */
export interface LibraryApi {
  list: (query: string) => Promise<LibraryNote[]>
  create: () => Promise<NoteMeta>
  open: (id: string) => Promise<NoteMeta | null>
  close: (id: string) => Promise<boolean>
  remove: (id: string) => Promise<DeleteNoteResult>
  /** Every note held in the Deleted area, newest deletion first. */
  listDeleted: () => Promise<DeletedNote[]>
  /** Restore a deleted note into the active library. */
  restoreDeleted: (id: string) => Promise<RestoreNoteResult>
  /** Permanently remove a note from the Deleted area (confirmed in the main process). */
  purgeDeleted: (id: string) => Promise<PurgeNoteResult>
  /** Subscribe to library changes; the returned function unsubscribes. */
  onChanged: (listener: () => void) => () => void
}

/**
 * Shape of the `startupApi` bridge, used by the dashboard (Phase 9B3).
 *
 * It carries the one application-wide setting - whether Windows launches the application when
 * the user signs in - as a plain description of the Windows login item. No executable path,
 * argument or registry detail crosses back, and no note id is involved.
 */
export interface StartupApi {
  /** The effective Windows login-item state: whether the app will start at sign-in. */
  getState: () => Promise<StartupSettingState>
  /** Ask Windows to change the login item; resolves to the state Windows confirms afterwards. */
  setEnabled: (enabled: boolean) => Promise<StartupSettingChange>
}

declare global {
  interface Window {
    noteApi: NoteApi
    devApi: DevApi
    libraryApi: LibraryApi
    startupApi: StartupApi
  }
}
