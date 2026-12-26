/**
 * Windows login-item integration (Phase 9B1).
 *
 * The application can start itself when the user signs in to Windows. Electron exposes this
 * through `app.setLoginItemSettings()` / `app.getLoginItemSettings()`, which on Windows write
 * and read a `HKEY_CURRENT_USER\...\Run` entry. This module owns the *identity* of that entry
 * - the exact executable and arguments - and reports what Windows will actually do with it.
 *
 * Everything here is deliberately **Electron-free**: the functions only describe an entry and
 * interpret a settings object, and the one function that talks to Electron takes the app in as
 * a parameter. That keeps the module loadable by `node --test` with TypeScript type stripping,
 * so the argument construction and the state reporting are covered by plain unit tests rather
 * than only by a machine that has to sign in and out.
 *
 * One identity, two uses
 * ----------------------
 * The same {@link LoginItemTarget} is used for registering and for querying, so the query can
 * never look at a different entry than the one that was written. `registrationOptions` and
 * `queryOptions` therefore derive from a single helper, {@link loginItemTarget}.
 *
 * Packaged vs development
 * -----------------------
 * In a packaged build the executable *is* the application, so the target is simply
 * `process.execPath` plus the `--startup` marker.
 *
 * In development `process.execPath` is the shared Electron binary, which on its own opens bare
 * Electron rather than this project. This repository starts the application the way
 * `electron-vite` does - `electron .` - so the project directory is passed as the first
 * argument (`electron <app> --startup`), exactly the documented "run an app directory" form.
 * The directory comes from `process.argv[1]` (electron-vite spawns `electron` with `'.'`), and
 * no user-controlled value is ever placed in the arguments - the marker is a fixed literal.
 */

import { resolve } from 'node:path'

/**
 * The fixed marker the login item adds to its arguments.
 *
 * A sign-in launch therefore arrives as `process.argv` containing `--startup`, which is how
 * the process tells how it was started (see {@link isStartupLaunch}). It is a compile-time
 * constant and never built from user input.
 */
export const STARTUP_MARKER = '--startup'

/** The subset of `app.getLoginItemSettings()` this module reads (Windows). */
export interface WindowsLoginItemSettings {
  /** `true` if the app is registered to open at login. */
  openAtLogin?: boolean
  /**
   * `true` if the executable would launch at login with *any* arguments, and its run key is
   * not deactivated. This is the value that reflects the user's Task Manager approval.
   */
  executableWillLaunchAtLogin?: boolean
  /** Every login entry Electron knows about (Windows), ours among them. */
  launchItems?: LoginItemEntry[]
}

/** One entry of the Windows `launchItems` array, as Electron reports it. */
export interface LoginItemEntry {
  name?: string
  path?: string
  args?: readonly string[] | string
  /** `true` if the registry key is "startup approved" (shown as enabled in Task Manager). */
  enabled?: boolean
}

/** The exact executable and arguments that identify this application's login item. */
export interface LoginItemTarget {
  path: string
  args: string[]
}

/** Everything needed to build the login-item identity, injected so the module stays pure. */
export interface LoginItemLauncher {
  platform: NodeJS.Platform
  isPackaged: boolean
  execPath: string
  argv: readonly string[]
}

/** Options passed to `app.setLoginItemSettings()` when registering the login item. */
export interface RegistrationOptions {
  openAtLogin: boolean
  path: string
  args: string[]
}

/** Options passed to `app.getLoginItemSettings()` when querying the login item. */
export interface QueryOptions {
  path: string
  args: string[]
}

/**
 * The login-item identity for this run: the executable to launch and the arguments to pass.
 *
 * Development adds the project directory as the first argument because `process.execPath` is
 * the shared Electron binary there; a packaged build launches its own executable, so the
 * marker is the only argument.
 */
export function loginItemTarget(launcher: LoginItemLauncher): LoginItemTarget {
  if (launcher.isPackaged) {
    return { path: launcher.execPath, args: [STARTUP_MARKER] }
  }
  const appDirectory = resolve(launcher.argv[1] ?? '.')
  return { path: launcher.execPath, args: [appDirectory, STARTUP_MARKER] }
}

/** The exact options to register (or remove) the login item with. */
export function registrationOptions(
  target: LoginItemTarget,
  openAtLogin: boolean
): RegistrationOptions {
  return { openAtLogin, path: target.path, args: target.args }
}

/**
 * The exact options to query the login item with.
 *
 * Identical `path` and `args` to {@link registrationOptions}, so the query measures the entry
 * that was written rather than whatever Electron would default to. The result is the same
 * {@link LoginItemTarget} produced by {@link loginItemTarget}.
 */
export function queryOptions(target: LoginItemTarget): QueryOptions {
  return { path: target.path, args: target.args }
}

/**
 * Whether this process was started by the login item.
 *
 * This only describes how *this* process was launched; it says nothing about whether startup
 * is currently enabled. The two are kept separate on purpose (see the Phase 9B1 brief): the
 * marker is a fact about the launch, the preference is a setting.
 */
export function isStartupLaunch(argv: readonly string[]): boolean {
  return argv.includes(STARTUP_MARKER)
}

