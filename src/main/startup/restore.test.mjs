/**
 * Tests for the startup note restoration in `restore.ts`.
 *
 * Run with `npm test`. The module is Electron-free and storage-free - it is handed a
 * saved-note source, an "open this note" operation and a logger - so the whole orchestration
 * is checked against injected fakes. No application is launched, no window is created, and the
 * developer machine's real `Documents` note library is never read, seeded or written.
 *
 * `restore.ts` imports nothing at runtime, so Node can load it directly with its TypeScript
 * type stripping.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createStartupRestorer, planStartup } from './restore.ts'

/** A saved note as the restorer sees it. */
const note = (id, displayOnStartup) => ({ id, displayOnStartup })

/**
 * A repository double: a fixed list of notes plus spies for the two things restoration must
 * never do - delete or modify a note. `all()` returns a fresh copy each call, exactly as the
 * real repository does, so a test can also prove the list is never mutated in place.
 */
function fakeSource(notes) {
  const mutations = []
  const source = {
    mutations,
    all: () => notes.slice(),
    update: (id) => mutations.push({ op: 'update', id }),
    remove: (id) => mutations.push({ op: 'remove', id })
  }
  return source
}

/** An `openNote` double that records every id and can be told which ids must fail. */
function spyOpen({ fail = [] } = {}) {
  const calls = []
  const open = (id) => {
    calls.push(id)
    if (fail.includes(id)) throw new Error(`cannot open ${id}`)
  }
  return { open, calls }
}

/** A logger double that captures the lines restoration emits. */
function spyLogger() {
  const logs = []
  const errors = []
  return {
    logs,
    errors,
    logger: {
      log: (message) => logs.push(message),
      error: (message) => errors.push(message)
    }
  }
}

/** Build a restorer over a fixed note list, with spies for the opener and the logger. */
function restorerFor(notes, options = {}) {
  const { open, calls } = spyOpen(options)
  const { logger, logs, errors } = spyLogger()
  const restorer = createStartupRestorer({ source: () => fakeSource(notes), open, logger })
  return { restorer, open, calls, logs, errors }
}

/* -------------------------------------------------------------- eligibility */

test('a note marked Display on Startup is opened through the note pathway', () => {
  const { restorer, calls, logs } = restorerFor([note('a', true)])

  const summary = restorer.restore()

  assert.equal(summary.ran, true)
  assert.deepEqual(summary.eligible, ['a'])
  assert.deepEqual(calls, ['a'], 'the note was opened exactly once')
  assert.deepEqual(summary.restored, ['a'])
  assert.deepEqual(summary.skipped, [])
  assert.deepEqual(summary.failed, [])
  assert.equal(logs.length, 1, 'one summary line is logged')
})

test('a note with displayOnStartup false is not restored', () => {
  const { restorer, calls, logs } = restorerFor([note('hidden', false)])

  const summary = restorer.restore()

  assert.deepEqual(calls, [], 'the note was never opened')
  assert.deepEqual(summary.eligible, [])
  assert.deepEqual(summary.restored, [])
  assert.deepEqual(summary.failed, [])
  assert.equal(summary.ran, true)
  assert.equal(logs.length, 1)
})

test('every eligible note is restored, in library order, and the ineligible ones are skipped', () => {
  const { restorer, calls } = restorerFor([
    note('a', true),
    note('b', false),
    note('c', true),
    note('d', true)
  ])

  const summary = restorer.restore()

  assert.deepEqual(calls, ['a', 'c', 'd'])
  assert.deepEqual(summary.eligible, ['a', 'c', 'd'])
  assert.deepEqual(summary.restored, ['a', 'c', 'd'])
  assert.deepEqual(summary.skipped, [])
  assert.deepEqual(summary.failed, [])
})

test('an empty note library completes successfully', () => {
  const { restorer, calls, logs } = restorerFor([])

  const summary = restorer.restore()

  assert.deepEqual(summary, { ran: true, eligible: [], restored: [], skipped: [], failed: [] })
  assert.deepEqual(calls, [])
  assert.equal(logs.length, 1)
})

/* ------------------------------------------------------------ failure isolation */

