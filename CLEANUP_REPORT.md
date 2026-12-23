# Phase 7A — Repository Cleanup Report

The repository now contains only what is needed to develop, build, test, document and
distribute the application. No application functionality was changed: the cleanup removed
historical reports, screenshots, generated transcripts and one-off diagnostic tools, and
consolidated the phase-specific verification harnesses into one small, shared structure.
Git history was not reset or rewritten, no force-push was performed, nothing was committed,
and the working branch is unchanged (`main`).

---

## 1. Files and folders removed

### Historical reports (17 files, repository root)

`PHASE1_REPORT.md`, `PHASE2_REPORT.md`, `PHASE3_REPORT.md`, `PHASE4_REPORT.md`,
`PHASE5_REPORT.md`, `PHASE6A_ARCHITECTURE_REPORT.md`, `PHASE6B2_REPORT.md`,
`PHASE6B3_REPORT.md`, `PHASE6C1_ARCHITECTURE_REPORT.md`, `PHASE6C3_REPORT.md`,
`PHASE6C4_REPORT.md`, `PHASE6C5A_ARCHITECTURE_REPORT.md`, `PHASE6C5B_REPORT.md`,
`PHASE6C6_AUDIT_REPORT.md`, `PHASE6C7_REPORT.md`, `PHASE6C8_REPORT.md`,
`PHASE6C8_CORRECTION_REPORT.md`

### Historical screenshots (`scripts/screenshots/`, 59 files)

- `phase5-*.png` (8): mode / treatment captures
- `phase6c6-audit/*.png` (24): material / edge / detail / popover captures
- `phase6c8/*.png` + `bounds.json` (13)
- `phase6c8-correction/*.png` (14) — including a stray
  `New Compressed (zipped) Folder.zip`

### Generated result transcripts (9 files, `scripts/`)

`phase3-results.txt`, `phase4-results.txt`, `phase5-results.txt`, `phase6b2-results.txt`,
`phase6b3-results.txt`, `phase6c3-results.txt`, `phase6c4-results.txt`,
`phase6c5-results.txt`, `paper-results.txt`

The transcripts written by the retained harnesses (`scripts/verify/results/*.txt`) were
also removed from tracking and are now git-ignored — they are regenerated on every run.

### One-off scripts and diagnostic tools (3 files, `scripts/`)

- `probe-desktop.cjs` — standalone Win32 desktop-shell hierarchy probe
- `dashboard-render-check.mjs` — jsdom render check against the built bundle
- `capture-phase6c8-correction.mjs` — screenshot-generation script

### Historical phase harnesses (9 files, `scripts/`)

`verify-phase2.ps1`, `verify-phase3.mjs`, `verify-phase4.mjs`, `verify-phase5.mjs`,
`verify-phase6b2.mjs`, `verify-phase6b3.mjs`, `verify-phase6c3.mjs`, `verify-phase6c4.mjs`,
`verify-phase6c5.mjs`

### Tracked junk (accidentally committed Chromium profiles)

- `.electron-userdata-capture6c8/` (≈100 files)
- `.electron-userdata-probe6c8/` (≈100 files)
- `.probe-phase6c8/` (7 files: `probe.json` + checker PNGs)

These were tracked in Git despite being throwaway Chromium profiles; they are now removed
and covered by `.gitignore`.

`git status` after the cleanup: **221 deletions, 3 modifications** (`.gitignore`,
`README.md`, `package.json`) and one new untracked folder (`scripts/verify/`).

---

## 2. Tests retained and consolidated

The nine phase harnesses shared ~90% identical scaffolding (launching the built app,
the DevTools-protocol client, note-window helpers). They were consolidated into a shared
module plus four domain harnesses and one small Windows smoke test:

