/**
 * Tests for the global startup preference in `preferences.ts`.
 *
 * Run with `npm test`. The module is Electron-free and filesystem-free - it shapes plain
 * objects and, for the reconciliation, reads them through an injected store - so every rule
 * (read-merge-write, seeding, reconciling, corruption safety) is checked against ordinary
 * objects. Nothing here touches the user's real `preferences.json`.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  decideStartupPreference,
  readStartupPreference,
  reconcileStartupPreference,
  withStartupPreference
} from './preferences.ts'

// --- read-merge-write -------------------------------------------------------

test('withStartupPreference preserves every unrelated key', () => {
  const before = {
    schemaVersion: 1,
    theme: 'dark',
    window: { x: 10, y: 20 },
    startup: { openAtLogin: false, somethingElse: 'keep me' }
  }

  const after = withStartupPreference(before, true)

  assert.deepEqual(after, {
    schemaVersion: 1,
    theme: 'dark',
    window: { x: 10, y: 20 },
    startup: { openAtLogin: true, somethingElse: 'keep me' }
  })
  // The input object is not mutated.
  assert.deepEqual(before.startup, { openAtLogin: false, somethingElse: 'keep me' })
})

test('withStartupPreference creates the startup section when it is missing or not an object', () => {
  assert.deepEqual(withStartupPreference({}, true), { startup: { openAtLogin: true } })
  assert.deepEqual(withStartupPreference({ startup: 'oops' }, false), {
    startup: { openAtLogin: false }
  })
})

test('readStartupPreference distinguishes "never written" from "written false"', () => {
  assert.equal(readStartupPreference({}), null)
  assert.equal(readStartupPreference({ startup: {} }), null)
  assert.equal(readStartupPreference({ startup: { openAtLogin: 'yes' } }), null)
  assert.equal(readStartupPreference({ startup: { openAtLogin: false } }), false)
  assert.equal(readStartupPreference({ startup: { openAtLogin: true } }), true)
})

// --- decisions --------------------------------------------------------------

test('a missing preference is seeded from the OS state', () => {
  const decision = decideStartupPreference({ schemaVersion: 1 }, true)

  assert.equal(decision.reason, 'seeded')
  assert.equal(decision.openAtLogin, true)
  assert.deepEqual(decision.write, { schemaVersion: 1, startup: { openAtLogin: true } })
})

test('a stored preference that disagrees with the OS is reconciled to the OS', () => {
  const decision = decideStartupPreference({ schemaVersion: 1, startup: { openAtLogin: true } }, false)

  assert.equal(decision.reason, 'reconciled')
  assert.equal(decision.openAtLogin, false)
  assert.deepEqual(decision.write, { schemaVersion: 1, startup: { openAtLogin: false } })
})

test('a stored preference that agrees with the OS writes nothing', () => {
  const decision = decideStartupPreference({ startup: { openAtLogin: true } }, true)

  assert.equal(decision.reason, 'unchanged')
  assert.equal(decision.openAtLogin, true)
  assert.equal(decision.write, null)
})

// --- reconciliation through a store -----------------------------------------

/** A store double that records writes and can report a corrupt read or a failed write. */
function fakeStore({ preferences = {}, error, failWrite = false } = {}) {
  const writes = []
  return {
    writes,
    readPreferences: async () => (error ? { preferences: {}, error } : { preferences }),
    writePreferences: async (values) => {
      if (failWrite) throw new Error('disk is full')
      writes.push(values)
    }
  }
}

const silent = { error() {} }

test('a corrupt preferences file is left alone and the OS state is used', async () => {
  const store = fakeStore({
    error: { code: 'invalid-json', message: 'Unexpected token', file: 'Settings/preferences.json' }
  })

  const result = await reconcileStartupPreference(store, true, silent)

  assert.equal(result.reason, 'corrupt')
  assert.equal(result.written, false)
  assert.equal(result.openAtLogin, true, 'the OS state is used for this launch')
  assert.deepEqual(store.writes, [], 'the corrupt file is never overwritten')
})

test('a missing preference is written back from the OS state', async () => {
  const store = fakeStore({ preferences: { schemaVersion: 1, theme: 'dark' } })

  const result = await reconcileStartupPreference(store, true, silent)

  assert.equal(result.reason, 'seeded')
  assert.equal(result.written, true)
  assert.deepEqual(store.writes, [{ schemaVersion: 1, theme: 'dark', startup: { openAtLogin: true } }])
})

test('a disagreeing preference is corrected, preserving the rest of the file', async () => {
  const store = fakeStore({
    preferences: { schemaVersion: 1, theme: 'dark', startup: { openAtLogin: true, extra: 5 } }
  })

  const result = await reconcileStartupPreference(store, false, silent)

  assert.equal(result.reason, 'reconciled')
  assert.equal(result.written, true)
  assert.deepEqual(store.writes, [
    { schemaVersion: 1, theme: 'dark', startup: { openAtLogin: false, extra: 5 } }
  ])
})

test('an agreeing preference writes nothing', async () => {
  const store = fakeStore({ preferences: { startup: { openAtLogin: false } } })

  const result = await reconcileStartupPreference(store, false, silent)

  assert.equal(result.reason, 'unchanged')
  assert.equal(result.written, false)
  assert.deepEqual(store.writes, [])
})

test('a failed write is reported, not thrown', async () => {
  const logged = []
  const store = fakeStore({ preferences: { schemaVersion: 1 }, failWrite: true })

  const result = await reconcileStartupPreference(store, true, { error: (m) => logged.push(m) })

  assert.equal(result.reason, 'write-failed')
  assert.equal(result.written, false)
  assert.equal(result.error, 'disk is full')
  assert.equal(logged.length, 1)
})

test('a corrupt file is logged rather than swallowed', async () => {
  const logged = []
  const store = fakeStore({
    error: { code: 'invalid-json', message: 'bad', file: 'x' }
  })

  await reconcileStartupPreference(store, false, { error: (m) => logged.push(m) })

  assert.equal(logged.length, 1)
  assert.match(logged[0], /unreadable/)
})
