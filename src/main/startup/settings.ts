/**
 * The dashboard's view of the global startup setting (Phase 9B3).
 *
 * The Windows login item is owned by `loginItem.ts` and mirrored into
 * `Settings/preferences.json` by `preferences.ts`. This module is the thin layer between the
 * Phase 9B1 login-item controller and the dashboard: it turns the controller's state into the
 * plain shape the renderer understands and, when the user flips the switch, it asks the
 * controller to make the change and then reports *what Windows actually did* - never what was
 * requested.
 *
 * It is deliberately **Electron-free**: the controller and the preferences store are injected,
 * so the module is loadable by `node --test` with TypeScript type stripping and every rule
 * below is checked against fakes rather than a machine that has to be signed in and out.
 *
 * Two rules that must not be broken:
 *
 *  - Windows is authoritative. The state the dashboard shows is what the controller reports
 *    from the OS, not the request and not a stored preference.
 *  - The preference mirror is kept in step using the existing `preferences.ts` rules
 *    (read-merge-write, no schema migration, a corrupt file left alone); this module adds no
 *    second preferences system and writes nothing of its own.
 */

import type { LoginItemController, LoginItemState } from './loginItem'
import { decideStartupPreference, type PreferenceStore, type StartupLogger } from './preferences.ts'
import type { StartupSettingChange, StartupSettingState } from '../../shared/startup'

/** The message shown when Windows does not end up in the state the user asked for. */
const REFUSED_MESSAGE =
  'Windows did not apply the change. The startup setting may be disabled by Task Manager or by a policy.'

/** Describe a login-item state for the dashboard, given whether the platform supports it. */
export function describeStartupSetting(
  state: LoginItemState,
  supported: boolean
): StartupSettingState {
  return {
    enabled: state.effective,
    supported,
    // The entry exists (`openAtLogin`) but will not actually launch (`effective`): the user -
    // or a policy - switched it off in Task Manager. That is the only state we can detect and
    // explain, and it is worth explaining rather than reading as "not registered".
    disabledByUser: state.openAtLogin && !state.effective
  }
}

export interface StartupSettingsDeps {
  /** The Phase 9B1 controller that owns the login item's identity. */
  controller: LoginItemController
  platform: NodeJS.Platform
  /** The existing preferences store, used only to keep the startup mirror in step. */
  store: PreferenceStore
  logger?: StartupLogger
}

export interface StartupSettings {
  /** What Windows currently reports. */
  read(): StartupSettingState
  /** Ask Windows to enable or disable the login item; resolves to the confirmed result. */
  setEnabled(enabled: boolean): Promise<StartupSettingChange>
}

export function createStartupSettings(deps: StartupSettingsDeps): StartupSettings {
  const supported = deps.platform === 'win32'
  const logger = deps.logger ?? console

  /**
   * Bring the stored mirror into line with the state Windows just reported.
   *
   * The existing `preferences.ts` rules are reused rather than restated: the file is read,
   * merged and only rewritten when it actually disagrees, and a corrupt file is left alone.
   * A failure to update the mirror is logged, never thrown - the login item has already changed
   * and the mirror is corrected again on the next launch.
   */
  async function mirror(openAtLogin: boolean): Promise<void> {
    try {
      const { preferences, error } = await deps.store.readPreferences()
      if (error) return
      const decision = decideStartupPreference(preferences, openAtLogin)
      if (!decision.write) return
      await deps.store.writePreferences(decision.write)
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : String(failure)
      logger.error(`[medieval-sticky-notes] could not save the startup preference: ${message}`)
    }
  }

  return {
    read: () => describeStartupSetting(deps.controller.getEffectiveState(), supported),

    setEnabled: async (enabled) => {
      const change = deps.controller.setEnabled(enabled)
      await mirror(change.effective)
      const state = describeStartupSetting(change, supported)
      return {
        ...state,
        requested: enabled,
        accepted: change.accepted,
        ...(change.accepted ? {} : { error: REFUSED_MESSAGE })
      }
    }
  }
}
