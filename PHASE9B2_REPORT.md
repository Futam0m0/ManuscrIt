# Phase 9B2 — Automatic Note Restoration at Startup

Report for the second part of the approved Phase 9 startup architecture: when the application
process starts, put every saved note the user marked **Display on Startup** back on the desktop —
on a manual launch and on a Windows sign-in (`--startup`) launch alike.

Phase 9B1 (Windows login integration, preference persistence, single-instance protection,
startup-launch detection, focus-safe dashboard opening) is the baseline. This phase adds
restoration only; it does not change the login-item system, the single-instance lock, the
dashboard focus rules, the Progman attachment, the Phase 8B/8B3 keyboard fix, note storage, or
the `displayOnStartup` setter.

Out of scope and deliberately **not** implemented: any global or per-note Display on Startup UI,
a dashboard startup toggle, a tray icon, collections, restore-deleted-notes, and packaging.

No commits were made.

> **Correction (Phase 9B2-Correction).** The test storage redirect in `initialiseStorage()` was
> tightened. It previously read `process.env['MSN_STORAGE_DIR'] || app.getPath('documents')`, which
> would let any application process that merely inherited `MSN_STORAGE_DIR` redirect its note
> library. The override is now honoured **only** in a *declared* development verification run:
> `resolveStorageBaseDir()` requires `MSN_VERIFY_MODE=1` **and** a development launch, and a
> packaged build always uses `app.getPath('documents')`. See §1 and §10 for the corrected
> mechanism, §7 for the new focused tests, and §8 for the re-run harness results. Restoration
> behaviour, note storage formats, the Phase 9B1 login integration, and all Phase 8B/8B3 code are
> unchanged.

> **Correction 2 (Phase 9B2-Correction 2 — packaged-build precedence).** A review of the guard found
> that `isDevelopmentLaunch()` could still treat a *packaged* build as development if that build
> reported `process.defaultApp === true`. `isDevelopmentLaunch()` now gives **packaged status
> precedence**: `isPackagedBuild()` decides from `app.getAppPath()` (a shipped build runs from inside
> an `app.asar` archive; a development launch runs from the project directory), and a genuinely
> packaged build is *never* a development launch — so it can never use `MSN_STORAGE_DIR`, whatever
> its environment says. `resolveStorageBaseDir()` itself is unchanged. See §1, §7 and §10.
>
> **Important deviation from the brief (recorded honestly).** The brief's §2 table requires
> `isDevelopmentLaunch({ defaultApp: true, isPackaged: true })` to be `false` on `isPackaged` alone.
> That is **not implementable without breaking verification isolation** on this Electron version:
> a normal `npx electron .` launch reports `isPackaged === true` **and** `defaultApp === true`
> (verified against the real built app before and after `whenReady()`, and a throwaway probe app), so
> the dev launch and the brief's "unexpected packaged" edge case are the *same* `(defaultApp,
> isPackaged)` tuple and cannot be distinguished by those two signals alone. Taking `isPackaged` as
> authoritative would therefore send every harness to the real `Documents` library — re-exposing the
> user's notes. Per review, packaged status is instead decided by the reliable `app.asar` signal,
> which still refuses the override for a packaged build whose `defaultApp` is unexpectedly `true`.
> See §10 for the full reasoning.

> **Correction 3 (Phase 9B2-Correction 3 — path-safe ASAR detection).** The final storage-guard review
> (§11) found that `isPackagedBuild()` decided the archive with a **case-sensitive substring** test,
> `signals.appPath.includes('app.asar')`. That matches an ordinary directory whose name merely
> *contains* `app.asar` (e.g. `…\myapp.asar`, `…\app.asar-backup`) and would miss a case variant such
> as `APP.ASAR`. `isPackagedBuild()` now compares the **final path segment** case-insensitively —
> `win32.basename(signals.appPath).toLowerCase() === 'app.asar'` — so it recognises only a genuine
> `app.asar` path component and rejects anything else. `resolveStorageBaseDir()` and
> `isDevelopmentLaunch()` are unchanged; only the packaged-detection primitive changed. Five new
> unit tests cover the required cases; see §7 and §11.

---

## 1. Files changed and purpose

`git status --short` at the end of this phase reports exactly:

```
 M package.json
 M scripts/verify/harness.mjs
 M src/main/index.ts
