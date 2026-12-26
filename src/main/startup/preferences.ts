/**
 * The global startup preference (Phase 9B1).
 *
 * The user's decision "start Medieval Sticky Notes when I sign in to Windows" has to live in
 * two places at once: the Windows login item (see `loginItem.ts`), which is what actually
 * launches the application, and `Settings/preferences.json`, which the dashboard will read to
 * draw its toggle. Windows is authoritative - the user can turn the item off in Task Manager
 * without the application ever seeing it - so the stored value is a *mirror* that is brought
 * back into line with the OS on every launch.
 *
 * This module is deliberately **Electron-free and filesystem-free**: it shapes and reads plain
 * objects. The read/write itself is done by the caller through the store it already has, so
 * the merge rules can be unit-tested with ordinary objects instead of a temporary folder.
 *
 * Rules that must not be broken:
 *
 *  - Read-merge-write. The preferences object is never replaced with only the startup field;
 *    `schemaVersion`, every other root key and every other `startup` key survive.
 *  - No schema migration. The file keeps `schemaVersion: 1`.
 *  - A corrupt file is never overwritten. If `readPreferences()` reports invalid JSON the
 *    mirror is left alone (the user's other data may still be recoverable) and the OS state is
 *    used for this launch only.
 */

/** The `startup` section of `Settings/preferences.json`. */
export const STARTUP_SECTION = 'startup'

/** The key inside `startup` that mirrors the Windows login item. */
export const OPEN_AT_LOGIN_KEY = 'openAtLogin'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The stored `startup.openAtLogin`, or `null` when it has never been written.
 *
 * `null` (rather than `false`) is the "no opinion yet" value: it is what tells the reconciler
 * to *seed* the mirror from the OS instead of treating the absence as a deliberate "off".
 */
export function readStartupPreference(preferences: Record<string, unknown>): boolean | null {
  const section = preferences[STARTUP_SECTION]
  if (!isRecord(section)) return null
  const value = section[OPEN_AT_LOGIN_KEY]
  return typeof value === 'boolean' ? value : null
}

/**
 * A copy of `preferences` with `startup.openAtLogin` set to `openAtLogin`.
 *
 * The input object is not mutated, an existing non-object `startup` value is replaced rather
 * than spread, and every other root key and `startup` key is carried across untouched.
 */
export function withStartupPreference(
  preferences: Record<string, unknown>,
  openAtLogin: boolean
): Record<string, unknown> {
  const existingSection = preferences[STARTUP_SECTION]
  const section = isRecord(existingSection) ? { ...existingSection } : {}
  section[OPEN_AT_LOGIN_KEY] = openAtLogin
  return { ...preferences, [STARTUP_SECTION]: section }
}

export type StartupDecisionReason = 'seeded' | 'reconciled' | 'unchanged'

export interface StartupDecision {
  /** The value that should be in effect after this decision. */
  openAtLogin: boolean
  /** Why the decision was made. */
  reason: StartupDecisionReason
  /** The object to write, or `null` when the mirror already agrees and nothing need change. */
  write: Record<string, unknown> | null
}

/**
 * Decide what `startup.openAtLogin` should be, given what is stored and what Windows reports.
 *
 * Windows wins. A mirror that has never been written is seeded; one that disagrees with the OS
 * is corrected (the user may have disabled the item from Task Manager); one that agrees is left
 * untouched so an unchanged launch writes nothing.
 */
export function decideStartupPreference(
  preferences: Record<string, unknown>,
  effective: boolean
): StartupDecision {
  const stored = readStartupPreference(preferences)
  if (stored === null) {
    return {
      openAtLogin: effective,
      reason: 'seeded',
      write: withStartupPreference(preferences, effective)
    }
  }
  if (stored !== effective) {
    return {
      openAtLogin: effective,
      reason: 'reconciled',
      write: withStartupPreference(preferences, effective)
    }
  }
  return { openAtLogin: effective, reason: 'unchanged', write: null }
}

/** The storage surface this module needs; satisfied by `NoteStore` and by test doubles. */
export interface PreferenceStore {
  readPreferences(): Promise<{
    preferences: Record<string, unknown>
    error?: { code: string; message: string; file: string }
  }>
  writePreferences(values: Record<string, unknown>): Promise<void>
}

export type StartupReconcileReason = StartupDecisionReason | 'corrupt' | 'write-failed'

export interface StartupReconcileResult {
  /** The startup value that is in effect for this launch. */
  openAtLogin: boolean
  reason: StartupReconcileReason
  /** Whether the mirror on disk was updated. */
  written: boolean
  /** The error message when the reason is `corrupt` or `write-failed`. */
  error?: string
}

/** Where the reconciliation reports what it did; narrowed so tests can pass a spy. */
export interface StartupLogger {
  error(message: string): void
}

/**
 * Bring the stored `startup.openAtLogin` mirror into line with what Windows reports.
 *
 * The read is done once. When the file cannot be parsed the mirror is *not* written - the
 * remaining preference data may still be recoverable and clobbering it would be worse than a
 * stale startup flag - and the OS value is used for this launch. When a write is needed but
 * fails, the failure is logged and reported rather than thrown, because a startup preference
 * is not worth crashing the application over.
 */
export async function reconcileStartupPreference(
  store: PreferenceStore,
  effective: boolean,
  logger: StartupLogger = console
): Promise<StartupReconcileResult> {
  const { preferences, error } = await store.readPreferences()

  if (error) {
    logger.error(
      `[medieval-sticky-notes] preferences are unreadable (${error.code}) ${error.file}: ` +
        `${error.message} - keeping the file and using the Windows login state for this launch`
    )
    return { openAtLogin: effective, reason: 'corrupt', written: false, error: error.message }
  }

  const decision = decideStartupPreference(preferences, effective)
  if (!decision.write) {
    return { openAtLogin: decision.openAtLogin, reason: decision.reason, written: false }
  }

  try {
    await store.writePreferences(decision.write)
  } catch (writeError) {
    const message = writeError instanceof Error ? writeError.message : String(writeError)
    logger.error(`[medieval-sticky-notes] could not save the startup preference: ${message}`)
    return {
      openAtLogin: decision.openAtLogin,
      reason: 'write-failed',
      written: false,
      error: message
    }
  }

  return { openAtLogin: decision.openAtLogin, reason: decision.reason, written: true }
}
