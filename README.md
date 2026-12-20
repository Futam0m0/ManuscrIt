# Medieval Sticky Notes

A free, open-source Windows desktop application that puts **parchment-style sticky
notes directly on the desktop** — living with the desktop itself, sitting *behind*
ordinary application windows, and still fully **interactive** (clickable, draggable,
closable).

> **Status: Phase 6B3 — Dashboard / Note Library.**
> Starting the application now opens the **Medieval Sticky Notes Dashboard** — a normal,
> framed Windows window showing your library of saved parchments, ordered by last edited
> time. From the dashboard you can search titles and full note text, create a new note
> (which opens immediately on the desktop), open or bring forward an existing note, close
> a note window without deleting its file, or permanently delete a note after a native
> Windows confirmation dialog. Clicking the dashboard's native `×` button minimises it to
> the taskbar rather than quitting; clicking the taskbar icon restores it.
>
> Each parchment note holds a **rich-text editor** (bold, italic, underline, strikethrough,
> bullet and numbered lists, four bundled manuscript fonts, eight manuscript inks, and
> render-time **illuminated initials**) stored as **structured TipTap JSON** by the
> debounced atomic autosave queue. Everything remains local — no internet connection,
> database server, account, cloud service or paid extension — and saved notes are **not**
> yet displayed automatically on the desktop at startup.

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

## What Phase 4 adds

1. **A rich-text editor in every note.** Each note's body is now a TipTap editor instead of
   a read-only list of paragraphs. The extension list is declared in one place
   ([`extensions.ts`](./src/renderer/src/editor/extensions.ts)) and uses **only free,
   open-source TipTap packages** — StarterKit (which already bundles bold, italic, strike,
   underline and both lists), `extension-text-style`, `core` and `react`. Code, code
   blocks, links, headings, block quotes and horizontal rules are switched **off**, so a
   manuscript note cannot accidentally turn into a code editor.
2. **Structured content, not HTML.** The document is stored as **TipTap JSON**
   (`content.type === 'doc'`), so marks and paragraph/list structure survive every save.
   An empty note stays a valid empty document.
3. **A compact formatting toolbar.** Bold, italic, underline and strikethrough; bullet and
   numbered lists; a font list; the eight selection-ink swatches plus a "return to the note
   ink" swatch; and the whole-note ink list. Controls show their active state
   (`aria-pressed`), carry tooltips and accessible labels, and are styled to match the
   parchment rather than as a modern ribbon.
4. **Bundled manuscript fonts.** EB Garamond, Cormorant Garamond, IM Fell English and
   MedievalSharp are **bundled with the app** (via `@fontsource`), so the notes never depend
   on a font being installed on the user's machine. Georgia is the always-present default;
   the decorative faces are opt-in per selection.
5. **Two independent inks.** The **whole-note ink** is stored on the note itself
   (`style.inkColour`) and colours everything without a colour of its own. A **selection's
   colour** is stored as a mark on that text. Changing one never disturbs the other, and
   neither ever rewrites the text.
6. **Autosave, reusing the Phase 3 queue.** Typing, formatting, font changes, selection
   colours and the whole-note ink all flow through the existing debounced, serialised write
   queue — there is **no second storage system**, and nothing is written per keystroke.
7. **Desktop integration preserved.** Notes stay attached to the desktop, behind normal
   windows and interactive, and still drag and resize. Only the **note's heading** drags the
   window now, so selecting text or pressing a toolbar button can never move the note.

See [`PHASE4_REPORT.md`](./PHASE4_REPORT.md) for the editor architecture, the rich-text JSON
schema, the toolbar and colour design, the autosave integration and the recorded test
results.

---

## What Phase 5 adds

1. **An illuminated initial in every note.** The first letter of the note — or the first
   letter of every paragraph — can be decorated like a medieval manuscript's illuminated
   capital, in **three modes**: *None*, *First letter of note* (the default) and *First
   letter of each paragraph*. Each note carries its own setting, so two notes on the same
   desktop can open with different initials.