/** The truth the application should act on. */
export interface LoginItemState {
  /** The registry entry exists (Electron's `openAtLogin`). */
  openAtLogin: boolean
  /** Windows will launch the executable at sign-in. */
  executableWillLaunchAtLogin: boolean
  /** Our matching `launchItems` entry's Task Manager enabled flag, or `null` if unreported. */
  launchItemEnabled: boolean | null
  /** Registered *and* not disabled by the user: what the login item will actually do. */
  effective: boolean
}

function normalizeArgs(value: readonly string[] | string | undefined): string[] {
  if (Array.isArray(value)) return [...value]
  if (typeof value === 'string') return value.length === 0 ? [] : value.split(/\s+/).filter(Boolean)
  return []
}

/**
 * The `launchItems` entry that is our login item, matched on the same path and arguments used
 * to register it, or `null` when Electron does not report one.
 *
 * The path comparison is case-insensitive because Windows paths are; the argument order is
 * significant, so it is compared position by position.
 */
export function matchLaunchItem(
  items: readonly LoginItemEntry[] | undefined,
  target: LoginItemTarget
): LoginItemEntry | null {
  if (!items) return null
  const wantedPath = target.path.toLowerCase()
  for (const item of items) {
    if (typeof item.path !== 'string' || item.path.toLowerCase() !== wantedPath) continue
    const args = normalizeArgs(item.args)
    if (args.length !== target.args.length) continue
    if (args.every((argument, index) => argument === target.args[index])) return item
  }
  return null
}

/**
 * Interpret a `getLoginItemSettings()` result for our login item.
 *
 * Three signals are consulted, and all of them must agree:
 *
 *  - `openAtLogin` is `true` only when *our* registry entry - this exact executable and these
 *    exact arguments - exists at all. It is required because `executableWillLaunchAtLogin`
 *    ignores `args`: another login item could launch the same executable with different
 *    arguments and make the executable signal true while our own item is absent.
 *  - `executableWillLaunchAtLogin` already folds in the Task Manager approval of the run key
 *    (Electron reports it as `false` when the entry has been disabled), but by design it
 *    ignores the arguments, so it answers "would this executable launch at all?".
 *  - The `launchItems` entry for our exact path and arguments carries the same approval as a
 *    plain `enabled` flag, and is the closest thing to "what Task Manager shows for our entry".
 *
 * The `null` fallback for the launch-item flag is preserved when Electron reports no matching
 * entry, but it never bypasses a false `openAtLogin`. A registry entry that still exists but
 * that the user disabled is therefore reported as *not* effective: presence of the entry is not
 * permission to launch.
 */
export function describeLoginItemState(
  settings: WindowsLoginItemSettings,
  target: LoginItemTarget
): LoginItemState {
  const openAtLogin = settings.openAtLogin === true
  const executableWillLaunchAtLogin = settings.executableWillLaunchAtLogin === true
  const item = matchLaunchItem(settings.launchItems, target)
  const launchItemEnabled = item && typeof item.enabled === 'boolean' ? item.enabled : null

  return {
    openAtLogin,
    executableWillLaunchAtLogin,
    launchItemEnabled,
    effective: openAtLogin && executableWillLaunchAtLogin && (launchItemEnabled ?? true)
  }
}

/** The Electron surface this module needs; satisfied by the real `app` and by test doubles. */
export interface LoginItemApp {
  setLoginItemSettings(settings: RegistrationOptions): void
  getLoginItemSettings(options: QueryOptions): WindowsLoginItemSettings
}

/** The outcome of a requested change: the effective state plus whether it was accepted. */
export interface LoginItemChange extends LoginItemState {
  /** What the caller asked for. */
  requested: boolean
  /** `true` only when Windows reports the requested state afterwards. */
  accepted: boolean
}

export interface LoginItemController {
  /** The identity this controller manages, exposed for logging and for later phases. */
  readonly target: LoginItemTarget
  /** What Windows currently reports, or an all-false state off Windows. */
  getEffectiveState(): LoginItemState
  /** Request a change, re-query with the same identity, and report the truth. */
  setEnabled(enabled: boolean): LoginItemChange
}

/** The state reported on platforms without a Windows login item. */
const OFF_WINDOWS_STATE: LoginItemState = {
  openAtLogin: false,
  executableWillLaunchAtLogin: false,
  launchItemEnabled: null,
  effective: false
}

/**
 * Build a controller around one login item.
 *
 * `setEnabled` never reports success on its own: it requests the change, then queries the OS
 * again through the *same* identity and returns what Windows now says. A caller that asks for
 * `true` on a machine where the change did not stick (a policy, a locked-down profile) sees
 * `accepted: false` and `effective: false` rather than a false success.
 */
export function createLoginItemController(
  app: LoginItemApp,
  launcher: LoginItemLauncher
): LoginItemController {
  const target = loginItemTarget(launcher)
  const supported = launcher.platform === 'win32'

  function getEffectiveState(): LoginItemState {
    if (!supported) return OFF_WINDOWS_STATE
    return describeLoginItemState(app.getLoginItemSettings(queryOptions(target)), target)
  }

  function setEnabled(enabled: boolean): LoginItemChange {
    if (supported) {
      app.setLoginItemSettings(registrationOptions(target, enabled))
    }
    const state = getEffectiveState()
    return { ...state, requested: enabled, accepted: state.effective === enabled }
  }

  return { target, getEffectiveState, setEnabled }
}
