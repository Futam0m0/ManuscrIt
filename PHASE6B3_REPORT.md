# Phase 6B3 Report — Medieval Sticky Notes Dashboard

**Medieval Sticky Notes · Phase 6B3**
The real, user-facing **Dashboard / Note Library**: a normal framed Windows window styled
in the application's medieval manuscript theme, backed entirely by the existing in-memory
repository and Phase 6B2 `notes:*` / `libraryApi` surface.

Phases 1–6B2 remain intact and passing. **Phase 6C and later phases were not started**, and
**nothing has been committed** pending review and approval.

---

## 1. Summary of implementation

- **Normal startup opens the Dashboard.** After `initialiseStorage()` loads saved notes into
  memory, `app.whenReady()` calls `openDashboard()` instead of `openDevPanel()`. Saved notes
  are **not** automatically opened as desktop windows at startup; they appear immediately in
  the dashboard library.
- **One ordinary, framed singleton window.** [`src/main/windows/dashboard.ts`](./src/main/windows/dashboard.ts)
  owns a single `BrowserWindow` (`?dashboard=1`) with a native Windows title bar
  (`Medieval Sticky Notes`), resizable geometry (`1000×720`, minimum `620×460`), and
  parchment background `#e9d8ac`. It is deliberately **not** attached to `Progman`, never
  uses `alwaysOnTop`, `skipTaskbar`, `frame: false`, or `transparent: true`, and prevents
  `index.html`'s singular `<title>` from overwriting the dashboard title bar via
  `page-title-updated`.
- **Close X minimises to taskbar; app stays resident.** Clicking the dashboard's native `×`
  button prevents default destruction and calls `window.minimize()`, unless `releaseDashboard()`
  has been called by `app.on('before-quit')`. The taskbar icon (`SC_RESTORE` / `activate`)
  restores and focuses the window reliably. No system tray icon was added.
- **Eight focused dashboard functions, and no scope creep.** Implemented through
  `Dashboard.tsx`, `NoteCard.tsx`, `SearchField.tsx`, `EmptyState.tsx`, `dashboardModel.ts`,
  and `dashboard.css`: library display, debounced search, create, open/bring-forward,
  close-without-deleting, delete with native confirmation and error retry, `LibraryNote.excerpt`
  previews with italic *Empty parchment* for blank notes, and a designed medieval empty state.
- **Live updates without polling.** Subscribes to `window.libraryApi.onChanged` on mount,
  unsubscribes on unmount, and refreshes on window `focus` as the approved backstop. Typing
  in a note still does not emit per-keystroke notifications.
- **Single source of truth preserved.** No second note registry, no second excerpt algorithm,
  no second storage pathway, no new IPC channels, no preload changes, no schema changes, and
  no dependency additions.

---

## 2. Files added and modified

### Added