2. **Four manuscript colour treatments.** Red and gold, blue and gold, green and gold, and
   gold. Every colour comes from the ink palette the app already ships, so an initial can
   never drift away from the rest of the note's colours.
3. **Appearance controls.** Three sizes (*Small*, *Medium*, *Large*) and three decorative
   faces taken from the fonts the app already bundles — MedievalSharp, IM Fell English and
   Cormorant Garamond. The result is a hand-worked manuscript capital: a restrained
   enlargement with a fine burnished rule and a parchment ground, not a modern oversized
   drop-cap.
4. **The letter stays ordinary text — this is the heart of the phase.** The initial is a
   **ProseMirror decoration**: the letter the user typed is wrapped in a `<span>` at render
   time only. Nothing is inserted, replaced, duplicated or rewritten, and **no HTML or
   special character is ever stored**. The caret still goes before and after it, it can be
   selected, deleted, bolded or re-coloured, and the JSON on disk is byte-for-byte what it
   would have been without the feature.
5. **It follows the text by itself.** The decoration is recomputed from the document on
   every change, so retyping the first character, inserting a paragraph above it or turning
   the opening paragraph into a list moves the initial with the text. A note that begins
   with a list gets its initial inside the list's **first item**, not on an assumed opening
   paragraph, and an empty paragraph produces **no** decoration rather than a broken one.
6. **Stored on the note, in the existing field.** The configuration lives in the reserved
   `style.illuminatedInitials` field of the same `Notes/<id>.note.json` file, written by the
   same debounced autosave queue and atomic writer Phase 3 introduced — **no second storage
   system and no schema-version change**. A missing or damaged value safely falls back to the
   defaults, a note written by Phase 3/4 still opens, and its reserved boolean `false` is
   still read as "no initial".
7. **A compact control in the existing toolbar.** The mode select, a live preview of the
   chosen letter, and (while a decorative mode is on) the treatment, size and face controls
   sit in one small group in the formatting bar, styled to the parchment and showing the
   current choice. The control cannot start a window drag, and the bar scrolls rather than
   squeezing the writing area in a short note.

See [`PHASE5_REPORT.md`](./PHASE5_REPORT.md) for the decoration design, the settings,
defaults and fallbacks, the persistence and backwards-compatibility details, and the
recorded test results.

---

## What Phase 6B3 adds

1. **A user-facing Dashboard / Note Library.** On normal startup the application opens a
   single, ordinary framed Windows window (`?dashboard=1`) instead of the temporary
   development panel, displaying every saved note from the in-memory repository ordered
   newest first (`updatedAt` descending). Saved note windows are still not auto-opened at
   startup.
2. **Singleton window & taskbar lifecycle.** Re-activating the application focuses the
   existing dashboard rather than creating a duplicate. Clicking the dashboard's native `×`
   button **minimises it to the taskbar** rather than destroying it; the app stays
   resident (even when all note windows are closed), and the taskbar icon restores and
   focuses the dashboard. No system tray icon is added.
3. **Eight focused library functions** backed by the Phase 6B2 `notes:*` IPC / `libraryApi`
   bridge: displaying the library (with accessible text open/closed status), debounced
   case-insensitive search across titles and full note text, creating and opening a note,
   opening/focusing without duplicates, closing a note window without deleting its file,
   deleting via the main process's native confirmation dialog (with inline error reporting
   and retry on failure), `LibraryNote.excerpt` previews (italic *Empty parchment* for
   blank notes), and a designed medieval empty-library state.
4. **Live updates without polling.** Subscribes to `notes:changed` on mount, unsubscribes
   on unmount, and refreshes when the dashboard regains focus as the backstop.
5. **DevPanel preserved for diagnostics.** The temporary development panel (`?panel=1`)
   and all `dev:*` channels remain intact and can still be opened alongside the dashboard
   by setting `MSN_DEV_PANEL=1` or launching with `--remote-debugging-port`.

