/**
 * Unit tests for the main-process library query layer in `noteLibrary.ts`.
 *
 * Run with `npm test` (Node's built-in test runner, TypeScript type stripping).
 *
 * `noteLibrary.ts` imports nothing but the shared note model, so the listing and the search
 * can be exercised here against real documents - built by `createNoteRecord`/`docFromText`,
 * the same functions the repository stores - instead of against hand-made strings.
 *
 * What is *not* here, and why: opening, closing, deleting and the change notification all
 * need Electron (a `BrowserWindow`, the native confirmation dialog, `ipcRenderer`), so
 * `node --test` cannot load them. Those are checked end to end against the real application
 * by `scripts/verify/dashboard.mjs`, which drives the same `window.libraryApi` the dashboard
 * will use and reads the note files back from disk.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { listLibrary, noteTextFor, searchLibrary } from './noteLibrary.ts'
import { createNoteRecord, docFromText } from '../../shared/noteFile.ts'
import { EMPTY_EXCERPT, EXCERPT_LENGTH } from '../../shared/library.ts'

/* ------------------------------------------------------------------------ fixture */

/** A stored note with only the fields a test cares about overridden. */
function note(overrides = {}) {
  const id = overrides.id ?? 'note-0001'
  const at = overrides.updatedAt ?? '2026-01-01T00:00:00.000Z'
  return createNoteRecord({
    id,
    title: 'Untitled parchment',
    x: 0,
    y: 0,
    content: docFromText(''),
    now: at,
    ...overrides
  })
}

/** The summary the window manager supplies: derived from the note, plus the open flag. */
function metaFor(note, open = false) {
  return {
    id: note.id,
    title: note.title,
    x: note.x,
    y: note.y,
    width: note.width,
    height: note.height,
    displayOnStartup: note.displayOnStartup,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    open
  }
}

/** A note whose document really says `text`. */
function noteWithText(text, overrides = {}) {
  return note({ content: docFromText(text), ...overrides })
}

/** The builder the main process passes in: the note's own summary, with an `open` flag. */
const closedMeta = (note) => metaFor(note, false)

/* ------------------------------------------------------------------------ listing */

test('an empty registry lists nothing', () => {
  assert.deepEqual(listLibrary([], closedMeta), [])
})

test('listing returns every note, newest first', () => {
  const older = noteWithText('first', { id: 'note-a', updatedAt: '2026-02-01T00:00:00.000Z' })
  const newest = noteWithText('third', { id: 'note-c', updatedAt: '2026-03-01T00:00:00.000Z' })
  const middle = noteWithText('second', { id: 'note-b', updatedAt: '2026-02-15T00:00:00.000Z' })

  const listed = listLibrary([older, newest, middle], closedMeta)

  assert.deepEqual(
    listed.map((entry) => entry.meta.id),
    ['note-c', 'note-b', 'note-a']
  )
})

test('notes saved in the same millisecond are ordered by id, so the list never shuffles', () => {
  const same = '2026-02-01T00:00:00.000Z'
  const b = noteWithText('b', { id: 'note-b', updatedAt: same })
  const a = noteWithText('a', { id: 'note-a', updatedAt: same })

  assert.deepEqual(
    listLibrary([b, a], closedMeta).map((entry) => entry.meta.id),
    ['note-a', 'note-b']
  )
})

test('each listed note is a summary plus an excerpt, and never the document itself', () => {
  const stored = noteWithText('A short note about parchment.', { id: 'note-shape' })

  const [listed] = listLibrary([stored], closedMeta)

  assert.deepEqual(Object.keys(listed).sort(), ['excerpt', 'meta'])
  assert.deepEqual(Object.keys(listed.meta).sort(), [
    'createdAt',
    'displayOnStartup',
    'height',
    'id',
    'open',
    'title',
    'updatedAt',
    'width',
    'x',
    'y'
  ])
  assert.equal(listed.meta.id, 'note-shape')
  assert.equal(listed.excerpt, 'A short note about parchment.')
})

test('the summary is whatever the window manager supplied, including the open flag', () => {
  const stored = noteWithText('open or not', { id: 'note-open' })

  const [closed] = listLibrary([stored], (n) => metaFor(n, false))
  const [open] = listLibrary([stored], (n) => metaFor(n, true))

  assert.equal(closed.meta.open, false)
  assert.equal(open.meta.open, true)
})

test('a long note is previewed with an ellipsis, not in full', () => {
  const long = noteWithText('quill '.repeat(60), { id: 'note-long' })

  const [listed] = listLibrary([long], closedMeta)

  assert.ok(listed.excerpt.length <= EXCERPT_LENGTH + 1, `excerpt length ${listed.excerpt.length}`)
  assert.ok(listed.excerpt.endsWith('\u2026'), listed.excerpt)
})

test('a note with no words previews as empty parchment but is still listed', () => {
  const blank = note({ id: 'note-blank', content: docFromText('   \n  ') })

  const listed = listLibrary([blank], closedMeta)

  assert.equal(listed.length, 1)
  assert.equal(listed[0].excerpt, EMPTY_EXCERPT)
})