| File | Purpose |
| --- | --- |
| [`src/main/windows/dashboard.ts`](./src/main/windows/dashboard.ts) | Singleton dashboard `BrowserWindow` lifecycle (`openDashboard`, `isDashboardOpen`, `releaseDashboard`), normal framed chrome, `page-title-updated` guard, and `close` → `minimize()` interception. |
| [`src/renderer/src/components/Dashboard.tsx`](./src/renderer/src/components/Dashboard.tsx) | Main dashboard component: library display, debounced search, create/open/close/delete actions, `notes:changed` + `focus` subscriptions, loading/error/retry notices. |
| [`src/renderer/src/components/NoteCard.tsx`](./src/renderer/src/components/NoteCard.tsx) | Single note entry card: title, text open/closed state (`Open on the desktop` / `Closed`), `LibraryNote.excerpt` (italic `<em>Empty parchment</em>` when blank), edited timestamp, and accessible action buttons. |
| [`src/renderer/src/components/SearchField.tsx`](./src/renderer/src/components/SearchField.tsx) | Accessible search input (`type="search"`) with Enter prevention and live status hint. |
| [`src/renderer/src/components/EmptyState.tsx`](./src/renderer/src/components/EmptyState.tsx) | Designed medieval empty-library view explaining the archive with a primary `Create your first note` action. |
| [`src/renderer/src/components/dashboardModel.ts`](./src/renderer/src/components/dashboardModel.ts) | Electron-free, import-free pure logic: `SEARCH_DEBOUNCE_MS` (`150`), `libraryView()` (four distinct UI states), and `deleteOutcome()` (distinguishing `deleted`, `cancelled`, and `failed`). |
| [`src/renderer/src/components/dashboardModel.test.mjs`](./src/renderer/src/components/dashboardModel.test.mjs) | 10 unit tests covering `libraryView`, `deleteOutcome`, debounce bounds, and `dashboard.css` class scoping. |
| [`src/renderer/src/styles/dashboard.css`](./src/renderer/src/styles/dashboard.css) | Medieval manuscript styling scoped under `.dashboard`: warm parchment ground, iron-gall ink, restrained crimson/sapphire/forest/gold accents, responsive `auto-fill` grid, no horizontal overflow. |
| [`scripts/verify-phase6b3.mjs`](./scripts/verify-phase6b3.mjs) | 38-check Windows verification harness covering all 26 required Phase 6B3 checks across normal startup (Win32 + Node inspector), live CDP UI automation, and built-bundle rendering checks. |
| [`scripts/dashboard-render-check.mjs`](./scripts/dashboard-render-check.mjs) | Built-bundle (`out/renderer/assets/index-*.js`) jsdom runner verifying empty-library state, deletion failure display, italic empty-note rendering, search debounce, and trailing-space request economy without damaging user notes. |

### Modified

| File | Change |
| --- | --- |
| [`src/main/index.ts`](./src/main/index.ts) | Imported `openDashboard`/`releaseDashboard`; added `devPanelRequested()` (`MSN_DEV_PANEL=1` or `--remote-debugging-port`); opened dashboard on startup instead of DevPanel; wired `app.on('activate', () => openDashboard())`; called `releaseDashboard()` inside `before-quit` before `app.quit()`. |
| [`src/renderer/src/App.tsx`](./src/renderer/src/App.tsx) | Added `?dashboard=1` query route rendering `<Dashboard />` while keeping `?panel=1` (`<DevPanel />`) and default (`<NoteWindow />`) intact. |
| [`src/renderer/src/main.tsx`](./src/renderer/src/main.tsx) | Imported `./styles/dashboard.css`. |
| [`package.json`](./package.json) | Two entries changed: `src/renderer/src/components/dashboardModel.test.mjs` was appended to the `test` script, and the `description` field was rewritten to describe Medieval Sticky Notes as a Windows desktop sticky-note application with a medieval parchment appearance, rich-text editing, local persistence and a dashboard / note library — it no longer calls the project a Phase 2 prototype. **No dependencies added or changed.** |
| [`README.md`](./README.md) | Updated status, Phase 6B3 summary, verification command, project layout, preload bridge summary, and known limitations. The `npm test` row under "Other scripts" now carries the final test-coverage description — including the library helpers (excerpt and search), the main-process note-library query layer and the dashboard-model tests — and states that the list is explicit in `package.json`, so it no longer claims that tests are discovered through a glob. |

**Not modified:** `src/main/windows/desktopIntegration.ts`, `src/main/windows/noteManager.ts`,
`src/main/storage/*`, `src/main/library/noteLibrary.ts`, `src/preload/index.ts`,
`src/shared/*`, `src/renderer/src/components/NoteWindow.tsx`, and
`src/renderer/src/components/DevPanel.tsx`.

Harness transcripts regenerated by verification runs: `scripts/phase6b3-results.txt` (new),
`scripts/phase6b2-results.txt`, `scripts/phase3-results.txt`, `scripts/phase4-results.txt`,
`scripts/phase5-results.txt`, and `scripts/screenshots/phase5-*.png`.

---

## 3. Dashboard lifecycle and singleton behaviour

- **Startup:** `app.whenReady()` initialises storage first, registers `note:*`, `dev:*`, and
  `notes:*` IPC handlers, calls `openDashboard()`, opens `DevPanel` only if
  `devPanelRequested()` is true, and subscribes `onNotesChanged(broadcastLibraryChanged)`.
  No note windows are automatically opened on startup.
