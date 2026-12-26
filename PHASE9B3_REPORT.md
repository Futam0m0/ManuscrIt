# Phase 9B3 + 9C — Complete Startup Settings UI

Completion report. This phase added the two remaining user-facing startup settings on top of the
infrastructure built in Phase 9B1 (Windows login item) and Phase 9B2 (automatic note restoration).
The existing infrastructure was **inspected and reused**; no second preferences system, note
schema change, or restoration rewrite was introduced.

> Status: implementation complete, all automated verification green, end-to-end runtime demonstration
> green. **Not committed. Phase 10 not started.** Stopped for review.

---

## 1. Summary of what changed

- **§1 Per-note "Display on Startup":** a toggle was added to each note's existing header controls.
  It drives the already-existing `displayOnStartup` note property through the already-existing
  setter chain. No schema or restoration logic was touched.
- **§2 Global "Launch when Windows starts":** a single setting row was added to the dashboard. It
  reads and writes the Phase 9B1 login item through a thin, Electron-free layer that reports **what
  Windows actually did**, not what was requested.
- **§4 Architecture:** the only new IPC surface is a small, additive `startup:*` pair plus a new
  `startupApi` preload surface, added because the existing `libraryApi`/`noteApi` did not expose the
  global login-item state to the renderer. `libraryApi`'s asserted six-member shape is unchanged.

---

## 2. Files changed

### New files

| File | Purpose |
| --- | --- |
| [startup.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/startup.ts) | Shared renderer/main shapes: `StartupSettingState` (`enabled`, `supported`, `disabledByUser`) and `StartupSettingChange` (`…state`, `requested`, `accepted`, optional `error`). |
| [settings.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/startup/settings.ts) | Electron-free layer over the Phase 9B1 `LoginItemController`. `describeStartupSetting(state, supported)` maps the controller's `LoginItemState` to the shared shape; `createStartupSettings({ controller, platform, store, logger })` exposes `read()` and `setEnabled(enabled)`. `setEnabled` asks the controller to make the change, then reports the **effective** state it returns, keeping the `preferences.json` mirror in step via the existing `decideStartupPreference` rules. |
| [settings.test.mjs](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/startup/settings.test.mjs) | 11 unit tests (fake controller + fake preferences store). Never touches the real registry or real preferences. |

### Modified files

