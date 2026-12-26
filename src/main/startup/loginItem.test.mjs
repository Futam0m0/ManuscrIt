/**
 * Tests for the Windows login-item module in `loginItem.ts`.
 *
 * Run with `npm test`. Nothing here touches Electron or the real registry: the module is
 * Electron-free and the one function that would call `app` takes it as a parameter, so the
 * argument construction and the state reporting are checked against fakes. The developer
 * machine's real login item is never read or changed.
 *
 * `loginItem.ts` imports only `node:path` at runtime, so Node can load it directly with its
 * TypeScript type stripping.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import {
  STARTUP_MARKER,
  createLoginItemController,
  describeLoginItemState,
  isStartupLaunch,
  loginItemTarget,
  matchLaunchItem,
  queryOptions,
  registrationOptions
} from './loginItem.ts'

const PACKAGED_EXE = 'C:\\Program Files\\Medieval Sticky Notes\\Medieval Sticky Notes.exe'

// --- identity ---------------------------------------------------------------

test('a packaged build launches its own executable with the startup marker', () => {
  const target = loginItemTarget({
    platform: 'win32',
    isPackaged: true,
    execPath: PACKAGED_EXE,
    argv: [PACKAGED_EXE]
  })

  assert.deepEqual(target, { path: PACKAGED_EXE, args: [STARTUP_MARKER] })
})

test('a development build launches Electron with the project directory first', () => {
  const execPath = 'C:\\repo\\node_modules\\electron\\dist\\electron.exe'
  const target = loginItemTarget({
    platform: 'win32',
    isPackaged: false,
    execPath,
    argv: [execPath, './app-root', '--remote-debugging-port=9222']
  })

  assert.equal(target.path, execPath)
  // `electron <directory> --startup`, so the login item starts the project, not bare Electron.
  assert.deepEqual(target.args, [resolve('./app-root'), STARTUP_MARKER])
})

test('registration and query share one identity', () => {
  const target = loginItemTarget({ platform: 'win32', isPackaged: true, execPath: PACKAGED_EXE, argv: ['x'] })
  const registration = registrationOptions(target, true)
  const query = queryOptions(target)

  assert.equal(registration.path, query.path)
  assert.deepEqual(registration.args, query.args)
  assert.equal(registration.openAtLogin, true)
  assert.equal('openAtLogin' in query, false)
})

// --- startup marker ---------------------------------------------------------

test('only the exact marker counts as a startup launch', () => {
  assert.equal(isStartupLaunch(['app.exe', STARTUP_MARKER]), true)
  assert.equal(isStartupLaunch(['app.exe']), false)
  assert.equal(isStartupLaunch(['app.exe', `${STARTUP_MARKER}=1`]), false)
  assert.equal(isStartupLaunch([]), false)
})

// --- state reporting --------------------------------------------------------

const TARGET = { path: 'C:\\app\\msn.exe', args: [STARTUP_MARKER] }

test('all three signals true is effective (case 3)', () => {
  const state = describeLoginItemState(
    {
      openAtLogin: true,
      executableWillLaunchAtLogin: true,
      launchItems: [{ path: 'C:\\app\\msn.exe', args: [STARTUP_MARKER], enabled: true }]
    },
    TARGET
  )

  assert.deepEqual(state, {
    openAtLogin: true,
    executableWillLaunchAtLogin: true,
    launchItemEnabled: true,
    effective: true
  })
})

test('a registry entry disabled in Task Manager is not effective', () => {
  const state = describeLoginItemState(
    {
      openAtLogin: true,
      executableWillLaunchAtLogin: false,
      launchItems: [{ path: 'C:\\app\\msn.exe', args: [STARTUP_MARKER], enabled: false }]
    },
    TARGET
  )

  assert.equal(state.openAtLogin, true, 'the entry still exists in the registry')
  assert.equal(state.launchItemEnabled, false)
  assert.equal(state.effective, false, 'but it will not actually launch')
})

test('a deactivated run key is not effective even without launchItems detail (case 4)', () => {
  const state = describeLoginItemState(
    { openAtLogin: true, executableWillLaunchAtLogin: false },
    TARGET
  )

  assert.equal(state.launchItemEnabled, null)
  assert.equal(state.effective, false)
})

test('the documented fallback keeps a registered item effective when no launch item is reported (case 6)', () => {
  const state = describeLoginItemState(
    { openAtLogin: true, executableWillLaunchAtLogin: true },
    TARGET
  )

  assert.equal(state.launchItemEnabled, null)
  assert.equal(state.effective, true)
})

test('a same-executable entry with different arguments does not make our absent item effective (case 1)', () => {
  // `executableWillLaunchAtLogin` ignores `args`, so it can be true because *another* login item
  // launches the same executable. With `openAtLogin: false` and no matching launch item, our own
  // entry does not exist and the app must not report itself effective.
  const state = describeLoginItemState(
    { openAtLogin: false, executableWillLaunchAtLogin: true },
    TARGET
  )

  assert.equal(state.openAtLogin, false)
  assert.equal(state.launchItemEnabled, null)
  assert.equal(state.effective, false)
})

test('a matching launch item cannot rescue a false openAtLogin (case 2)', () => {
  const state = describeLoginItemState(
    {
      openAtLogin: false,
      executableWillLaunchAtLogin: true,
      launchItems: [{ path: 'C:\\app\\msn.exe', args: [STARTUP_MARKER], enabled: true }]
    },
    TARGET
  )

  assert.equal(state.openAtLogin, false)
  assert.equal(state.effective, false)
})

test('a matching launch item disabled in Task Manager is not effective (case 5)', () => {
  const state = describeLoginItemState(
    {
      openAtLogin: true,
      executableWillLaunchAtLogin: true,
      launchItems: [{ path: 'C:\\app\\msn.exe', args: [STARTUP_MARKER], enabled: false }]
    },
    TARGET
  )

  assert.equal(state.openAtLogin, true)
  assert.equal(state.executableWillLaunchAtLogin, true)
  assert.equal(state.launchItemEnabled, false)
  assert.equal(state.effective, false)
})

test('the matching launch item is found case-insensitively on the path, but not on arguments', () => {
  const items = [
    { path: 'C:\\APP\\MSN.EXE', args: [STARTUP_MARKER], enabled: true },
    { path: 'C:\\app\\msn.exe', args: ['--other'], enabled: false }
  ]

  assert.equal(matchLaunchItem(items, TARGET)?.enabled, true)
  assert.equal(matchLaunchItem([{ path: 'C:\\app\\msn.exe', args: ['--other'] }], TARGET), null)
  assert.equal(matchLaunchItem(undefined, TARGET), null)
})

// --- controller -------------------------------------------------------------

/**
 * A stand-in for Electron's `app` that records every registration and can be told to refuse
 * changes, the way a locked-down machine would.
 */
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

