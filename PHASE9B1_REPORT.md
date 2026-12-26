# Phase 9B1 — Windows Login Integration Foundation

Report for the first part of the approved Phase 9 startup architecture: Windows login-item
integration, global preference persistence, single-instance protection, startup-launch
detection, and focus-safe dashboard opening.

Out of scope and deliberately **not** implemented here: automatic note restoration and any
global or per-note startup UI.

No commits were made.

> **Correction (Phase 9B1-Correction).** The effective-state calculation was tightened to
> require the exact login-item registration as well. It is now
> `openAtLogin && executableWillLaunchAtLogin && (launchItemEnabled ?? true)`, instead of
> `executableWillLaunchAtLogin && (launchItemEnabled ?? true)`. This closes a gap where another
> login item launching the same executable with different arguments could make this application
> appear enabled even though its own entry was absent. The `null` fallback for
> `launchItemEnabled` is preserved but never bypasses a false `openAtLogin`. See §2 and §4 for
> the updated behaviour and §8 for the added tests. Login-item identity, preference
> reconciliation, single-instance handling, dashboard focus, and all Phase 8B/8B3 code are
> unchanged.

---

## 1. Files changed

**Created**

| File | Purpose |
| --- | --- |
| `src/main/startup/loginItem.ts` | Electron-free wrapper for the Windows login item: one shared identity helper, argument construction, launch-item matching, effective-state reporting, and a controller whose `setEnabled` re-queries instead of assuming success. |
| `src/main/startup/preferences.ts` | Electron-free and filesystem-free startup-preference shaping: read-merge-write, first-run seeding, reconciliation, and corruption-safe reconciliation. |
| `src/main/startup/secondInstance.ts` | The deferred-activator gate that queues a `second-instance` request until startup is ready and coalesces early requests. |
| `src/main/startup/loginItem.test.mjs` | 14 unit tests (injected fakes; no real registry access). |
| `src/main/startup/preferences.test.mjs` | 12 unit tests (in-memory store doubles). |
| `src/main/startup/secondInstance.test.mjs` | 5 unit tests. |

**Modified**

| File | Change |
| --- | --- |
| `src/main/index.ts` | `launchedAtLogin()`, `reconcileStartup()`, a `startApplication()` that now contains the whole startup sequence, the deferred second-instance activator, and the trailing `requestSingleInstanceLock()` gate. |
| `src/main/windows/dashboard.ts` | Added `OpenDashboardOptions { focus?: boolean }` and honoured it in `openDashboard()` in both the existing-window and the `ready-to-show` branches. |
| `package.json` | Registered the three new test files in the `test` script. |

`git status --short` confirms exactly: `M package.json`, `M src/main/index.ts`,
`M src/main/windows/dashboard.ts`, `?? src/main/startup/` (plus the earlier Phase 9A report).

No dependencies were added. No new build/config files were introduced.

---

## 2. Login-item behaviour in packaged and development modes

The module owns one **identity** — the executable and arguments that identify this
application's login item — and always derives both registration and querying from it.

- **Packaged** (`app.isPackaged === true`): the executable *is* the application, so the target
  is `process.execPath` with the single fixed argument `--startup`. Windows launches the app
  directly.
- **Development** (`app.isPackaged === false`): `process.execPath` is the shared Electron
  binary, which on its own opens bare Electron, not this project. This repository starts the
  application the way `electron-vite` does (`electron .`), so the project directory is passed
  as the first argument: `electron <app-directory> --startup`. The directory is taken from
  `process.argv[1]` (electron-vite spawns `electron` with `'.'`) and resolved to an absolute
  path. This is the documented "run an app directory" form, so the login item launches the
  project rather than bare Electron.

`loginItemTarget(launcher)` in `src/main/startup/loginItem.ts` is the single helper that
produces `{ path, args }` for either mode; `registrationOptions()` and `queryOptions()` both
read from that one target object, so a query can never measure a different entry than the one
that was written.

