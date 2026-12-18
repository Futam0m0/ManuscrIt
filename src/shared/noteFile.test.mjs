/**
 * Unit tests for the persisted note model in `noteFile.ts`.
 *
 * Run with `npm test` (Node's built-in test runner, TypeScript type stripping).
 * `noteFile.ts` deliberately has no imports, so Node can load it directly.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  NOTE_SCHEMA_VERSION,
  applyNotePatch,
  createEmptyDoc,
  createNoteRecord,
  docFromText,
  textFromDoc
} from './noteFile.ts'

test('an empty document is a valid TipTap document', () => {
  assert.deepEqual(createEmptyDoc(), { type: 'doc', content: [{ type: 'paragraph' }] })
})

test('text round-trips through a document, including empty lines', () => {
  const text = 'Hear ye.\n\nSecond stanza.'
  const doc = docFromText(text)
  assert.equal(doc.type, 'doc')
  assert.equal(doc.content.length, 3)
  assert.deepEqual(doc.content[1], { type: 'paragraph' })
  assert.equal(textFromDoc(doc), text)
})

test('textFromDoc tolerates a missing document', () => {
  assert.equal(textFromDoc(null), '')
  assert.equal(textFromDoc(undefined), '')
})

test('a new note gets the documented defaults', () => {
  const note = createNoteRecord({ id: 'note-abc', now: '2026-01-01T00:00:00.000Z' })
  assert.equal(note.id, 'note-abc')
  assert.equal(note.schemaVersion, NOTE_SCHEMA_VERSION)
  assert.equal(note.displayOnStartup, true)
  assert.equal(note.createdAt, '2026-01-01T00:00:00.000Z')
  assert.equal(note.updatedAt, note.createdAt)
  assert.deepEqual(note.content, createEmptyDoc())
  assert.equal(note.style, undefined)
})

test('a new note keeps the values it was given', () => {
  const content = docFromText('hello')
  const note = createNoteRecord({
    id: 'note-1',
    title: 'University',
    content,
    x: 40,
    y: 60,
    width: 500,
    height: 300,
    displayOnStartup: false,
    style: { paperMaterial: 'parchment' },
    now: '2026-02-02T10:00:00.000Z'
  })
  assert.equal(note.title, 'University')
  assert.equal(note.x, 40)
  assert.equal(note.y, 60)
  assert.equal(note.width, 500)
  assert.equal(note.height, 300)
  assert.equal(note.displayOnStartup, false)
  assert.deepEqual(note.content, content)
  assert.deepEqual(note.style, { paperMaterial: 'parchment' })
})

test('a patch cannot change identity, schema version or creation time', () => {
  const note = createNoteRecord({ id: 'note-1', now: '2026-01-01T00:00:00.000Z' })
  const next = applyNotePatch(
    note,
    {
      title: 'Shopping',
      x: 11,
      y: 22,
      width: 400,
      // These are not part of `NotePatch`, but a hostile caller could still send them.
      id: 'other',
      schemaVersion: 99,
      createdAt: '1999-01-01T00:00:00.000Z'
    },
    '2026-03-03T12:00:00.000Z'
  )

  assert.equal(next.id, 'note-1')
  assert.equal(next.schemaVersion, NOTE_SCHEMA_VERSION)
  assert.equal(next.createdAt, '2026-01-01T00:00:00.000Z')
  assert.equal(next.updatedAt, '2026-03-03T12:00:00.000Z')
  assert.equal(next.title, 'Shopping')
  assert.equal(next.width, 400)
})

test('an empty patch only refreshes updatedAt (a "touch")', () => {
  const note = createNoteRecord({ id: 'note-1', now: '2026-01-01T00:00:00.000Z' })
  const next = applyNotePatch(note, {}, '2026-01-01T00:00:05.000Z')
  assert.equal(next.updatedAt, '2026-01-01T00:00:05.000Z')
  assert.equal(next.createdAt, note.createdAt)
  assert.deepEqual(next.content, note.content)
})

test('applying a patch never mutates the original note', () => {
  const note = createNoteRecord({ id: 'note-1', title: 'First', now: '2026-01-01T00:00:00.000Z' })
  const next = applyNotePatch(note, { title: 'Second' }, '2026-01-01T00:00:01.000Z')
  assert.equal(note.title, 'First')
  assert.equal(next.title, 'Second')
})
