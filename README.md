# Medieval Sticky Notes

A free, open-source Windows desktop application that puts **parchment-style sticky
notes directly on the desktop** — living with the desktop itself, sitting *behind*
ordinary application windows, and still fully **interactive** (clickable, draggable,
closable).

> **Status: Phase 2 — multi-note window foundation.**
> The prototype now manages **several independent note windows at once**, each with its
> own id, size, position and desktop attachment, plus **custom resizing**. It is still
> intentionally **not** a dashboard, a note database, or an always-on-top sticky-note
> app — note data lives in memory only and is not persisted yet.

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
| `npm test` | Unit tests for the pure resize geometry (`src/shared/resize.test.mjs`) |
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

---

## Project layout

```
src/
  main/
    index.ts                     # Electron main process: IPC registration + lifetime
    windows/
      noteManager.ts             # note lifecycle: create / move / resize / close
      desktopIntegration.ts      # ALL Windows desktop-layer code lives here
  preload/
    index.ts                     # contextBridge API (the only renderer<->main bridge)
  renderer/
    index.html                   # CSP + root element
    src/
      main.tsx                   # React entry point
      App.tsx
      components/NoteWindow.tsx  # the parchment note: drag, resize, create, close
      styles/note.css            # aged-parchment visual design + resize handles
      types/global.d.ts          # renderer-side types for the preload API
  shared/
    notes.ts                     # note model, size limits, resize directions
    resize.ts                    # pure resize geometry (main + renderer)
    resize.test.mjs              # unit tests for resize.ts
scripts/
  probe-desktop.cjs              # Windows hierarchy investigation tool
  verify-phase2.ps1              # automated replay of the Phase 2 manual test plan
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

## Design (temporary)

Warm aged-paper background, darker worn edges, dark-brown serif text, and a soft drop
shadow. Phase 2 adds subtle resize handles that fade in while the pointer is over a note
(with matching resize cursors), plus a small `+` (new note) and `×` (close) control in
the header. The full medieval artwork is a later phase.

---

## Note windows, resizing and IPC

- [`noteManager.ts`](./src/main/windows/noteManager.ts) owns a `Map<noteId, ManagedNote>`.
  It creates one `BrowserWindow` per note (`frame: false`, `transparent: true`,
  `resizable: false`), attaches it to the desktop layer on `ready-to-show`, and keeps the
  in-memory `NoteData` in sync with the real Win32 rectangle after every move or resize.
- **Dragging** is done by the renderer reporting pointer deltas (`moveBy`); the main
  process applies them natively.
- **Resizing** is custom, because native Electron resizing is unreliable on transparent,
  frameless windows that have been re-parented into the desktop layer. On
  `resizeStart` the main process captures the window rectangle; each `resizeMove` sends
  the **total** pointer movement since the drag began, and the new rectangle is computed
  from that captured origin with [`computeResizedBounds()`](./src/shared/resize.ts) and
  clamped to the shared min/max limits before being applied through `SetWindowPos`.
- **IPC security.** The renderer never supplies a note id. The main process resolves the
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
  and the calling note is derived from the sender, never from renderer input
- the only renderer→main surface is the small `noteApi` bridge in the preload script
  (`getState`, `close`, `moveBy`, `resizeStart`, `resizeMove`, `resizeEnd`, `createNote`,
  `onState`)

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
- **No persistence.** Notes live in memory only and are recreated on each launch.
- **The `+` new-note control is a temporary development aid**, not the future dashboard.
- **Resizing is clamped** to 180×140 … 900×700 CSS pixels (`NOTE_LIMITS`).

---

## License

MIT — see [`LICENSE`](./LICENSE). Copyright 2026 Futam0m0.