See [`PHASE6B3_REPORT.md`](./PHASE6B3_REPORT.md) for the full dashboard report and
recorded test results.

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
| `npm test` | Unit tests, run as an explicit file list in `package.json`: resize geometry, the persisted-note format, the rich-text vocabulary, the illuminated-initial vocabulary, the library helpers (excerpt and search), the main-process note-library query layer, the atomic note store, the autosave write queue, the TipTap editor and the dashboard model |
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

## Verifying Phase 4 on Windows

The Phase 4 test plan needs the *editor inside the note window* to be driven, so this
harness reaches into the note with Chromium's remote debugging protocol and uses **real
input** — genuine mouse presses for the toolbar buttons (so the "keep the selection"
behaviour is actually exercised), real typing, and a real `Ctrl+A`:

```powershell
npm run build
node scripts/verify-phase4.mjs
```

It creates a note, types into it, applies bold / italic / underline / strikethrough,
converts the paragraph to a bullet list and then a numbered list, picks a manuscript font,
sets the whole-note ink and then a different colour on the selection, checks a selection
colour can be removed without touching the note, closes the note, restarts the app and
reopens it to confirm every mark, the list, the font and both inks came back. It also
proves the toolbar and the text **cannot start a window drag** (using the note's own
interaction counter), opens a hand-written Phase 3-style note and checks it still shows all
of its text, and re-checks moving, resizing and desktop attachment. Every claim is verified
against the JSON file on disk. The recorded run finished **77 passed, 0 failed**; the
transcript is in `scripts/phase4-results.txt` and the results are written up in
[`PHASE4_REPORT.md`](./PHASE4_REPORT.md).

## Verifying Phase 5 on Windows

The Phase 5 test plan also needs the note window itself, so this harness uses the same
remote-debugging approach — real mouse presses on the initial controls and real typing in
the editor — and checks every claim **twice**: once against the note window (is the initial
actually drawn, with the settings that were chosen?) and once against the JSON file on disk
(was the *text* left completely alone?):

```powershell
npm run build
node scripts/verify-phase5.mjs
```

It creates a note and checks the default initial; proves the initial controls cannot start
a window drag; drives all three modes and all four colour treatments through the real
toolbar; checks the three sizes and three faces; retypes the first character and confirms
the decoration follows it **and that the stored text is unchanged**; closes and reopens the
note; restarts the application; opens hand-written fixtures with paragraphs, an empty
paragraph and lists (including one that *begins* with a list) and checks the initial lands
on the right character; feeds in unusable, reserved-boolean and unreadable settings and
checks the fallbacks; and confirms two notes keep independent initials. It also captures a
screenshot of each mode and colour treatment into `scripts/screenshots/`. The recorded run
finished **108 passed, 0 failed**; the transcript is in `scripts/phase5-results.txt`.

## Verifying Phase 6B3 on Windows

The Phase 6B3 harness verifies normal startup (dashboard only, framed window, singleton,
X-minimise to taskbar, taskbar restore, and residency with zero notes open), drives the
real Dashboard UI over CDP (display, ordering, search across titles and full text,
create, open without duplicates, close without deleting, reopen, delete cancel/confirm
against the native Windows dialog, italic *Empty parchment*, `notes:changed` and focus
refresh, resize without overflow, desktop attachment), and checks the empty-library and
deletion-failure states against the compiled renderer bundle:

```powershell
npm run build
node scripts/verify-phase6b3.mjs
```

