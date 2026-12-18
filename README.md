# Medieval Sticky Notes

A free, open-source Windows desktop application that puts **parchment-style sticky
notes directly on the desktop** — living with the desktop itself, sitting *behind*
ordinary application windows, and still fully **interactive** (clickable, draggable,
closable).

> **Status: Phase 1 — Windows desktop prototype.**
> This repository currently contains only the technical prototype that proves
> desktop-layer placement and interaction. It is intentionally **not** a dashboard, a
> note database, or an always-on-top sticky-note app.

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
| `npm run probe` | Standalone investigation of the Windows desktop shell hierarchy (no Electron needed) |
| `npm run dist` | Build and package a Windows installer with `electron-builder` |

---

## Project layout

```
src/
  main/
    index.ts                     # Electron main process: window + IPC
    windows/
      desktopIntegration.ts      # ALL Windows desktop-layer code lives here
  preload/
    index.ts                     # contextBridge API (the only renderer<->main bridge)
  renderer/
    index.html                   # CSP + root element
    src/
      main.tsx                   # React entry point
      App.tsx
      components/NoteWindow.tsx  # the parchment note: drag, close, status
      styles/note.css            # aged-parchment visual design
      types/global.d.ts          # renderer-side types for the preload API
scripts/
  probe-desktop.cjs              # Windows hierarchy investigation tool
```

Everything that touches the Windows shell is isolated in
`src/main/windows/desktopIntegration.ts`, so the platform-specific code can be replaced
or mocked without touching the rest of the application.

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

## Design (temporary, Phase 1)

Warm aged-paper background, darker worn edges, dark-brown serif text, and a soft drop
shadow. Minimal decoration on purpose — the goal of Phase 1 is the desktop-layer
behaviour, not the final artwork.

---

## Security

The renderer follows Electron's security recommendations:

- `contextIsolation: true`
- `nodeIntegration: false`
- `sandbox: true`
- a restrictive Content-Security-Policy in `index.html`
- `setWindowOpenHandler` denies new windows; `will-navigate` is prevented
- the only renderer→main surface is the small `noteApi` bridge in the preload script
  (`close`, `moveBy`, `getAttachment`, `onAttachment`)

The app requests no unnecessary permissions and does not touch Explorer processes,
shell hooks, or `alwaysOnTop`.

---

## Known limitations

- **Windows only.** On other platforms `attachToDesktop()` returns an
  `unsupported-platform` result and the note simply stays a normal window.
- **Anchored to the primary display's desktop.** Phase 1 attaches to `Progman` with no
  per-monitor handling.
- **The note is drawn above the desktop icons inside its rectangle.** Icons underneath
  the note are visually covered (like a real note taped to the desktop); icons outside
  it are unaffected.
- **Undocumented shell behaviour.** `0x052C` and the exact `Progman`/`WorkerW` layout
  are not officially documented and can change between Windows builds.
- **A note that is "on the desktop" is behind normal windows by design.** To interact
  with it you first show the desktop (e.g. `Win+D` or minimize windows).
- **No persistence**: the note is a single hard-coded sample, recreated on each launch.
- **Custom resizing** was investigated but not implemented (Phase 1 notes are a fixed
  size).

---

## License

MIT — see [`LICENSE`](./LICENSE). Copyright 2026 Futam0m0.