const PACKAGED_LAUNCHER = {
  platform: 'win32',
  isPackaged: true,
  execPath: PACKAGED_EXE,
  argv: [PACKAGED_EXE]
}

test('enabling a login item registers it and reports the confirmed state', () => {
  const app = fakeApp()
  const controller = createLoginItemController(app, PACKAGED_LAUNCHER)

  const result = controller.setEnabled(true)

  assert.equal(result.requested, true)
  assert.equal(result.effective, true)
  assert.equal(result.accepted, true)
  assert.deepEqual(app.calls, [{ openAtLogin: true, path: PACKAGED_EXE, args: [STARTUP_MARKER] }])
})

test('disabling a login item removes it and reports the confirmed state', () => {
  const app = fakeApp()
  const controller = createLoginItemController(app, PACKAGED_LAUNCHER)
  controller.setEnabled(true)

  const result = controller.setEnabled(false)

  assert.equal(result.requested, false)
  assert.equal(result.effective, false)
  assert.equal(result.accepted, true)
  assert.deepEqual(app.calls.at(-1), { openAtLogin: false, path: PACKAGED_EXE, args: [STARTUP_MARKER] })
})

test('a change Windows refuses is not reported as success', () => {
  const app = fakeApp({ refuse: true })
  const controller = createLoginItemController(app, PACKAGED_LAUNCHER)

  const result = controller.setEnabled(true)

  assert.equal(result.requested, true)
  assert.equal(result.effective, false)
  assert.equal(result.accepted, false)
})

test('setEnabled follows the effective state when the change is registered but will not launch', () => {
  // Windows accepted the entry (`openAtLogin: true`) but the item is disabled, so it will not
  // actually launch. The three-signal conjunction makes that `effective: false`, and acceptance
  // must follow the effective state rather than the request.
  const calls = []
  const app = {
    setLoginItemSettings(options) {
      calls.push(options)
    },
    getLoginItemSettings(options) {
      return {
        openAtLogin: true,
        executableWillLaunchAtLogin: false,
        launchItems: [{ path: options.path, args: options.args, enabled: false }]
      }
    }
  }
  const controller = createLoginItemController(app, PACKAGED_LAUNCHER)

  const result = controller.setEnabled(true)

  assert.equal(result.requested, true)
  assert.equal(result.effective, false)
  assert.equal(result.accepted, false)
  assert.equal(calls.length, 1)
})

test('the query inspects the same identity that development registration wrote', () => {
  const app = fakeApp()
  const execPath = 'C:\\repo\\node_modules\\electron\\dist\\electron.exe'
  const controller = createLoginItemController(app, {
    platform: 'win32',
    isPackaged: false,
    execPath,
    argv: [execPath, '.']
  })

  controller.setEnabled(true)

  assert.equal(app.calls.length, 1)
  assert.equal(app.calls[0].path, execPath)
  assert.deepEqual(app.calls[0].args, [resolve('.'), STARTUP_MARKER])
})

test('off Windows the controller reads and writes nothing', () => {
  const app = fakeApp()
  const controller = createLoginItemController(app, {
    platform: 'darwin',
    isPackaged: true,
    execPath: '/Applications/Medieval Sticky Notes.app',
    argv: ['x']
  })

  assert.deepEqual(controller.getEffectiveState(), {
    openAtLogin: false,
    executableWillLaunchAtLogin: false,
    launchItemEnabled: null,
    effective: false
  })

  const result = controller.setEnabled(true)
  assert.equal(app.calls.length, 0)
  assert.equal(result.effective, false)
  assert.equal(result.accepted, false)
})
