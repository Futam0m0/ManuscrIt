/**
 * The note library: the shape the dashboard draws, and the two derived values it needs.
 *
 * This module is **import-free at runtime** (only types are imported, and types are erased),
 * so Node's test runner can load it directly with TypeScript type stripping - the same rule
 * `noteFile.ts`, `richText.ts`, `resize.ts` and `illuminatedInitials.ts` follow. Nothing here
 * touches Electron, the filesystem or React, which also means the search and the preview are
 * covered by plain unit tests rather than only by the Windows harness.
 *
 * Two derived values exist, and only two:
 *
 *  - {@link noteExcerpt} - roughly a sentence and a half of the note, for a preview card.
 *  - {@link matchesQuery} - whether a query appears in the note, for the search box.
 *
 * Both read a note; neither writes one. A `LibraryNote` is a *view* of a note held by the
 * repository, computed on demand, and it is never stored. That is what keeps the dashboard
 * from needing a second registry, an index or a cache - the repository stays the single
 * source of truth, and the note's JSON is untouched.
 */

import type { NoteMeta } from './noteFile'

/** How much of a note a preview card shows. Roughly one line's worth of prose. */
export const EXCERPT_LENGTH = 160

/**
 * What a preview of a note with no words says.
 *
 * It is a phrase rather than an empty string on purpose: a card with a blank body reads as
 * a broken card, while "Empty parchment" reads as a note the user has not written in yet.
 * The dashboard italicises it, so the wording belongs here (shared, and testable) and the
 * styling belongs to the renderer.
 */
export const EMPTY_EXCERPT = 'Empty parchment'

/**
 * One note as the dashboard sees it.
 *
 * `meta` is the existing phase-3 summary - note id, title, position, size, timestamps and
 * whether the note currently has a desktop window - so the dashboard depends on no new note
 * field and no schema change. `excerpt` is derived, never stored.
 */
export interface LibraryNote {
  meta: NoteMeta
  excerpt: string
}

/**
 * A note's summary plus its whole plain text.
 *
 * The repository holds the full document of every note, so the main process can hand both
 * over without reading anything from disk. The text is kept separate from the excerpt because
 * search must look at the *whole* note: matching only the excerpt would report a false "not
 * found" for a phrase that really is there, just past the 160th character.
 */
export interface NoteText {
  meta: NoteMeta
  text: string
}

/**
 * A short, single-line preview of `text`.
 *
 * Runs of whitespace are collapsed and the result is trimmed, so a note whose first line is
 * blank starts its preview with real words instead of with the blank line. Text longer than
 * `limit` is cut at the last word boundary that is comfortably past half the budget, and an
 * ellipsis marks the cut; a single very long word with no boundary is cut mid-word rather
 * than being allowed to grow. The result is therefore never longer than `limit` characters
 * plus the ellipsis.
 *
 * Anything with no words at all - an empty document, a whitespace-only one, `null`, or a
 * value that is not a string - becomes {@link EMPTY_EXCERPT} rather than an empty card.
 */
export function noteExcerpt(text: string | null | undefined, limit = EXCERPT_LENGTH): string {
  const collapsed = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : ''
  if (collapsed.length === 0) return EMPTY_EXCERPT
  if (collapsed.length <= limit) return collapsed

  const clipped = collapsed.slice(0, limit)
  const lastSpace = clipped.lastIndexOf(' ')
  // Only break on a space that leaves a useful amount of text; otherwise the first word is
  // longer than the whole budget and cutting mid-word is the only honest option.
  const body = lastSpace > limit / 2 ? clipped.slice(0, lastSpace) : clipped
  return `${body.trimEnd()}\u2026`
}

/** Build the dashboard's view of one note. */
export function toLibraryNote(note: NoteText): LibraryNote {
  return { meta: note.meta, excerpt: noteExcerpt(note.text) }
}

/**
 * Newest first, as the dashboard shows the library.
 *
 * Ties on `updatedAt` are broken by note id so the order is total: two notes saved in the
 * same millisecond would otherwise be free to swap places between refreshes. The input is
 * not reordered in place - the caller's array is left alone.
 */
export function sortLibraryNotes(notes: readonly LibraryNote[]): LibraryNote[] {
  return [...notes].sort((a, b) => {
    if (a.meta.updatedAt !== b.meta.updatedAt) {
      return a.meta.updatedAt < b.meta.updatedAt ? 1 : -1
    }
    if (a.meta.id === b.meta.id) return 0
    return a.meta.id < b.meta.id ? -1 : 1
  })
}

/** Every note, previewed and sorted. The unfiltered dashboard list. */
export function listLibraryNotes(notes: readonly NoteText[]): LibraryNote[] {
  return sortLibraryNotes(notes.map(toLibraryNote))
}

/** The query with its surrounding whitespace removed, and folded for a case-insensitive look. */
function fold(query: string): string {
  return typeof query === 'string' ? query.trim().toLowerCase() : ''
}

/**
 * Whether `query` appears in the note's title or anywhere in its text.
 *
 * A plain case-insensitive substring test, deliberately: it needs no index, it behaves the
 * same for one note and for a thousand, and it cannot surprise the user by being clever. An
 * empty query matches every note, so clearing the search box restores the whole library.
 */
export function matchesQuery(note: NoteText, query: string): boolean {
  const needle = fold(query)
  if (needle.length === 0) return true
  return note.meta.title.toLowerCase().includes(needle) || note.text.toLowerCase().includes(needle)
}

/**
 * The notes matching `query`, previewed and sorted.
 *
 * Filtering first and previewing afterwards means a note that does not match is never even
 * excerpted, and a note that does match is still previewed from its own text, so the card
 * cannot show a snippet that is not in the note.
 */
export function searchLibraryNotes(notes: readonly NoteText[], query: string): LibraryNote[] {
  return listLibraryNotes(notes.filter((note) => matchesQuery(note, query)))
}
