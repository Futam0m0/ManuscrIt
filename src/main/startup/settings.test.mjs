/**
 * Tests for the dashboard's global startup setting in `settings.ts`.
 *
 * Run with `npm test`. Nothing here touches Electron or the real registry: the module is
 * Electron-free, the login-item controller is built around a fake `app`, and the preferences
 * are an in-memory double, so the state reporting, the accepted/refused rule and the mirror
 * write are all checked against plain objects. The developer machine's real login item and real
 * `preferences.json` are never read or changed.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createLoginItemController } from './loginItem.ts'
import { createStartupSettings, describeStartupSetting } from './settings.ts'

const PACKAGED_EXE = 'C:\\Program Files\\Medieval Sticky Notes\\Medieval Sticky Notes.exe'
const WINDOWS_LAUNCHER = {
  platform: 'win32',
  isPackaged: true,
  execPath: PACKAGED_EXE,
  argv: [PACKAGED_EXE]
}
const POSIX_LAUNCHER = {
  platform: 'darwin',
  isPackaged: true,
  execPath: '/Applications/Medieval Sticky Notes.app',
  argv: ['x']
}

/** A stand-in for Electron's `app` that records registrations and can be told to refuse them. */
function fakeApp({ refuse = false } = {}) {
  const calls = []
  let openAtLogin = false
  return {
    calls,
    setLoginItemSettings(options) {
      calls.push(options)
      if (!refuse) openAtLogin = options.openAtLogin
    },
    getLoginItemSettings(options) {
      return {
        openAtLogin,
        executableWillLaunchAtLogin: openAtLogin,
        launchItems: openAtLogin
          ? [{ path: options.path, args: options.args, enabled: true }]
          : []
      }
    }
  }
}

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

// --- describing a state -----------------------------------------------------

test('a registered, enabled login item reads as enabled and not disabled by the user', () => {
  const state = describeStartupSetting(
    {
      openAtLogin: true,
      executableWillLaunchAtLogin: true,
      launchItemEnabled: true,
      effective: true
    },
    true
  )

  assert.deepEqual(state, { enabled: true, supported: true, disabledByUser: false })
})

test('a login item the user switched off reads as disabled, not as enabled', () => {
  const state = describeStartupSetting(
    {
      openAtLogin: true,
      executableWillLaunchAtLogin: false,
      launchItemEnabled: false,
      effective: false
    },
    true
  )

  assert.equal(state.enabled, false, 'it will not actually launch')
  assert.equal(state.disabledByUser, true, 'but the entry exists, so it was switched off')
})

test('an unregistered login item is simply off, not disabled by the user', () => {
  const state = describeStartupSetting(
    { openAtLogin: false, executableWillLaunchAtLogin: false, launchItemEnabled: null, effective: false },
    true
  )

  assert.deepEqual(state, { enabled: false, supported: true, disabledByUser: false })
})

// --- reading the setting ----------------------------------------------------

test('read reports what Windows currently does', () => {
  const app = fakeApp()
  const controller = createLoginItemController(app, WINDOWS_LAUNCHER)
  const settings = createStartupSettings({
    controller,
    platform: 'win32',
    store: fakeStore(),
    logger: silent
  })

  assert.deepEqual(settings.read(), { enabled: false, supported: true, disabledByUser: false })

  controller.setEnabled(true)
  assert.deepEqual(settings.read(), { enabled: true, supported: true, disabledByUser: false })
})

test('read reports a Task Manager disabled item as off and flagged', () => {
  // The entry exists (`openAtLogin`) but Windows reports it will not launch: exactly the state
  // a user produces by switching the startup item off in Task Manager.
  const app = {
    setLoginItemSettings() {},
    getLoginItemSettings(options) {
      return {
        openAtLogin: true,
        executableWillLaunchAtLogin: false,
        launchItems: [{ path: options.path, args: options.args, enabled: false }]
      }
    }
  }
  const controller = createLoginItemController(app, WINDOWS_LAUNCHER)
  const settings = createStartupSettings({
    controller,
    platform: 'win32',
    store: fakeStore(),
    logger: silent
  })

  assert.deepEqual(settings.read(), { enabled: false, supported: true, disabledByUser: true })
})