| File | Change |
| --- | --- |
| [index.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts) | Added `startupSettings` (built from the **same** controller instance `reconcileStartup()` already creates), `registerStartupIpc()` with `startup:get-state` and `startup:set-enabled`, plus `STARTUP_UNAVAILABLE`/`STARTUP_UNAVAILABLE_ERROR` fallbacks. `registerStartupIpc()` is called after `registerLibraryIpc()` in `startApplication()`. |
| [preload/index.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/preload/index.ts) | Added the fourth preload surface `startupApi` (`getState`, `setEnabled`) and exposed it via `contextBridge`; the non-isolated `Object.assign` branch already spreads the bridge object. |
| [global.d.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/types/global.d.ts) | Added the `StartupApi` interface and `startupApi` on `Window`. |
| [NoteWindow.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx) | §1 toggle: local optimistic `startupChoice` state, derived `displayOnStartup`, `handleToggleStartup`, and a header button placed first inside `.note__header-actions`. |
| [note.css](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css) | `.note__startup` styling, reusing the shared 22×22 header-button rule and the existing active/dim/hover language. |
| [Dashboard.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/Dashboard.tsx) | §2 setting row: `startupHint()` helper, `startup`/`startupError`/`startupBusy` state, `loadStartup` on mount, `changeStartup(enabled)`, `retryStartup`, the `.dash-setting` row, and a `.dash-notice--error` with a "Try again" button. |
| [dashboard.css](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/dashboard.css) | `.dash-setting`, `.dash-switch` (+ knob, `is-on`, `:disabled`, `:focus-visible`) in the existing dashboard visual language. |
| [package.json](file:///c:/Users/Thricey%20Leow/ManuscrIt/package.json) | Added `src/main/startup/settings.test.mjs` to the `test` script (now 20 test files, 430 tests). |

No other files were touched. The note schema, schema version, and startup restoration code are
unchanged.

---

## 3. UI behavior

### Per-note "Display on Startup" ([NoteWindow.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L422-L442))

- A small sun toggle sits as the **first** control in the note's existing header actions, ahead of
  the quill palette button — inside the existing header, so the editor and the resize handles are
  untouched.
- On: pressed-in / darker (`is-active`), `aria-pressed="true"`. Off: dimmed, `aria-pressed="false"`.
  Tooltips state exactly what each state means.
- Pressing it updates the UI on the same frame (local `startupChoice`) and persists immediately via
  the existing `window.noteApi.setDisplayOnStartup(next)`. If the setter refuses (returns `null`) or
  the IPC rejects, the optimistic value is rolled back, so the control never shows a setting the
  main process is not holding.
- Newly created notes default to **on** (unchanged `createNoteRecord` default); existing notes keep
  whatever they had.
- `onPointerDown` stops propagation like every other header button, so pressing it can never start a
  window drag (Phase 8B/8B3 keyboard-focus and drag behavior preserved).

### Global "Launch when Windows starts" ([Dashboard.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/Dashboard.tsx#L242-L270))

- One plain row in the existing dashboard (no new page, dialog, or abstraction), between the
  toolbar and the existing error notice.
- A switch (`role="switch"`, `aria-checked`) follows the **effective Windows login-item state** the
  main process reports. The hint below it states what Windows will actually do:
  - enabled → "Medieval Sticky Notes starts when you sign in to Windows."
  - off because Task Manager/policy disabled it (`disabledByUser`) → "The Windows startup item is
    switched off (for example in Task Manager)."
  - plain off → "Medieval Sticky Notes will not start with Windows."
  - non-Windows → "Only available on Windows." and the switch is hidden.
- Turning it on/off calls `startupApi.setEnabled()`. The switch only moves to the state the main
  process returns once Windows has been queried; a refusal (`accepted: false`) surfaces the
  understandable error and leaves the control showing the real state. If the IPC itself throws, the
  state is re-read so the control can never claim a change Windows did not make.
- Errors render in the dashboard's existing error-notice style with a "Try again" button.

---

## 4. IPC / API reuse and additions

| Concern | Reused | Added |
| --- | --- | --- |
| Per-note setting | Existing chain `noteManager.setDisplayOnStartup` → IPC `note:set-display-on-startup` → preload `noteApi.setDisplayOnStartup` → `global.d.ts`. **No new IPC.** | Only the UI toggle. |
| Global setting | Phase 9B1 `LoginItemController` + `loginItem.ts`; Phase 9B1/9B2 `preferences.ts` (`decideStartupPreference`, `readPreferences`/`writePreferences`). The **same** controller instance `reconcileStartup()` already owns. | `startup:get-state` + `startup:set-enabled`, the `startupApi` preload surface, and the Electron-free `settings.ts` layer. |

Additions were kept to the minimum needed because the existing infrastructure did **not** expose the
global login-item state to the renderer. `libraryApi`'s six-member shape is deliberately untouched
(it is asserted by `dashboard.mjs`).

---

## 5. Tests and results

| Command | Result |
| --- | --- |
| `npm test` | **430 passed, 0 failed** (20 files), including the new `src/main/startup/settings.test.mjs` — **11 passed, 0 failed**. |
| `npm run typecheck` | **Clean** (exit 0), both `tsconfig.node.json` and `tsconfig.web.json`. |
| `npm run build` | **Succeeded** (typecheck + `electron-vite build`). |
| `npm run verify` (integration harnesses) | desktop **44/0**, editor **142/0**, dashboard **21/0**, paper **146/0**, smoke **38/0**, startup-restore **26/0** — **417 passed, 0 failed** across six harnesses. |

The full desktop suite was run because the phase touches the note window header and dashboard
rendering; all desktop/window-integration harnesses stayed green, confirming Phase 8B/8B3 focus,
desktop attachment, and behind-windows behavior are preserved. No harness file needed editing.

Additional temporary end-to-end demonstration (`scripts/verify/_phase9b3-ui-demo.mjs`, run against
the real built app and the real Windows `Run` key, with throwaway storage): **19 passed, 0 failed**.

---

## 6. Manual verification

Performed by driving the **real built application** (`npx electron .`) and reading the real Windows
`HKCU\…\CurrentVersion\Run` key. Storage was pointed at a throwaway folder via `MSN_STORAGE_DIR`, so
the developer's real note library was never opened, seeded, or rewritten.

1. **Toggle a note's Display on Startup off and back on.** ✅
   New note defaulted to on (`aria-pressed=true`); clicking the header toggle turned it off
   (`aria-pressed=false`, `file.displayOnStartup=false`); clicking again turned it back on
   (`aria-pressed=true`, `file.displayOnStartup=true`). The change persisted to the note's file each
   time.
2. **Restart the application and confirm the expected restoration.** ✅
   With the note left **off** and the app restarted, the log reported
   `startup: restored 0 of 0 note(s) marked "Display on Startup"` and no note window was open. After
   switching it back **on** through the same UI and restarting, the log reported
   `startup: restored 1 of 1 note(s) marked "Display on Startup"` and the note window was open.
3. **Enable and disable Windows login startup.** ✅
   The dashboard switch returned `enabled=false → true → false` via `startupApi.getState()`, and the
   real `Run` key gained, then lost, this application's `--startup` entry accordingly (verified by
   `reg query`).
4. **Confirm the displayed state matches the actual Windows setting.** ✅
   In every step the dashboard's `aria-checked` equalled `startupApi.getState().enabled`, and that
   value matched the presence/absence of this application's own `Run`-key entry.
5. **Confirm existing notes and preferences remain intact.** ✅
   The real `Settings/preferences.json` was byte-identical before and after the demonstration, and
   the login item was returned to its original state; all demonstration notes were confined to the
   throwaway storage and removed at the end.

> **Not performed: a real Windows sign-out / sign-in test.** Because no actual sign-out and sign-in
> was carried out, this report makes **no claim** that Windows launched the application at sign-in.
> What is verified is that the login item is correctly registered/unregistered and that the
> `--startup` launch path restores the correct notes (the existing `startup-restore.mjs` Section 4
> exercises that path).

---

## 7. Remaining limitations

- **No real sign-out/sign-in was performed** (see §6). Sign-in behavior is inferred from the
  correct `Run`-key state and the verified `--startup` restoration path, not observed.
- **Task Manager detection is best-effort.** The application can detect and explain the case where
  the entry exists but Windows will not launch it (`disabledByUser`: `openAtLogin && !effective`). It
  cannot detect every policy-driven suppression Windows may apply.
- The startup setting is Windows-only; off Windows the dashboard hides the switch and explains this.
- Verification ran on this machine's Windows configuration; group policy could change the
  observable `Run`-key behavior elsewhere.
- `scripts/verify/_phase9b3-ui-demo.mjs` was a temporary, evidence-only harness (not part of
  `npm run verify`) and is removed after producing the report.

---

*Do not commit. Do not begin Phase 10. Stop for review.*
