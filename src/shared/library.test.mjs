/**
 * Unit tests for the note-library model in `library.ts`.
 *
 * Run with `npm test` (Node's built-in test runner, TypeScript type stripping).
 * `library.ts` is import-free at runtime, so Node can load it directly.
 *
 * These cover the three things the dashboard's list is built from:
 *  - the preview excerpt, including the cases where there is nothing to preview,
 *  - the search, including the one that matters most: a phrase that really is in a note but
 *    sits past the end of the excerpt must still be found,
 *  - the ordering, which must be total (newest first, ties broken) and must not reorder the
 *    caller's array.
 *
 * The empty-document cases are checked against real documents built by `noteFile.ts`, so the
 * excerpt is verified against the same documents the editor stores rather than against a
 * convenient string.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  EMPTY_EXCERPT,
  EXCERPT_LENGTH,
  listLibraryNotes,
  matchesQuery,
  noteExcerpt,
  searchLibraryNotes,
  sortLibraryNotes,
  toLibraryNote
} from './library.ts'
import { createEmptyDoc, docFromText, textFromDoc } from './noteFile.ts'

/* ------------------------------------------------------------------------ fixture */

/** A note summary with only the fields a test cares about overridden. */
function meta(overrides = {}) {
  return {
    id: 'note-0001',
    title: 'Untitled note',
    x: 100,
    y: 100,
    width: 320,
    height: 240,
    displayOnStartup: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    open: false,
    ...overrides
  }
}

/** One note as the main process would hand it over: its summary and its whole text. */
function note(text, overrides = {}) {
  return { meta: meta(overrides), text }
}

/* ----------------------------------------------------------------------- constants */

test('the preview budget and the empty wording are the ones the dashboard documents', () => {
  assert.equal(EXCERPT_LENGTH, 160)
  assert.equal(EMPTY_EXCERPT, 'Empty parchment')
})

/* ------------------------------------------------------------------------- excerpts */

test('a short note is previewed in full, on a single line', () => {
  assert.equal(noteExcerpt('Hear ye, hear ye.'), 'Hear ye, hear ye.')
})

test('a preview is collapsed onto one line and trimmed', () => {
  assert.equal(noteExcerpt('  Hear ye,\n\n   hear ye.\t '), 'Hear ye, hear ye.')
  assert.equal(noteExcerpt('one\ntwo\nthree'), 'one two three')
})

test('a long note is cut at a word boundary, with an ellipsis, within the budget', () => {
  const text = 'alpha '.repeat(40)
  const excerpt = noteExcerpt(text)

  // 155 characters of whole words, plus the ellipsis - never a half-written word.
  assert.equal(excerpt, `${'alpha '.repeat(25)}alpha\u2026`)
  assert.equal(excerpt.length, 156)
  assert.ok(excerpt.endsWith('alpha\u2026'), 'the cut falls between two words')
  assert.ok(excerpt.length <= EXCERPT_LENGTH + 1, 'the ellipsis is the only character over budget')
})

test('a word longer than the whole budget is cut mid-word rather than allowed to grow', () => {
  const excerpt = noteExcerpt('x'.repeat(400))

  assert.equal(excerpt, `${'x'.repeat(EXCERPT_LENGTH)}\u2026`)
  assert.equal(excerpt.length, EXCERPT_LENGTH + 1)
})

test('the budget is a parameter, so a narrower card can ask for less', () => {
  assert.equal(noteExcerpt('the quick brown fox jumps', 9), 'the quick\u2026')
  assert.equal(noteExcerpt('the quick brown', 40), 'the quick brown')
})

/* ------------------------------------------------------------ excerpts: nothing to show */

test('a note with no words is previewed as empty parchment, never as a blank card', () => {
  assert.equal(noteExcerpt(''), EMPTY_EXCERPT)
  assert.equal(noteExcerpt('   \n\t '), EMPTY_EXCERPT)
  assert.equal(noteExcerpt(null), EMPTY_EXCERPT)
  assert.equal(noteExcerpt(undefined), EMPTY_EXCERPT)
  // A value that is not text at all - a document handed over by mistake, say.
  assert.equal(noteExcerpt({ type: 'doc' }), EMPTY_EXCERPT)
})