// --- changing the setting ---------------------------------------------------

test('enabling reports the confirmed state and mirrors it into the preferences', async () => {
  const app = fakeApp()
  const store = fakeStore({ preferences: { schemaVersion: 1, theme: 'dark' } })
  const settings = createStartupSettings({
    controller: createLoginItemController(app, WINDOWS_LAUNCHER),
    platform: 'win32',
    store,
    logger: silent
  })

  const change = await settings.setEnabled(true)

  assert.equal(change.requested, true)
  assert.equal(change.accepted, true)
  assert.equal(change.enabled, true)
  assert.equal(change.disabledByUser, false)
  assert.equal(change.error, undefined)
  // Read-merge-write: the unrelated keys survive and only `startup.openAtLogin` is added.
  assert.deepEqual(store.writes, [{ schemaVersion: 1, theme: 'dark', startup: { openAtLogin: true } }])
})

test('a change Windows refuses is not reported as success and keeps the actual state', async () => {
  const app = fakeApp({ refuse: true })
  const store = fakeStore({ preferences: { schemaVersion: 1 } })
  const settings = createStartupSettings({
    controller: createLoginItemController(app, WINDOWS_LAUNCHER),
    platform: 'win32',
    store,
    logger: silent
  })

  const change = await settings.setEnabled(true)

  assert.equal(change.requested, true)
  assert.equal(change.accepted, false, 'Windows did not actually enable it')
  assert.equal(change.enabled, false, 'the dashboard is told the real state')
  assert.match(change.error, /did not apply/)
  // The mirror follows the real state, never the refused request.
  assert.deepEqual(store.writes, [{ schemaVersion: 1, startup: { openAtLogin: false } }])
})

test('a mirror that already agrees with Windows is not rewritten', async () => {
  const app = fakeApp()
  const store = fakeStore({ preferences: { startup: { openAtLogin: true } } })
  const settings = createStartupSettings({
    controller: createLoginItemController(app, WINDOWS_LAUNCHER),
    platform: 'win32',
    store,
    logger: silent
  })

  await settings.setEnabled(true)

  assert.deepEqual(store.writes, [])
})

test('a corrupt preferences file is never overwritten', async () => {
  const app = fakeApp()
  const store = fakeStore({
    error: { code: 'invalid-json', message: 'Unexpected token', file: 'Settings/preferences.json' }
  })
  const settings = createStartupSettings({
    controller: createLoginItemController(app, WINDOWS_LAUNCHER),
    platform: 'win32',
    store,
    logger: silent
  })

  const change = await settings.setEnabled(true)

  assert.equal(change.accepted, true, 'the login item itself still changed')
  assert.deepEqual(store.writes, [], 'the unreadable file is left alone')
})

test('a failed mirror write is logged, never thrown, and the change still reports', async () => {
  const logged = []
  const app = fakeApp()
  const store = fakeStore({ preferences: { schemaVersion: 1 }, failWrite: true })
  const settings = createStartupSettings({
    controller: createLoginItemController(app, WINDOWS_LAUNCHER),
    platform: 'win32',
    store,
    logger: { error: (message) => logged.push(message) }
  })

  const change = await settings.setEnabled(true)

  assert.equal(change.accepted, true)
  assert.equal(logged.length, 1)
  assert.match(logged[0], /startup preference/)
})

test('off Windows the setting is unsupported and changes nothing', async () => {
  const app = fakeApp()
  const store = fakeStore({ preferences: { schemaVersion: 1 } })
  const settings = createStartupSettings({
    controller: createLoginItemController(app, POSIX_LAUNCHER),
    platform: 'darwin',
    store,
    logger: silent
  })

  assert.deepEqual(settings.read(), { enabled: false, supported: false, disabledByUser: false })

  const change = await settings.setEnabled(true)
  assert.equal(change.accepted, false)
  assert.equal(change.supported, false)
  assert.equal(app.calls.length, 0, 'no login item is written off Windows')
})
