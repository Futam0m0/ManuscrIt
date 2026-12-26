/**
 * The global startup setting, shared between the main process, the preload bridge and the
 * dashboard (Phase 9B3).
 *
 * "Launch when Windows starts" is a fact about the operating system, not about a note: it is
 * the Windows login item (see `src/main/startup/loginItem.ts`). These two shapes are the only
 * thing the dashboard is ever told about it - plain, serializable descriptions that carry no
 * executable path, no arguments and no registry detail.
 */

/**
 * What the dashboard is told about the Windows login item.
 *
 * `enabled` is the *effective* state - what Windows will actually do at sign-in - not merely
 * whether a registry entry exists, so a login item the user switched off in Task Manager reads
 * as `enabled: false` with `disabledByUser: true`.
 */
export interface StartupSettingState {
  /** Windows will actually start the application when the user signs in. */
  enabled: boolean
  /** False on a platform with no Windows login item, where the setting cannot be changed. */
  supported: boolean
  /**
   * True when the login item exists but is switched off - the user disabled it in Task Manager,
   * or a policy did. The dashboard can then explain the difference instead of implying the
   * application was never registered.
   */
  disabledByUser: boolean
}

/**
 * The result of asking Windows to change the login item.
 *
 * `accepted` is true only when Windows reports the requested state afterwards, so a change a
 * locked-down machine refuses is never reported as success: the dashboard keeps showing the
 * state that is actually in force and can show `error`.
 */
export interface StartupSettingChange extends StartupSettingState {
  /** What the user asked for. */
  requested: boolean
  /** True only when Windows reports the requested state afterwards. */
  accepted: boolean
  /** Present when the change was refused, phrased for the user. */
  error?: string
}
