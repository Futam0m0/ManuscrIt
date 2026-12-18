/**
 * The persisted note format, shared by the main process and the renderer.
 *
 * Notes are stored as one JSON file per note. The shape is versioned (`schemaVersion`)
 * so later phases can migrate older files, and the body is a TipTap-compatible document
 * so the future rich-text editor can read today's files without a format change.
 *
 * This module deliberately has **no imports at all**: it can be used from the renderer,
 * from the main process and from plain Node tests without any resolution setup.
 */

/** Version of the note document written to disk. Bump this whenever the shape changes. */
export const NOTE_SCHEMA_VERSION = 1

/** A TipTap mark (bold, italic, a link, ...). Reserved for the future editor. */
export interface TipTapMark {
  type: string
  attrs?: Record<string, unknown>
}

/** A single TipTap document node. */
export interface TipTapNode {
  type: string
  attrs?: Record<string, unknown>
  content?: TipTapNode[]
  marks?: TipTapMark[]
  /** Present on leaf nodes such as `text`. */
  text?: string
}

/** The document root. */
export interface TipTapDoc extends TipTapNode {
  type: 'doc'
}

/**
 * Reserved customization fields.
 *
 * They are persisted so that files written today stay readable once the paper / ink /
 * font pickers exist, but Phase 3 has no UI for them and never writes them.
 */
export interface NoteStyle {
  paperMaterial?: string
  paperEdge?: string
  fontFamily?: string
  inkColour?: string
  illuminatedInitials?: boolean
  pinned?: boolean
}

/** A note exactly as it is stored in `Notes/<uuid>.note.json`. */
export interface PersistedNote {
  /** Stable unique id (a UUID). Also the file name, so a rename can never re-identify it. */
  id: string
  /** Version of this document shape; see {@link NOTE_SCHEMA_VERSION}. */
  schemaVersion: number
  title: string
  /** TipTap-compatible document. An empty note is a valid, empty document. */
  content: TipTapDoc
  /** Left edge, CSS pixels, screen space. */
  x: number
  /** Top edge, CSS pixels, screen space. */
  y: number
  /** Width in CSS pixels. */
  width: number
  /** Height in CSS pixels. */
  height: number
  /** Whether a later phase should show this note on the desktop when the app starts. */
  displayOnStartup: boolean
  /** ISO-8601 timestamp. */
  createdAt: string
  /** ISO-8601 timestamp, refreshed by every change. */
  updatedAt: string
  /** Reserved; see {@link NoteStyle}. */
  style?: NoteStyle
}

/** Lightweight note summary used by the temporary development controls. */
export interface NoteMeta {
  id: string
  title: string
  x: number
  y: number
  width: number
  height: number
  displayOnStartup: boolean
  createdAt: string
  updatedAt: string
  /** True while this note has a desktop window open. */
  open: boolean
}

/** A valid, empty TipTap document. */
export function createEmptyDoc(): TipTapDoc {
  return { type: 'doc', content: [{ type: 'paragraph' }] }
}

/** Build a document from plain text: one paragraph per line. */
export function docFromText(text: string): TipTapDoc {
  const lines = text.split(/\r?\n/)
  return {
    type: 'doc',
    content: lines.map((line) =>
      line.length > 0
        ? { type: 'paragraph', content: [{ type: 'text', text: line }] }
        : { type: 'paragraph' }
    )
  }
}

/** Flatten a document back to plain text. The exact reverse of {@link docFromText}. */
export function textFromDoc(doc: TipTapDoc | null | undefined): string {
  if (!doc || !Array.isArray(doc.content)) return ''
  return doc.content.map(nodeText).join('\n')
}

function nodeText(node: TipTapNode): string {
  if (typeof node.text === 'string') return node.text
  if (!Array.isArray(node.content)) return ''
  return node.content.map(nodeText).join('')
}

/** Everything a caller may supply when a note is first created. */
export interface NewNoteRecord {
  /** Stable unique id. Also the file name, so it is supplied by the caller. */
  id: string
  title?: string
  content?: TipTapDoc
  x?: number
  y?: number
  width?: number
  height?: number
  displayOnStartup?: boolean
  style?: NoteStyle
  /** Timestamp to use for both `createdAt` and `updatedAt`. Defaults to now. */
  now?: string
}

/** Fallbacks mirror `DEFAULT_NOTE_SIZE` in `notes.ts`. */
const FALLBACK_WIDTH = 320
const FALLBACK_HEIGHT = 240

/**
 * Build a complete, valid stored note.
 *
 * New notes default to `displayOnStartup: true` and to a valid *empty* document, so a
 * note created today is already exactly the shape the future rich-text editor expects.
 */
export function createNoteRecord(init: NewNoteRecord): PersistedNote {
  const timestamp = init.now ?? new Date().toISOString()
  const note: PersistedNote = {
    id: init.id,
    schemaVersion: NOTE_SCHEMA_VERSION,
    title: init.title ?? 'Untitled parchment',
    content: init.content ?? createEmptyDoc(),
    x: init.x ?? 0,
    y: init.y ?? 0,
    width: init.width ?? FALLBACK_WIDTH,
    height: init.height ?? FALLBACK_HEIGHT,
    displayOnStartup: init.displayOnStartup ?? true,
    createdAt: timestamp,
    updatedAt: timestamp
  }
  if (init.style) note.style = init.style
  return note
}

/**
 * The mutable part of a note. Identity (`id`), the document version (`schemaVersion`) and
 * the creation time can never be changed by an update.
 */
export type NotePatch = Partial<Omit<PersistedNote, 'id' | 'schemaVersion' | 'createdAt'>>

/**
 * Apply a change to a note and stamp it with a fresh `updatedAt`.
 *
 * Returns a new object rather than mutating, so a stale copy can never be edited by
 * accident while a write is in flight.
 */
export function applyNotePatch(
  note: PersistedNote,
  patch: NotePatch,
  now: string = new Date().toISOString()
): PersistedNote {
  return {
    ...note,
    ...patch,
    id: note.id,
    schemaVersion: note.schemaVersion,
    createdAt: note.createdAt,
    updatedAt: now
  }
}