| Retained harness | Behaviour verified |
| --- | --- |
| `scripts/verify/harness.mjs` | Shared scaffolding (app launch, CDP client, note-window and disk helpers) |
| `scripts/verify/desktop.mjs` | §1 desktop attachment into the Win32 desktop layer · §2 note lifecycle (create/open/close/reopen) · §3 movement · §4 resizing + minimum clamp · §5 persistence across close + reopen · §6 the secure preload surface · §7 per-note Display on Startup |
| `scripts/verify/editor.mjs` | Rich-text editing: bold/italic/underline/strike, lists, fonts, the eight inks, illuminated initials |
| `scripts/verify/dashboard.mjs` | Dashboard / Note Library: listing, create, summaries-only payloads, search, `notes:changed` refresh, open/close, delete with native confirmation |
| `scripts/verify/paper.mjs` | Paper appearance: materials, edges, details, stains, the note surface and popup at min/normal/large sizes |
| `scripts/verify/smoke.mjs` | Windows desktop-layer smoke test (§1–§5, 38 checks): the OS-level facts the CDP harnesses cannot see, read straight from Win32 — §1 the note is a real `WS_CHILD` of `Progman`; §2 the note is not topmost and an ordinary window (the dashboard) sits above `Progman`, and the desktop icon host (`SHELLDLL_DefView`/`SysListView32`) is still present; §3 `GetWindowRect` shows the window itself moving and resizing, matching the note file; §4 the process is still alive after the last note closes; §5 the dashboard is a top-level window with a native caption/thick frame whose close minimises it and which restores |

`smoke.mjs` reuses `harness.mjs` (the shared scaffolding) and adds no application code; it
inspects the live windows directly through `koffi`, the same FFI the main process already
uses. It is the single retained OS-level check, kept to replace the deleted phase harnesses'
raw-Win32 assertions.

Consolidation mapping (old → retained):

| Removed harness | Now covered by |
| --- | --- |
| `verify-phase2.ps1` | `desktop.mjs` §1–§5 + `smoke.mjs` (the raw-Win32 desktop-layer checks) |
| `verify-phase3.mjs` | `desktop.mjs` §5 + `noteStore.test.mjs` / `autosave.test.mjs` |
| `verify-phase4.mjs` | `editor.mjs` |
| `verify-phase5.mjs` | `editor.mjs` (initials) |
| `verify-phase6b2.mjs` | `noteLibrary.test.mjs` + `dashboard.mjs` |
| `verify-phase6b3.mjs` | `dashboard.mjs` |
| `verify-phase6c3.mjs`, `verify-phase6c4.mjs`, `verify-phase6c5.mjs` | `paper.mjs` |

The two gaps the retained suite did not previously cover — the **secure preload/IPC
surface** and **per-note Display on Startup** — were added to `desktop.mjs` (§6 and §7)
before the old harnesses were removed, so the protected functionality is still covered.
The raw-Win32, OS-level assertions that the phase harnesses had made (attachment, z-order,
desktop-icon accessibility, resident process, dashboard window behaviour) are restored in
`smoke.mjs`.

The 14 unit/integration test files are retained unchanged and are listed in
`package.json`'s `test` script (see `README.md` → Testing). No duplicate regression checks
remain.

---

## 3. Dependencies removed

**None.** Every declared dependency was confirmed in use before any pruning:

| Dependency | Used by |
| --- | --- |
| `@fontsource/*` (×4) | `src/renderer/src/main.tsx` (bundled manuscript fonts) |
| `@tiptap/*`, `@tiptap/pm` | `src/renderer/src/editor/*` |
| `koffi` | `src/main/windows/desktopIntegration.ts` (Win32 FFI) |
| `react`, `react-dom` | renderer |
| `jsdom` | `src/renderer/src/editor/editor.test.mjs` (dev) |
| `electron`, `electron-builder`, `electron-vite`, `@vitejs/plugin-react`, `@electron-toolkit/tsconfig`, `typescript`, `vite`, `@types/*` | build / typecheck / packaging |

---

## 4. Configuration changes

- **`package.json`** — script list simplified to `dev`, `start`, `typecheck`, `test`,
  `verify`, `build`, `dist`. The `probe` script was removed (its tool is deleted); the two
  internal `typecheck:node` / `typecheck:web` entries were inlined into `typecheck`; a new
  `verify` script runs the four integration harnesses.
- **`.gitignore`** — now excludes dependencies, generated build output (`out/`, `dist/`,
  `release/`), logs, editor/OS noise, the throwaway `.electron-userdata*/` and `.probe-*/`
  Chromium profiles, and `scripts/verify/results/`.