Off Windows (`process.platform !== 'win32'`) the controller reads and writes nothing and
reports an all-false state.

The marker is the compile-time constant `STARTUP_MARKER = '--startup'`. No user-controlled
value is ever interpolated into the arguments.

### Effective-state reporting

`describeLoginItemState()` requires **all three** signals to agree:

- `openAtLogin` — *our* registry entry exists (this exact executable and these exact arguments).
- `executableWillLaunchAtLogin` — Windows would launch the executable at sign-in and its run
  key is not deactivated. Electron folds Task Manager's approval of the run key into this, but
  by design it ignores `args`.
- `launchItemEnabled` — the `enabled` flag of the `launchItems` entry matched on our exact
  path and arguments, or `null` when Electron reports no such entry.

```
effective = openAtLogin && executableWillLaunchAtLogin && (launchItemEnabled ?? true)
```

`openAtLogin` is required precisely because `executableWillLaunchAtLogin` ignores `args`: another
login item could launch the same executable with different arguments and make the executable
signal true while our own item is absent. The `null` fallback for the launch-item flag is still
honoured when Electron reports no matching entry, but it never bypasses a false `openAtLogin`.

Off Windows there is no such entry, so the state is all-false.

---

## 3. Exact arguments used for registration and querying

One helper produces the identity; both operations use it verbatim.

| Mode | `path` | `args` |
| --- | --- | --- |
| Packaged | `process.execPath` (the packaged executable) | `["--startup"]` |
| Development | `process.execPath` (the shared Electron binary) | `[<resolved project directory from argv[1]>, "--startup"]` |

- Registration: `app.setLoginItemSettings({ openAtLogin, path, args })`.
- Querying: `app.getLoginItemSettings({ path, args })`.

The `path` and `args` in both calls are the *same object fields* from the same
`LoginItemTarget`, so query identity matches registration identity exactly. The fixed marker
`--startup` is a literal constant in both.

`loginItem.test.mjs` asserts that the development registration identity equals the development
query identity, and that only the fixed marker (never `--startup=1` or similar) is recognised.

---

## 4. How Task Manager disabled-state detection works

A registry entry can still be present in `HKCU\...\Run` while the user has disabled it for
Task Manager / Startup Apps. Presence alone is therefore not permission to launch.

Detection consults three signals, all of which must agree:

1. `openAtLogin` — our exact executable-and-arguments entry is registered. This guards against
   the case `executableWillLaunchAtLogin` cannot see: a *different* login item launching the
   same executable with different arguments.
2. `executableWillLaunchAtLogin` — false when Windows will not launch the executable at sign-in
   (for example the run key was deactivated).
3. The matching `launchItems` entry's `enabled` flag — Electron documents this as "startup
   approved and therefore shows as enabled in Task Manager and Windows settings". Matching is
   done by `matchLaunchItem()`: the path is compared case-insensitively (Windows paths are
   case-insensitive) and the arguments are compared position by position (order is
   significant).

`effective` is true only when our entry exists **and** Windows would actually launch the
executable **and** our entry is not flagged disabled. A run-key entry that the user disabled in
Task Manager is therefore reported as **not effective**.

When enabling or disabling, `controller.setEnabled(enabled)` follows the required sequence:

1. Request the change with `app.setLoginItemSettings(registrationOptions(target, enabled))`.
2. Query the OS again through `getEffectiveState()` using the **same** identity.
3. Return the actual effective state.
4. `accepted` is `state.effective === enabled`. A refused or policy-blocked change (the
   `refuse: true` fake in the tests) yields `accepted: false`, never a false success.

---

## 5. Preference persistence and corruption handling

The mirror lives at `Documents/Medieval Sticky Notes/Settings/preferences.json` under
`startup.openAtLogin`.

- **Read-merge-write only.** `withStartupPreference()` returns a new object: `schemaVersion`,
  every other root key, and every other key inside `startup` are carried across untouched. The
  preferences object is never replaced with only the startup field.