test('the caller’s array and notes are left alone', () => {
  const notes = [
    noteWithText('one', { id: 'note-1', updatedAt: '2026-01-01T00:00:00.000Z' }),
    noteWithText('two', { id: 'note-2', updatedAt: '2026-02-01T00:00:00.000Z' })
  ]
  const before = notes.map((entry) => entry.id)

  listLibrary(notes, closedMeta)

  assert.deepEqual(
    notes.map((entry) => entry.id),
    before
  )
})

/* ------------------------------------------------------------------------- search */

test('searching by title finds the note', () => {
  const alchemy = noteWithText('body text', { id: 'note-alchemy', title: 'Alchemy notes' })
  const bestiary = noteWithText('body text', { id: 'note-bestiary', title: 'Bestiary' })

  const found = searchLibrary([alchemy, bestiary], 'alchemy', closedMeta)

  assert.deepEqual(
    found.map((entry) => entry.meta.id),
    ['note-alchemy']
  )
})

test('searching by title is case-insensitive', () => {
  const alchemy = noteWithText('body text', { id: 'note-alchemy', title: 'Alchemy Notes' })

  assert.deepEqual(
    searchLibrary([alchemy], 'ALCHEMY', closedMeta).map((entry) => entry.meta.id),
    ['note-alchemy']
  )
})

test('searching by content is case-insensitive too', () => {
  const stored = noteWithText('The Vellum was folded twice.', { id: 'note-vellum' })

  assert.deepEqual(
    searchLibrary([stored], 'vellum', closedMeta).map((entry) => entry.meta.id),
    ['note-vellum']
  )
})

test('a phrase past the end of the preview is still found', () => {
  // The preview stops at 160 characters, so this phrase exists in no excerpt at all - the
  // case that fails if search is run over the preview instead of over the whole note.
  const text = `${'filler words '.repeat(30)}a hidden zephyr of a phrase`
  const stored = noteWithText(text, { id: 'note-deep' })

  const [preview] = listLibrary([stored], closedMeta)
  assert.ok(!preview.excerpt.includes('zephyr'), 'the preview must not contain the phrase')

  const found = searchLibrary([stored], 'zephyr', closedMeta)
  assert.deepEqual(
    found.map((entry) => entry.meta.id),
    ['note-deep']
  )
})

test('search matches text in later paragraphs and in lists, not only the first paragraph', () => {
  const stored = note({
    id: 'note-lists',
    content: {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Ingredients:' }] },
        {
          type: 'bulletList',
          content: [
            { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'dragon scales' }] }] },
            { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'moon water' }] }] }
          ]
        }
      ]
    }
  })

  assert.deepEqual(
    searchLibrary([stored], 'moon water', closedMeta).map((entry) => entry.meta.id),
    ['note-lists']
  )
  assert.deepEqual(
    searchLibrary([stored], 'dragon', closedMeta).map((entry) => entry.meta.id),
    ['note-lists']
  )
})

test('an empty search returns the whole library, in the same order as listing it', () => {
  const notes = [
    noteWithText('one', { id: 'note-1', updatedAt: '2026-01-01T00:00:00.000Z' }),
    noteWithText('two', { id: 'note-2', updatedAt: '2026-02-01T00:00:00.000Z' })
  ]

  const empty = searchLibrary(notes, '', closedMeta)
  const blank = searchLibrary(notes, '   ', closedMeta)
  const listed = listLibrary(notes, closedMeta)

  assert.deepEqual(
    empty.map((entry) => entry.meta.id),
    ['note-2', 'note-1']
  )
  assert.deepEqual(blank, empty)
  assert.deepEqual(empty, listed)
})

test('a search that matches nothing returns an empty list, not the whole library', () => {
  const notes = [noteWithText('parchment', { id: 'note-1' }), noteWithText('vellum', { id: 'note-2' })]

  assert.deepEqual(searchLibrary(notes, 'inquill', closedMeta), [])
})

test('only the matching notes come back, each previewed from its own text', () => {
  const match = noteWithText('the grail is mentioned here', { id: 'note-match' })
  const miss = noteWithText('a note about something else', { id: 'note-miss' })

  const found = searchLibrary([match, miss], 'mentioned', closedMeta)

  assert.deepEqual(
    found.map((entry) => entry.meta.id),
    ['note-match']
  )
  assert.equal(found[0].excerpt, 'the grail is mentioned here')
})

/* ---------------------------------------------------------------- the transformation */

test('the search reads the note’s whole text, flattened by the same helper the renderer uses', () => {
  const stored = note({
    id: 'note-text',
    content: docFromText('first line\nsecond line')
  })

  const text = noteTextFor(stored, metaFor(stored, false))

  assert.equal(text.text, 'first line\nsecond line')
  assert.equal(text.meta.id, 'note-text')
})

test('a note that could not be read as a document still lists, with an empty preview', () => {
  const broken = { ...note({ id: 'note-broken', title: 'Broken but present' }), content: undefined }

  const [listed] = listLibrary([broken], closedMeta)

  assert.equal(listed.meta.id, 'note-broken')
  assert.equal(listed.excerpt, EMPTY_EXCERPT)
  assert.deepEqual(
    searchLibrary([broken], 'broken but present', closedMeta).map((entry) => entry.meta.id),
    ['note-broken'],
    'the title is still searchable'
  )
})