The recorded run finished **38 passed, 0 failed**; the transcript is in
`scripts/phase6b3-results.txt` and the full details are in
[`PHASE6B3_REPORT.md`](./PHASE6B3_REPORT.md).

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
  preload/
    index.ts                     # contextBridge API (noteApi + devApi + libraryApi)
  renderer/
    index.html                   # CSP + root element
    src/
      main.tsx                   # React entry point (+ the bundled font faces)
      App.tsx                    # query routing: ?dashboard=1, ?panel=1, or note window
      components/
        Dashboard.tsx            # the user-facing Dashboard / Note Library
        NoteCard.tsx             # one library entry (title, status, excerpt, actions)
        SearchField.tsx          # archive search input
        EmptyState.tsx           # medieval empty-library state
        dashboardModel.ts        # pure view-state & delete-outcome logic + unit tests
        NoteWindow.tsx           # the parchment note: drag, resize, rename, close
        DevPanel.tsx             # temporary Phase 3 development controls (diagnostic)
      editor/
        extensions.ts            # the TipTap extension list (the only place it is declared)
        illuminatedInitials.ts   # the initial as a ProseMirror decoration (never stored)
        NoteEditor.tsx           # the editor instance inside one note
        FormatToolbar.tsx        # the compact formatting bar (incl. the initial controls)
        editor.test.mjs          # editor + toolbar unit tests (jsdom)
      styles/
        note.css                 # aged-parchment visual design + resize handles
        editor.css               # editor content + formatting-bar styling
        dev.css                  # development-panel styling
        dashboard.css            # medieval manuscript dashboard styling
      types/global.d.ts          # renderer-side types for the preload API
  shared/
    notes.ts                     # note model, size limits, resize directions, IPC types
    library.ts                   # LibraryNote, excerpt and search helpers (no imports)
    noteFile.ts                  # the persisted note format + document helpers (no imports)
    noteFile.test.mjs            # unit tests for the persisted note format
    richText.ts                  # ink palette, font list, formatting reader (no imports)
    richText.test.mjs            # unit tests for the rich-text vocabulary
    illuminatedInitials.ts       # the initial vocabulary: modes, treatments, which letter
    illuminatedInitials.test.mjs # unit tests for the initial vocabulary
    resize.ts                    # pure resize geometry (main + renderer)
    resize.test.mjs              # unit tests for resize.ts
scripts/
  probe-desktop.cjs              # Windows hierarchy investigation tool
  dashboard-render-check.mjs     # built-bundle dashboard render verification (jsdom)
  verify-phase2.ps1              # automated replay of the Phase 2 manual test plan
  verify-phase3.mjs              # automated replay of the Phase 3 manual test plan (CDP)
  verify-phase4.mjs              # automated replay of the Phase 4 manual test plan (CDP)
  verify-phase5.mjs              # automated replay of the Phase 5 manual test plan (CDP)
  verify-phase6b2.mjs            # automated Phase 6B2 library API verification (CDP)
  verify-phase6b3.mjs            # automated Phase 6B3 dashboard verification (CDP + Win32)
  screenshots/                   # the Phase 5 mode / treatment screenshots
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
note) with buttons to create, close, reopen, list and delete notes. Phase 4 replaces the
body with the **rich-text editor** and adds the **formatting bar**: small parchment-toned
buttons with the active format pressed in, a font list and the eight ink swatches, all
wrapping rather than overflowing so they still fit a 180px-wide note. Phase 5 adds the
**illuminated initial**: the decorated first letter is the user's own character, dressed
with a burnished rule and the parchment showing through, in one of four treatments, three
sizes and three decorative faces. The full medieval artwork is a later phase.

---

## Note windows, resizing and IPC

- [`noteManager.ts`](./src/main/windows/noteManager.ts) owns a `Map<noteId, ManagedNote>`
  of **open windows**. A `BrowserWindow` per note (`frame: false`, `transparent: true`,
  `resizable: false`) is created on demand, attached to the desktop layer on
  `ready-to-show`, and kept in sync with the real Win32 rectangle after every move or
  resize. The note's *data* lives in the repository, so **closing** a note only closes its
  window (its file and its entry survive) while **deleting** one removes both.
- **Dragging** is done by the renderer reporting pointer deltas (`moveBy`); the main
  process applies them natively and records the new position in the repository. Since
  Phase 4 **only the note's heading** starts a drag — the pointer handlers live on
  `.note__header` and nowhere else — so selecting text or pressing a formatting control
  can never move the note.
