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

/** Which letters are decorated: none, the note's first, or the first of every paragraph. */
export type InitialsMode = 'off' | 'note' | 'paragraph'

/** A manuscript colour treatment for the decorative initial. */
export type InitialsTreatment = 'red-gold' | 'blue-gold' | 'green-gold' | 'gold'

/** A size preset for the decorative initial. */
export type InitialsSize = 'small' | 'medium' | 'large'

/** A bundled decorative face for the initial; the id is also a `NOTE_FONTS` id. */
export type InitialsFace = 'medievalsharp' | 'im-fell-english' | 'cormorant-garamond'

/**
 * The illuminated-initial settings of one note.
 *
 * Stored on the note, never in the document: the decorative letter is a *rendering* of a
 * character the user typed, so no part of this shape ever rewrites the text.
 */
export interface IlluminatedInitialsStyle {
  mode: InitialsMode
  treatment: InitialsTreatment
  size: InitialsSize
  face: InitialsFace
}

/**
 * Reserved customization fields.
 *
 * They are persisted so that files written today stay readable once the paper / ink /
 * font pickers exist.
 *
 * `illuminatedInitials` was reserved as a boolean in Phase 3 and Phase 4 (nothing ever
 * wrote it). It now holds the full settings object, and the boolean is still accepted so
 * that a file written in the meantime keeps its meaning: `false` says "no initial".
 */
export interface NoteStyle {
  paperMaterial?: string
  paperEdge?: string
  fontFamily?: string
  inkColour?: string
  illuminatedInitials?: IlluminatedInitialsStyle | boolean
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

/**
 * Node types the rich-text editor can produce, and therefore the only ones written to disk.
 *
 * A document written by any other tool may contain something else; such a node is turned
 * into a paragraph that still carries its words (see {@link normalizeDoc}), so a note never
 * loses text just because its structure is unfamiliar.
 */
const SUPPORTED_NODE_TYPES = new Set([
  'paragraph',
  'text',
  'hardBreak',
  'bulletList',
  'orderedList',
  'listItem'
])

/** Marks the editor exposes a control for. Any other mark is dropped; its text is kept. */
const SUPPORTED_MARK_TYPES = new Set(['bold', 'italic', 'strike', 'underline', 'textStyle'])

/** Guards against a pathologically deep payload. Deeper nodes are flattened instead. */
const MAX_DOC_DEPTH = 20

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Read the words out of an untrusted node, without trusting its shape at all. */
function flattenText(value: unknown): string {
  if (!isRecord(value)) return ''
  const text = value['text']
  if (typeof text === 'string') return text
  const content = value['content']
  if (!Array.isArray(content)) return ''
  return content.map(flattenText).join('')
}

function paragraphWithText(text: string): TipTapNode {
  return { type: 'paragraph', content: [{ type: 'text', text }] }
}

/** Keep only attribute values that can be stored as JSON scalars. */
function normalizeAttrs(value: unknown): Record<string, unknown> | undefined {
  if (!isRecord(value)) return undefined
  const attrs: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value)) {
    const scalar =
      entry === null ||
      typeof entry === 'string' ||
      typeof entry === 'number' ||
      typeof entry === 'boolean'
    if (scalar) attrs[key] = entry
  }
  return Object.keys(attrs).length > 0 ? attrs : undefined
}

function normalizeMarks(value: unknown): TipTapMark[] | undefined {
  if (!Array.isArray(value)) return undefined
  const marks: TipTapMark[] = []
  for (const entry of value) {
    if (!isRecord(entry)) continue
    const { type } = entry
    if (typeof type !== 'string' || !SUPPORTED_MARK_TYPES.has(type)) continue
    const mark: TipTapMark = { type }
    const attrs = normalizeAttrs(entry['attrs'])
    if (attrs) mark.attrs = attrs
    marks.push(mark)
  }
  return marks.length > 0 ? marks : undefined
}

function normalizeNode(value: unknown, depth: number): TipTapNode | null {
  if (!isRecord(value)) return null

  const { type } = value
  const text = typeof value['text'] === 'string' ? value['text'] : null

  // An unfamiliar node type, or one nested too deeply, keeps its words but loses its
  // structure: nothing the user typed is thrown away.
  if (depth > MAX_DOC_DEPTH || typeof type !== 'string' || !SUPPORTED_NODE_TYPES.has(type)) {
    const flattened = text ?? flattenText(value)
    return flattened.length > 0 ? paragraphWithText(flattened) : { type: 'paragraph' }
  }

  // A text node is a leaf: it carries characters and, when the writer formatted them, the
  // marks that say so. An empty one carries nothing at all, and TipTap never writes one.
  if (type === 'text') {
    if (text === null || text.length === 0) return null
    const marks = normalizeMarks(value['marks'])
    return marks ? { type, text, marks } : { type, text }
  }

  const node: TipTapNode = { type }
  const attrs = normalizeAttrs(value['attrs'])
  if (attrs) node.attrs = attrs
  const marks = normalizeMarks(value['marks'])
  if (marks) node.marks = marks
  const content = normalizeChildren(value['content'], depth + 1)
  if (content.length > 0) node.content = content
  return node
}

function normalizeChildren(value: unknown, depth: number): TipTapNode[] {
  if (!Array.isArray(value)) return []
  const nodes: TipTapNode[] = []
  for (const child of value) {
    const node = normalizeNode(child, depth)
    if (node) nodes.push(node)
  }
  return nodes
}

/**
 * Coerce an untrusted value into a document this editor can open, or `null` when it is not
 * a document at all.
 *
 * Returns `null` only for input that carries no meaning (not an object, or not `type: 'doc'`);
 * everything else is preserved. Text is never dropped - a node whose type or depth cannot be
 * reproduced becomes a paragraph holding the same words, and a mark that cannot be
 * reproduced is dropped while the text it was attached to is kept.
 *
 * Notes written by Phase 3 contain nothing but `doc` / `paragraph` / `text`, so they pass
 * through unchanged: this is the migration path, and it needs no version bump because the
 * body was already a TipTap document.
 */
export function normalizeDoc(value: unknown): TipTapDoc | null {
  if (!isRecord(value) || value['type'] !== 'doc') return null
  const content = normalizeChildren(value['content'], 1)
  // An empty document is valid: TipTap needs one paragraph to put the caret in.
  return { type: 'doc', content: content.length > 0 ? content : [{ type: 'paragraph' }] }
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