- **First run seeding.** `readStartupPreference()` returns `null` (never written) rather than
  `false`, so a missing preference is *seeded* from the effective Windows state instead of
  being treated as a deliberate "off".
- **OS is authoritative.** On subsequent launches a stored value that disagrees with Windows is
  corrected (`reconciled`), because the user may have changed the item in Task Manager. An
  agreeing value writes nothing (`unchanged`, `write: null`).
- **No schema migration.** The file keeps `schemaVersion: 1`.
- **Corruption safety.** `reconcileStartupPreference()` reads once. When `readPreferences()`
  reports an error (invalid JSON), it does **not** overwrite the file: it logs
  `preferences are unreadable (<code>) <file>: <message> - keeping the file and using the
  Windows login state for this launch`, returns `reason: 'corrupt'`, `written: false`, and uses
  the OS state for this launch only. Unknown existing data is left intact.
- A write failure is logged and reported (`reason: 'write-failed'`, `written: false`) rather
  than thrown — a startup flag is not worth crashing over.

Observed on this machine during verification: `preferences.json` is now
`{ "schemaVersion": 1, "startup": { "openAtLogin": false } }`, i.e. seeded from the current
effective Windows state (`false`) while preserving `schemaVersion`.

---

## 6. Single-instance behaviour

`src/main/index.ts` ends with:

```ts
if (app.requestSingleInstanceLock()) {
  void startApplication()
} else {
  app.quit()
}
```

- Only the lock winner runs `startApplication()`, which initialises storage and creates the
  dashboard. A losing process calls `app.quit()` and never enters the normal startup path, so
  it cannot create storage or windows.
- `second-instance` is handled by a deferred activator: `createDeferredActivator(() =>
  openDashboard({ focus: true }))`. Before startup is ready, a request is remembered; after
  `secondInstance.markReady()` (the last step of `startApplication`), the queued request is
  replayed exactly once. Any number of early requests coalesce into a single activation, so the
  dashboard is never created twice.
- Once ready, a second launch focuses the existing dashboard rather than building a second one.
- Normal manual-launch behaviour is preserved: the startup sequence is unchanged apart from
  being moved inside `startApplication()`.

---

## 7. Manual versus sign-in dashboard focus behaviour

`openDashboard(options)` gained one option, `focus`, defaulting to `true`:

- **Manual launch / taskbar / second instance** (`focus: true`, the default): existing behaviour
  is preserved byte-for-byte — `existing.show(); existing.focus()` when the window already
  exists, and `window.show()` in `ready-to-show` when it is created.
- **Windows sign-in launch** (`focus: false`, driven by `launchedAtLogin()`): the window is
  shown *inactively* — `existing.showInactive()` when it exists, `window.showInactive()` in
  `ready-to-show` when it is created — so the dashboard appears without pulling the keyboard
  away from whatever the user was doing. If the dashboard already exists it is not accidentally
  activated.

Nothing else about the dashboard changed (1000×720, min 620×460, X→minimise,
`releaseDashboard`). Note-window creation, desktop attachment, `showInactive()` for notes,
`focusNoteWindow()`, and all Phase 8B/8B3 Win32 focus code are untouched.

---

## 8. Test results

All commands were run from `c:\Users\Thricey Leow\ManuscrIt`.

| Command | Result |
| --- | --- |
| `npm run typecheck` | exit 0 |
| `npm test` | **394 tests, 394 passed, 0 failed** (0 cancelled, 0 skipped, 0 todo), ~4.0 s |
| `npm run build` | exit 0 (typecheck + electron-vite build: main, preload, renderer) |
| `npm run verify` | exit 0 |

Individual verification harnesses (run separately, as required):

| Harness | Passed | Failed |
| --- | --- | --- |
| desktop | 44 | 0 |
| editor | 142 | 0 |
| dashboard | 21 | 0 |
| paper | 146 | 0 |
| smoke | 38 | 0 |
| **Total** | **391** | **0** |

