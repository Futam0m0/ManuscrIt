# Medieval Sticky Notes

A free, open-source Windows desktop application that puts **parchment-style sticky
notes directly on the desktop** — living with the desktop itself, sitting *behind*
ordinary application windows, and still fully **interactive** (clickable, draggable,
closable).

> **Status: Phase 3 — local JSON storage and autosave.**
> Notes are now **persisted to disk** as one JSON file per note, under the user's
> Documents folder, and are **saved automatically** as they are created, renamed, moved,
> resized or re-preferenced. They survive a restart and are restored into memory without
> needing an internet connection, a database server, an account or any cloud service. It
> is still intentionally **not** a dashboard, a searchable collection or an always-on-top
> sticky-note app, and saved notes are **not** yet displayed automatically at startup.

---

## What Phase 1 proves

1. A frameless, transparent, interactive note window can be re-parented into the
   **Windows desktop shell** so it renders as part of the desktop.
2. In that position the note stays **behind every normal application window** (it is
   *not* always-on-top).
3. The note is still **interactive**: it receives mouse input, can be dragged, and can
   be closed.
4. Desktop icons outside the note's rectangle keep working normally.

See [`PHASE1_REPORT.md`](./PHASE1_REPORT.md) for the investigation, the raw evidence
and the known limitations, and for the reproducible test procedure and results.

---

## What Phase 2 adds

1. **Multiple independent notes.** Every note gets a unique id and its own Electron
   `BrowserWindow`, with independent dimensions, position and desktop attachment.
   Moving, resizing or closing one note never affects another, and closing the last
   note leaves the app resident instead of quitting it.
2. **A main-process window manager** ([`noteManager.ts`](./src/main/windows/noteManager.ts))
   that owns note creation, id/handle tracking, moving, resizing and closing, and
   keeps the in-memory note model in sync with the real Win32 rectangle.
3. **Custom resizing** for transparent, frameless windows: four corners plus all four
   edges, with minimum and maximum size constraints, driven by pointer events over
   IPC (native Electron resizing is disabled on purpose).
4. **A shared note data model** (`id`, `title`, `content`, `x`, `y`, `width`, `height`)
   and pure, unit-tested resize geometry, used by both the main process and the
   renderer.
5. **A temporary `+` control** in the note header to create further notes for testing
   (cascaded so they do not overlap). This is a development aid, not the future
   dashboard.

See [`PHASE2_REPORT.md`](./PHASE2_REPORT.md) for the architecture, the resize and IPC
design, the recorded manual test results and the known limitations.

---

## What Phase 3 adds

1. **Local persistence, one file per note.** Every note is stored as its own JSON file at
   `Documents/Medieval Sticky Notes/Notes/<id>.note.json`. The folder structure
   (`Notes/`, `Settings/preferences.json`, `Backups/`) is created automatically from
   Electron's `app.getPath('documents')` — **no hard-coded user name or absolute path**,
   and no database, account or network connection.
2. **Stable UUID identities.** Ids are UUIDs and are also the file names, so renaming a
   note can never change its identity or overwrite another note.
3. **A versioned note model** (`PersistedNote`) with `schemaVersion` and a TipTap-compatible
   document body, so the future rich-text editor reads today's files without a migration.
   An empty note is a valid empty document; new notes default to `displayOnStartup: true`.
4. **Autosave.** Creating a note, editing its title or content, moving, resizing and
   toggling its startup preference are all persisted automatically. Frequent changes are
   **debounced** (nothing is written per mouse movement) and **serialised**, so a slower
   write can never overwrite a newer position with stale data. Pending changes are flushed
   on quit.
5. **Atomic, corruption-tolerant writes.** Every write goes to a sibling temporary file,
   is flushed, then renamed over the target, so a reader always sees a complete file.
   A corrupt, unreadable or unsupported note is **reported and skipped** — it never stops
   the other notes from loading, and its file is never silently discarded.
6. **Close and delete are distinct.** Closing a note only closes its window: its file and
   its in-memory entry survive, so it can be reopened. Deleting a note removes both,
   only after an explicit confirmation.
7. **Loading is not displaying.** At startup every saved note is validated and loaded into
   memory, but **no desktop window is opened** for it. Automatic startup display is a
   later phase; for now saved notes are reached through the temporary development panel.

