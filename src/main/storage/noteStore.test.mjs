/**
 * Tests for the local JSON storage layer in `noteStore.ts`.
 *
 * Run with `npm test`. Every test works in a fresh temporary directory, so nothing is
 * written near the user's real notes.
 *
 * `noteStore.ts` imports only `node:*` built-ins at runtime (its relative imports are
 * type-only), so Node can load it directly with its TypeScript type stripping.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  APP_FOLDER_NAME,
  NOTE_FILE_SUFFIX,
  createNoteStore,
  isSafeNoteId,
  parseStoredNote,
  writeFileAtomic
} from './noteStore.ts'
import { createNoteRecord, docFromText } from '../../shared/noteFile.ts'
import { createWriteQueue } from './writeQueue.ts'

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** A throwaway directory, removed when the test finishes. */
async function scratch(t) {
  const dir = await mkdtemp(join(tmpdir(), 'msn-store-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

function noteFile(store, id) {
  return join(store.paths.notes, `${id}${NOTE_FILE_SUFFIX}`)
}

/** The file name of a note's copy inside `Backups/Deleted/`. */
function deletedFile(store, id) {
  return join(store.paths.deleted, `${id}${NOTE_FILE_SUFFIX}`)
}

/** The version-history file names kept for a note, sorted (empty when it has none yet). */
function versionFiles(store, id) {
  return readdir(join(store.paths.versions, id))
    .then((names) => names.sort())
    .catch(() => [])
}

// --- layout -----------------------------------------------------------------

test('the folder structure is created under the given base directory', async (t) => {
  const base = await scratch(t)
  const store = createNoteStore(base)
  await store.ensureLayout()

  const root = join(base, APP_FOLDER_NAME)
  assert.equal(store.paths.root, root)
  assert.equal(store.paths.notes, join(root, 'Notes'))
  assert.equal(store.paths.settings, join(root, 'Settings'))
  assert.equal(store.paths.backups, join(root, 'Backups'))
  assert.equal(store.paths.deleted, join(root, 'Backups', 'Deleted'))
  assert.equal(store.paths.versions, join(root, 'Backups', 'Versions'))
  assert.equal(store.paths.preferences, join(root, 'Settings', 'preferences.json'))

  assert.deepEqual((await readdir(root)).sort(), ['Backups', 'Notes', 'Settings'])
  assert.deepEqual((await readdir(store.paths.backups)).sort(), ['Deleted', 'Versions'])
  assert.ok((await readFile(store.paths.preferences, 'utf8')).length > 0)
})

test('ensureLayout keeps an existing preferences file', async (t) => {
  const base = await scratch(t)
  const store = createNoteStore(base)
  await store.ensureLayout()

  await writeFile(store.paths.preferences, '{"theme":"dark"}\n', 'utf8')
  await store.ensureLayout()
  await store.ensureLayout()

  assert.equal(await readFile(store.paths.preferences, 'utf8'), '{"theme":"dark"}\n')
  const result = await store.readPreferences()
  assert.deepEqual(result.preferences, { theme: 'dark' })
  assert.equal(result.error, undefined)
})

test('a corrupt preferences file is reported instead of hidden', async (t) => {
  const base = await scratch(t)
  const store = createNoteStore(base)
  await store.ensureLayout()
  await writeFile(store.paths.preferences, '{oops', 'utf8')

  const result = await store.readPreferences()
  assert.deepEqual(result.preferences, {})
  assert.equal(result.error?.code, 'invalid-json')
})

test('readPreferences reports missing preferences as empty, without an error', async (t) => {
  const base = await scratch(t)
  const store = createNoteStore(base)
  // The layout is created first, then the file is removed, so the "missing file" path in
  // readPreferences is exercised rather than the "create a default" path.
  await store.ensureLayout()
  await rm(store.paths.preferences, { force: true })

  const result = await store.readPreferences()
  assert.deepEqual(result.preferences, {})
  assert.equal(result.error, undefined)
})

// --- note ids / paths -------------------------------------------------------

test('safe note ids are accepted and unsafe ones are refused', () => {
  for (const id of ['note-abc', 'a1', 'A.b_c-1', 'note-' + 'f'.repeat(32)]) {
    assert.equal(isSafeNoteId(id), true, `${id} should be safe`)
  }
  for (const id of ['', '..', '../evil', 'a/b', 'a\\b', 'a..b', '.hidden', '-lead', 'x'.repeat(129)]) {
    assert.equal(isSafeNoteId(id), false, `${id} should be refused`)
  }
  assert.equal(isSafeNoteId(null), false)
  assert.equal(isSafeNoteId(42), false)
})

test('notePath builds a path inside the notes folder and refuses to escape it', async (t) => {
  const base = await scratch(t)
  const store = createNoteStore(base)
  assert.equal(store.notePath('note-1'), noteFile(store, 'note-1'))

  for (const id of ['../escape', 'a/b', '..', '']) {
    assert.throws(() => store.notePath(id), (error) => error.code === 'unsafe-id')
  }
})

// --- parsing ----------------------------------------------------------------

test('parseStoredNote rejects anything that is not a complete note', () => {
  const good = createNoteRecord({ id: 'note-1', now: '2026-01-01T00:00:00.000Z' })

  assert.equal(parseStoredNote(null), null)
  assert.equal(parseStoredNote('a string'), null)
  assert.equal(parseStoredNote([]), null)
  assert.equal(parseStoredNote({}), null)
  assert.equal(parseStoredNote({ ...good, id: '../evil' }), null)
  assert.equal(parseStoredNote({ ...good, schemaVersion: 0 }), null)
  assert.equal(parseStoredNote({ ...good, schemaVersion: 1.5 }), null)
  assert.equal(parseStoredNote({ ...good, title: 7 }), null)
  assert.equal(parseStoredNote({ ...good, content: { type: 'paragraph' } }), null)
  assert.equal(parseStoredNote({ ...good, x: 'left' }), null)
  assert.equal(parseStoredNote({ ...good, width: Number.NaN }), null)
  assert.equal(parseStoredNote({ ...good, displayOnStartup: 'yes' }), null)
  assert.equal(parseStoredNote({ ...good, updatedAt: 'not a date' }), null)
  assert.equal(parseStoredNote({ ...good, style: 'parchment' }), null)

  assert.deepEqual(parseStoredNote(good), good)
})

test('a note with a reserved style block still loads', () => {
  const note = createNoteRecord({
    id: 'note-1',
    style: { paperMaterial: 'parchment', inkColour: '#3b2a17', pinned: true },
    now: '2026-01-01T00:00:00.000Z'
  })
  const parsed = parseStoredNote(note)
  assert.deepEqual(parsed.style, {
    paperMaterial: 'parchment',
    inkColour: '#3b2a17',
    pinned: true
  })
})

// --- writing ----------------------------------------------------------------

test('writeFileAtomic writes the file, overwrites it, and leaves no temporary files', async (t) => {
  const base = await scratch(t)
  const target = join(base, 'nested', 'thing.json')

  await writeFileAtomic(target, 'first')
  assert.equal(await readFile(target, 'utf8'), 'first')

  await writeFileAtomic(target, 'second')
  assert.equal(await readFile(target, 'utf8'), 'second')

  assert.deepEqual(await readdir(join(base, 'nested')), ['thing.json'])
})

test('saving a note and loading it back preserves every field', async (t) => {
  const base = await scratch(t)
  const store = createNoteStore(base)
  await store.ensureLayout()

  const note = createNoteRecord({
    id: 'note-roundtrip',
    title: 'University',
    content: docFromText('Lecture at nine.\nBring the heavy tome.'),
    x: 120,
    y: 80,
    width: 420,
    height: 300,
    now: '2026-01-01T00:00:00.000Z'
  })
  await store.save(note)

  // It is one file per note, named after its id.
  assert.deepEqual(await readdir(store.paths.notes), [`note-roundtrip${NOTE_FILE_SUFFIX}`])

  const result = await store.loadAll()
  assert.deepEqual(result.errors, [])
  assert.equal(result.notes.length, 1)
  assert.deepEqual(result.notes[0], note)

  // The raw file is pretty-printed JSON ending in a newline.
  const raw = await readFile(noteFile(store, 'note-roundtrip'), 'utf8')
  assert.ok(raw.endsWith('\n'))
  assert.deepEqual(JSON.parse(raw), note)
})

test('load(id) returns the note, or null for missing and corrupt files', async (t) => {
  const base = await scratch(t)
  const store = createNoteStore(base)
  await store.ensureLayout()

  const note = createNoteRecord({ id: 'note-1', now: '2026-01-01T00:00:00.000Z' })
  await store.save(note)

  assert.deepEqual(await store.load('note-1'), note)
  assert.equal(await store.load('note-missing'), null)

  await writeFile(noteFile(store, 'note-1'), '{not json', 'utf8')
  assert.equal(await store.load('note-1'), null)
})

test('deleting a note moves only its own file into Deleted', async (t) => {
  const base = await scratch(t)
  const store = createNoteStore(base)
  await store.ensureLayout()

  for (const id of ['note-a', 'note-b', 'note-c']) {
    await store.save(createNoteRecord({ id, now: '2026-01-01T00:00:00.000Z' }))
  }
  assert.deepEqual(await store.listNoteIds(), ['note-a', 'note-b', 'note-c'])

  await store.remove('note-b')

  assert.deepEqual(await store.listNoteIds(), ['note-a', 'note-c'])
  assert.deepEqual(await readdir(store.paths.notes), [
    `note-a${NOTE_FILE_SUFFIX}`,
    `note-c${NOTE_FILE_SUFFIX}`
  ])
  // Deletion is recoverable: the file is moved, not removed.
  assert.deepEqual(await readdir(store.paths.deleted), [`note-b${NOTE_FILE_SUFFIX}`])
})

test('deleting a missing note is not an error', async (t) => {
  const base = await scratch(t)
  const store = createNoteStore(base)
  await store.remove('note-nothing')
})

// --- recoverable deletion: Deleted Notes + restore (Phase 10A) ---------------

test('a deleted note keeps its id and whole JSON, and can be restored', async (t) => {
  const base = await scratch(t)
  const store = createNoteStore(base)
  await store.ensureLayout()

  const note = createNoteRecord({
    id: 'note-recover',
    title: 'Recover me',
    content: docFromText('The cartographer left at dawn.'),
    x: 40,
    y: 60,
    now: '2026-01-01T00:00:00.000Z'
  })
  await store.save(note)
  await store.remove('note-recover')

  // Gone from the library, present and whole (same UUID, same JSON) in Deleted.
  assert.deepEqual(await store.listNoteIds(), [])
  assert.deepEqual(JSON.parse(await readFile(deletedFile(store, 'note-recover'), 'utf8')), note)

  const listing = await store.listDeleted()
  assert.equal(listing.length, 1)
  assert.equal(listing[0].id, 'note-recover')
  assert.equal(listing[0].title, 'Recover me')
  assert.equal(listing[0].restorable, true)
  assert.equal(listing[0].error, undefined)
  assert.ok(!Number.isNaN(Date.parse(listing[0].deletedAt)), 'deletedAt is an ISO timestamp')

  const restored = await store.restoreDeleted('note-recover')
  assert.deepEqual(restored, { restored: true })
  assert.deepEqual(await store.listNoteIds(), ['note-recover'])
  assert.deepEqual(await store.load('note-recover'), note)
  assert.deepEqual(await store.listDeleted(), [])
  assert.deepEqual(await readdir(store.paths.deleted), [])
})

test('restoring refuses to overwrite a note that is already in the library', async (t) => {
  const base = await scratch(t)
  const store = createNoteStore(base)
  await store.ensureLayout()

  await store.save(createNoteRecord({ id: 'note-clash', title: 'Original' }))
  await store.remove('note-clash')

  // A different note now holds the id - exactly the collision a restore must refuse.
  const replacement = createNoteRecord({ id: 'note-clash', title: 'Replacement' })
  await store.save(replacement)

  const restored = await store.restoreDeleted('note-clash')
  assert.equal(restored.restored, false)
  assert.match(restored.error ?? '', /already in the library/)

  // The live note is untouched and the deleted copy is still safe in Deleted.
  assert.deepEqual(await store.load('note-clash'), replacement)
  assert.deepEqual(
    (await store.listDeleted()).map((item) => item.id),
    ['note-clash']
  )
})

test('a trashed note can be removed for good, and removing a missing one is not an error', async (t) => {
  const base = await scratch(t)
  const store = createNoteStore(base)
  await store.ensureLayout()

  await store.save(createNoteRecord({ id: 'note-purge' }))
  await store.remove('note-purge')
  assert.deepEqual(
    (await store.listDeleted()).map((item) => item.id),
    ['note-purge']
  )

  await store.purgeDeleted('note-purge')
  assert.deepEqual(await store.listDeleted(), [])
  assert.deepEqual(await readdir(store.paths.deleted), [])
  assert.deepEqual(await store.listNoteIds(), [])

  // The file is already gone, so this is a no-op rather than a failure.
  await store.purgeDeleted('note-purge')
})

test('a corrupt deleted note is listed but cannot hide or block the readable ones', async (t) => {
  const base = await scratch(t)
  const store = createNoteStore(base)
  await store.ensureLayout()

  await store.save(createNoteRecord({ id: 'note-fine', title: 'Fine' }))
  await store.remove('note-fine')

  // 1. A deleted file that is not valid JSON at all.
  await writeFile(deletedFile(store, 'note-broken'), '{not json', 'utf8')
  // 2. A deleted file that is valid JSON but not a note.
  await writeFile(deletedFile(store, 'note-wrong'), '{"hello":"world"}', 'utf8')
  // 3. A deleted file whose stored id does not match its file name.
  const impostor = createNoteRecord({ id: 'note-other', title: 'Impostor' })
  await writeFile(deletedFile(store, 'note-impostor'), JSON.stringify(impostor), 'utf8')

  const listing = await store.listDeleted()
  const byId = new Map(listing.map((item) => [item.id, item]))
  assert.deepEqual([...byId.keys()].sort(), [
    'note-broken',
    'note-fine',
    'note-impostor',
    'note-wrong'
  ])

  // The readable one is still restorable, and is not dragged down by its neighbours.
  assert.equal(byId.get('note-fine').restorable, true)
  assert.equal(byId.get('note-fine').error, undefined)

  for (const id of ['note-broken', 'note-wrong', 'note-impostor']) {
    assert.equal(byId.get(id).restorable, false, `${id} must not be offered as restorable`)
    assert.ok((byId.get(id).error ?? '').length > 0, `${id} must explain why it cannot be restored`)
  }
  assert.match(byId.get('note-impostor').error ?? '', /does not match the file name/)

  // Restoring a corrupt item is refused, not thrown.
  const refused = await store.restoreDeleted('note-broken')
  assert.equal(refused.restored, false)
  // And the readable note is still restoreable afterwards.
  assert.deepEqual(await store.restoreDeleted('note-fine'), { restored: true })
})

// --- bounded note backups (Phase 10A) ---------------------------------------

test('saving over a note keeps a bounded history of its previous versions', async (t) => {
  const base = await scratch(t)
  const store = createNoteStore(base)
  await store.ensureLayout()

  // The first save has no previous file, so it makes no backup.
  await store.save(createNoteRecord({ id: 'note-history', title: 'v0' }))
  assert.deepEqual(await versionFiles(store, 'note-history'), [])

  // Seven further saves, each a real change, so seven versions are produced and pruned to five.
  // (A tiny gap keeps each backup's millisecond stamp distinct.)
  for (let step = 1; step <= 7; step += 1) {
    await wait(2)
    await store.save(createNoteRecord({ id: 'note-history', title: `v${step}` }))
  }

  const files = await versionFiles(store, 'note-history')
  assert.equal(files.length, 5, `expected the five most recent versions, got ${files.length}`)

  // Newest kept version is the second-to-last content; the oldest kept one is v2.
  const read = async (name) =>
    JSON.parse(await readFile(join(store.paths.versions, 'note-history', name), 'utf8'))
  assert.equal((await read(files.at(-1))).title, 'v6')
  assert.equal((await read(files[0])).title, 'v2')

  // Every kept version is complete JSON that still carries the note's own id.
  for (const name of files) {
    assert.ok(name.endsWith(NOTE_FILE_SUFFIX))
    assert.equal((await read(name)).id, 'note-history')
  }

  // The live note is the newest save.
  assert.equal((await store.load('note-history')).title, 'v7')
})

test('a redundant save writes no version, and a failing backup never affects the save', async (t) => {
  const base = await scratch(t)
  const store = createNoteStore(base)
  await store.ensureLayout()

  const first = createNoteRecord({ id: 'note-safe', title: 'First' })
  await store.save(first)
  // An identical re-save (the autosave queue can redeliver one) is not a new version.
  await store.save(first)
  assert.deepEqual(await versionFiles(store, 'note-safe'), [])

  // Sabotage the history: make `Versions` a file, so creating a note's version folder fails.
  // A backup is best-effort, so the next save must still succeed and hold the new contents.
  await rm(store.paths.versions, { recursive: true, force: true })
  await writeFile(store.paths.versions, 'not a directory', 'utf8')

  const second = createNoteRecord({ id: 'note-safe', title: 'Second' })
  await store.save(second)

  assert.deepEqual(await store.load('note-safe'), second)
  const raw = await readFile(noteFile(store, 'note-safe'), 'utf8')
  assert.equal(JSON.parse(raw).title, 'Second')
})

// --- loading everything, with damage ---------------------------------------

test('a corrupt note does not stop the other notes from loading', async (t) => {
  const base = await scratch(t)
  const store = createNoteStore(base)
  await store.ensureLayout()

  await store.save(createNoteRecord({ id: 'note-good', title: 'Good one' }))
  await store.save(createNoteRecord({ id: 'note-also-good', title: 'Also good' }))

  // 1. Truncated JSON, as a half-finished external edit would leave it.
  await writeFile(noteFile(store, 'note-broken-json'), '{"id": "note-broken-json", "schemaV', 'utf8')
  // 2. Valid JSON that is not a note.
  await writeFile(noteFile(store, 'note-wrong-shape'), '{"hello":"world"}', 'utf8')
  // 3. A note whose content claims a different id - the duplicate/identity hazard.
  const impostor = createNoteRecord({ id: 'note-also-good', title: 'Impostor' })
  await writeFile(noteFile(store, 'note-impostor'), JSON.stringify(impostor), 'utf8')
  // 4. A file that is not a note at all.
  await writeFile(join(store.paths.notes, 'notes.txt'), 'ignored', 'utf8')

  const result = await store.loadAll()

  assert.deepEqual(
    result.notes.map((note) => note.id).sort(),
    ['note-also-good', 'note-good']
  )
  assert.equal(result.errors.length, 3)
  assert.deepEqual(
    result.errors.map((error) => error.code).sort(),
    ['invalid-json', 'invalid-shape', 'invalid-shape']
  )
  const broken = result.errors.find((error) => error.file.endsWith('note-broken-json.note.json'))
  assert.equal(broken?.code, 'invalid-json')
  assert.match(broken?.message ?? '', /JSON/)
  const impostorError = result.errors.find((error) => error.file.endsWith('note-impostor.note.json'))
  assert.match(impostorError?.message ?? '', /does not match the file name/)
})

test('a note written by a newer build is reported, not rewritten or dropped', async (t) => {
  const base = await scratch(t)
  const store = createNoteStore(base, { maxSchemaVersion: 1 })
  await store.ensureLayout()

  const future = { ...createNoteRecord({ id: 'note-future' }), schemaVersion: 2 }
  await writeFile(noteFile(store, 'note-future'), JSON.stringify(future), 'utf8')
  await store.save(createNoteRecord({ id: 'note-current' }))

  const result = await store.loadAll()
  assert.deepEqual(
    result.notes.map((note) => note.id),
    ['note-current']
  )
  assert.equal(result.errors.length, 1)
  assert.equal(result.errors[0].code, 'unsupported-schema-version')

  // The newer file is left exactly as it was.
  const raw = await readFile(noteFile(store, 'note-future'), 'utf8')
  assert.equal(JSON.parse(raw).schemaVersion, 2)
})

test('loading an empty notes folder reports nothing', async (t) => {
  const base = await scratch(t)
  const store = createNoteStore(base)
  const result = await store.loadAll()
  assert.deepEqual(result.notes, [])
  assert.deepEqual(result.errors, [])
})

test('starting up clears temporary files left by an interrupted write', async (t) => {
  const base = await scratch(t)
  const store = createNoteStore(base)

  // A half-written file, as a crash during a previous run would leave it, sitting in the
  // notes folder before the first `ensureLayout` of this run.
  await mkdir(store.paths.notes, { recursive: true })
  await writeFile(join(store.paths.notes, 'note-1.1234.deadbeef.tmp'), 'half a note', 'utf8')

  const result = await store.loadAll()
  assert.deepEqual(result.notes, [])
  assert.deepEqual(result.errors, [], 'a leftover temp file is not reported as a problem')
  assert.deepEqual(await readdir(store.paths.notes), [], 'and it is cleaned up')
})

// --- autosave: debounce + atomic writes, end to end -------------------------

test('rapid position updates leave only the latest position on disk', async (t) => {
  const base = await scratch(t)
  const store = createNoteStore(base)
  await store.ensureLayout()

  // The repository's autosave pattern: the write reads the current note at write time.
  const notes = new Map()
  const note = createNoteRecord({ id: 'note-dragged', x: 0, y: 0 })
  notes.set(note.id, note)

  let writes = 0
  const queue = createWriteQueue({
    delayMs: 20,
    write: async (id) => {
      const current = notes.get(id)
      if (!current) return
      writes += 1
      await store.save(current)
    }
  })

  // 40 pointer moves, faster than the debounce, exactly like a drag.
  for (let step = 1; step <= 40; step += 1) {
    const current = notes.get('note-dragged')
    notes.set('note-dragged', { ...current, x: step, y: step * 2 })
    queue.schedule('note-dragged')
    await wait(1)
  }
  await queue.flushAll()

  assert.equal(writes, 1, 'a drag does not write per mouse movement')

  const result = await store.loadAll()
  assert.equal(result.notes.length, 1)
  assert.equal(result.notes[0].x, 40)
  assert.equal(result.notes[0].y, 80)
})