- **Singleton:** `dashboard.ts` holds a module-level `dashboard: BrowserWindow | null`
  reference. `openDashboard()` checks `isDashboardOpen()`; if the window already exists and
  is not destroyed, it restores it if minimised (`existing.restore()`), calls `existing.show()`
  and `existing.focus()`, and returns without creating a second window.
- **Activation:** `app.on('activate', () => openDashboard())` restores/focuses the existing
  dashboard or recreates it if ever closed.
- **Close X → Minimise:** `window.on('close', ...)` checks `allowClose`. During normal
  operation (`allowClose === false`), it calls `event.preventDefault()` and
  `window.minimize()`. The window remains alive on the taskbar and restores reliably on
  both `activate` and Win32 `WM_SYSCOMMAND` `SC_RESTORE`.
- **Clean shutdown:** `app.on('before-quit', ...)` calls `releaseDashboard()` (setting
  `allowClose = true`) before flushing pending autosave writes and calling `app.quit()`, so
  application shutdown is never blocked by the minimise handler.
- **Residency:** `app.on('window-all-closed')` still keeps the application resident when all
  note windows are closed. Note-window close behaviour is completely untouched.

---

## 4. How the dashboard uses the existing library API

`Dashboard.tsx` talks exclusively to `window.libraryApi` (introduced in Phase 6B2, unchanged
in Phase 6B3):

- `window.libraryApi.list(query)` (`notes:list`) — fetches `LibraryNote[]` (`{ meta, excerpt }`)
  already filtered and sorted newest-first (`updatedAt` descending, tie-broken by `id`) by the
  main process. Full note documents and filesystem paths never cross IPC.
- `window.libraryApi.create()` (`notes:create`) — creates a new note via the existing
  `createNote()` pathway.
- `window.libraryApi.open(id)` (`notes:open`) — opens a closed note or focuses an already-open
  note via the existing idempotent `openNote()`.
- `window.libraryApi.close(id)` (`notes:close`) — closes only the note window via `closeNote()`,
  preserving both the file on disk and the in-memory repository entry.
- `window.libraryApi.remove(id)` (`notes:delete`) — triggers Electron's native Windows
  confirmation dialog (`defaultId: 1`, `cancelId: 1`, `Keep note` default) and returns
  `DeleteNoteResult` (`{ deleted, cancelled?, error? }`).
- `window.libraryApi.onChanged(listener)` (`notes:changed`) — subscribed once in a `useEffect`
  on mount and unsubscribed on unmount, reading the active query through `queryRef` so
  keystrokes never tear down or re-register the subscription.

Error handling: if `list()` rejects, `Dashboard.tsx` preserves whatever library state is
already rendered (never blanking the screen) and shows a `role="alert"` notice with a
`Try again` action.

---

## 5. How search, create, open, close, and delete work

- **Search:** Typing in `SearchField` updates `query`, which is normalised as
  `folded = query.trim().toLowerCase()`. A `useEffect` keyed on `folded` debounces calls to
  `window.libraryApi.list(folded)` by `SEARCH_DEBOUNCE_MS` (`150ms`), so rapid typing
  collapses into one IPC request and trailing whitespace or case-only changes trigger zero
  extra IPC requests. Matching runs in the main process (`searchLibrary`) against both titles
  and the full plain text extracted by `textFromDoc()`, so content past the 160-character
  excerpt is found case-insensitively. Clearing the box restores the full library; a miss
  renders a distinct `no-results` status message naming the query rather than the empty-library
  screen.
- **Create:** Clicking `New note` (or `Create your first note` in the empty state) calls
  `window.libraryApi.create()`, calls the idempotent `window.libraryApi.open(meta.id)` to
  ensure the new parchment is opened and focused via the existing mechanism, and reloads the
  library.
- **Open / Bring forward:** Each card displays `Open` when closed or `Bring forward` when
  already open (alongside explicit text status `Closed` / `Open on the desktop`, never relying
  on colour alone). Clicking it invokes `window.libraryApi.open(id)` and refreshes the list;
  `openNote()` is idempotent so an already-open note never gets a duplicate window.
