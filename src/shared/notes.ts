/**
 * Shared contracts between the Electron main process and the renderer.
 *
 * Kept in one place so the main process, the preload bridge and React all agree on
 * the note data model, the resize directions and the desktop-attachment shape.
 */

/** In-memory note record. Persistence is intentionally out of scope for Phase 2. */
export interface NoteData {
  id: string
  title: string
  content: string
  /** Left edge, CSS pixels (device-independent), screen space. */
  x: number
  /** Top edge, CSS pixels (device-independent), screen space. */
  y: number
  /** Width in CSS pixels. */
  width: number
  /** Height in CSS pixels. */
  height: number
}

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
  note: NoteData
  attachment: DesktopAttachment | null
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