test('an empty document previews as empty parchment, through the real document helpers', () => {
  assert.equal(textFromDoc(createEmptyDoc()), '')
  assert.equal(noteExcerpt(textFromDoc(createEmptyDoc())), EMPTY_EXCERPT)

  // A note whose only content is blank lines is empty in the same way.
  assert.equal(noteExcerpt(textFromDoc(docFromText('   \n\n  '))), EMPTY_EXCERPT)

  // A document that is missing altogether is empty rather than fatal.
  assert.equal(noteExcerpt(textFromDoc(null)), EMPTY_EXCERPT)
  assert.equal(noteExcerpt(textFromDoc(undefined)), EMPTY_EXCERPT)
})

test('a document with words previews as one line, blank lines and all', () => {
  const doc = docFromText('Hear ye, hear ye.\n\nThis parchment is written upon.')
  assert.equal(
    noteExcerpt(textFromDoc(doc)),
    'Hear ye, hear ye. This parchment is written upon.'
  )
})

/* -------------------------------------------------------------------------- library note */

test('a library note is exactly the summary and the excerpt', () => {
  const built = toLibraryNote(note('Hear ye.', { title: 'A decree' }))

  assert.deepEqual(Object.keys(built), ['meta', 'excerpt'])
  assert.equal(built.meta.title, 'A decree')
  assert.equal(built.excerpt, 'Hear ye.')
})

test('building the view does not touch the note it was built from', () => {
  const source = note('Hear ye, hear ye.', { title: 'A decree' })
  const before = structuredClone(source)

  toLibraryNote(source)

  assert.deepEqual(source, before, 'the note and its text are read, never written')
})

/* ---------------------------------------------------------------------------- sorting */

test('the library is newest first', () => {
  const notes = [
    note('middle', { id: 'note-b', updatedAt: '2026-03-02T10:00:00.000Z' }),
    note('oldest', { id: 'note-c', updatedAt: '2026-01-01T10:00:00.000Z' }),
    note('newest', { id: 'note-a', updatedAt: '2026-12-19T10:00:00.000Z' })
  ]

  assert.deepEqual(
    listLibraryNotes(notes).map((entry) => entry.meta.id),
    ['note-a', 'note-b', 'note-c']
  )
})

test('two notes written in the same millisecond still have one fixed order', () => {
  const stamp = '2026-05-05T05:05:05.000Z'
  const sorted = sortLibraryNotes([
    { meta: meta({ id: 'note-c', updatedAt: stamp }), excerpt: 'c' },
    { meta: meta({ id: 'note-a', updatedAt: stamp }), excerpt: 'a' },
    { meta: meta({ id: 'note-b', updatedAt: stamp }), excerpt: 'b' }
  ])

  assert.deepEqual(
    sorted.map((entry) => entry.meta.id),
    ['note-a', 'note-b', 'note-c']
  )
})

test('sorting leaves the caller’s array alone', () => {
  const notes = [
    { meta: meta({ id: 'note-a', updatedAt: '2026-01-01T00:00:00.000Z' }), excerpt: 'a' },
    { meta: meta({ id: 'note-b', updatedAt: '2026-12-01T00:00:00.000Z' }), excerpt: 'b' }
  ]

  const sorted = sortLibraryNotes(notes)

  assert.deepEqual(
    notes.map((entry) => entry.meta.id),
    ['note-a', 'note-b'],
    'the input keeps its own order'
  )
  assert.notEqual(sorted, notes, 'a new array is returned')
  assert.deepEqual(
    sorted.map((entry) => entry.meta.id),
    ['note-b', 'note-a']
  )
})

/* ----------------------------------------------------------------------------- search */

test('a query matches a note’s title', () => {
  const notes = [note('Nothing to see.', { title: 'The Domesday Book' })]

  assert.ok(matchesQuery(notes[0], 'domesday'))
  assert.equal(searchLibraryNotes(notes, 'domesday').length, 1)
})