- **Close:** Shown only when `meta.open` is true. Calls `window.libraryApi.close(id)` and
  refreshes the library. The note's `.note.json` file and repository entry remain untouched,
  its card status updates to `Closed`, and the dashboard remains open.
- **Delete:** Calls `window.libraryApi.remove(note.meta.id)` directly with **no second
  confirmation dialog** in the renderer. The result is classified by `deleteOutcome()`:
  - `deleted` → reloads the library so the entry disappears.
  - `cancelled` → returns silently; note, file, and card stay untouched with no error banner.
  - `failed` → keeps the entry in the library and displays an inline `role="alert"` notice
    naming the note and error message with `Try again` and `Dismiss` actions. Success is
    never reported unless `result.deleted === true`.

---

## 6. Confirmation that DevPanel remains available

Confirmed in both code and live verification:

- `src/renderer/src/components/DevPanel.tsx`, `openDevPanel()`, `registerDevIpc()`, and all
  eight `devApi` methods (`closeNote`, `createNote`, `deleteNote`, `flush`, `getPaths`,
  `getReports`, `listNotes`, `openNote`) were left untouched.
- On normal startup (no diagnostic flags), `verify-phase6b3.mjs` Run 1 confirms **only** the
  dashboard opens (1 window, `?dashboard=1`, no `?panel=1`).
- When launched with `--remote-debugging-port` (as used by all Windows verification harnesses)
  or `MSN_DEV_PANEL=1`, `devPanelRequested()` returns `true` and the DevPanel opens alongside
  the dashboard (`verify-phase6b3.mjs` Check 8 passes, and all four prior harnesses
  `verify-phase6b2`, `verify-phase3`, `verify-phase4`, `verify-phase5` pass unmodified).

---

## 7. Tests run and exact results

All eight required commands were actually executed after the final edit and build:

| Command | Result |
| --- | --- |
| `npm test` | **256 passed, 0 failed** (includes 10 new tests in `dashboardModel.test.mjs`) |
| `npm run typecheck` | **exit 0** (`typecheck:node` and `typecheck:web` both clean) |
| `npm run build` | **exit 0** (main 15 modules / `80.17 kB`; preload 2 modules / `5.01 kB`; renderer 93 modules / `index-76EXMGQL.css` `29.56 kB`, `index-CJauMyH1.js` `1,535.14 kB`) |
| `node scripts/verify-phase6b3.mjs` | **38 passed, 0 failed** (transcript: `scripts/phase6b3-results.txt`) |
| `node scripts/verify-phase6b2.mjs` | **68 passed, 0 failed** (transcript: `scripts/phase6b2-results.txt`) |
| `node scripts/verify-phase3.mjs` | **67 passed, 0 failed** (transcript: `scripts/phase3-results.txt`) |
| `node scripts/verify-phase4.mjs` | **77 passed, 0 failed** (transcript: `scripts/phase4-results.txt`) |
| `node scripts/verify-phase5.mjs` | **108 passed, 0 failed** (transcript: `scripts/phase5-results.txt`) |

### Harness result vs. command exit code

The Phase 6B3 harness itself completed successfully and returned its own success code
(`process.exit(fail === 0 ? 0 : 1)` with `38 passed, 0 failed`). The surrounding shell wrapper
for that invocation, however, **did not return exit code `0`** — it reported exit code `1`
because the sandboxed session attempted access to unrelated Windows/Chromium cache, profile and
system locations, such as `%WINDIR%\system32\catroot` and `catroot2`, the
`sRGB Color Space Profile.icm` colour profile, Microsoft spelling files under
`AppData\Roaming\Microsoft\Spelling`, `AppData\LocalLow\AMD\DxCache\*.parc`, and
`AppData\Roaming\Microsoft\Windows\Recent\CustomDestinations\*.temp`.

Those denials are unrelated system and browser-side access attempts; they are **not** application
failures. The harness's own `=== SUMMARY: 38 passed, 0 failed ===` line is the Phase 6B3 result,
and the wrapper's non-zero exit code should not be read as a failed verification — nor should the
command environment be described as having cleanly exited with code `0`.

### Harness cleanup safety net

