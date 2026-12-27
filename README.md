# Medieval Sticky Notes

A free, open-source **Windows** desktop application that puts **parchment-style sticky
notes directly on the desktop** — living with the desktop itself, sitting *behind*
ordinary application windows, and still fully **interactive** (clickable, draggable,
resizable, closable).

Everything is local: no account, no database server, no cloud service, no network access
and no paid extensions.

---

## What the application does

**Dashboard / Note Library.** Starting the app opens the Medieval Sticky Notes Dashboard —
an ordinary framed Windows window listing every saved parchment, newest first. From there
you can search titles and full note text, create a note (it opens on the desktop
immediately), open or bring an existing note forward, close a note's window *without*
deleting its file, or delete a note after a native Windows confirmation dialog. Deleting is
**recoverable**: the note is moved to a **Deleted notes** area at the bottom of the
dashboard, from which it can be **restored** into the library, or removed for good after a
second native confirmation. The dashboard remembers its size and position, and clicking its
native `×` minimises it to the taskbar rather than quitting.

**Parchment notes on the desktop.** Each note is a frameless, transparent window that is
re-parented into the Windows desktop shell, so it renders as part of the desktop and stays
*behind* normal application windows while still receiving mouse input. Notes can be moved
by their heading and resized from their edges and corners (clamped to 180×140 … 900×700).

**Rich text.** Every note body is a TipTap editor with bold, italic, underline,
strikethrough, bullet and numbered lists, four bundled manuscript fonts, eight manuscript
inks, and render-time **illuminated initials** — all stored as structured TipTap JSON.

**Paper appearance.** Each note has its own paper material (aged parchment, vellum,
weathered parchment, handmade paper), chosen from the Quill writing-settings palette. The
material is stored per note, and notes written by earlier versions open unchanged — any
legacy edge or detail fields they carry are preserved but no longer offered or drawn.

**Startup settings.** There are two, and they are independent:

- A single, application-wide **"Launch when Windows starts"** switch in the dashboard, which
  adds or removes the application's Windows login item. The switch always shows the *effective*
  login-item state Windows reports (so a login item the user switched off in Task Manager reads
  as off), and a change is only shown as applied once Windows confirms it.
- A per-note **Display on Startup** preference. When the application starts, every saved note
  whose preference is on is put back on the desktop automatically, through the same window
  pathway the library uses. The preference is stored in the note's file and survives closing
  and reopening the app.

