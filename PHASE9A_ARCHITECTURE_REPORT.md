# Phase 9A — Windows Startup Architecture Report

Read-only inspection of the committed codebase (Phase 8B, including the 8B3 Win32 focus
correction, is committed). No source, test, configuration or documentation file was modified
while producing this report, and nothing was committed. This report is the only file created.

All paths are relative to the repository root `c:\Users\Thricey Leow\ManuscrIt` unless stated
otherwise. Line numbers refer to the current committed files.

---

## 1. Existing startup architecture

### 1.1 Electron application lifecycle — `src/main/index.ts`

The main entry point is `src/main/index.ts`. Its startup/shutdown wiring is:

| Handler | Location | Behaviour today |
| --- | --- | --- |
| `app.whenReady().then(...)` | [index.ts#L464-L494](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L464-L494) | `Menu.setApplicationMenu(null)`, `hardenWebContents()`, `await initialiseStorage()`, `registerNoteIpc()`, `registerDevIpc()`, `registerLibraryIpc()`, `openDashboard()`, optional `openDevPanel()`, `onNotesChanged(broadcastLibraryChanged)`, and `app.on('activate', () => openDashboard())`. |
| `app.on('window-all-closed', ...)` | [index.ts#L499-L501](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L499-L501) | Logs "staying resident" — the process deliberately does **not** quit when the last window closes (there is no `app.quit()` here). |
| `app.on('before-quit', ...)` | [index.ts#L506-L519](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L506-L519) | Guards re-entry with `flushStarted`, calls `releaseDashboard()`, `event.preventDefault()`, then `flushPending()` and finally `app.quit()`. |
| `app.on('activate', ...)` | [index.ts#L493](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L493) | Opens/focuses the dashboard. |

Relevant supporting functions in the same file:

- `hardenWebContents()` — [index.ts#L55-L62](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L55-L62): denies new windows and navigation for every `webContents`.
- `initialiseStorage()` — [index.ts#L416-L444](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L416-L444): creates the store from `app.getPath('documents')`, `await nextStore.ensureLayout()`, `createNoteRepository(nextStore)`, `await nextRepository.init()`, assigns the module-level `store` / `repository`, calls `setNoteRepository(nextRepository)`, and logs `loaded N note(s) into memory` plus each `loadErrors` entry.
- `devPanelRequested()` — [index.ts#L456-L462](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L456-L462): `MSN_DEV_PANEL=1` or a remote-debugging-port launch.
- `broadcastLibraryChanged()` — [index.ts#L217-L223](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L217-L223): sends `notes:changed` to every window that is **not** a note window.

**Crucially**, the comment at [index.ts#L487-L489](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L487-L489) states the current contract explicitly: saved notes are loaded *into memory* only, and **no note window is opened at startup**. There is no restoration step.

### 1.2 Dashboard creation, restoration and singleton — `src/main/windows/dashboard.ts`

`openDashboard()` — [dashboard.ts#L52-L109](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/dashboard.ts#L52-L109):

- Singleton: guarded by `isDashboardOpen()`; when a window already exists it `restore()`s (if minimised), `show()`s and `focus()`es it, then returns.
- On first creation it builds a normal 1000×720 framed `BrowserWindow` (min 620×460) and, on `ready-to-show`, calls `window.show()` (a **focus-grabbing** show).
- The `close` handler (unless `allowClose`) calls `event.preventDefault()` + `window.minimize()`, so the X hides to the taskbar.
- `releaseDashboard()` — [dashboard.ts#L115-L117](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/dashboard.ts#L115-L117): sets `allowClose = true` so shutdown can really close the window.
- `DASHBOARD_QUERY = 'dashboard=1'` selects the dashboard in the shared renderer bundle.

### 1.3 Note manager startup and restoration — `src/main/windows/noteManager.ts`

- Module state: `windows = new Map<string, ManagedNote>()` keyed by note id — [noteManager.ts#L70](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L70); `cascadeIndex`; module-level `repository`.
- `setNoteRepository(next)` — [noteManager.ts#L78-L80](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L78-L80).
- `openWindowFor(note)` — [noteManager.ts#L187-L244](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L187-L244): **duplicate guard** `if (windows.has(note.id)) return` at line 188; creates a frameless transparent `BrowserWindow` positioned/sized from the stored note; on `ready-to-show` it calls `attachToDesktop(hwnd)`, `reassertBounds(entry)`, `syncFromNative(entry)`, `pushState(entry)` and `window.showInactive()`; the `closed` handler deletes the entry and `notifyChanged()`s.
- `createNote(options)` — [noteManager.ts#L252-L275](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L252-L275): cascades from the primary work area, `repo.create({...})`, then `openWindowFor(note)`.
- `openNote(id)` — [noteManager.ts#L278-L284](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L278-L284): `requireRepository().get(id)` → `openWindowFor(note)` → `notifyChanged()` → `metaFor(note)`; returns `null` for an unknown id.
- `setDisplayOnStartup(noteId, value)` — [noteManager.ts#L382-L389](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L382-L389): `repo.update(noteId, { displayOnStartup: value })`, pushes state to an open window, `notifyChanged()`.
- `focusNote(noteId)` — [noteManager.ts#L311-L315](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L311-L315).
- `metaFor(note)` — [noteManager.ts#L114-L127](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L114-L127): includes `displayOnStartup: note.displayOnStartup` and `open: windows.has(note.id)`.
- Note the existing comment at [noteManager.ts#L184-L185](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L184-L185): "used by the temporary development controls (and, later, by startup restoration)". `openWindowFor` was written with restoration in mind.

### 1.4 Note storage and preference loading

- `src/main/storage/noteStore.ts` — `createNoteStore(baseDir)` ([noteStore.ts#L255-L506](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteStore.ts#L255-L506)). Layout: `Notes/<id>.note.json`, `Settings/preferences.json`, `Backups/`. Key members: `ensureLayout()`, `notePath(id)`, `readPreferences()`, `writePreferences(values)`, `listNoteIds()`, `loadAll()`, `load(id)`, `save(note)`, `remove(id)`, `parseStoredNote(raw)`, `writeFileAtomic(...)`.
- `ensureLayout()` — [noteStore.ts#L291-L309](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteStore.ts#L291-L309): creates the three folders, removes stale `.tmp` files, and writes **only if missing** (`flag: 'wx'`) the default `{ "schemaVersion": 1 }` into `preferences.json`; an existing file is kept (EEXIST is swallowed).
- `readPreferences()` — [noteStore.ts#L464-L491](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteStore.ts#L464-L491): returns `{ preferences: Record<string, unknown>; error?: NoteStoreError }`; a missing file yields `{ preferences: {} }`; a corrupt one yields `{}` **plus** an `invalid-json` error.
- `writePreferences(values)` — [noteStore.ts#L492-L504](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteStore.ts#L492-L504): atomic write of the whole object. **Callers must read-merge-write themselves** — the store does not merge.
- `src/main/storage/noteRepository.ts` — `createNoteRepository(store)` ([noteRepository.ts#L88-L205](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteRepository.ts#L88-L205)). `init()` calls `store.loadAll()` and records valid notes plus `loadErrors`. `loadErrors` / `saveErrors` are bounded by `MAX_REPORTED_ERRORS = 50`. Debounced write queue (default `autosaveDelayMs = 400`). Members used at startup: `init()`, `all()`, `get(id)`, `has(id)`, `create()`, `update()`, `persist()`, `flush()`, `remove()`.

### 1.5 `Display on Startup` in the types, defaults, normalizer and persisted JSON

See §2 for the full trace. Files: `src/shared/noteFile.ts`, `src/main/storage/noteStore.ts`, `src/main/windows/noteManager.ts`.

### 1.6 Note creation and opening paths

- Create: `noteManager.createNote` ← IPC `note:create` ([index.ts#L157-L159](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L157-L159)), `notes:create` ([index.ts#L243](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L243)) and `dev:create-note` ([index.ts#L322](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L322)).
- Open: `noteManager.openNote` ← `notes:open` ([index.ts#L245-L249](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L245-L249)) and `dev:open-note` ([index.ts#L326-L330](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L326-L330)).

### 1.7 Preload APIs and IPC handlers — `src/preload/index.ts`

- `noteApi` — [preload/index.ts#L29-L101](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/preload/index.ts#L29-L101): includes `setDisplayOnStartup(value)` ([L65-L66](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/preload/index.ts#L65-L66)), `focus()`, `createNote()`, `onState(...)`, etc. A note has **no** id and can never name another note.
- `libraryApi` — [preload/index.ts#L132-L154](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/preload/index.ts#L132-L154): `list/create/open/close/remove/onChanged`. **No** `setDisplayOnStartup` / startup surface.
- `devApi` — [preload/index.ts#L104-L122](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/preload/index.ts#L104-L122): diagnostic only.
- IPC handlers: `registerNoteIpc()` ([index.ts#L91-L200](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L91-L200)) includes `note:set-display-on-startup` ([L148-L154](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L148-L154)); `registerLibraryIpc()` ([L234-L312](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L234-L312)) includes `notes:list/create/open/close/delete`; `registerDevIpc()` ([L321-L379](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L321-L379)).
- Type mirror: `src/renderer/src/types/global.d.ts` — `NoteApi.setDisplayOnStartup` ([global.d.ts#L25](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/types/global.d.ts#L25)), `LibraryApi` has no startup member ([L63-L71](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/types/global.d.ts#L63-L71)).

### 1.8 Existing startup / login configuration

**None.** A repository-wide search confirms there is no `setLoginItemSettings`, `openAtLogin`, `getLoginItemSettings`, `requestSingleInstanceLock`, `second-instance` or `setAppUserModelId` anywhere in `src` (only `CLEANUP_REPORT.md` mentions them, as *not implemented*). There is no `electron-builder` config file in the repository (no `electron-builder.yml/.json`, and no `build` key in `package.json`), so `npm run dist` (`electron-builder --win`) uses electron-builder defaults.

### 1.9 Existing Windows-specific integration — `src/main/windows/desktopIntegration.ts`

Unrelated to login but directly relevant to how restored notes appear:

- `isSupported()` — [desktopIntegration.ts#L236-L238](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L236-L238): `process.platform === 'win32'`.
- `attachToDesktop(nativeHandle)` — [desktopIntegration.ts#L337+](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L337): re-parents the note into the desktop (`Progman`/`WorkerW`), sets `WS_CHILD|WS_VISIBLE` with `WS_EX_LAYERED|WS_EX_TOOLWINDOW` and clears `WS_EX_NOACTIVATE`.
- `focusNoteWindow(nativeHandle)` — [desktopIntegration.ts#L572+](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L572): the Phase 8B/8B3 sequence (attach → `SetForegroundWindow` → `SetFocus` → verify `GetFocus` → detach in `finally`).
- Notes are revealed with `window.showInactive()`, so **opening a note does not steal focus** — this is the property startup restoration must rely on.

---

## 2. Existing per-note `Display on Startup` implementation

### 2.1 Type definitions

- `src/shared/noteFile.ts`:
  - `PersistedNote.displayOnStartup: boolean` — [noteFile.ts#L97-L98](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/noteFile.ts#L97-L98).
  - `NoteMeta.displayOnStartup: boolean` — [noteFile.ts#L115](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/noteFile.ts#L115).
  - `NewNoteRecord.displayOnStartup?: boolean` — [noteFile.ts#L293](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/noteFile.ts#L293).
  - `NotePatch = Partial<Omit<PersistedNote, 'id'|'schemaVersion'|'createdAt'>>` — [noteFile.ts#L332](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/noteFile.ts#L332) — so `displayOnStartup` is patchable.
- Re-exported through `src/shared/notes.ts` ([notes.ts#L16](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/notes.ts#L16)).

### 2.2 Default note creation

`createNoteRecord(init)` — [noteFile.ts#L309-L326](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/noteFile.ts#L309-L326): `displayOnStartup: init.displayOnStartup ?? true` at line 320. Declaration comment ([L303-L308](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/noteFile.ts#L303-L308)) states new notes default to `true`. `noteRepository.create()` ([noteRepository.ts#L132-L150](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteRepository.ts#L132-L150)) forwards `initValues.displayOnStartup`. `noteManager.createNote` does **not** pass `displayOnStartup`, so it falls through to `?? true` — **default-enabled is already implemented**.

### 2.3 JSON serialization

A note is written whole via `store.save(note)` → `JSON.stringify(note, null, 2)`. `displayOnStartup` is a plain boolean property of `PersistedNote`, so it is serialized with every note file. No separate serializer touches it.

### 2.4 Loading and normalization

- `parseStoredNote(raw)` — [noteStore.ts#L162-L211](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteStore.ts#L162-L211): requires `typeof displayOnStartup === 'boolean'` (line 188) — a missing or non-boolean value makes the whole note **invalid** (returns `null`), so it is reported as `invalid-shape` and skipped. It is carried through into the returned `PersistedNote` (line 201).
- `noteRepository.init()` reads via `store.loadAll()` and stores valid notes; invalid files land in `loadErrors`, never in the registry.
- `metaFor(note)` surfaces it to the renderer; `LibraryNote.meta.displayOnStartup` carries it to the dashboard (`src/shared/library.ts`).

### 2.5 Where it can be changed today — **not user-facing**

- The setter exists end-to-end: `noteManager.setDisplayOnStartup` ([noteManager.ts#L382-L389](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L382-L389)) ← IPC `note:set-display-on-startup` ([index.ts#L148-L154](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L148-L154)) ← `noteApi.setDisplayOnStartup` ([preload/index.ts#L65-L66](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/preload/index.ts#L65-L66)).
- **No component calls it.** `NoteWindow.tsx` ([.note__header-actions](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L396-L434)) has quill / create / close buttons only. `NoteCard.tsx` ([NoteCard.tsx#L50-L83](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteCard.tsx#L50-L83)) has Open/Close/Delete only. `Dashboard.tsx` exposes its own stable props (`onOpen/onClose/onDelete`) but no startup toggle.
- The **only** reader is the diagnostic panel: `DevPanel.tsx` renders `startup: {note.displayOnStartup ? 'on' : 'off'}` as read-only text ([DevPanel.tsx#L143](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/DevPanel.tsx#L143)) and never calls the setter.
- The prior footer control mentioned in earlier briefs **no longer exists** — confirmed: the note footer was replaced by the Quill palette during Phase 6C/7D and `NoteWindow.tsx` no longer contains any `setDisplayOnStartup` call.
- `README.md` states the same: "Display on Startup is stored per note but note windows are opened on demand from the Dashboard; automatic startup display on the desktop is not wired up yet" ([README.md#L339-L340](file:///c:/Users/Thricey%20Leow/ManuscrIt/README.md#L339-L340)).

**Conclusion:** the setting is fully stored, persisted, defaulted and editable over IPC, but there is **no user-facing control** and **no startup consumer**. `displayOnStartup` is written by nothing and read by nothing at launch.

---

## 3. Missing functionality

| Requirement | Status | Gap |
| --- | --- | --- |
| 1. Launch at Windows sign-in | **Missing** | No `setLoginItemSettings` / `openAtLogin`. |
| 2. Dashboard at startup | **Partial** | `openDashboard()` already runs in `whenReady`, but it uses focus-grabbing `.show()`; there is no distinction between a sign-in launch and a manual one. |
| 3. Restore notes with `Display on Startup` | **Missing** | `whenReady` opens no notes ([index.ts#L487-L489](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L487-L489)); no filter/loop over `repository.all()`. |
| 4. New notes default enabled | **Present** | `createNoteRecord` `?? true`. |
| 5. Disabled notes stay saved but unopened | **Present (storage) / Missing (restore)** | Storage keeps them; nothing restores anything. |
| 6. No duplicate note windows | **Present** | `openWindowFor` guard ([noteManager.ts#L188](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L188)). |
| 7. Corrupt/missing files isolated | **Present (storage)** | `loadAll()` reports and skips; restore must iterate the registry only. |
| 8. No focus theft on restore | **Present for notes / Gap for dashboard** | Notes use `showInactive()`; the dashboard uses `.show()`. |
| 9. Restored geometry preserved | **Present** | `openWindowFor` positions from stored values + `reassertBounds`. |
| 10. Disable automatic app startup | **Missing** | No global preference and no UI. |
| 11. Per-note enable/disable | **Missing (UI)** | Setter/IPC exist; no control. |
| 12. Manual behaviour unchanged | **Present** | Must be preserved by the implementation. |

Additional gaps that are prerequisites for a correct implementation:

- **Single-instance guard is missing.** A sign-in launch plus a later manual launch (or a double-click during boot) can start two processes, each opening its own dashboard and its own copy of every restored note. Electron's `requestSingleInstanceLock()` / `second-instance` are not used anywhere.
- **No auto-start detection.** There is currently no way for `whenReady` to know whether the process was started by Windows sign-in; the dashboard must not force focus on such a launch.
- **No global preference consumer.** `readPreferences` / `writePreferences` exist but nothing in `src` calls them, and there is no preference key for startup.
- **No dashboard library API for the per-note toggle.** `libraryApi` cannot set `displayOnStartup` (only `noteApi` can, and only for the note that owns the calling window).

---

## 4. Recommended Windows login integration

### 4.1 Electron version and API support

`package.json` pins `"electron": "^45.8.1"` ([package.json#L37](file:///c:/Users/Thricey%20Leow/ManuscrIt/package.json#L37)). `app.setLoginItemSettings(settings)` and `app.getLoginItemSettings(options)` are long-standing, Windows-supported Electron APIs (registry-backed `HKCU\...\Run` entry), including the `path`, `args`, `enabled` and `name` options used below. No wrapper, native module or extra dependency is needed.

### 4.2 Enabling / disabling / querying

```ts
// Enable (packaged build)
app.setLoginItemSettings({ openAtLogin: true, args: ['--startup'] })

// Enable (development, run through the Electron binary)
app.setLoginItemSettings({
  openAtLogin: true,
  path: process.execPath,
  args: [path.resolve(process.argv[1]), '--startup']
})

// Disable
app.setLoginItemSettings({ openAtLogin: false })

// Query the OS truth
const { openAtLogin } = app.getLoginItemSettings()
```

- **Packaged vs development.** Distinguish with `app.isPackaged` (equivalently `!process.defaultApp`). In a packaged build `process.execPath` already is the application, so no `path`/`args` prefix is needed. In a development run `process.execPath` is `electron.exe`, so the app directory (`path.resolve(process.argv[1])`) must be passed as the first argument and `path` set to `process.execPath`.
- **Command-line handling.** The extra `--startup` marker is passed through the `args` option so the launched process can tell it came from sign-in. Arguments are stored by Electron in the registry entry and replayed at sign-in.
- **Executable path.** Never hard-code it; `process.execPath` is the reliable source. Wrap any path containing spaces in quotes if it is ever placed inside a single `args` string (the array form above avoids that).

### 4.3 Persisting and reconciling the preference

The OS setting (visible in Task Manager → Startup, and in `HKCU\...\Run`) is the **source of truth**, because the user can change it outside the app. The app's own stored preference is a mirror used to render the toggle. Recommend:

1. Store the intended value in `Settings/preferences.json` (see §7) so the UI can render the toggle without a synchronous OS read on every paint.
2. On startup, after storage is ready, read `app.getLoginItemSettings().openAtLogin` and **reconcile**: if it differs from the stored preference, prefer the OS value and write it back to `preferences.json` (do not silently re-enable a login item the user removed via Task Manager).
3. When the user flips the toggle, write both: `app.setLoginItemSettings({ openAtLogin, ... })` **and** `writePreferences(...)`, and re-read `getLoginItemSettings()` to confirm the OS accepted the change (a policy-blocked machine can refuse it).

### 4.4 Recommended simplest reliable approach

- One small module (e.g. `src/main/startup/loginItem.ts`) wrapping `setLoginItemSettings` / `getLoginItemSettings` with the `process.defaultApp` branch and the `--startup` marker.
- `app.requestSingleInstanceLock()` called at module load in `src/main/index.ts`; if not obtained, `app.quit()`. On `second-instance`, call `openDashboard()` (restore + focus the existing window) so a login launch and a later manual launch collapse into one process.
- Detect the sign-in launch with `process.argv.includes('--startup')` and open the dashboard **without forcing focus** on that launch only (see §5.10).

---

## 5. Recommended startup restoration sequence

Target for `src/main/index.ts`, `whenReady`. Each step preserves the existing contract (notes are loaded into memory during `initialiseStorage`; opening them is separate).

1. **Single-instance lock (module load, before `whenReady`).** `const gotLock = app.requestSingleInstanceLock()`. If `!gotLock`, `app.quit()` and stop. Otherwise register `app.on('second-instance', () => openDashboard())`. This guarantees requirement 6 at the process level and makes a relaunch during sign-in (or a duplicate auto-start entry) harmless.
2. **Electron initialisation** (unchanged): `Menu.setApplicationMenu(null)`, `hardenWebContents()`.
3. **Preference loading.** After storage exists, read `Settings/preferences.json` via the new startup module (independent of notes), and reconcile the login-item flag with `app.getLoginItemSettings()` (§4.3).
4. **`await initialiseStorage()`** (unchanged): creates the store, `ensureLayout()`, builds the repository, `init()` loads every valid note into memory, records `loadErrors`.
5. **Register IPC handlers** (unchanged): `registerNoteIpc()`, `registerDevIpc()`, `registerLibraryIpc()`.
6. **Note library loading** — already done by step 4; the registry (`repository.all()`) is the single source of truth. A note file that is missing, deleted, corrupt, of an unsupported schema version, or duplicated never enters the registry, so it is naturally excluded and **cannot** stop the others (requirement 7).
7. **Filter by `Display on Startup`.** `const toRestore = repository.all().filter((n) => n.displayOnStartup === true)`. Filtering reads the in-memory registry only — no extra disk reads, no re-parse, so a bad file cannot throw here.
8. **Restore eligible notes.** For each note call the existing `openNote(note.id)` (or `openWindowFor(note)`), **wrapped in `try/catch` per note** so one unexpected failure is logged and the loop continues (requirement 7). Prefer `openWindowFor`/`openNote` over any new path: `openWindowFor` already
   - de-duplicates via `if (windows.has(note.id)) return` (requirement 6),
   - positions/sizes from the stored note and re-asserts the rectangle after the `Progman` re-parent (`reassertBounds`), preserving geometry, paper material and content (requirement 9),
   - reveals with `window.showInactive()` (requirement 8).
9. **Dashboard creation.** Open the dashboard **after** the notes so its first `notes:list` already reflects the opened set (avoids a flicker, though `notes:changed` would also refresh it). On a sign-in launch, open it **without stealing focus** (step 10).
10. **Avoid focus theft.** Notes are already focus-free (`showInactive`). The dashboard is the only focus risk: its current `openDashboard()` calls `.show()`/`.focus()`. Recommend an optional parameter, e.g. `openDashboard({ focus = true } = {})`:
    - Manual launch (no `--startup`): keep today's behaviour exactly — `show()` + `focus()` (requirement 12).
    - Sign-in launch (`process.argv.includes('--startup')`): create the window and show it with `showInactive()` (and in the existing-window branch, skip `focus()`), so the dashboard is available but does not pull focus from the user's foreground application.
11. **`onNotesChanged(broadcastLibraryChanged)`** and `app.on('activate', () => openDashboard())` — unchanged.

Optional ordering note: because restored notes are `showInactive`, opening them before or after the dashboard makes no difference to focus; opening them first is recommended only so the dashboard's initial listing is accurate.

---

## 6. Recommended UI for the per-note setting

The setting is per note and defaults on. The smallest sensible control reuses the plumbing that already exists rather than adding IPC.

**Recommended (smallest — no new IPC): a toggle in the note's header action row.**
`src/renderer/src/components/NoteWindow.tsx`, in the existing `div.note__header-actions` ([NoteWindow.tsx#L396-L434](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L396-L434)), add a fourth button (alongside quill / `+` / `×`) that reflects `state.note.displayOnStartup` and calls `window.noteApi.setDisplayOnStartup(next)` — both already exist ([preload/index.ts#L65-L66](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/preload/index.ts#L65-L66), [global.d.ts#L25](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/types/global.d.ts#L25), handler [index.ts#L148-L154](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L148-L154)). Because `noteManager.setDisplayOnStartup` pushes state to the open window ([noteManager.ts#L386](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L386)), the button's on/off state stays correct without extra local state. Apply the same `onPointerDown={(e) => e.stopPropagation()}` the neighbouring buttons use, so the press does not start a header drag (keeping Phase 8B behaviour intact).

- Cost: one button + a click handler in one renderer file. No main-process, preload, or IPC change.
- Trade-off: the user must open a note to opt it out of startup. This matches how ink/paper/initials are already managed (in the note window), so it is consistent with the app.

**Optional (more discoverable — needs new plumbing): a toggle on each `NoteCard` in the dashboard.**
The dashboard is where the whole library is visible, including closed notes, so a per-card toggle is arguably the more natural place to curate what opens at startup. It cannot use `noteApi` (that resolves the note from the calling window). It would require:
- a new id-named IPC (e.g. `notes:set-display-on-startup`) in `registerLibraryIpc` ([index.ts#L234-L312](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L234-L312)), validated exactly like the others with `noteIdFrom` / `isSafeNoteId`;
- a matching `libraryApi.setDisplayOnStartup` ([preload/index.ts#L132-L154](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/preload/index.ts#L132-L154)) and `LibraryApi` type ([global.d.ts#L63-L71](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/types/global.d.ts#L63-L71));
- a control in `NoteCard.tsx` plus an `onToggleStartup` prop threaded from `Dashboard.tsx`.

Recommendation: implement the **note-header toggle** as the primary control (smallest, no new IPC, reuses the proven path). Add the dashboard card only if a second surface is explicitly wanted; it is additive and can be deferred.

Whatever the surface, **preserve the default for new notes**: `createNoteRecord`'s `?? true` must not change, and `noteManager.createNote` must keep not overriding it.

---

## 7. Preference changes

`Settings/preferences.json` today is a default `{ "schemaVersion": 1 }` created by `ensureLayout()` only when absent ([noteStore.ts#L291-L309](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteStore.ts#L291-L309)). `readPreferences()` returns the whole object; `writePreferences(values)` overwrites it, so any writer must **read-merge-write** to avoid dropping `schemaVersion` or future keys.

Recommended representation — add **one** global startup key, namespaced so future startup options have a home without polluting the root:

```json
{
  "schemaVersion": 1,
  "startup": { "openAtLogin": true }
}
```

- **Launch at Windows sign-in** → `startup.openAtLogin` (boolean). This is the only genuinely-necessary global startup preference; it mirrors `app.getLoginItemSettings().openAtLogin`.
- **Do not** duplicate per-note `displayOnStartup` here — that stays on each note (requirement 11), so it is not added to global preferences.
- **No schema migration.** `preferences.schemaVersion` stays `1`. `readPreferences()` already ignores unknown keys and tolerates an absent file, and `ensureLayout()` never overwrites an existing file, so adding `startup` is both backward- and forward-compatible. Missing `startup.openAtLogin` should be treated as "unknown / not yet decided" and seeded from `app.getLoginItemSettings()` on first run, not as a hard default that would wrongly re-enable or disable the login item.
- **Preserve existing values.** Any write must spread the previously read object: `writePreferences({ ...existing, startup: { ...existingStartup, openAtLogin } })`.
- **Reconciliation.** Because the OS registry is authoritative, on startup compare `getLoginItemSettings().openAtLogin` with `startup.openAtLogin`; if they differ, adopt the OS value and write it back (so the app never fights a user who disabled the item in Task Manager).

No new note-file field is required. The note schema (`NOTE_SCHEMA_VERSION = 1`) is untouched.

---

## 8. Testing strategy

Three tiers, clearly separated. Existing harnesses live in `scripts/verify/` (`desktop.mjs`, `editor.mjs`, `dashboard.mjs`, `paper.mjs`, `smoke.mjs`, shared `harness.mjs`) and run over the Chrome DevTools Protocol against the built app; unit tests run under `node --test` with TypeScript type stripping (`npm test`). The harness writes note files straight into `Documents/Medieval Sticky Notes/Notes` before launch and uses a throwaway Chromium `--user-data-dir` ([harness.mjs#L87-L91, L196-L208](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/verify/harness.mjs)).

### A. Unit tests (`node --test`, no Electron)

| Scenario | Where | Assertion |
| --- | --- | --- |
| New-note default enabled | `src/shared/noteFile.test.mjs` (extend `createNoteRecord` cases) | `createNoteRecord({id}).displayOnStartup === true`; an explicit `false` is honoured. |
| Normalizer keeps/rejects the field | `src/main/storage/noteStore.test.mjs` (`parseStoredNote`) | boolean passes; missing/non-boolean → `null` (note skipped). |
| Round-trip persistence | `src/main/storage/noteStore.test.mjs` | save→load preserves `displayOnStartup`. |
| Startup selection helper | new/existing pure module (if a `selectStartupNotes(notes)` helper is introduced) | enabled-only, order stable, empty list when none, ignores non-boolean. |
| Preferences read-merge-write | `src/main/storage/noteStore.test.mjs` | writing `startup.openAtLogin` preserves `schemaVersion` and other keys; a missing file reads as `{}`. |

### B. Electron integration tests (CDP harness, no sign-in required)

| Scenario | Approach |
| --- | --- |
| First launch / defaults | Launch with an empty `Documents` notes folder; assert the dashboard opens and no note windows exist; assert a freshly created note's `startup: on` (via `notes:list` meta). |
| Per-note enabled / disabled | Seed two notes (one `displayOnStartup:true`, one `false`), relaunch, assert only the enabled one has a window (`metaFor.open`). |
| Mixed collection | Seed several enabled/disabled notes; assert exactly the enabled set opens, once each. |
| No duplicates | Seed one enabled note; assert a single window/entry, and that a second `notes:open` for the same id is a no-op (already covered by `openWindowFor`). |
| Corrupted / missing files | Write a malformed `.note.json` and an unreadable path alongside valid notes; assert valid notes still restore, the bad file is reported in `dev:get-reports` `loadErrors`, and the app does not crash. |
| Dashboard at startup | Assert the dashboard window is present after launch (query `?dashboard=1`). |
| Focus preservation | Reuse the Phase 8B real-input probe pattern (`SetCursorPos`/`mouse_event`, `keyboardFocusWindow()`): foreground window before launch vs after — a *manual* launch may focus the dashboard, but restored notes must not change the foreground window. |
| Manual open after startup | After restore, use `notes:open`/the card Open button and assert the note still opens (no duplication, geometry unchanged). |
| Global startup toggle | Exercise the new IPC/toggle and assert `app.getLoginItemSettings().openAtLogin` flips; **always disable it again in teardown** because it mutates `HKCU\...\Run` on the developer machine. |

### C. Tests requiring an actual Windows sign-in / restart (manual, cannot be automated here)

- Enable launch-at-sign-in, sign out and back in (or reboot); confirm the app starts, the dashboard appears, and only `Display on Startup` notes are restored with their saved geometry/paper/content.
- Confirm focus is not stolen from another foreground app after sign-in.
- Confirm a relaunch while the app is already running (from sign-in plus a manual launch) yields a single dashboard (single-instance lock).
- Confirm disabling launch-at-sign-in removes the `HKCU\...\Run` entry (checkable in Task Manager → Startup) and that the app no longer starts.

**Isolation caveat:** `app.getPath('documents')` is not currently redirectable, so integration tests operate on the real `Documents/Medieval Sticky Notes/` folder (as they already do). Restoration tests must seed and clean up that folder. If stronger isolation is wanted later, a test-only env override for the documents base could be added — but that is a change beyond this architecture review and is not required.

---

## 9. Risks and compatibility considerations

- **Focus regression (highest risk).** The dashboard's `openDashboard()` uses `.show()`/`.focus()`. Any change must keep manual-launch focus behaviour identical (requirement 12) while making the sign-in launch non-focus-stealing. Notes already use `showInactive()`; do not alter note reveal, `attachToDesktop`, or the Phase 8B focus path ([desktopIntegration.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts), [noteManager.ts#L220-L230](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L220-L230)).
- **Registry side effects / policy machines.** `setLoginItemSettings` writes to `HKCU\...\Run`. On locked-down/mandatory-profile machines, or where the user disabled the item via Task Manager or Group Policy, the write may not stick. Always re-read `getLoginItemSettings()` and treat the OS as authoritative; never loop trying to force it.
- **Double launch at sign-in.** Without `requestSingleInstanceLock()` + `second-instance`, a login launch plus a manual launch can create two processes → duplicate dashboards and duplicate note windows. The lock closes this hole and is the process-level guarantee behind requirement 6.
- **Development vs packaged differences.** In development the executable is `electron.exe`, so `path`/`args` must be set explicitly; a naive `{ openAtLogin: true }` in dev would launch bare Electron. Guard with `app.isPackaged`.
- **`args` and argument injection.** The `--startup` marker is a fixed literal; do not interpolate user data into `args`.
- **Preference clobbering.** `writePreferences` overwrites the whole file — a non-merging writer would drop `schemaVersion`/future keys. Always read-merge-write.
- **Conditional `displayOnStartup`.** `parseStoredNote` treats a non-boolean as invalid *for the whole note* (the file is skipped entirely). This is existing, intentional behaviour; restoration must therefore iterate the registry only and never re-parse files, so one bad field cannot hide an otherwise-valid note or abort the loop.
- **Corrupt/missing files.** Already isolated by `loadAll()` reporting into `loadErrors` and skipping. Restoration must keep this "skip and continue" semantics (per-note `try/catch`) so requirement 7 holds.
- **`window-all-closed` / residency.** The app stays resident and the dashboard close button minimises. Restoration must not introduce a new quit path; `before-quit`'s flush + `releaseDashboard()` sequencing ([index.ts#L505-L519](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L505-L519)) must be untouched.
- **No schema migration.** Adding `startup.openAtLogin` to `preferences.json` requires none (`readPreferences` ignores unknown keys; `ensureLayout` never overwrites). The note schema version stays `1`.
- **Restoring many notes.** A large library will open many desktop windows simultaneously; `openWindowFor` is idempotent and each is `showInactive`, so this is safe, but it is worth noting for very large libraries (no batching is proposed, matching the app's existing one-window-per-note model).
- **Test-machine pollution.** Integration tests that flip the global setting must restore it; otherwise the developer's machine silently gains a login item.
- **UI placement.** Adding a control inside `note__header-actions` must stop pointer propagation so it does not start a window drag (mirroring the existing buttons) — otherwise it would regress Phase 8B pointer behaviour.

---

## 10. Proposed implementation breakdown

Manageable steps, each independently reviewable and testable. No step should begin until this report is approved.

1. **Global startup preference store (main).** Add a tiny startup module (e.g. `src/main/startup/loginItem.ts`) that wraps `setLoginItemSettings`/`getLoginItemSettings`, branches on `app.isPackaged`, and drives the `--startup` marker. Add a preference reader/writer that read-merge-writes `startup.openAtLogin` into `Settings/preferences.json` using the existing `store.readPreferences()` / `store.writePreferences()`.
   - Files: new `src/main/startup/*.ts`; consumer wiring in [index.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts).
   - Unit tests: preferences read-merge-write (`noteStore.test.mjs`).

2. **Single-instance lock + sign-in detection.** In [index.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts): `requestSingleInstanceLock()` at module load (quit if not obtained); `second-instance` → `openDashboard()`; compute `const launchedAtLogin = process.argv.includes('--startup')`.

3. **Focus-safe dashboard opening.** Extend `openDashboard`/`openDashboard({ focus })` in [dashboard.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/dashboard.ts) so the sign-in launch shows without focusing (`showInactive()` / skip `focus()`) while the manual launch is byte-for-byte unchanged.

4. **Startup restoration.** In `whenReady`, after `initialiseStorage()` and IPC registration and before/around `openDashboard()`: `repository.all().filter(n => n.displayOnStartup)`, then `openNote(n.id)` (or `openWindowFor`) per note inside a per-note `try/catch`. Add a pure `selectStartupNotes(notes)` helper if a testable seam is wanted.
   - Files: [index.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts) (orchestration), reusing [noteManager.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts) unchanged.
   - Integration tests: mixed enabled/disabled, no duplicates, corrupt/missing isolation, geometry preserved, focus not stolen.

5. **Global startup IPC + UI.** Expose the global toggle (e.g. `app:get-startup` / `app:set-startup` or a small `settingsApi`) through [preload/index.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/preload/index.ts) + [global.d.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/types/global.d.ts), and add a single control in the dashboard (the natural home for a global preference). Wire it to enable/disable the login item and persist the preference.

6. **Per-note toggle (recommended location).** Add the toggle button to `note__header-actions` in [NoteWindow.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx), calling the existing `window.noteApi.setDisplayOnStartup`. No main/preload/IPC change. (Optional later: a `NoteCard` toggle, which would add `notes:set-display-on-startup` + `libraryApi.setDisplayOnStartup`.)
   - Integration tests: per-note toggle persists; new notes default on.

7. **Verification and report.** Run `npm run typecheck`, `npm test`, `npm run build`, `npm run verify`; run the CDP integration scenarios from §8B; perform the manual sign-in/restart checks from §8C; then write the implementation report. Restore any login-item state the tests changed.

---

### Summary of exact files and functions referenced

- Lifecycle: `src/main/index.ts` — `app.whenReady` ([L464-L494](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L464-L494)), `window-all-closed` ([L499-L501](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L499-L501)), `before-quit` ([L506-L519](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L506-L519)), `initialiseStorage` ([L416-L444](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L416-L444)), `note:set-display-on-startup` ([L148-L154](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L148-L154)).
- Dashboard: `src/main/windows/dashboard.ts` — `openDashboard` ([L52-L109](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/dashboard.ts#L52-L109)), `releaseDashboard` ([L115-L117](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/dashboard.ts#L115-L117)), `isDashboardOpen` ([L41-L43](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/dashboard.ts#L41-L43)).
- Notes: `src/main/windows/noteManager.ts` — `openWindowFor` ([L187-L244](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L187-L244)), `openNote` ([L278-L284](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L278-L284)), `createNote` ([L252-L275](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L252-L275)), `setDisplayOnStartup` ([L382-L389](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L382-L389)), `metaFor` ([L114-L127](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L114-L127)).
- Storage: `src/main/storage/noteStore.ts` — `createNoteStore` ([L255-L506](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteStore.ts#L255-L506)), `ensureLayout` ([L291-L309](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteStore.ts#L291-L309)), `readPreferences` ([L464-L491](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteStore.ts#L464-L491)), `writePreferences` ([L492-L504](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteStore.ts#L492-L504)), `parseStoredNote` ([L162-L211](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteStore.ts#L162-L211)). `src/main/storage/noteRepository.ts` — `createNoteRepository` ([L88-L205](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteRepository.ts#L88-L205)).
- Types: `src/shared/noteFile.ts` — `createNoteRecord` ([L309-L326](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/noteFile.ts#L309-L326)), `PersistedNote` ([L81-L105](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/noteFile.ts#L81-L105)).
- Bridge: `src/preload/index.ts` — `noteApi` ([L29-L101](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/preload/index.ts#L29-L101)), `libraryApi` ([L132-L154](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/preload/index.ts#L132-L154)); `src/renderer/src/types/global.d.ts` ([L14-L78](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/types/global.d.ts#L14-L78)).
- UI: `src/renderer/src/components/NoteWindow.tsx` — `note__header-actions` ([L396-L434](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L396-L434)); `src/renderer/src/components/Dashboard.tsx`, `NoteCard.tsx` (no startup control today); `src/renderer/src/components/DevPanel.tsx` (read-only `startup: on/off`, [L143](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/DevPanel.tsx#L143)).
- Windows integration: `src/main/windows/desktopIntegration.ts` — `isSupported` ([L236-L238](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L236-L238)), `attachToDesktop` ([L337+](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L337)), `focusNoteWindow` ([L572+](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L572)).
- Config: `package.json` (Electron `^45.8.1`, [L37](file:///c:/Users/Thricey%20Leow/ManuscrIt/package.json#L37)); no `electron-builder` config file present; `README.md` ([L339-L340](file:///c:/Users/Thricey%20Leow/ManuscrIt/README.md#L339-L340)); `CLEANUP_REPORT.md` §7 (status table).

**No implementation was performed. Awaiting review and approval before beginning Phase 9B.**