The Phase 6B3 harness now also protects its own cleanup. The `finally` block of Part 2 attempts
`window.devApi.deleteNote(id, true)` for every note ID recorded in the harness's `created` array
*first*, before closing the CDP connections; it then closes the CDP connections, stops the second
test run and removes its temporary user-data directory. This exists purely as a safety net so that
notes are still removed when an earlier assertion or operation throws before the normal cleanup
runs. The existing normal cleanup — including the successful-path
"Every note this harness created was cleaned up" verification — remains in place, and no ID outside
`created` is ever deleted.

---

## 8. Windows environment & manual/integration test results

- **OS:** Windows 11 Home (`Windows_NT 10.0.26300`)
- **Display & DPI:** `1280×720` @ `100%` (`96 DPI`, `scaleFactor: 1`)
- **Runtime:** Node `v24.22.1`, Electron `45.8.1`

### Verification matrix (all 26 required checks)

| # | Required check | Result | Evidence (`verify-phase6b3.mjs`) |
| --- | --- | --- | --- |
| 1 | Application startup opens the dashboard | **PASS** | Run 1 (normal startup): 1 window, `index.html?dashboard=1`, visible; no DevPanel, no auto-opened notes |
| 2 | Dashboard is a normal framed window, not desktop-attached | **PASS** | Title `"Medieval Sticky Notes"`, `resizable: true`, `alwaysOnTop: false`; Win32 `parent: 0x0`, `isTopLevel: true`, `hasCaption: true`, `isChild: false`, `isToolWindow: false` |
| 3 | Only one dashboard instance exists | **PASS** | Run 1 window count = 1 |
| 4 | Reopening/focusing dashboard does not create a duplicate | **PASS** | Repeated `app.emit('activate')` keeps `count: 1`, same window `id: 1`, `focused: true`, `visible: true` |
| 5 | Dashboard close X minimises rather than destroys | **PASS** | Native Win32 `WM_CLOSE` results in `destroyed: false`, Electron `minimized: true`, Win32 `IsIconic: true`, `count: 1` |
| 6 | Taskbar restores the minimised dashboard | **PASS** | Both `app.emit('activate')` (`minimized: false, visible: true, focused: true`) and native Win32 `WM_SYSCOMMAND SC_RESTORE` (`IsIconic: false, visible: true`) restore the exact same window |
| 7 | App remains resident when all note windows are closed | **PASS** | Verified both at normal startup (0 note windows, `exited: false`) and after closing all created notes in Run 2 (`openNotes: 0`, dashboard responsive) |
| 8 | Existing DevPanel remains available | **PASS** | Run 2 opens `?panel=1` alongside `?dashboard=1` with all 8 `devApi` methods intact; Run 1 proves it does not open on normal startup |
| 9 | Existing notes appear in the dashboard | **PASS** | Initial 3 saved notes on disk immediately rendered as 3 `.dash-card` entries |
| 10 | Notes are ordered by updated time | **PASS** | Verified newest-first on initial load and after renaming the oldest harness note so it moved to index 0 in the rendered DOM |
| 11 | Search matches titles | **PASS** | Typing unique title token into `.dash-search__input` narrowed DOM to the 1 matching card |
| 12 | Search matches content beyond the visible excerpt | **PASS** | Phrase placed after 390+ filler chars not present in `…`-truncated `.dash-card__excerpt` still matched the note |
| 13 | Search is case-insensitive | **PASS** | Uppercase queries matched both title and deep content; non-matching query displayed clear `.dashboard__status--muted` message |
| 14 | Clearing search restores the library | **PASS** | Clearing `.dash-search__input` restored all 6 cards and cleared the no-results status |
| 15 | Creating a note creates and opens exactly one note | **PASS** | Clicking `New note` created 1 file on disk, opened 1 desktop window, and rendered `Open on the desktop` |
| 16 | Opening an already-open note does not create a duplicate | **PASS** | Clicking `Bring forward` on an open note kept `windows: 1` |
| 17 | Closing a note preserves its saved file and library entry | **PASS** | Clicking `Close` removed the desktop window, left `.note.json` unchanged on disk, updated card text to `Closed`, and kept dashboard open |
| 18 | Reopening a closed note works | **PASS** | Clicking `Open` reopened 1 desktop window and updated card text to `Open on the desktop` |
| 19 | Cancelling deletion preserves note and file | **PASS** | Both `Escape` and `Enter` (defaulting to `Keep note`) left file and card intact with no error notice |
| 20 | Confirming deletion removes intended note and file | **PASS** | Explicitly clicking `Delete note` (`BM_CLICK`) removed only that `.note.json` file and its dashboard card |
| 21 | Deletion errors are displayed rather than silently ignored | **PASS** | `dashboard-render-check.mjs delete-failure` rendered `.dash-notice--error` with `EPERM: the file is locked`, `Try again`, and `Dismiss`, keeping the card listed |
| 22 | Empty notes display italic **Empty parchment** | **PASS** | Live Run 2 card after clearing note document rendered `<em>Empty parchment</em>` with `getComputedStyle(em).fontStyle === 'italic'` and `dash-card__excerpt--empty` |
| 23 | Empty library displays designed empty state | **PASS** | `dashboard-render-check.mjs empty` rendered `.dash-empty` (`The archive is empty`, explanatory copy, `Create your first note` button) |
| 24 | `notes:changed` refreshes the dashboard | **PASS** | Renaming notes from note windows automatically refreshed `.dash-card` titles and ordering in the dashboard DOM; also verified in `dashboard-render-check.mjs search` |
| 25 | Returning focus to dashboard refreshes library | **PASS** | Content edit via `noteApi.setContent` did not prematurely refresh the card (confirming no per-keystroke broadcast/polling); focusing the dashboard refreshed the excerpt immediately |
| 26 | Existing desktop attachment and note interaction still work | **PASS** | Dashboard-created notes attached with `{ attached: true, mode: 'progman-interactive', host: 'Progman', interactive: true }`; editing + autosave persisted rich-text JSON; Phase 3/4/5 harnesses all green |