?? PHASE9B2_REPORT.md
?? scripts/verify/startup-restore.mjs
?? src/main/startup/restore.test.mjs
?? src/main/startup/restore.ts
?? src/main/storage/storageDir.test.mjs
?? src/main/storage/storageDir.ts
```

(plus the pre-existing `PHASE9B1_REPORT.md`, `PHASE9A_ARCHITECTURE_REPORT.md`, and the earlier phase
reports, which are unchanged).

**Created**

| File | Purpose |
| --- | --- |
| `src/main/startup/restore.ts` | The restoration orchestration: decides which saved notes are eligible, opens each through the one existing note pathway, isolates a per-note failure, and prevents a repeated request from restoring the same note twice. Electron-free and storage-free so it can be unit-tested with injected fakes. Also exposes `planStartup()`, which states the two launch-mode decisions explicitly. |
| `src/main/startup/restore.test.mjs` | 11 focused unit tests (injected fakes; no application is launched and the real note library is never read). |
| `src/main/storage/storageDir.ts` | The guarded storage-directory rule (`resolveStorageBaseDir`), the packaged-build detection (`isPackagedBuild`, from `app.getAppPath()`), and the development-launch detection (`isDevelopmentLaunch`, packaged status taking precedence). Electron-free and storage-free so the redirect rule is fully unit-testable. Added by the Phase 9B2-Correction; `isPackagedBuild` and packaged precedence added by the Phase 9B2-Correction 2; `isPackagedBuild` made path-safe (case-insensitive whole-segment match on the basename) by the Phase 9B2-Correction 3. |
| `src/main/storage/storageDir.test.mjs` | 14 focused unit tests for the storage guard (injected inputs; no application is launched and the real note library is never read). Added by the Phase 9B2-Correction; the contradictory packaged-build case and the harness-isolation case added by the Phase 9B2-Correction 2; the five-case path-safe-archive test added by the Phase 9B2-Correction 3. |
| `scripts/verify/startup-restore.mjs` | The Windows integration harness: seeds a throwaway library, launches the real built app, and proves restoration end to end, including real mouse/keyboard input (26 checks). |

**Modified**

| File | Change |
| --- | --- |
| `src/main/index.ts` | Imports the restorer and the storage guard; inserts the restoration step into `startApplication()` between IPC registration and `openDashboard`; replaces the launch-mode dashboard logic with `planStartup(...)`; resolves the storage base directory through the guarded `resolveStorageBaseDir(...)`, passing `app.getAppPath()` to `isDevelopmentLaunch(...)` so packaged precedence can be decided. |
| `scripts/verify/harness.mjs` | `App.launch()` gained `args` and `env` parameters; every harness now defaults to a throwaway storage folder inside its own throwaway profile and sets `MSN_VERIFY_MODE=1` alongside `MSN_STORAGE_DIR` — the storage-safety change of §10. |
| `package.json` | Registered `src/main/startup/restore.test.mjs` and `src/main/storage/storageDir.test.mjs` in the `test` script and appended `node scripts/verify/startup-restore.mjs` to the `verify` script. |

No dependencies were added. No build or config files were introduced.

---

## 2. Exact startup restoration sequence

The whole sequence lives in `startApplication()` in [index.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L511-L600), and the single-instance lock that
admits a process to it is unchanged:

1. **Single-instance lock is acquired** at module scope (`app.requestSingleInstanceLock()`); a
   losing process calls `app.quit()` and never enters `startApplication()`.
2. **`app.whenReady()`** — Electron becomes ready.
3. **Application hardening** — `Menu.setApplicationMenu(null)` and `hardenWebContents()`.
4. **`await initialiseStorage()`** — storage is created and every note loaded into memory. If this
   throws, startup aborts exactly as before (Electron's unhandled-rejection behaviour); restoration
   is never reached against an uninitialised repository.
5. **`await reconcileStartup()`** — the login-item preference is reconciled (Phase 9B1, unchanged).
6. **IPC handlers are registered** — `registerNoteIpc()`, `registerDevIpc()`, `registerLibraryIpc()`.
7. **Launch-mode plan is computed** — `const plan = planStartup(launchedAtLogin())` (§6).
8. **Eligible notes are restored** — `if (plan.restoreNotes) { createStartupRestorer({ source: () => repository, open: openNote }).restore() }`.
9. **The dashboard is opened** — `openDashboard({ focus: plan.focusDashboard })`, so its first view
   already reflects the restored desktop.
10. **Listeners and deferred second-instance activation are finalised** — the optional dev panel,
    `onNotesChanged(broadcastLibraryChanged)`, the `activate` handler, and finally
    `secondInstance.markReady()`.

The only change to the existing order is the new step 8 (and the launch-mode plan it reads). The
single-instance lock was not moved and no Phase 9B1 protection was weakened.

---

## 3. How eligible notes are selected

Selection is the restorer's `source().all().filter((note) => note.displayOnStartup === true)` in
[restore.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/startup/restore.ts#L119).

- The `source` is `() => repository` — the note repository that `initialiseStorage()` has just
  populated. The repository's `all()` is the existing in-memory registry of saved notes.
- Eligibility is the **persisted `displayOnStartup` boolean, exactly `true`**. `=== true` means a
  note that is `false`, missing, or any non-`true` value is not restored.
- The global Windows **login-item preference is not consulted here at all.** It decided whether
  Windows launched the application (Phase 9B1); it has no say over which notes appear once the
  process is running. `planStartup()` makes this explicit: `restoreNotes` is always `true`,
  whether or not the process was launched at sign-in.
- Restoration reuses the **one existing pathway**: the same `openNote(id)` the dashboard uses.
  There is no second note-window implementation and no bypass of the note-window manager or its
  Progman desktop attachment. Because `openNote` → `openWindowFor` builds the window from the note
  record, each restored note keeps the geometry it was saved with.

---

## 4. How per-note failures are isolated

Each note is opened inside its own `try`/`catch` in [restore.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/startup/restore.ts#L128-L145):

```ts
for (const note of eligible) {
  if (restored.has(note.id)) { summary.skipped.push(note.id); continue }
  try {
    deps.open(note.id)
    restored.add(note.id)
    summary.restored.push(note.id)
  } catch (error) {
    const message = describe(error)
    summary.failed.push({ id: note.id, error: message })
    logger.error(`[medieval-sticky-notes] could not restore note ${note.id}: ${message}`)
  }
}
```

- A failure is **reported against that note's id** and the loop **carries on** with the remaining
  eligible notes.
- Restoration never **deletes, rewrites, or re-saves** a note, and never touches its
  `displayOnStartup`. The `openNote` it calls is a display command; it does not persist anything.
- Startup is **not aborted** — a failed note is a failed note, not a failed launch.
- The repository's own **`loadErrors`** remains the single corruption-recovery mechanism: a corrupt
  or unreadable note file is reported there by the store and is simply absent from `all()`. The
  restorer introduces **no competing recovery system** — it only reports what it could not open.
- If storage initialisation itself fails, `initialiseStorage()` rejects and `startApplication()`
  never reaches the restoration step; the existing startup error handling is preserved.

---

## 5. How duplicate restoration is prevented

Two independent guards, so a repeat request can never open a second window for a note:

1. **The orchestration guard** in [restore.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/startup/restore.ts#L107-L136): the restorer keeps a `restored: Set<string>`. Any id already
   in it is reported as `skipped` and its `open` is never called again. A note that failed (so
   opened nothing) is *not* in the set, so it is safe to retry a later call — and it still can
   never be duplicated, because success is only recorded when `open` returned.
2. **The note-window manager's dedupe** in `openWindowFor`: `if (windows.has(note.id)) return`, so
   even a direct duplicate `openNote(id)` reuses the existing window rather than creating another.

The unit tests exercise the first guard directly and the integration harness checks the outcome
(every restored id has exactly one window; `no note was restored twice`).

---

## 6. How focus and desktop attachment are preserved

**Launch modes.** `planStartup(launchedAtLogin)` ([restore.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/startup/restore.ts#L174-L178)) returns:

```ts
{ restoreNotes: true, focusDashboard: !launchedAtLogin }
```

- A **manual launch** focuses the dashboard (`focusDashboard: true`) — the Phase 9B1 behaviour is
  preserved.
- A **Windows sign-in launch** (`--startup`) shows the dashboard **without taking the keyboard**
  (`focusDashboard: false` → `showInactive()`).
- **Both** modes restore the eligible notes.

**Notes never steal focus during restoration.** Restoration calls only `openNote` → the existing
note display path, which reveals each window with `showInactive()` in its `ready-to-show` handler.
It **never calls `focusNoteWindow()`** — that Win32 `SetForegroundWindow`/`SetFocus` path runs only
on a real pointer-down into a note (Phase 8B). So a launched note appears on the desktop without
pulling the keyboard from whatever the user was doing.

**Desktop attachment and z-order are unchanged.** Restored notes go through the same
`attachToDesktop(...)` → `reassertBounds(...)` path as any note: each becomes a `WS_CHILD` of
`Progman` above the icon list, is `WS_EX_TOOLWINDOW` (kept out of the taskbar and Alt-Tab), and is
**never** `WS_EX_TOPMOST`. Opening several notes therefore does not raise them above ordinary
windows, does not make them always-on-top, does not touch the desktop icons, and does not change
the Progman attachment model. The integration harness asserts each of these directly (§8).

---

## 7. Automated test results

All commands run from `c:\Users\Thricey Leow\ManuscrIt`.

| Command | Result |
| --- | --- |
| `npm test` | **419 tests, 419 passed, 0 failed** (0 cancelled, 0 skipped, 0 todo), ~4.0 s |
| `npm run typecheck` | exit 0 (both `tsconfig.node.json` and `tsconfig.web.json`) |
| `npm run build` | exit 0 (typecheck + electron-vite build: main, preload, renderer) |
| `git diff --check` | exit 0 (no whitespace errors; only benign LF→CRLF informational warnings) |
| `npm run verify` | each harness exit 0; see §8 (the wrapper reported a non-zero code from a TRAE sandbox restriction, not from the chain — see §8) |

The Phase 9B2 focused suite is `src/main/startup/restore.test.mjs` — **11 test functions**. The
storage-guard suite, `src/main/storage/storageDir.test.mjs`, is **14 test functions** (10 from the
Phase 9B2-Correction + 3 from the Phase 9B2-Correction 2 + 1 from the Phase 9B2-Correction 3).
Together they take the project total from the Phase 9B1 baseline of **394** to **419**
(394 + 11 + 14 = 419). Both run fully in isolation: the restorer/storage rule is handed plain values
and injected fakes, so no application is launched, no window is created, and the real note library is
never read or written.

**The storage-guard suite (`storageDir.test.mjs`, 14 tests).** It exercises `resolveStorageBaseDir()`,
`isDevelopmentLaunch()` and `isPackagedBuild()` directly, with the environment and launch signals
passed in as plain values. The functions map to the three correction briefs' required cases:

| # | Required case | Test |
| --- | --- | --- |
| 1 | Verification mode + `MSN_STORAGE_DIR` uses the isolated directory | `a declared development verification run uses the isolated MSN_STORAGE_DIR` |
| 2 | Without verification mode, `MSN_STORAGE_DIR` is ignored | `without the verification marker MSN_STORAGE_DIR is ignored` |
| 2b | Only the exact marker unlocks it | `a verification marker with an unexpected value does not unlock the override` (`'0'`, `'true'`, `''`, `'yes'`) |
| 3 | Packaged mode ignores the override | `a packaged build ignores both environment variables` |
| 3b | **Contradictory case:** packaged + `defaultApp: true` + marker + `MSN_STORAGE_DIR` | `a packaged build with an unexpected defaultApp is still not a development launch` → resolves to Documents |
| 4 | Normal storage still resolves to Documents | `a normal launch resolves to the Documents directory` (+ `a declared verification run with no usable override falls back to Documents`) |
| 5 | Packaged decision comes from the app path | `isPackagedBuild is decided by the application path, not app.isPackaged` |
| 6 | **Path-safe archive detection (Correction 3):** only a genuine `app.asar` final segment counts | `isPackagedBuild recognises only a genuine app.asar path component` — `…\resources\app.asar` → true; `…\resources\APP.ASAR` → true (case-insensitive); `…\resources\myapp.asar` → false; `…\resources\app.asar-backup` → false; `…\Projects\MedievalStickyNotes` → false |
| — | The development-launch signal itself | `isDevelopmentLaunch` tests: dev-path default-app launch → development; packaged launch without `defaultApp` → not development; unpackaged fallback → development; a packaged build cannot be redirected |
| — | Harness isolation is preserved (§5) | `the harness development launch still uses isolated storage` → the `(defaultApp: true, isPackaged: true)` project-dir launch still resolves to the throwaway folder |

**The Phase 9B2 restoration suite (`restore.test.mjs`, 11 tests).** The 11 functions map to the
Phase 9B2 brief's ten required cases:

| # | Required case | Test |
| --- | --- | --- |
| 1 | `displayOnStartup: true` is restored | `a note marked Display on Startup is opened through the note pathway` |
| 2 | `displayOnStartup: false` is not restored | `a note with displayOnStartup false is not restored` |
| 3 | Multiple eligible notes are all restored | `every eligible note is restored, in library order, and the ineligible ones are skipped` |
| 4 | A failure does not prevent subsequent notes | `a failure restoring one note does not prevent the notes after it from restoring` |
| 5 | A failed note is not deleted or modified | `a failed note is neither removed from the library nor modified` |
| 6 | An empty library completes successfully | `an empty note library completes successfully` |
| 7 | No restoration before storage initialisation | `restoration is not attempted while storage is uninitialised` |
| 8 | A repeated request does not duplicate windows | `a repeated restoration request does not open a note twice` (+ `a note that failed once is retried by a later call, but never duplicated`) |
| 9 | Manual and sign-in launches both restore | `a manual launch and a sign-in launch both restore the eligible notes` |
| 10 | Dashboard focus correct for both | `the dashboard is focused on a manual launch but not on a sign-in launch` |

---

## 8. Individual verification harness results

Each harness was run individually; the numbers below are the per-harness summaries, not the
wrapper's exit code.

| Harness | Passed | Failed |
| --- | --- | --- |
| desktop | 44 | 0 |
| editor | 142 | 0 |
| dashboard | 21 | 0 |
| paper | 146 | 0 |
| smoke | 38 | 0 |
| startup-restore (new) | 26 | 0 |
| **Total** | **417** | **0** |

`smoke` reports `38 passed / 0 failed` — the earlier regression (16 real notes auto-restoring and
making the smoke window count 17/16) is gone because every harness now runs against a throwaway
storage folder (§10).

**On the wrapper's exit code.** `npm run verify` chains the six harnesses with `&&`; each printed
`=== SUMMARY: … 0 failed ===` and exited 0. The shell wrapper nevertheless returned exit code 1 and
printed a "TRAE Sandbox Error: hit restricted" message listing unrelated OS paths
(`C:\WINDOWS\system32\catroot`, an `sRGB Color Space Profile.icm`, `AMD\DxCache\*.parc` shader
caches, and a Microsoft spelling dictionary). The command's own log recorded `EXITCODE=0`. The
non-zero code therefore comes from the sandbox restricting the Electron child's access to unrelated
system files, not from the verification chain — every harness genuinely passed.

**The startup-restore harness (26 checks).** It is the Phase 9B2 integration proof against the real
built app. It seeds a private library, then launches the real `npx electron .`:

- **Section 1 — restoration at startup (manual launch, 10 checks):** the two notes marked
  `displayOnStartup: true` each have exactly one window without being asked; the `false` note has
  none; no note was restored twice; the dashboard appeared; the registry shows the two as open and
  the third as closed; the persisted `displayOnStartup` values are unchanged; both notes kept their
  saved position and dimensions; and the note file on disk still carries its saved geometry and
  setting.
- **Section 2 — desktop attachment, z-order, no always-on-top (8 checks):** `Progman` exists; both
  restored notes are parented into it; every restored note is `WS_CHILD` (not a top-level popup),
  not `WS_EX_TOPMOST`, and is `WS_EX_TOOLWINDOW`; and the ordinary dashboard window sits **above**
  `Progman` in the z-order, so a normal window necessarily covers the notes.
- **Section 3 — real Windows mouse + keyboard (6 checks):** with the dashboard minimised so a
  restored note is exposed, the harness clicks the note at its writing area and types with
  `user32!SetCursorPos`/`mouse_event`/`keybd_event` (the OS input path a physical mouse/keyboard
  uses, never CDP), then reads the text back. All pass: the click point belongs to the restored
  note window (not the icon list), the real click focused the note's editor, the typed text appears
  in the editor, and it was persisted to the note's file.
- **Section 4 — sign-in launch (2 checks):** relaunched with `--startup`, the eligible notes are
  restored exactly as on the manual launch (`restored 2 of 2`), and the dashboard is present.

Representative transcript lines:

```
dpi awareness: per-monitor-v2 (screen coordinates are physical pixels)
isolated storage: C:\Users\Thricey Leow\ManuscrIt\.verify-storage-startup-restore (the real Documents library is untouched)
[manual] startup: restored 2 of 2 note(s) marked "Display on Startup"
[PASS] the real click focused the restored note's editor
[PASS] the typed text appears in the note's editor
[PASS] the typed text was persisted to the restored note's file
[signin] startup: restored 2 of 2 note(s) marked "Display on Startup"
[PASS] the eligible notes are restored on a sign-in (--startup) launch as well
Removed C:\Users\Thricey Leow\ManuscrIt\.verify-storage-startup-restore (the real Documents note library was never touched).
```

---

## 9. Real Windows integration results and limitations

**Verified on real Windows (this machine, Windows_NT 10.0.26300):**

- Two eligible notes are restored from a normal manual launch, each with exactly one window, with
  their saved position and dimensions.
- A `displayOnStartup: false` note is **not** restored.
- A restored note is covered by an ordinary application window after startup: the restored notes are
  `WS_CHILD` of `Progman` and are **not** `WS_EX_TOPMOST`, and the ordinary dashboard window sits
  above `Progman` in the top-level z-order.
- The dashboard appears.
- A restored note is clicked and typed into with **real Windows mouse and keyboard input**
  (`SetCursorPos` + `mouse_event` + `keybd_event`), and the typed text is read back from both the
  editor and the note file on disk.
- The restoration is repeated under a `--startup` launch (the argument Windows uses at sign-in) and
  restores the same eligible notes.

**Limitations (stated honestly):**

- **No actual Windows sign-out/sign-in or reboot was performed.** The sign-in path was exercised by
  launching the app with the `--startup` argument, which is exactly how the login item starts it —
  but this is not the same as a real sign-in, and this report does **not** claim a real sign-in was
  tested. Verifying the true sign-in would require signing out and back in (or rebooting) with the
  login item registered.
- **No packaged build was produced or run.** Restoration is verified against the development build
  (`npx electron .`); the packaged identity is asserted only by the Phase 9B1 unit tests.
- The real-input section proves keyboard/mouse interaction with an **already-restored** note; it
  does not (and is not intended to) re-verify the Phase 8B/8B3 focus fix beyond that the restored
  note receives real keyboard input.

---

## 10. Confirmation that no user note data was damaged or modified

No test seeded, deleted, or rewrote the user's real library. Two mechanisms guarantee this:

1. **A guarded, test-only storage redirect.** `initialiseStorage()` no longer reads
   `process.env['MSN_STORAGE_DIR'] || app.getPath('documents')` directly. It now resolves the base
   directory through `resolveStorageBaseDir({ documents, env, development })`, which honours
   `MSN_STORAGE_DIR` **only** when `MSN_VERIFY_MODE === '1'` **and** the launch is a development
   launch. A genuinely packaged build — and an ordinary development launch that did not set the
   verification marker — always uses `app.getPath('documents')`, regardless of any inherited
   environment variable. So an unrelated process that merely inherits `MSN_STORAGE_DIR` can no
   longer redirect its note library; only a *declared* verification run can.
2. **Every harness declares verification mode.** `App.launch()` in `harness.mjs` sets both
   `MSN_VERIFY_MODE: '1'` and `MSN_STORAGE_DIR` (to a folder inside that harness's own throwaway
   Electron profile, `join(userDataDir, 'storage')`). The desktop, editor, dashboard, paper, and
   smoke harnesses thus seed, open, and delete only their own scratch notes. The startup-restore
   harness goes further: it points every launch at
   `c:\Users\Thricey Leow\ManuscrIt\.verify-storage-startup-restore`, asserts `notesDir` is inside
   that folder **before writing a single file** (and throws otherwise), refuses to seed if a file
   for one of its run-unique ids already exists, and removes the whole throwaway folder in a
   `finally` block after the app has stopped.

**Why the guard does not key off `app.isPackaged` alone.** The first version of the guard used
`app.isPackaged === false` as the "development" signal. A full verification run then showed every
harness logging `storage: C:\Users\Thricey Leow\Documents\Medieval Sticky Notes` and `restored 16 of
16` — the redirect had silently stopped working. A diagnostic probe printed `isPackaged=true
defaultApp=true` for an ordinary `electron .` launch, and a minimal standalone Electron script
confirmed it: **on this Electron version (45.8.1) `app.isPackaged` is `true` even for a development
launch**, so it is not a usable development signal ([electron.d.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/node_modules/electron/electron.d.ts)
documents `process.defaultApp` as the reliable discriminator: it is `true` exactly when a path is
passed to the default Electron executable, "even if the app is packaged (`isPackaged`) is `true`").
`isDevelopmentLaunch(...)` therefore returns `defaultApp === true || isPackaged === false`, and
`initialiseStorage()` passes `process.defaultApp` and `app.isPackaged` as plain booleans.

**Correction 2 — packaged status takes precedence, decided by the app path.** Review found that this
still let a *packaged* build be treated as development if it reported `defaultApp === true`. Simply
making `isPackaged` authoritative is not an option here: because a normal `electron .` launch is
`(defaultApp: true, isPackaged: true)`, that tuple is *both* the development launch **and** the
brief's "unexpected packaged" edge case — they are indistinguishable by those two signals, and
treating `isPackaged` as authoritative would send every harness to the real `Documents` library.
The packaged case is instead detected from a signal that genuinely differs, `app.getAppPath()`:
`isPackagedBuild()` returns `true` when the app runs from inside an `app.asar` archive (a shipped
build) and `false` for the project directory (a development launch). `isDevelopmentLaunch({ defaultApp,
isPackaged, appPath })` now returns `false` whenever `isPackagedBuild` is true — before consulting
`defaultApp` or `isPackaged` — so a packaged build can never be redirected, even with
`defaultApp === true`, while the `electron .` development launch keeps its throwaway folder.
`resolveStorageBaseDir()` itself is unchanged. Verified this session: the real built app reported
`isPackaged: true`, `defaultApp: true`, `appPath: C:\Users\Thricey Leow\ManuscrIt` before and after
`whenReady()`, and a throwaway probe app reported the same `isPackaged: true`/`defaultApp: true`.

**Observed result after the verification run:** `c:\Users\Thricey Leow\Documents\Medieval Sticky
Notes` still holds its **16 note files**, `Settings/preferences.json` (`{"schemaVersion":1,
"startup":{"openAtLogin":false}}`), and its `Backups` folder — unchanged. The throwaway
`.verify-storage-startup-restore` folder was removed. No user note file was created, modified, or
deleted by any test, and no note's `displayOnStartup` was changed.

## 11. Packaging-configuration audit (final storage-guard review)

Read-only audit of the Windows packaging configuration to confirm what `isPackagedBuild()` assumes.
Only `PHASE9B2_REPORT.md` was written; no code, test or configuration file was changed, and nothing
was built or packaged. *(The one concrete weakness this audit found — the substring check in point 3
below — was subsequently fixed by the Phase 9B2-Correction 3; the audit text is kept as written and
annotated where it applies.)*

**Configuration found.** The `dist` script is `electron-builder --win` ([package.json](file:///c:/Users/Thricey%20Leow/ManuscrIt/package.json#L16)).
There is **no** electron-builder configuration file (no `electron-builder.yml`/`.json`/`.json5`/`.js`)
and **no** `build` key in `package.json`, so electron-builder runs entirely on its **defaults**.
There is no `dist/` folder — the application has never been packaged in this workspace.

**1. Does the tool produce `app.asar`?** Yes. electron-builder's `asar` option defaults to `true`
(`app-builder-lib/out/options/PlatformSpecificBuildOptions.d.ts` line 125, `@default true`) and nothing
overrides it. The default `--win` target is `nsis` (`app-builder-lib/out/winPackager.js`,
`defaultTarget = ["nsis"]`). Every target packs the same `resources` payload.

**2. Will `app.getAppPath()` contain `app.asar`?** Yes, for a default build. electron-builder writes
the archive to `<resources>/app.asar` (`app-builder-lib/out/platformPackager.js` line 495,
`path.join(resourcesDir, "app.asar")`), and Electron's `app.getAppPath()` returns that archive path
when asar is used — i.e. `<install>\resources\app.asar`. **Caveat:** this value was not observed on a
real packaged build (none exists here); it is inferred from electron-builder's defaults and
Electron's documented asar behaviour (see "Remaining uncertainty").

**3. Is `isPackagedBuild()` path-safe?** *(At the time of this audit: no — see the Correction 3 note
after the table.)* The implementation was a plain case-sensitive substring test —
`signals.appPath.includes('app.asar')` ([storageDir.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/storageDir.ts#L80-L82)).

| Requirement | Result (as found) |
| --- | --- |
| Recognises the actual `…\resources\app.asar` archive | **Yes** |
| Case-insensitive (Windows paths) | **No** — `String.prototype.includes` is case-sensitive; a variant such as `APP.ASAR` would not match (a false negative). The real path is lowercase (`app.asar`, `resources`), as electron-builder writes it, so the true case matches in practice. |
| Does not mistake an ordinary directory whose name merely *contains* `app.asar` | **No** — the substring test also matches e.g. `…\myapp.asar\…` or `…\app.asar-backup\…`, which are ordinary directories, not archives. |

Risk direction: a **false positive** makes `isPackagedBuild()` return `true` → `isDevelopmentLaunch()`
returns `false` → `resolveStorageBaseDir()` returns Documents, so a harness would write to the **real**
note library. Today's project directory (`C:\Users\Thricey Leow\ManuscrIt`) does not contain
`app.asar`, so the risk was not currently triggered. A case-insensitive **whole-segment** check — e.g.
`path.basename(appPath).toLowerCase() === 'app.asar'` (adds only the Node `path` module; no new
dependency) — would recognise the real archive and reject directories that merely contain the
substring. **Not applied** at audit time (that task was read-only).

**Correction 3 — applied.** The recommended hardening was implemented immediately after this audit.
`isPackagedBuild()` now reads `win32.basename(signals.appPath).toLowerCase() === 'app.asar'`
([storageDir.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/storageDir.ts)), so the
final path segment is compared case-insensitively. Both weaknesses above are resolved: the check is
case-insensitive (`APP.ASAR` → archive) and it no longer matches an ordinary directory that merely
*contains* `app.asar` (`myapp.asar`, `app.asar-backup` → not an archive). No new dependency was
added (only the Node `path` module). Five unit tests pin the five required cases (§7, row 6).

**4. Any supported configuration that disables ASAR or yields an unpacked directory?** electron-builder
supports `asar: false` (packs to `<resources>/app\` instead of an archive) and `--dir` (an unpacked
`win-unpacked/` output). **Neither is configured** in this project, so they do not apply today. Analysis
if they ever were: with `asar: false`, `app.getAppPath()` is `<resources>\app` (no `app.asar`), so
`isPackagedBuild()` returns `false` and the guard falls back to `defaultApp || !isPackaged` — for a
normal packaged build that is still `false` (`isPackaged: true`, `defaultApp: false`), so the override
stays refused; the only residual gap is a hypothetical unpacked packaged build that *also* reports
`defaultApp: true`. `asarUnpack` does **not** disable asar and leaves `app.getAppPath()` at
`app.asar`, so it is unaffected.

**Findings / residual uncertainty.**

- **Supported configuration not used:** `asar: false` and `--dir` (unpacked) are supported by the
  chosen tool but not configured; no config in this project disables asar.
- **`isPackagedBuild()` was not fully path-safe (now fixed):** it was a case-sensitive substring
  match that could false-positive on an ordinary directory whose name contains `app.asar` (and would
  false-negative on a case variant). **Fixed by the Phase 9B2-Correction 3:** the final path segment is
  now compared case-insensitively (`win32.basename(appPath).toLowerCase() === 'app.asar'`).
- **Unverified on a real artifact:** the packaged `app.getAppPath()` value was not directly observed
  (no packaged build exists here and none was produced); it is inferred from electron-builder defaults
  and Electron's asar behaviour. It could be confirmed by `npm run dist` and inspecting
  `resources/app.asar`, which this review deliberately did not run.

The default configuration is expected to be **supported and correct** for the guard. The one concrete
concern the audit raised — the substring-vs-segment robustness — has been addressed by the
Phase 9B2-Correction 3.

---

*End of Phase 9B2. No commits were made. Awaiting review before Phase 9B3.*