test('a failure restoring one note does not prevent the notes after it from restoring', () => {
  const { restorer, calls, errors } = restorerFor(
    [note('a', true), note('b', true), note('c', true)],
    { fail: ['b'] }
  )

  const summary = restorer.restore()

  assert.deepEqual(calls, ['a', 'b', 'c'], 'the loop carried on past the failure')
  assert.deepEqual(summary.restored, ['a', 'c'])
  assert.deepEqual(summary.failed, [{ id: 'b', error: 'cannot open b' }])
  assert.equal(errors.length, 1, 'the failure is logged')
  assert.match(errors[0], /b/, 'the log names the note')
  assert.match(errors[0], /cannot open b/, 'the log carries the error')
})

test('a failed note is neither removed from the library nor modified', () => {
  const source = fakeSource([note('a', true), note('b', true)])
  const { open } = spyOpen({ fail: ['b'] })
  const { logger } = spyLogger()
  const restorer = createStartupRestorer({ source: () => source, open, logger })

  const summary = restorer.restore()

  assert.deepEqual(summary.failed.map((f) => f.id), ['b'])
  assert.deepEqual(source.mutations, [], 'restoration never deletes or updates a note')
  assert.deepEqual(source.all().map((n) => n.id), ['a', 'b'], 'the failed note is still listed')
  assert.equal(source.all()[1].displayOnStartup, true, 'its Display on Startup is untouched')
})

/* ------------------------------------------------------- storage readiness */

test('restoration is not attempted while storage is uninitialised', () => {
  let source = null
  const { open, calls } = spyOpen()
  const { logger, logs } = spyLogger()
  const restorer = createStartupRestorer({ source: () => source, open, logger })

  const first = restorer.restore()

  assert.equal(first.ran, false, 'nothing was attempted against an uninitialised repository')
  assert.deepEqual(calls, [])
  assert.deepEqual(first, { ran: false, eligible: [], restored: [], skipped: [], failed: [] })
  assert.equal(logs.length, 1)

  // Once storage is ready a later call restores normally - the guard is a check, not a latch.
  source = fakeSource([note('a', true)])
  const second = restorer.restore()

  assert.equal(second.ran, true)
  assert.deepEqual(calls, ['a'])
})

/* ------------------------------------------------------- duplicate prevention */

test('a repeated restoration request does not open a note twice', () => {
  const { restorer, calls } = restorerFor([note('a', true), note('b', true)])

  const first = restorer.restore()
  const second = restorer.restore()

  assert.deepEqual(first.restored, ['a', 'b'])
  assert.deepEqual(calls, ['a', 'b'], 'each note was opened exactly once across both calls')
  assert.deepEqual(second.restored, [], 'the second call restored nothing new')
  assert.deepEqual(second.skipped, ['a', 'b'], 'the notes already on the desktop are reported')
})

test('a note that failed once is retried by a later call, but never duplicated', () => {
  // A failure opened no window, so a retry is safe; a note that *did* open is never re-opened.
  const notes = [note('a', true), note('b', true)]
  const calls = []
  let failB = true
  const open = (id) => {
    calls.push(id)
    if (id === 'b' && failB) throw new Error('transient')
  }
  const { logger } = spyLogger()
  const restorer = createStartupRestorer({ source: () => fakeSource(notes), open, logger })

  restorer.restore()
  failB = false
  const second = restorer.restore()

  assert.deepEqual(calls, ['a', 'b', 'b'], 'a was opened once; the failed b was retried')
  assert.deepEqual(second.restored, ['b'])
  assert.deepEqual(second.skipped, ['a'])
})

/* ------------------------------------------------------- launch mode plan */

test('a manual launch and a sign-in launch both restore the eligible notes', () => {
  assert.equal(planStartup(false).restoreNotes, true, 'a manual launch restores notes')
  assert.equal(planStartup(true).restoreNotes, true, 'a sign-in launch restores notes too')
})

test('the dashboard is focused on a manual launch but not on a sign-in launch', () => {
  assert.equal(planStartup(false).focusDashboard, true, 'a manual launch focuses the dashboard')
  assert.equal(planStartup(true).focusDashboard, false, 'a sign-in launch shows it inactively')
})