Additional checks passed in `verify-phase6b3.mjs`:
- Default (`1000×720`) and compact (`640×500`) dashboard window widths both showed zero horizontal overflow (`scrollWidth === innerWidth`).
- `dashboard-render-check.mjs search` confirmed 5 rapid keystrokes (`G`→`Grimo`) produced 1 debounced `notes:list` call (`["grimo"]`) and trailing spaces (`"Grimo   "`) produced `0` extra IPC calls.
- One real bug caught and fixed during verification: `src/renderer/index.html` carries `<title>Medieval Sticky Note</title>` (singular), which overwrote the dashboard's native window title bar on load; adding `window.on('page-title-updated', (event) => event.preventDefault())` in `src/main/windows/dashboard.ts` preserved `"Medieval Sticky Notes"` without touching note windows.

---

## 9. Known limitations and deviations

- **Empty-library and deletion-failure states verified via built-bundle jsdom runner (`scripts/dashboard-render-check.mjs`).**
  In the live Electron app, `window.libraryApi` is frozen by `contextBridge` and the Windows
  Documents folder contains the user's real notes (redirecting `USERPROFILE` does not move
  the Windows Known Folder for `Documents`). Rather than deleting the user's notes or
  weakening context isolation, `verify-phase6b3.mjs` tests those two states by mounting the
  actual compiled production bundle (`out/renderer/assets/index-*.js`) inside jsdom with a
  recording `libraryApi` stub. All other 24 requirements are verified directly against the
  live running Electron application on Windows.
- **No deviations from the Phase 6B3 specification.** None of the out-of-scope features
  (Display on Startup settings, automatic sign-in restoration, collections/folders, tags,
  dashboard rename controls, new note styling controls, backup management UI, multi-monitor
  support, or system tray functionality) were implemented.

---

## 10. Schema and dependency confirmation

- **No schema changes:** `NOTE_SCHEMA_VERSION` remains `1`; note file format, storage paths,
  and atomic persistence are completely unchanged.
- **No dependency changes:** `package.json` `dependencies` and `devDependencies` (and
  `package-lock.json`) are completely unchanged.

---

## 11. Stop condition

Phase 6B3 is implemented, verified across all 8 required test/regression commands, audited
for scope discipline, and documented here. **Stopping here for review and approval — Phase
6C has not been started and no changes have been committed.**
