/**
 * Shared contracts between the Electron main process and the renderer.
 *
 * Kept in one place so the main process, the preload bridge and React all agree on
 * the note data model, the resize directions and the desktop-attachment shape.
 */

import type { PersistedNote } from './noteFile'
import type { PaperMaterialId } from './paper'

/**
 * The stored note, re-exported here so the rest of the app can talk about "a note"
 * without importing the persistence module directly. From Phase 3 on, this *is* the
 * in-memory note model used by the window manager - there is no second, separate shape.
 */
export type { PersistedNote, NoteMeta } from './noteFile'

/** The eight directions a note can be resized from. */
export type ResizeDirection = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

/** Result of attaching a window to the Windows desktop layer. */
export interface DesktopAttachment {
  attached: boolean
  mode: string
  host: string | null
  hostHandle: string | null
  /** True when the note is interactive (not hidden behind the desktop icon list). */
  interactive: boolean
  error?: string
}

/** Everything the renderer needs to draw a note. */
export interface NoteState {
  note: PersistedNote
  attachment: DesktopAttachment | null
}

/**
 * A problem found while reading or writing note files.
 *
 * Serializable on purpose: these are sent to the renderer so a corrupt or unreadable note
 * can be reported to the user instead of being silently dropped.
 */
export interface NoteReport {
  code: string
  /** Absolute path of the file the problem was found in. */
  file: string
  message: string
}

/**
 * Every problem the storage layer has met so far, split by when it happened.
 *
 * Shown by the temporary development controls: a problem is reported to the user, never
 * swallowed, and never stops the remaining notes from loading.
 */
export interface NoteReports {
  loadErrors: NoteReport[]
  saveErrors: NoteReport[]
}

/** Result of a confirmed note deletion. */
export interface DeleteNoteResult {
  deleted: boolean
  /** Present when the deletion failed, or when the request was rejected. */
  error?: string
  /**
   * True when the user was asked and chose to keep the note.
   *
   * Cancelling is a decision, not a failure, so it is reported separately from `error`:
   * a caller that shows an error message must not shout at someone who simply changed
   * their mind, and the note and its file are untouched either way.
   */
  cancelled?: boolean
}

/**
 * One note held in the Deleted Notes area (Phase 10A).
 *
 * Deleting a note is recoverable: its file is moved into `Backups/Deleted/` rather than being
 * removed, so the note keeps its id and its whole JSON. This is the summary of one such file,
 * as the dashboard lists it. A file that cannot be read as a note still appears - so it can be
 * seen and removed permanently - but is reported as not restorable instead of being hidden or
 * dropping the notes around it.
 */
export interface DeletedNote {
  id: string
  /** The note's title, or its file name when the stored file could not be read. */
  title: string
  /** ISO timestamp of when the note was moved to Deleted. */
  deletedAt: string
  /** False when the stored file is not a readable note; such an item can only be removed. */
  restorable: boolean
  /** Present when the stored file could not be read as a note. */
  error?: string
}

/** Result of restoring a deleted note into the active library. */
export interface RestoreNoteResult {
  restored: boolean
  /** Present when the restore failed or was refused (for example, a duplicate id). */
  error?: string
}

/**
 * Result of permanently removing a note from the Deleted area (Phase 10A).
 *
 * Mirrors {@link DeleteNoteResult}: cancelling the native confirmation is a decision, not a
 * failure, so it is reported separately from `error`.
 */
export interface PurgeNoteResult {
  purged: boolean
  /** Present when the removal failed, or when the request was rejected. */
  error?: string
  /** True when the user was asked and chose to keep the note. */
  cancelled?: boolean
}

/**
 * Result of changing a note's paper material (Phase 7D3).
 *
 * Only the accepted *material* is ever handed back - never the note, its document or its file -
 * so the renderer is told which material the note now uses and nothing more. The material type
 * itself lives in `paper.ts`; it is reused here rather than restated. The note's legacy edge and
 * detail fields are left exactly as they were and are not reported (they are no longer written).
 */
export interface SetPaperResult {
  ok: boolean
  /** The material the note now uses, once the update has been accepted. */
  paper?: PaperMaterialId
  /** Present when the update failed, or when the request was rejected. */
  error?: string
}

/**
 * Where notes are stored on this machine.
 *
 * Sent to the renderer so the temporary development controls can show the real folder
 * (normalised for display) - the renderer can display these paths but can never *choose*
 * one: every file operation resolves its path inside the main process.
 */
export interface NotePaths {
  root: string
  notes: string
  settings: string
  backups: string
  /** `Backups/Deleted/` - notes the user deleted, awaiting restore or permanent removal. */
  deleted: string
  /** `Backups/Versions/` - one sub-folder per note id, holding its previous versions. */
  versions: string
  preferences: string
}

/** Size / position limits, shared so the UI and the main process agree. */
export const NOTE_LIMITS = {
  minWidth: 180,
  minHeight: 140,
  maxWidth: 900,
  maxHeight: 700
} as const

/** Default size for a freshly created note (CSS pixels). */
export const DEFAULT_NOTE_SIZE = { width: 320, height: 240 } as const

/** How far each new note is offset from the previous one, to avoid overlap. */
export const NOTE_CASCADE_STEP = { x: 36, y: 30 } as const

export const RESIZE_DIRECTIONS: readonly ResizeDirection[] = [
  'n',
  's',
  'e',
  'w',
  'ne',
  'nw',
  'se',
  'sw'
]