See [`PHASE3_REPORT.md`](./PHASE3_REPORT.md) for the storage architecture, the JSON schema,
the autosave and atomic-write design, the IPC surface, error handling and the recorded
test results.

---

## Tech stack

| Layer | Choice |
| --- | --- |
| Shell | Electron |
| UI | React + TypeScript |
| Build | Vite (through `electron-vite`) |
| Styling | Plain CSS |
| Win32 integration | `koffi` (FFI into `user32.dll` / `kernel32.dll`) |

Everything above is free and open source. There are **no paid APIs, subscriptions, or
cloud services**.

Target platforms: **Windows 10 and Windows 11**.

---

## Requirements

- Windows 10 or Windows 11
- [Node.js](https://nodejs.org/) 18 or newer (developed against Node 24)
- npm (bundled with Node)

---

## Install

```powershell
npm install
```

## Run (development, with hot reload)

```powershell
npm run dev
```

## Build and run the production bundle

```powershell
npm run build
npm start
```

## Other scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Run the app with Vite hot reload |
| `npm run build` | Type-check, then build main + preload + renderer into `out/` |
| `npm start` | Preview the built app (`electron-vite preview`) |
| `npm run typecheck` | TypeScript checks for the main/preload and renderer projects |
| `npm test` | Unit tests: resize geometry, the persisted-note model, the atomic note store and the autosave write queue (`src/**/*.test.mjs`) |
| `npm run probe` | Standalone investigation of the Windows desktop shell hierarchy (no Electron needed) |
| `npm run dist` | Build and package a Windows installer with `electron-builder` |

## Verifying Phase 2 on Windows

With the app running (`npx electron .`), the manual test plan from the Phase 2 brief can
be replayed automatically:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/verify-phase2.ps1 -Stage all
```

It creates three notes, moves and resizes them independently, checks the minimum-size
clamp, confirms the notes are still interactive and still behind normal windows, then
closes them one at a time. See [`PHASE2_REPORT.md`](./PHASE2_REPORT.md) for the recorded
run.

## Verifying Phase 3 on Windows

The Phase 3 manual test plan is replayed by a self-contained harness that launches the
**real built application** and drives it through the **same preload bridge the UI uses**,
then verifies the JSON that actually landed on disk (so it cannot pass merely because the
app *claims* it saved):

```powershell
npm run build
node scripts/verify-phase3.mjs
```

It creates three notes, checks that three separate files appear, moves and resizes one,
closes and reopens it, restarts the app, confirms all three are loaded into memory but
**none are displayed**, renames one and checks `updatedAt`, corrupts one file and checks
the others still load, deletes one and checks only that file is removed, and fires 40
rapid position updates to prove the latest position wins. It cleans up the notes it
created and writes a transcript to `scripts/phase3-results.txt`. See
[`PHASE3_REPORT.md`](./PHASE3_REPORT.md) for the recorded run.

---

## Project layout

```
src/
  main/
    index.ts                     # Electron main process: IPC registration + lifetime
    windows/
      noteManager.ts             # note window lifecycle: create / move / resize / close
      desktopIntegration.ts      # ALL Windows desktop-layer code lives here
    storage/
      noteStore.ts               # atomic per-note JSON files inside the storage folder
      noteRepository.ts          # in-memory registry + debounced autosave
      writeQueue.ts              # debounced, serialised write queue (no imports)
  preload/
    index.ts                     # contextBridge API (noteApi + devApi) - the only bridge
  renderer/
    index.html                   # CSP + root element
    src/
      main.tsx                   # React entry point
      App.tsx
      components/
        NoteWindow.tsx           # the parchment note: drag, resize, rename, close
        DevPanel.tsx             # temporary Phase 3 development controls
      styles/
        note.css                 # aged-parchment visual design + resize handles
        dev.css                  # development-panel styling
      types/global.d.ts          # renderer-side types for the preload API
  shared/
    notes.ts                     # note model, size limits, resize directions, IPC types
    noteFile.ts                  # the persisted note format + document helpers (no imports)
    noteFile.test.mjs            # unit tests for the persisted note format
    resize.ts                    # pure resize geometry (main + renderer)
    resize.test.mjs              # unit tests for resize.ts
scripts/
  probe-desktop.cjs              # Windows hierarchy investigation tool
  verify-phase2.ps1              # automated replay of the Phase 2 manual test plan
  verify-phase3.mjs              # automated replay of the Phase 3 manual test plan (CDP)
```

Everything that touches the Windows shell is isolated in
`src/main/windows/desktopIntegration.ts`, so the platform-specific code can be replaced
or mocked without touching the rest of the application. No Win32 detail leaks into the
React components.

---

## How the Windows desktop integration works

The Windows desktop is owned by a top-level window called **`Progman`**, which sits at
the very bottom of the z-order (behind every normal application window). Under it:

- **`SHELLDLL_DefView`** is the desktop icon host. On Windows 11 24H2+ it is a *direct
  child of `Progman`* and hosts a full-screen **`SysListView32`** that draws the icons
  and receives their mouse input.
- A **`WorkerW`** window (also under `Progman` on 24H2+) draws the wallpaper.

`npm run probe` prints this tree on your machine before and after sending Explorer the
undocumented message `0x052C`.

### The selected approach

`attachToDesktop()` takes the note's native `HWND` and:

1. Switches the thread to per-monitor DPI awareness.
2. Clears `WS_POPUP` and adds `WS_CHILD | WS_VISIBLE` (Win32 refuses `SetParent` while
   the window still looks like a top-level popup).
3. Adds `WS_EX_LAYERED` (required for `Progman` children to composite on 24H2+),
   `WS_EX_NOACTIVATE` (never steal focus) and `WS_EX_TOOLWINDOW` (keep it out of the
   taskbar / Alt-Tab).
4. Calls `SetParent(hwnd, Progman)` and verifies the result with `GetParent`.
5. Raises the note above the desktop icon list with `SetWindowPos(HWND_TOP, ...)`.

Because the parent is `Progman` — the bottom-most top-level window — the note stays
**behind every normal application window**, yet being raised above the icon list means
it still receives mouse input.

> **Why not parent into the wallpaper `WorkerW`?**
> A window placed *behind* the icon host is covered by the full-screen
> `SHELLDLL_DefView`/`SysListView32` list, which swallows every mouse message. That
> variant is still available for comparison by setting
> `MSN_DESKTOP_LAYER=behind-icons`, but it is **not interactive**. This was verified on
> this machine with `WindowFromPoint`.

---

## Storage, autosave and the note files

Everything the app persists lives in one folder inside the user's **Documents** directory,
resolved at runtime through Electron's `app.getPath('documents')`:

```
Documents/Medieval Sticky Notes/
├── Notes/                 one <id>.note.json per note
├── Settings/
│   └── preferences.json   application preferences
└── Backups/               reserved for a later phase
```

The storage layer ( [`noteStore.ts`](./src/main/storage/noteStore.ts),
[`noteRepository.ts`](./src/main/storage/noteRepository.ts),
[`writeQueue.ts`](./src/main/storage/writeQueue.ts) ) is deliberately isolated from
Electron: the caller passes the base directory, so the whole layer is exercised by plain
Node tests. Only `note:*` built-ins and type-only imports are used inside it.

- **One file per note.** `PersistedNote` ( [`noteFile.ts`](./src/shared/noteFile.ts) )
  carries `id`, `schemaVersion`, `title`, `content`, `x`, `y`, `width`, `height`,
  `displayOnStartup`, `createdAt` and `updatedAt`. Ids are UUIDs and double as file names,
  so a rename never touches identity.
- **Autosave.** [`noteRepository.ts`](./src/main/storage/noteRepository.ts) is the single
  source of truth for every note (open or not). Changes go through a **debounced** write
  queue, so a drag or resize writes once the gesture settles rather than once per mouse
  movement, and writes for one note are **serialised** — the write reads the note *at write
  time*, so an older snapshot can never land after a newer one.
- **Atomic writes.** [`noteStore.ts`](./src/main/storage/noteStore.ts) writes to a sibling
  temporary file, flushes it, then `rename`s it over the target (atomic on NTFS), cleaning
  the temporary file up on failure.
- **Loading is not displaying.** At startup the notes folder is scanned and every valid
  note is loaded into memory, but **no window is opened for it** — automatic startup
  display is a later phase.

See [`PHASE3_REPORT.md`](./PHASE3_REPORT.md) for the full design and the recorded results.

---

## Design (temporary)

Warm aged-paper background, darker worn edges, dark-brown serif text, and a soft drop
shadow. Phase 2 adds subtle resize handles that fade in while the pointer is over a note
(with matching resize cursors), plus a small `+` (new note) and `×` (close) control in
the header. Phase 3 adds an **editable title** and a small **startup** toggle in the
header, and a separate **development-control panel** (a normal window, not a desktop
note) with buttons to create, close, reopen, list and delete notes. The full medieval
artwork is a later phase.

---

## Note windows, resizing and IPC

- [`noteManager.ts`](./src/main/windows/noteManager.ts) owns a `Map<noteId, ManagedNote>`
  of **open windows**. A `BrowserWindow` per note (`frame: false`, `transparent: true`,
  `resizable: false`) is created on demand, attached to the desktop layer on
  `ready-to-show`, and kept in sync with the real Win32 rectangle after every move or
  resize. The note's *data* lives in the repository, so **closing** a note only closes its
  window (its file and its entry survive) while **deleting** one removes both.
- **Dragging** is done by the renderer reporting pointer deltas (`moveBy`); the main
  process applies them natively and records the new position in the repository.
- **Resizing** is custom, because native Electron resizing is unreliable on transparent,
  frameless windows that have been re-parented into the desktop layer. On
  `resizeStart` the main process captures the window rectangle; each `resizeMove` sends
  the **total** pointer movement since the drag began, and the new rectangle is computed
  from that captured origin with [`computeResizedBounds()`](./src/shared/resize.ts) and
  clamped to the shared min/max limits before being applied through `SetWindowPos`.
- **IPC security.** A note window never supplies a note id. The main process resolves the
  note from `BrowserWindow.fromWebContents(event.sender)`, so a note can only ever affect
  itself, and every payload is validated (finite numbers, known resize direction).

---

## Security

The renderer follows Electron's security recommendations:

- `contextIsolation: true`
- `nodeIntegration: false`
- `sandbox: true`
- a restrictive Content-Security-Policy in `index.html`
- `setWindowOpenHandler` denies new windows; `will-navigate` is prevented
- IPC payloads are validated in the main process (`isFiniteNumber`, `isResizeDirection`)
  and a *note window* is derived from the sender, never from renderer input
- **file access is confined to the storage folder.** All reading and writing happens in
  the main process through [`noteStore.ts`](./src/main/storage/noteStore.ts); the renderer
  can only ever name a note by **id**, and every id is validated against the note-id rules
  (`isSafeNoteId`) before it reaches the filesystem. **React can never supply a path.**
- the renderer→main surface is two small preload bridges:
  - `noteApi` (used by a note window): `getState`, `close`, `moveBy`, `resizeStart`,
    `resizeMove`, `resizeEnd`, `rename`, `setDisplayOnStartup`, `createNote`, `onState`
  - `devApi` (used only by the temporary development panel): `createNote`, `listNotes`,
    `openNote`, `closeNote`, `deleteNote`, `getPaths`, `getReports`, `flush`

The app requests no unnecessary permissions and does not touch Explorer processes,
shell hooks, or `alwaysOnTop`.

---

## Known limitations

- **Windows only.** On other platforms `attachToDesktop()` returns an
  `unsupported-platform` result and the note simply stays a normal window.
- **Anchored to the primary display's desktop.** Notes attach to `Progman`; the desktop
  layer is not re-resolved per monitor.
- **The note is drawn above the desktop icons inside its rectangle.** Icons underneath
  the note are visually covered (like a real note taped to the desktop); icons outside
  it are unaffected.
- **Undocumented shell behaviour.** `0x052C` and the exact `Progman`/`WorkerW` layout
  are not officially documented and can change between Windows builds.
- **A note that is "on the desktop" is behind normal windows by design.** To interact
  with it you first show the desktop (e.g. `Win+D` or minimize windows).
- **Saved notes are not displayed automatically at startup yet.** All saved notes are
  loaded into memory, but automatic startup display belongs to a later phase; until then
  they are opened through the temporary development panel.
- **The `+` new-note control and the development panel are temporary aids**, not the
  future dashboard.
- **Resizing is clamped** to 180×140 … 900×700 CSS pixels (`NOTE_LIMITS`).
- **`Backups/` is created but empty.** Backups, migration and repair are later phases.

---

## License

MIT — see [`LICENSE`](./LICENSE). Copyright 2026 Futam0m0.