**Local storage, autosave, backups and recovery.** Notes are individual JSON files; edits,
moves, resizes and preference changes are written automatically through a debounced,
serialised, atomic write queue. Deleting a note is recoverable, and the previous contents of a
note are kept as bounded version history (see
[Storage, autosave and the note files](#storage-autosave-and-the-note-files)).

---

## Tech stack

| Layer | Choice |
| --- | --- |
| Shell | Electron |
| UI | React + TypeScript |
| Rich text | TipTap (free, open-source extensions only) |
| Fonts | `@fontsource` (self-hosted, OFL-1.1) |
| Build | Vite (through `electron-vite`) |
| Styling | Plain CSS |
| Win32 integration | `koffi` (FFI into `user32.dll` / `kernel32.dll`) |

Target platform: **Windows 11** (x64). Windows 10 and other platforms have not been verified.

---

## Prerequisites

- Windows 11 (x64) — verified. Windows 10 has not been tested.
- [Node.js](https://nodejs.org/) 18 or newer (developed against Node 24) — npm is bundled
  with Node

---

## Essential commands

```powershell
npm install        # install dependencies

npm run dev        # run the app with Vite hot reload
npm run build      # type-check, then build main + preload + renderer into out/
npm start          # preview the built bundle (electron-vite preview)

npm run typecheck  # TypeScript checks for the main/preload and renderer projects
npm test           # unit tests (Node's built-in test runner)
npm run verify     # Windows integration harnesses (requires a prior build)
npm run dist       # build and package a Windows installer with electron-builder
```

---

## Testing

There are two layers of automated coverage.

### Unit tests — `npm test`

Node's built-in test runner over the pure modules and the renderer/editor logic:

| File | Covers |
| --- | --- |
| `src/shared/resize.test.mjs` | Pure resize geometry |
| `src/shared/noteFile.test.mjs` | The persisted-note format and document helpers |
| `src/shared/richText.test.mjs` | Ink palette, font list, formatting reader |
| `src/shared/illuminatedInitials.test.mjs` | Illuminated-initial vocabulary |
| `src/shared/paper.test.mjs` | Paper appearance vocabulary and normalisation |
| `src/shared/library.test.mjs` | Library excerpt and search helpers |
| `src/main/library/noteLibrary.test.mjs` | The note-library query layer |
| `src/main/storage/writeQueue.test.mjs` | The debounced, serialised write queue |
| `src/main/storage/noteStore.test.mjs` | Atomic per-note JSON store |
| `src/main/storage/autosave.test.mjs` | Autosave wiring (content, ink, initials, paper) |
| `src/main/storage/storageDir.test.mjs` | Storage-directory resolution and the verification-mode override |
| `src/main/packaging.test.mjs` | Packaging allow-list and bundled-asset guard |
| `src/main/startup/loginItem.test.mjs` | Windows login-item construction and state reporting |
| `src/main/startup/preferences.test.mjs` | The mirrored startup preference (read-merge-write) |
| `src/main/startup/secondInstance.test.mjs` | The second-instance gate |
| `src/main/startup/restore.test.mjs` | Startup note-restoration orchestration |
| `src/main/startup/settings.test.mjs` | The dashboard's global startup-setting state |
| `src/renderer/src/editor/editor.test.mjs` | The TipTap editor and toolbar (jsdom) |
| `src/renderer/src/components/dashboardModel.test.mjs` | Dashboard view-state logic |
| `src/renderer/src/noteStyles.test.mjs` | The note stylesheet contract (full-window paper, no removed recipes) |
| `src/renderer/src/paperAppearance.test.mjs` | Paper appearance selection logic |

### Windows integration harnesses — `npm run verify`

These drive the **real built application** (`npx electron .`) over the Chrome DevTools
Protocol, with real mouse and keyboard input, and check claims against the JSON files the
app actually wrote. They require a prior build:

```powershell
npm run build
npm run verify
```

| Harness | Covers |
| --- | --- |
| `scripts/verify/desktop.mjs` | Desktop attachment, movement, resizing, window lifecycle, persistence, the secure preload surface and per-note Display on Startup |
| `scripts/verify/editor.mjs` | The rich-text editor: formatting, fonts, inks, illuminated initials |
| `scripts/verify/dashboard.mjs` | The Dashboard / Note Library behaviour |
| `scripts/verify/paper.mjs` | Paper appearance and paper-surface behaviour |
| `scripts/verify/smoke.mjs` | Windows desktop-layer smoke test: the note is a real `WS_CHILD` of `Progman`, an ordinary window sits above it in the z-order, the desktop-icon host is intact, movement/resizing happen at the OS level (`GetWindowRect`), the app stays resident after the last note closes, and the dashboard is a normal framed window with a working close/restore |
| `scripts/verify/startup-restore.mjs` | Startup restoration: notes marked "Display on Startup" are put back on the desktop when the app starts |

`scripts/verify/harness.mjs` holds the shared scaffolding (launching the app, the
DevTools-protocol client, note-window helpers). Each harness writes a transcript to
`scripts/verify/results/` (git-ignored). `smoke.mjs` additionally reads the live windows
directly through `koffi` to check the OS-level facts the CDP harnesses cannot see.

---

## Project layout

```
src/
  main/
    index.ts                     # Electron main process: IPC registration + lifetime
    windows/
      dashboard.ts               # singleton framed Dashboard window (X minimises to taskbar)
      noteManager.ts             # note window lifecycle: create / move / resize / close
      desktopIntegration.ts      # ALL Windows desktop-layer code lives here
    library/
      noteLibrary.ts             # Electron-free library listing & search over the repository
    storage/
      noteStore.ts               # atomic per-note JSON files inside the storage folder
      noteRepository.ts          # in-memory registry + debounced autosave
      writeQueue.ts              # debounced, serialised write queue (no imports)
      storageDir.ts              # resolves the Documents storage folder (verification override)
    startup/
      loginItem.ts               # the Windows login item (Electron-free)
      preferences.ts             # the mirrored startup preference in preferences.json
      secondInstance.ts          # single-instance gate: activate now or remember for later
      settings.ts                # the dashboard's global startup-setting state
      restore.ts                 # startup note restoration (Display on Startup)
  preload/
    index.ts                     # contextBridge API (noteApi + devApi + libraryApi)
  renderer/
    index.html                   # CSP + root element
    src/
      main.tsx                   # React entry point (+ the bundled font faces)
      App.tsx                    # query routing: ?dashboard=1, ?panel=1, or note window
      paperAppearance.ts         # Quill palette selection + paper-save bookkeeping (pure)
      paperTextures.ts           # the four bundled paper texture URLs
      components/
        Dashboard.tsx            # the user-facing Dashboard / Note Library
        NoteCard.tsx             # one library entry (title, status, excerpt, actions)
        DeletedNoteCard.tsx      # one Deleted-notes entry (restore / delete permanently)
        SearchField.tsx          # archive search input
        EmptyState.tsx           # medieval empty-library state
        dashboardModel.ts        # pure view-state & delete/restore/remove outcome logic + unit tests
        NoteWindow.tsx           # the parchment note: drag, resize, rename, close
        QuillPalette.tsx         # the Quill writing-settings dropdown (ink, initials, paper)
        DevPanel.tsx             # diagnostic development controls
      editor/
        extensions.ts            # the TipTap extension list (the only place it is declared)
        illuminatedInitials.ts   # the initial as a ProseMirror decoration (never stored)
        NoteEditor.tsx           # the editor instance inside one note
        FormatToolbar.tsx        # the compact formatting bar (bold, italic, underline, strike, lists, font)
      styles/
        note.css                 # parchment visual design + resize handles
        editor.css               # editor content + formatting-bar styling
        dashboard.css            # medieval manuscript dashboard styling
        dev.css                  # development-panel styling
      types/global.d.ts          # renderer-side types for the preload API
  shared/
    notes.ts                     # note model, size limits, resize directions, IPC types
    noteFile.ts                  # the persisted note format + document helpers
    library.ts                   # LibraryNote, excerpt and search helpers
    richText.ts                  # ink palette, font list, formatting reader
    illuminatedInitials.ts       # the initial vocabulary: modes, treatments, which letter
    paper.ts                     # paper appearance vocabulary and normalisation
    startup.ts                   # startup-setting IPC types shared with the dashboard
    resize.ts                    # pure resize geometry (main + renderer)
scripts/
  verify/                        # Windows integration harnesses (see Testing)
```

Everything that touches the Windows shell is isolated in
`src/main/windows/desktopIntegration.ts`, so the platform-specific code can be replaced or
mocked without touching the rest of the application. No Win32 detail leaks into the React
components.

---

## How the Windows desktop integration works

The Windows desktop is owned by a top-level window called **`Progman`**, which sits at the
very bottom of the z-order (behind every normal application window). Under it,
**`SHELLDLL_DefView`** hosts the desktop icons (a full-screen `SysListView32` on Windows 11
24H2+), and a **`WorkerW`** window draws the wallpaper.

`attachToDesktop()` takes the note's native `HWND` and:

1. Switches the thread to per-monitor DPI awareness.
2. Clears `WS_POPUP` and adds `WS_CHILD | WS_VISIBLE` (Win32 refuses `SetParent` while the
   window still looks like a top-level popup).
3. Adds `WS_EX_LAYERED` (required for `Progman` children to composite on 24H2+),
   `WS_EX_NOACTIVATE` (never steal focus) and `WS_EX_TOOLWINDOW` (keep it out of the
   taskbar / Alt-Tab).
4. Calls `SetParent(hwnd, Progman)` and verifies the result with `GetParent`.
5. Raises the note above the desktop icon list with `SetWindowPos(HWND_TOP, ...)`.

Because the parent is `Progman` — the bottom-most top-level window — the note stays
**behind every normal application window**, yet being raised above the icon list means it
still receives mouse input. A window placed *behind* the icon host would be covered by the
full-screen icon list, which swallows every mouse message; that variant is still available
for comparison by setting `MSN_DESKTOP_LAYER=behind-icons`, but it is **not interactive**.

---

## Storage, autosave and the note files

Everything the app persists lives in one folder inside the user's **Documents** directory,
resolved at runtime through Electron's `app.getPath('documents')`:

```
Documents/Medieval Sticky Notes/
├── Notes/                      one <id>.note.json per note
├── Settings/
│   └── preferences.json        application preferences
└── Backups/
    ├── Deleted/<id>.note.json  deleted notes, kept until restored or removed for good
    └── Versions/<id>/          a note's previous contents, before each save
```

- **One file per note.** `PersistedNote` carries `id`, `schemaVersion`, `title`, `content`,
  `x`, `y`, `width`, `height`, `displayOnStartup`, `createdAt` and `updatedAt`; the paper
  appearance and ink/initial settings live in the note's `style` object. Ids are UUIDs and
  double as file names, so a rename never touches identity.
- **Autosave.** `noteRepository.ts` is the single source of truth for every note (open or
  not). Changes go through a **debounced** write queue, so a drag or resize writes once the
  gesture settles rather than once per mouse movement, and writes for one note are
  **serialised** — the write reads the note *at write time*, so an older snapshot can never
  land after a newer one. Pending changes are flushed on quit.
- **Atomic writes.** `noteStore.ts` writes to a sibling temporary file, flushes it, then
  `rename`s it over the target (atomic on NTFS), cleaning the temporary file up on failure.
  A corrupt, unreadable or unsupported note is reported and skipped without stopping the
  other notes from loading, and its file is never silently discarded.
- **Recoverable deletion.** Deleting a note does not remove its file: it is **moved** into
  `Backups/Deleted/`, keeping its UUID and its whole JSON. The dashboard's **Deleted notes**
  area lists those files (newest first) and offers **Restore** — which moves the file back
  into `Notes/` and refuses to overwrite a note that is already active, so an id can never be
  duplicated — and **Delete permanently**, which removes the file after a native confirmation.
  A file that cannot be read as a note is still listed, so it can be seen and cleared away,
  but is reported as not restorable instead of blocking the notes around it.
- **Bounded backup history.** Before a save replaces an existing, valid note file, its
  **previous contents** are preserved under `Backups/Versions/<id>/`, one file per version,
  and only the newest **five** versions of each note are kept (the oldest are pruned). A
  backup is taken only when a *valid* existing file is actually being **changed** — an
  identical write (the autosave queue can redeliver one) adds nothing, so there is no backup
  per keystroke. Backups are best-effort: a failure to write one is swallowed and can never
  corrupt or prevent the primary atomic save. Deleted-note recovery is kept separately under
  `Backups/Deleted/`.
- **Loading is not displaying.** The notes folder is scanned and every valid note is loaded
  into memory and listed in the Dashboard; note windows are opened on demand.

---

## Note windows, resizing and IPC

- `noteManager.ts` owns a `Map<noteId, ManagedNote>` of **open windows**. A `BrowserWindow`
  per note (`frame: false`, `transparent: true`, `resizable: false`) is created on demand,
  attached to the desktop layer on `ready-to-show`, and kept in sync with the real Win32
  rectangle after every move or resize. A note's *data* lives in the repository, so
  **closing** a note only closes its window (its file and its entry survive), while
  **deleting** one drops its entry and moves its file to `Backups/Deleted/` (recoverable).
- **Dragging** is done by the renderer reporting pointer deltas (`moveBy`); the main
  process applies them natively and records the new position in the repository. Only the
  note's heading starts a drag, so selecting text or pressing a formatting control can
  never move the note.
- **Resizing** is custom, because native Electron resizing is unreliable on transparent,
  frameless windows that have been re-parented into the desktop layer. On `resizeStart` the
  main process captures the window rectangle; each `resizeMove` reports the **total**
  pointer movement since the drag began, and the new rectangle is computed from that
  captured origin with `computeResizedBounds()` and clamped to the shared min/max limits
  before being applied through `SetWindowPos`.
- **IPC security.** A note window never supplies a note id. The main process resolves the
  note from `BrowserWindow.fromWebContents(event.sender)`, so a note can only ever affect
  itself, and every payload is validated (finite numbers, known resize direction).
- **The rich-text body.** `NoteEditor` creates one TipTap editor per note and reports every
  document change upwards; the renderer holds the document while the window is open and
  never touches a file. The main process re-validates the payload with `normalizeDoc()`
  before storing it, so a body that is not a document is refused and one that merely uses
  an unfamiliar node keeps its words.
- **Inks and initials.** The whole-note ink is the editor's inherited text colour
  (`style.inkColour`) while a selection's colour is a mark on the text, so the two are
  stored in different places and never overwrite each other. The illuminated initial is
  drawn from a ProseMirror decoration, so the document is never modified; the *settings*
  travel over `setInitials`, are validated with `normalizeInitials()` and stored beside the
  ink as `style.illuminatedInitials`.
- **Paper appearance.** The chosen material travels over `setPaper`, is validated with
  `normalizePaperMaterial()` and stored as `style.paperMaterial`. The note paints it as one
  bundled WebP sheet covering the whole window; a legacy edge or detail field it still stores
  is preserved but no longer drawn.

---

## Security

The renderer follows Electron's security recommendations:

- `contextIsolation: true`
- `nodeIntegration: false`
- `sandbox: true`
- a restrictive Content-Security-Policy in `index.html`
- `setWindowOpenHandler` denies new windows; `will-navigate` is prevented
- IPC payloads are validated in the main process, and a *note window* is derived from the
  sender, never from renderer input
- **file access is confined to the storage folder.** All reading and writing happens in the
  main process through `noteStore.ts`; the renderer can only ever name a note by **id**, and
  every id is validated against the note-id rules (`isSafeNoteId`) before it reaches the
  filesystem. **React can never supply a path.**
- the renderer→main surface is three small preload bridges:
  - `noteApi` (used by a note window): `getState`, `close`, `moveBy`, `resizeStart`,
    `resizeMove`, `resizeEnd`, `rename`, `setDisplayOnStartup`, `setContent`, `setInk`,
    `setInitials`, `setPaper`, `createNote`, `onState`
  - `libraryApi` (used by the dashboard): `list`, `create`, `open`, `close`, `remove`,
    `listDeleted`, `restoreDeleted`, `purgeDeleted`, `onChanged`
  - `devApi` (used only by the diagnostic development panel): `createNote`, `listNotes`,
    `openNote`, `closeNote`, `deleteNote`, `getPaths`, `getReports`, `flush`

The app requests no unnecessary permissions and does not touch Explorer processes, shell
hooks, or `alwaysOnTop`.

---

## Known limitations

- **Windows only.** On other platforms `attachToDesktop()` returns an
  `unsupported-platform` result and the note simply stays a normal window.
- **Anchored to the primary display's desktop.** Notes attach to `Progman`; the desktop
  layer is not re-resolved per monitor.
- **The note is drawn above the desktop icons inside its rectangle.** Icons underneath the
  note are visually covered (like a real note taped to the desktop); icons outside it are
  unaffected.
- **Undocumented shell behaviour.** `0x052C` and the exact `Progman`/`WorkerW` layout are
  not officially documented and can change between Windows builds.
- **A note that is "on the desktop" is behind normal windows by design.** To interact with
  it you first show the desktop (e.g. `Win+D` or minimize windows).
- **Display on Startup restores notes only once the application is running.** The notes marked
  "Display on Startup" are put back on the desktop when the app starts — by hand, or from the
  login item at Windows sign-in. The dashboard itself always opens; automatic note windows are
  opened on demand rather than before the dashboard.
- **The development panel remains available for diagnostics** (`MSN_DEV_PANEL=1` or a
  `--remote-debugging-port` launch), alongside the dashboard rather than replacing it.
- **Resizing is clamped** to 180×140 … 900×700 CSS pixels (`NOTE_LIMITS`).
- **Backups are bounded version history, not a full backup system.** Each note keeps its newest
  five previous versions, and deleted notes are kept under `Backups/Deleted/`; migration and
  repair are not implemented.
- **The editor is deliberately a note editor, not a word processor.** Only bold, italic,
  underline, strikethrough, bullet and numbered lists, font and ink are offered; headings,
  links, code, block quotes, tables, images and horizontal rules are switched **off**.
- **One font and one ink per run of text.** A selection can carry a font and a colour of
  its own, but there is exactly **one** whole-note ink per note.
- **The decorative faces are opt-in.** Georgia is the default because it is always present
  and always readable; EB Garamond, Cormorant Garamond, IM Fell English and MedievalSharp
  are bundled with the app and applied only where the user chooses them.
- **The illuminated initial is a rendering, not a character.** It is drawn over the letter
  the user typed, so the text is never changed — which also means the decoration would not
  survive being copied out as plain text. That is deliberate: keeping the document as
  ordinary text is a requirement.

---

## License

MIT — see [`LICENSE`](./LICENSE). Copyright 2026 Futam0m0.