- **`README.md`** — rewritten to describe the current application, prerequisites and the
  essential commands, instead of the phase-by-phase history. Stale references to deleted
  reports/harnesses in four source comments were updated to point at the retained
  harnesses.

---

## 5. Commands executed and their actual results

Final verification run (fresh build, then every retained test):

| Command | Result | Exit code |
| --- | --- | --- |
| `npm test` | 357 tests, 357 passed, 0 failed | **0** |
| `npm run typecheck` | no type errors | **0** |
| `npm run build` | typecheck + main, preload and renderer built into `out/` | **0** |
| `npm run verify` (desktop → editor → dashboard → paper → smoke, chained) | 44 + 142 + 21 + 176 + 38 = **421 passed, 0 failed** | **0** |
| `node scripts/verify/desktop.mjs` | 44 passed, 0 failed | **0** |
| `node scripts/verify/editor.mjs` | 142 passed, 0 failed | **0** |
| `node scripts/verify/dashboard.mjs` | 21 passed, 0 failed | **0** |
| `node scripts/verify/paper.mjs` | 176 passed, 0 failed | **0** |
| `node scripts/verify/smoke.mjs` (new Windows smoke test) | 38 passed, 0 failed | **0** |

Every command above finished with exit code **0** on the final tree.

For the record: on the very first post-cleanup run of `paper.mjs` the harness hit a transient
timing failure (`no ready window appeared for note-…` — a note window exceeded the 12 s ready
timeout) and exited 1; the unchanged harness passed on the immediate re-run and has passed on
every run since. It is recorded here rather than hidden; it was not a functional regression.

The retained Windows integration checks now cover desktop attachment, movement, resizing and
note lifecycle (`desktop.mjs` §1–§5) as well as the raw-Win32 desktop-layer behaviours
(`smoke.mjs` §1–§5).

---

## 6. Coverage that could not be fully preserved

Before deleting the old harnesses, the behaviour each uniquely verified was identified. The
checks below were **not** carried over — most because they needed synthesised OS input or a
human at the machine, or were purely visual. They are recorded here honestly rather than
silently dropped. The raw-Win32 desktop-layer checks that *were* recoverable are now provided
by `smoke.mjs` §1–§5 (Progman child, z-order vs an ordinary window, desktop-icon host,
native move/resize, resident process, dashboard close/restore).

1. **Synthesised OS mouse input** — `smoke.mjs` confirms the *native* window geometry with
   `GetWindowRect` and that the note is a real `WS_CHILD` of `Progman`, but the pointer drags
   are still driven through the same `noteApi.moveBy` / `resizeStart|Move|End` the UI itself
   calls, not by injected OS mouse events; there is also no "double-click to create a note"
   gesture in the current UI to exercise.
2. **Z-order against a third-party window (e.g. Notepad)** — `smoke.mjs` §2 proves the
   ordering with the application's own ordinary dashboard window; a comparison against an
   unrelated external application window is not automated.
3. **Full process restart restoration** — `desktop.mjs` §5 reopens within one app instance;
   a cold restart of the process and re-scan of the notes folder is not re-checked.
4. **`displayOnStartup: false` filtering on restart** — not applicable while startup display
   is unwired (see §7); the per-note preference itself *is* covered by `desktop.mjs` §7.
5. **A burst of ~40 rapid `moveBy` updates** (latest-position-wins) — the debounce/serialise
   guarantee remains covered by `writeQueue.test.mjs` / `autosave.test.mjs`, but the
   end-to-end burst is not re-run.
6. **Dismissing the native `#32770` delete dialog itself** (Escape, Enter-default,
   `BM_CLICK`). `dashboard.mjs` §7 covers the confirm/refuse logic and file removal through
   `devApi`, but not the dialog's own key handling.
7. **The dashboard's `activate` restore path.** `smoke.mjs` §5 proves the window survives a
   `WM_CLOSE` as a minimise, can be restored (`ShowWindow SW_RESTORE`) and stays the same
   single window; the specific "a taskbar click arrives as `activate` → `openDashboard()`
   restores it", and the singleton guarantee for the `activate` event, are verified only by
   inspection, not by synthesised input.