test('a query matches text that is past the end of the preview', () => {
  // The phrase sits well beyond the 160-character budget, so it cannot be found by looking
  // at the excerpt alone - which is exactly why search reads the whole note.
  const notes = [note(`${'filler '.repeat(60)}a hidden needle`, { title: 'A long note' })]
  const built = listLibraryNotes(notes)

  assert.ok(!built[0].excerpt.includes('needle'), 'the preview really does not contain it')
  assert.ok(matchesQuery(notes[0], 'a hidden needle'), 'the search still finds it')
  assert.equal(searchLibraryNotes(notes, 'a hidden needle').length, 1)
})

test('searching ignores case, in both the title and the text', () => {
  const notes = [note('Hear ye, HEAR ye.', { title: 'A Royal Decree' })]

  for (const query of ['HEAR', 'hear', 'HeAr', 'royal decree', 'ROYAL DECREE']) {
    assert.equal(searchLibraryNotes(notes, query).length, 1, `“${query}” finds the note`)
  }
})

test('searching ignores case for accented letters too', () => {
  const notes = [note('Écrit à la main.', { title: 'Étude' })]

  assert.equal(searchLibraryNotes(notes, 'étude').length, 1)
  assert.equal(searchLibraryNotes(notes, 'écrit').length, 1)
})

test('a query matches any part of a word', () => {
  const notes = [note('The parchment is written upon.')]

  assert.equal(searchLibraryNotes(notes, 'archme').length, 1)
  assert.equal(searchLibraryNotes(notes, 'written upon').length, 1)
})

test('a query that appears nowhere finds nothing', () => {
  const notes = [note('Hear ye.', { title: 'A decree' })]

  assert.ok(!matchesQuery(notes[0], 'unicorn'))
  assert.deepEqual(searchLibraryNotes(notes, 'unicorn'), [])
})

test('an empty query is the whole library, still newest first', () => {
  const notes = [
    note('older', { id: 'note-a', updatedAt: '2026-01-01T00:00:00.000Z' }),
    note('newer', { id: 'note-b', updatedAt: '2026-06-01T00:00:00.000Z' })
  ]

  for (const query of ['', '   ', '\t\n']) {
    assert.deepEqual(
      searchLibraryNotes(notes, query).map((entry) => entry.meta.id),
      ['note-b', 'note-a'],
      'clearing the search box restores the whole library'
    )
  }
})

test('a query is trimmed before it is looked for', () => {
  const notes = [note('Hear ye.', { title: 'A decree' })]

  assert.ok(matchesQuery(notes[0], '  decree  '))
  assert.equal(searchLibraryNotes(notes, '  hear ye  ').length, 1)
})

test('searching shows only the notes that matched, each previewed from its own text', () => {
  const notes = [
    note('oats, ale and a candle', { id: 'note-b', title: 'The pantry list', updatedAt: '2026-02-01T00:00:00.000Z' }),
    note('nothing of note', { id: 'note-a', title: 'Miscellany', updatedAt: '2026-03-01T00:00:00.000Z' }),
    note('more oats for the horse', { id: 'note-c', title: 'The stable list', updatedAt: '2026-01-01T00:00:00.000Z' })
  ]
  const before = structuredClone(notes)

  const found = searchLibraryNotes(notes, 'oats')

  assert.deepEqual(
    found.map((entry) => entry.meta.id),
    ['note-b', 'note-c'],
    'only the matches, newest first'
  )
  assert.deepEqual(
    found.map((entry) => entry.excerpt),
    ['oats, ale and a candle', 'more oats for the horse'],
    'each card previews the note it belongs to'
  )
  assert.deepEqual(notes, before, 'search reads the library and changes nothing')
})

test('searching an empty library is empty, not fatal', () => {
  assert.deepEqual(searchLibraryNotes([], 'anything'), [])
  assert.deepEqual(listLibraryNotes([]), [])
})