New focused tests: **35** (18 `loginItem` + 12 `preferences` + 5 `secondInstance`). Reconciled
against the baseline: **359** before Phase 9B1, **390** after the initial 9B1 work (+31 = 14 + 12
+ 5), and **394** after the 9B1-Correction (+4 new test functions in `loginItem.test.mjs`).

The focused tests cover: preference read-merge-write preserving unrelated keys; missing
preference seeded from the OS state; existing preference reconciled with the OS state;
invalid preferences JSON handled without silent destructive overwrite; packaged and development
login-item argument construction; matching query and registration options; startup-marker
detection (including rejection of `--startup=1`); Task Manager disabled-state reporting; a
refused change not reported as success; and single-instance startup flow with queued /
coalesced second-instance behaviour.

The 9B1-Correction specified six effective-state scenarios, but scenarios and *new test
functions* are not the same count: it added **4 new test functions**, while 3 of the 6 scenarios
were already covered by existing functions that were renamed to make the mapping explicit.

- New state functions (3): (1) `openAtLogin=false` + `executableWillLaunch=true` + no launch
  item → false; (2) `openAtLogin=false` + executable + matching enabled launch item → false;
  (5) registered but the matching launch item disabled → false.
- New controller function (1): `setEnabled()` reports `accepted: false` when a registered change
  would not launch.
- Already-covered scenarios, renamed (3): (3) all three true → true; (4) `openAtLogin=true` +
  not executable → false; (6) registered + executable + no launch item reported → true (the
  documented fallback).

So `loginItem.test.mjs` grew from 14 to 18 functions (its 4 new functions), and those 4 are what
take the project total from 390 to 394.

Safety of the tests:

- The login-item tests use injected fakes (`fakeApp`) and never call Electron's real `app`, so
  no registry entry is written. The developer machine's real login-item setting was not changed
  by any test.
- The preference tests use in-memory store doubles; the second-instance tests are pure.
- The real-Electron harnesses (`npm run verify`) create and then delete only their own scratch
  notes; no test deletes the user's note library. The startup integration ran and logged, in
  every harness launch: `login item: openAtLogin=false executableWillLaunch=false effective=false`
  — a read-only query.

---

## 9. Limitations and unverified behaviour

- **The sign-in launch itself was not exercised end-to-end.** Verifying it requires an actual
  Windows sign-out/sign-in (or a reboot) with the login item registered. All login-item tests
  use fakes and never write to the real registry, so the real `openAtLogin`/launch-item
  behaviour of Windows was observed only as a read.
- **Packaged-mode launch was not exercised.** No packaged build was produced or run in this
  phase; the packaged target is asserted by unit test only.
- **Task Manager disabled-state detection relies on Electron's `launchItems` array.** When
  Electron does not report a matching entry, `launchItemEnabled` is `null`, which only relaxes
  that third condition. `effective` still requires both `openAtLogin` (our exact
  executable-and-arguments entry exists) and `executableWillLaunchAtLogin` (Windows would launch
  the executable); the `null` fallback never makes an otherwise-false state effective. The
  precise `enabled` semantics on a machine where a policy (as opposed to the user) disables the
  item were not tested here.
- **`setEnabled()` has no live call site yet.** Nothing in this phase calls it — the global UI
  belongs to a later phase — so it is covered by unit tests only, not by a real enable/disable
  round-trip against Windows.
- **The development login item depends on `process.argv[1]` being the project directory**, which
  is how `electron-vite` launches (`electron .`). A launch form that does not put the app
  directory at `argv[1]` would produce a different development identity; that fallback
  (`?? '.'`) is a unit-tested default, not a real-machine behaviour.
- **Restoration of notes, the per-note "Display on Startup" UI, and the global startup UI are
  intentionally absent** (later phases). No note windows are opened at startup by this phase.

---

*End of Phase 9B1. No commits were made. Awaiting review.*