- **Resizing** is custom, because native Electron resizing is unreliable on transparent,
  frameless windows that have been re-parented into the desktop layer. On
  `resizeStart` the main process captures the window rectangle; each `resizeMove` sends
  the **total** pointer movement since the drag began, and the new rectangle is computed
  from that captured origin with [`computeResizedBounds()`](./src/shared/resize.ts) and
  clamped to the shared min/max limits before being applied through `SetWindowPos`.
- **IPC security.** A note window never supplies a note id. The main process resolves the
  note from `BrowserWindow.fromWebContents(event.sender)`, so a note can only ever affect
  itself, and every payload is validated (finite numbers, known resize direction).
- **The rich-text body.** `NoteEditor` creates one TipTap editor per note and reports every
  document change upwards; the renderer holds the document while the window is open and
  never touches a file. The main process re-validates the payload with `normalizeDoc()`
  before storing it, so a body that is not a document is refused and one that merely uses
  an unfamiliar node keeps its words. The whole-note ink is applied as the editor's
  inherited text colour (`style.inkColour`) while a selection's colour is a mark on the
  text, so the two are stored in different places and never overwrite each other.
- **The illuminated initial.** The editor draws it from a ProseMirror decoration, so the
  document is never modified; the *settings* travel over `setInitials`, are validated in the
  main process with `normalizeInitials()` and are stored beside the ink as
  `style.illuminatedInitials`. Changing the mode or the appearance therefore produces no
  document change at all — only the note's own style field moves.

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
- the renderer→main surface is three small preload bridges:
  - `noteApi` (used by a note window): `getState`, `close`, `moveBy`, `resizeStart`,
    `resizeMove`, `resizeEnd`, `rename`, `setDisplayOnStartup`, `setContent`, `setInk`,
    `setInitials`, `createNote`, `onState`
  - `libraryApi` (used by the dashboard): `list`, `create`, `open`, `close`, `remove`,
    `onChanged`
  - `devApi` (used only by the diagnostic development panel): `createNote`, `listNotes`,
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
  loaded into memory and listed immediately in the Dashboard; automatic startup display on
  the desktop belongs to a later phase.
- **The development panel remains available for diagnostics** (`MSN_DEV_PANEL=1` or
  `--remote-debugging-port`), alongside the dashboard rather than replacing it.
- **Resizing is clamped** to 180×140 … 900×700 CSS pixels (`NOTE_LIMITS`).
- **`Backups/` is created but empty.** Backups, migration and repair are later phases.
- **The editor is deliberately a note editor, not a word processor.** Only bold, italic,
  underline, strikethrough, bullet and numbered lists, font and ink are offered; headings,
  links, code, block quotes, tables, images and horizontal rules are switched **off** so a
  manuscript note cannot turn into something else.
- **One font and one ink per run of text.** A selection can carry a font and a colour of
  its own, but there is exactly **one** whole-note ink per note — it is the ink of every
  passage that has no colour of its own.
- **The decorative faces are opt-in.** Georgia is the default because it is always present
  and always readable; EB Garamond, Cormorant Garamond, IM Fell English and MedievalSharp
  are bundled with the app and applied only where the user chooses them.
- **The illuminated initial is a rendering, not a character.** It is drawn over the letter
  the user typed, so the text is never changed — which also means the decoration would not
  survive being copied out as plain text, and it is not visible in a supported external
  editor. That is deliberate: keeping the document as ordinary text is the requirement.
- **The initial is a letter, not a picture.** There is no per-note hand-drawn historiated
  capital, no ornamental border around the whole page, and no image upload — those belong to
  the later artwork phase. The four treatments are the colour combinations the manuscript
  palette can express.
- **A paragraph with no visible character gets no initial.** An empty paragraph, or one made
  only of spaces, is skipped rather than decorated, so a blank line can never produce a
  stray mark.

---

## License

MIT — see [`LICENSE`](./LICENSE). Copyright 2026 Futam0m0.