8. **Dashboard focus-backstop refresh** (typing in the window must not trigger a refresh).
9. **Dashboard resize to 640×500 without overflow.**
10. **Built-bundle delete-failure display.**
11. **Screenshot-based visual verification** (removed with the screenshots).
12. **`probe-desktop.cjs`** Win32 desktop-shell hierarchy output.
13. **`capture-phase6c8-correction.mjs`** paper screenshots and its text-near-bottom /
    lists-on-paper captures.

No behaviour listed under **PROTECT ALL APPLICATION FUNCTIONALITY** lost its automated
coverage: desktop attachment, movement, resizing, window lifecycle, storage/autosave,
per-note Display on Startup, rich-text editing, fonts, inks, illuminated initials, paper
persistence/compatibility, and the secure preload/IPC surface are all still exercised by
the retained unit tests and the five harnesses.

---

## 7. Display on Startup — implementation status and outstanding work

The actual implementation was inspected (`src/main/index.ts`, `src/main/windows/noteManager.ts`,
`src/shared/noteFile.ts`, `src/renderer/src/components/NoteWindow.tsx`,
`src/renderer/src/components/DevPanel.tsx`). What is and is not implemented:

| Behaviour | Status | Evidence |
| --- | --- | --- |
| The per-note preference is stored and persisted | **Implemented** | `note:set-display-on-startup` IPC → `setDisplayOnStartup` (`noteManager.ts`); `displayOnStartup` is a `PersistedNote` field written to the note file; covered by `desktop.mjs` §7 |
| New notes default to enabled | **Implemented** | `noteFile.ts`: `displayOnStartup: init.displayOnStartup ?? true`; `desktop.mjs` §7 asserts a fresh note reads `true` |
| The preference can be changed through the normal user interface | **NOT implemented** | the only renderer reference is a read-only span in `DevPanel.tsx` (`startup: on/off`). `NoteWindow.tsx` has no Display-on-Startup control — its footer control was removed in the 6C8 correction, so today the preference is reachable only from the diagnostic panel / IPC, not from the note the user sees |
| Windows sign-in starts the application | **NOT implemented** | no `setLoginItemSettings` / `openAtLogin` / `requestSingleInstanceLock` / `second-instance` code exists anywhere in `src` |
| Only notes with Display on Startup enabled are restored | **NOT implemented** | `app.whenReady` calls `openDashboard()` and nothing else; a code comment records that saved notes are loaded *into memory* only and that no note windows are opened at startup. There is no restore path at all |
| Disabled notes remain saved but are not opened | **Vacuously true** | since nothing is opened at startup, both enabled and disabled notes stay saved and unopened; there is no restore step to filter |

**Summary:** the preference is half-wired. It is stored, persisted, per-note and default-on,
but it has no user-facing control and nothing consumes it at startup. Nothing was added in
this cleanup, so no incomplete startup implementation was introduced.

**Smallest suitable replacement location for the control (identified, not implemented):** the
note's existing **header action row** (`note__header-actions` in `NoteWindow.tsx`, which
already holds the `+` create and `×` close buttons). One small toggle button there restores
reachability with no layout change. This is a recommendation only — the interface was not
redesigned in this task.

**Outstanding work (documented, not started):**

1. A user-facing control for the per-note Display on Startup preference (see above).
2. Windows sign-in: `app.setLoginItemSettings({ openAtLogin: true })`, plus a single-instance
   lock so a second launch focuses the existing dashboard instead of starting a new process.
3. Startup restoration: after `initialiseStorage()`, open a window for each note whose
   `displayOnStartup` is `true`, and none for the rest.

---

## 8. Notes

- No `git commit`, reset or force-push was performed; `main` is the current branch.
- The harnesses create their own notes in `Documents/Medieval Sticky Notes/Notes/` and
  clean them up on exit. A few default-titled test notes left by earlier interrupted runs
  remain in that folder; they were deliberately **not** deleted because they live outside
  the repository and may include user data.
- `scripts/verify/results/` is regenerated on each harness run and is git-ignored.
