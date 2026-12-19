/**
 * The library query layer: how a stored note becomes the dashboard's view of it.
 *
 * The repository holds every note *with its whole document*, so listing and searching need
 * no disk access, no index and no second registry - this module only transforms what the
 * repository already has. It is deliberately **Electron-free** so `node --test` can load it
 * directly with TypeScript type stripping, which is what lets the listing and the search be
 * covered by unit tests instead of only by the Windows harness.
 *
 * Two sources of truth are reused rather than reproduced:
 *
 *  - {@link textFromDoc} - the note's plain text, the same flattening the renderer uses, so
 *    what search reads is exactly what the note says.
 *  - `listLibraryNotes` / `searchLibraryNotes` - the Phase 6B1 model, so a note is previewed
 *    and ordered identically whether it came from here or from the renderer.
 *
 * The note summary (`NoteMeta`, including the `open` flag) is *not* built here: the window
 * manager owns the open windows and therefore the only honest answer to "is this note open?",
 * so it supplies it through {@link MetaBuilder}. That keeps this module free of Electron while
 * still leaving one single definition of the summary shape.
 *
 * The relative imports below carry an explicit `.ts` extension for the same reason the
 * editor modules do: Node's test runner resolves ES module specifiers literally and never
 * guesses an extension. The renderer's modules already follow this convention.
 */

import { textFromDoc, type NoteMeta, type PersistedNote } from '../../shared/noteFile.ts'
import {
  listLibraryNotes,
  searchLibraryNotes,
  type LibraryNote,
  type NoteText
} from '../../shared/library.ts'

/** Builds a note's summary. Supplied by the window manager, which knows the open windows. */
export type MetaBuilder = (note: PersistedNote) => NoteMeta

/**
 * One note as the search sees it: its summary plus its whole text.
 *
 * The text is the whole note, deliberately, not the excerpt: search must not report a false
 * "not found" for a phrase that really is in the note but sits past the preview's 160th
 * character.
 */
export function noteTextFor(note: PersistedNote, meta: NoteMeta): NoteText {
  return { meta, text: textFromDoc(note.content) }
}

/** Every note, previewed and sorted newest first. The unfiltered dashboard list. */
export function listLibrary(notes: readonly PersistedNote[], metaFor: MetaBuilder): LibraryNote[] {
  return listLibraryNotes(notes.map((note) => noteTextFor(note, metaFor(note))))
}

/** The notes whose title or full text contains `query`, previewed and sorted. */
export function searchLibrary(
  notes: readonly PersistedNote[],
  query: string,
  metaFor: MetaBuilder
): LibraryNote[] {
  return searchLibraryNotes(
    notes.map((note) => noteTextFor(note, metaFor(note))),
    query
  )
}
