/**
 * Storage-directory resolution (Phase 9B2, corrected).
 *
 * A verification run has to point the whole storage layer at a throwaway folder, so a harness
 * can seed, read and delete notes without ever touching the developer's real
 * `Documents/Medieval Sticky Notes` library. That redirect is powerful - it must never be
 * reachable by an ordinary application process that merely inherited an environment variable,
 * and it must never be reachable by a shipped build at all.
 *
 * So the override is honoured only when **all** of these hold:
 *
 *  - the application is a **development launch** (see {@link isDevelopmentLaunch}) - a genuinely
 *    packaged build is never one;
 *  - the run explicitly declares itself a verification run with `MSN_VERIFY_MODE=1`;
 *  - `MSN_STORAGE_DIR` names a non-empty folder.
 *
 * Anything else resolves to the OS Documents folder. This module is deliberately Electron-free
 * and storage-free - it takes the inputs as plain values - so the whole rule is exercised by
 * plain unit tests rather than by launching the application.
 *
 * ### A note on "development mode"
 *
 * Neither of the obvious signals is trustworthy on this Electron version (45.8.1):
 *
 *  - `app.isPackaged` is **`true` even for an ordinary `electron .` launch** (verified against the
 *    real built app before and after `whenReady()`, and against a throwaway probe app). So
 *    `isPackaged === false` cannot be the development test - it would deny the harness its
 *    throwaway folder - and `isPackaged === true` cannot be the packaged test - it would reject a
 *    development launch.
 *  - `process.defaultApp` is `true` for that same `electron .` launch, but a packaged build started
 *    by handing a path to the default Electron executable can *also* report `defaultApp === true`.
 *    So `defaultApp` alone cannot prove a launch is packaged.
 *
 * The reliable "genuinely packaged" signal is the **application path**: a shipped build runs from
 * inside an `app.asar` archive (`app.getAppPath()` ends in `app.asar`), while a development launch
 * runs from the project directory. {@link isDevelopmentLaunch} therefore gives packaged status
 * precedence - a packaged build is *never* a development launch, whatever its environment claims,
 * even if `process.defaultApp` is unexpectedly `true` - and only then falls back to the
 * `defaultApp` / `isPackaged` pair for the development case.
 */
import { win32 } from 'node:path'

/** What {@link resolveStorageBaseDir} needs to decide; all inputs are passed in, never read here. */
export interface StorageDirOptions {
  /** The OS Documents folder, i.e. `app.getPath('documents')`. */
  documents: string
  /** The process environment to inspect. */
  env: Record<string, string | undefined>
  /** Whether this is a development launch; see {@link isDevelopmentLaunch}. */
  development: boolean
}

/** The Electron signals that {@link isDevelopmentLaunch} reads. */
export interface LaunchSignals {
  /** `process.defaultApp` - `true` when a path was passed to the default Electron executable. */
  defaultApp: boolean
  /** `app.isPackaged` - unreliable here (it is `true` for a development launch too). */
  isPackaged: boolean
  /**
   * `app.getAppPath()` - the application directory. It is inside an `app.asar` archive for a
   * shipped build and the project directory for a development launch.
   */
  appPath: string
}

/** The marker a verification harness sets to declare itself; see {@link VERIFY_MODE_ENV}. */
export const VERIFY_MODE_ENV = 'MSN_VERIFY_MODE'
/** The throwaway-directory override; only honoured in a declared verification run. */
export const STORAGE_DIR_ENV = 'MSN_STORAGE_DIR'
/** The value {@link VERIFY_MODE_ENV} must have. */
export const VERIFY_MODE_MARKER = '1'

/**
 * Whether this is a genuinely packaged, shipped build.
 *
 * Detected from the application path rather than from `app.isPackaged`, because on this Electron
 * version `app.isPackaged` is `true` for a development launch too. A shipped build runs from
 * inside an `app.asar` archive; a development launch runs from the project directory. This is the
 * signal that still holds when a packaged build is started with an unexpected `defaultApp === true`.
 *
 * The test is a whole-path-component comparison against `app.asar`, not a substring search: the
 * final segment of `app.getAppPath()` must *be* `app.asar`. Comparing the basename (case-insensitively,
 * because Windows paths are case-insensitive) means a directory that merely *contains* `app.asar` in
 * its name - `myapp.asar`, `app.asar-backup`, `app.asar-experiments` - is not mistaken for an archive,
 * while the real `…\resources\app.asar` (and an `APP.ASAR` casing variant) is recognised. `win32` is
 * used explicitly so the Windows path semantics are the ones applied.
 */
export function isPackagedBuild(signals: LaunchSignals): boolean {
  return win32.basename(signals.appPath).toLowerCase() === 'app.asar'
}

/**
 * Whether this process is a development launch.
 *
 * Packaged status takes precedence: a genuinely packaged build is never a development launch,
 * whatever its environment claims. Otherwise `process.defaultApp` is the primary signal - it is
 * `true` when Electron was handed an application path (`electron .`) - with `app.isPackaged ===
 * false` accepted as a fallback for any environment where the packaged flag alone is trustworthy.
 */
export function isDevelopmentLaunch(signals: LaunchSignals): boolean {
  if (isPackagedBuild(signals)) return false
  return signals.defaultApp === true || signals.isPackaged === false
}

/**
 * The base directory the note store should be created under.
 *
 * Returns `documents` unless this is a declared, development verification run with a usable
 * `MSN_STORAGE_DIR`. A normal launch - packaged or not - always gets the Documents folder.
 */
export function resolveStorageBaseDir(options: StorageDirOptions): string {
  const { documents, env, development } = options

  // A packaged, shipped build never redirects: the release the user installed always writes to the
  // real Documents folder, regardless of any environment it happens to be launched with.
  if (!development) return documents

  // The override is a verification affordance, not a feature: it must be asked for explicitly.
  if (env[VERIFY_MODE_ENV] !== VERIFY_MODE_MARKER) return documents

  const override = env[STORAGE_DIR_ENV]
  return override && override.length > 0 ? override : documents
}
