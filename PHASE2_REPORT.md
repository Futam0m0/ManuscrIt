# Medieval Sticky Notes — Phase 2 Report

**Multi-Note Window Foundation**

Phase 1 (desktop-layer placement) is unchanged and still works exactly as verified before.
Phase 2 turns the single hard-coded sample note into a system that manages **several
independent note windows**, and adds **custom resizing** for transparent frameless
windows.

---

## 1. Files created and modified

### Created

| File | Purpose |
| --- | --- |
| `src/shared/notes.ts` | Note model (`NoteData`), `NoteState`, `DesktopAttachment`, `ResizeDirection`, `RESIZE_DIRECTIONS`, `NOTE_LIMITS`, `DEFAULT_NOTE_SIZE`, `NOTE_CASCADE_STEP` |
| `src/shared/resize.ts` | Pure resize geometry: `computeResizedBounds(origin, direction, dx, dy, limits)` |
| `src/shared/resize.test.mjs` | 13 unit tests for the resize geometry (`npm test`) |
| `src/main/windows/noteManager.ts` | Main-process window manager: create / track / move / resize / close |
| `scripts/verify-phase2.ps1` | Automated replay of the Phase 2 manual test plan (Win32 P/Invoke harness) |

### Modified

| File | Change |
| --- | --- |
| `src/main/index.ts` | Rewritten: IPC registration with validation, sender-based note resolution, multi-window lifetime (`window-all-closed` no longer quits) |
| `src/main/windows/desktopIntegration.ts` | Extended with `moveByNative`, `getBoundsNative`, `setBoundsNative`, `NativeBounds`. The Phase 1 `attachToDesktop` approach is **untouched** |
| `src/preload/index.ts` | `noteApi` bridge expanded to `getState`, `close`, `moveBy`, `resizeStart`, `resizeMove`, `resizeEnd`, `createNote`, `onState` |
| `src/renderer/src/components/NoteWindow.tsx` | Multi-note aware: pointer drag, 8 resize handles, `+` new-note control, `×` close control, live size/interaction readout |
| `src/renderer/src/styles/note.css` | Resize-handle styling, cursors, close button, flex-shrink fixes at minimum size |
| `src/renderer/src/types/global.d.ts` | `NoteApi` type updated to match the preload bridge |
| `package.json` | Description updated for Phase 2 (no dependency changes) |
| `tsconfig.node.json` / `tsconfig.web.json` | Include `src/shared` in both TypeScript projects |
| `README.md` | Phase 2 status, architecture, resize/IPC sections, updated layout and limitations |

`npm install` was **not** re-run: no dependency was added, removed or upgraded.

---

## 2. Architecture changes

Phase 1 had one `BrowserWindow` created inline in `index.ts`. Phase 2 introduces three
layers with a one-way dependency flow:

```
renderer (React)          main process                 native (Win32)
NoteWindow.tsx    ->   index.ts (IPC, validation)  ->  noteManager.ts  ->  desktopIntegration.ts
  pointer events          resolve note from sender      note lifecycle      SetParent / SetWindowPos
  no ids, no Win32        validate payloads             in-memory model     GetWindowRect
```

- **`src/shared/`** holds everything both sides must agree on: the note model, the size
  limits and the resize maths. It contains no Electron, DOM or Win32 code, so it is
  unit-testable with plain Node.
- **`src/main/index.ts`** is now only about the application: it hardens `webContents`,
  registers IPC handlers and creates the first note. It contains no window geometry logic.
- **`src/main/windows/noteManager.ts`** is the window manager (see §3).
- **`src/main/windows/desktopIntegration.ts`** remains the *only* module that talks to
  `user32.dll` / `kernel32.dll`.
- **`src/renderer/`** never learns about note ids or Win32; it only reports pointer
  movement and clicks.

> Risky/destructive Win32 behaviour is unchanged: `attachToDesktop()` still uses the
> Phase 1 Progman-interactive approach, and `alwaysOnTop` is still never used.

---

## 3. Window manager explanation

`noteManager.ts` owns a `Map<noteId, ManagedNote>` where

```ts
interface ManagedNote {
  note: NoteData                       // id, title, content, x, y, width, height
  window: BrowserWindow                // this note's own window
  attachment: DesktopAttachment | null // result of attachToDesktop()
  resize: ResizeSession | null         // non-null only during a resize drag
}
```

Responsibilities:

| Responsibility | Implementation |
| --- | --- |
| Create a note window | `createNote()` — new `note-<uuid>`, default 320×240, cascaded position, `frame: false`, `transparent: true`, `resizable: false`, sandboxed preload |
| Track note ids | the `notes` map key; every entry is keyed by `note.id` |
| Track BrowserWindows | `entry.window`; `noteIdForWindow()` maps a sender window back to its id |
| Close an individual note | `closeNote(id)` → `window.close()`; the `closed` handler removes only that entry |
| Update positions | `moveNoteBy(id, dx, dy)` → `moveByNative()` then re-read the real rectangle |
| Update dimensions | `beginResize` / `applyResize` / `endResize` → `setBoundsNative()` |
| Manage desktop attachment | `attachToDesktop()` is called per window on `ready-to-show` |
| Stay in sync with reality | `syncFromNative()` re-reads `GetWindowRect` after every move/resize so the in-memory model never drifts |

Cascade: note *n* is placed at `workArea + 20% + (n % 8) * (36, 30)`, so consecutive notes
never land exactly on top of each other. There is **no fixed number of notes** — the
count is whatever the user has created.

Because `window-all-closed` is handled in `index.ts` (and intentionally does *not* call
`app.quit()`), closing the final note leaves the process resident:

```
[medieval-sticky-notes] closed note-247d… (2 note(s) left)
[medieval-sticky-notes] closed note-3558… (1 note(s) left)
[medieval-sticky-notes] closed note-4033… (0 note(s) left)
[medieval-sticky-notes] all notes closed - staying resident
```

---

## 4. Resizing implementation

Native Electron resizing is disabled (`resizable: false`) on purpose. A transparent,
frameless window that has been re-parented into the desktop layer does not behave well
with the native resize frame, and enabling it risks breaking the desktop interaction that
Phase 1 proved. Resizing is therefore implemented **manually: pointer events → IPC →
`SetWindowPos`**.

Flow:

1. Eight invisible-to-subtle handles are rendered inside the note
   (`n`, `s`, `e`, `w`, `ne`, `nw`, `se`, `sw`). They sit above the parchment overlay and
   carry the matching CSS cursors (`ns-resize`, `ew-resize`, `nwse-resize`, `nesw-resize`).
2. `resizeStart(direction)` — the renderer captures the pointer origin and tells the main
   process; the main process records the window's real rectangle (`GetWindowRect`) as the
   drag origin, plus the display `scaleFactor`.
3. `resizeMove(direction, dx, dy)` — the renderer sends the **total** movement since the
   drag began (not a per-event delta). The main process calls
   `computeResizedBounds(origin, direction, dx * scale, dy * scale, limits)` and applies
   the result with `SetWindowPos`.
4. `resizeEnd()` — the main process drops the session.

Working from the captured origin rather than accumulating deltas keeps the geometry exact
and makes clamping predictable: the dragged edge stops at the limit and the opposite edge
stays pinned. Minimum/maximum constraints (`NOTE_LIMITS`) are applied in **physical
pixels**, scaled by the display's factor:

- minimum: **180 × 140** CSS px
- maximum: **900 × 700** CSS px

Because the note is a child of `Progman`, `setBoundsNative()` converts the screen-space
rectangle into the parent's client space before calling `SetWindowPos`. Desktop attachment
is unaffected by resizing — the window is never re-parented, only moved and sized.

---

## 5. IPC communication design

The preload script exposes exactly one object, `window.noteApi`:

| Channel | Direction | Payload | Validation in the main process |
| --- | --- | --- | --- |
| `note:get-state` | invoke → handler | — | note resolved from sender |
| `note:close` | send | — | note resolved from sender |
| `note:move-by` | send | `{ dx, dy }` | both must be finite numbers |
| `note:resize-start` | send | `{ direction }` | must be one of the 8 known directions |
| `note:resize-move` | send | `{ direction, dx, dy }` | direction + both finite numbers |
| `note:resize-end` | send | — | note resolved from sender |
| `note:create` | send | — | dev-only control, no payload |
| `note:state` | main → renderer | `NoteState` | pushed on `ready-to-show` |

Key properties:

- **The renderer never sends a note id.** `noteIdForEvent()` resolves the note from
  `BrowserWindow.fromWebContents(event.sender)`, so a note can only ever affect itself and
  an id cannot be forged.
- **Unknown shapes are ignored, not trusted.** Handlers return early unless the payload is
  an object with the expected, correctly-typed fields.
- **No Win32 on the renderer side**, and the renderer scope stays `contextIsolation: true`,
  `nodeIntegration: false`, `sandbox: true`.

---

## 6. Temporary note data model

```ts
export interface NoteData {
  id: string      // "note-<uuid>", unique per note
  title: string   // header text
  content: string // body text
  x: number       // left edge, CSS px
  y: number       // top edge, CSS px
  width: number   // CSS px
  height: number  // CSS px
}

export const NOTE_LIMITS = { minWidth: 180, minHeight: 140, maxWidth: 900, maxHeight: 700 } as const
export const DEFAULT_NOTE_SIZE = { width: 320, height: 240 } as const
export const NOTE_CASCADE_STEP = { x: 36, y: 30 } as const
```

As specified, this is deliberately minimal. Persistence and the full configurable note
record are later phases.

---

## 7. Tests performed

### 7.1 Automated unit tests

```
> npm test
ℹ tests 13
ℹ pass 13
ℹ fail 0
```

Covers: all eight directions, opposite-edge pinning, min clamping (width and height),
max clamping (both axes), and physical-pixel (scaled) inputs.

### 7.2 Build

```
> npm run build
typecheck:node  OK
typecheck:web   OK
out/main/index.js          23.67 kB
out/preload/index.js        1.75 kB
out/renderer/index.html     0.55 kB
out/renderer/assets/…css    4.62 kB
out/renderer/assets/…js   571.54 kB
```

### 7.3 Manual verification on Windows (automated replay)

The ten checks from the Phase 2 brief were replayed against the running app with
`scripts/verify-phase2.ps1 -Stage all` (a PowerShell + Win32 P/Invoke harness that drives
the real mouse and inspects the real window tree). Raw output:

```
=== Stage: info ===
  hwnd=1312310 class=Chrome_WidgetWin_1 rect=341,182 323x240 client(x,y,w,h)=341,182,323,240

=== Test 1: create three independent notes ===
  [PASS] three notes exist
         count=3
  note[0] rect=413,242 323x240
  note[1] rect=377,212 323x240
  note[2] rect=341,182 323x240
  [PASS] notes have distinct desktop positions
         cascade offset applied

--- spreading notes so they no longer overlap ---
  A=40,40 323x240 B=380,40 323x240 C=40,310 323x240

=== Test 2: move one note, others unaffected ===
  [PASS] note A moved by the drag delta
         delta=(120,80) expected (120,80)
  [PASS] note A size unchanged by the move
         size=323x240
  [PASS] note B unchanged by the move
         380,40,703,280 -> 380,40,703,280
  [PASS] note C unchanged by the move
         40,310,363,550 -> 40,310,363,550
  [PASS] drag proves interactivity (mouse input reached the note)
         note responded to a drag

=== Test 3: resize from the south-east corner ===
  [PASS] note B grew by the drag delta
         size delta=(90,60) expected (90,60)
  [PASS] note B top-left stayed fixed
         origin 380,40 -> 380,40
  [PASS] note A unchanged by the resize
         note A still a desktop child

=== Test 4: north-west resize clamps to the minimum size ===
  [PASS] the north-west handle point belongs to note C
         progmanChild=1312310
  [PASS] note C width clamped to minimum (180)
         width=180
  [PASS] note C height clamped to minimum (140)
         height=140
  [PASS] note C bottom-right stayed fixed
         br 363,550 -> 363,550
  [PASS] note C still a desktop child after min-resize
         parent chain intact

=== Test 5: notes remain interactive ===
  [PASS] WindowFromPoint over a note resolves to that note
         hit=722632 class=Chrome_RenderWidgetHostHWND progmanChild=1574284

=== Test 6: desktop icon area is unaffected ===
  [PASS] icon area resolves to the desktop, not to a note
         class=SysListView32 progmanChild=65896

=== Test 7: normal windows cover the notes ===
  [PASS] note point is covered by a normal window
         hit=262952 class=Chrome_RenderWidgetHostHWND progmanChild=0

=== Test 8: closing one note leaves the others working ===
  [PASS] one note closed (3 -> 2)
         count=2
  [PASS] the closed note is gone
         victim still present=False
  [PASS] a remaining note is still alive
         hwnd=1115150 alive and attached
  [PASS] a remaining note is still alive
         hwnd=1312310 alive and attached

=== Test 9: closing the final notes must not terminate the app ===
  [PASS] all notes closed
         count=0
  [PASS] the app is still running after the last note closed
         electron processes=3
  electron processes (detail): 7744

=== SUMMARY: 24 passed, 0 failed ===
```

Mapping to the brief's checklist:

| # | Brief check | Result |
| --- | --- | --- |
| 1 | Create three independent notes | Pass — 3 windows, distinct cascade positions |
| 2 | Move each note independently | Pass — note A moved exactly (120, 80); B and C rects identical before/after |
| 3 | Resize each note independently | Pass — SE resize grew B by exactly (90, 60), top-left pinned; A untouched |
| 4 | Verify minimum dimensions | Pass — NW resize clamped C to exactly 180×140 with the bottom-right pinned |
| 5 | Notes remain interactive | Pass — `WindowFromPoint` inside a note resolves to that note; a real drag moved it |
| 6 | Open a normal application over the notes | Pass — see 7 |
| 7 | Normal windows cover all notes | Pass — the point over a note resolves to the covering window, which is *not* a desktop child |
| 8 | Close one note | Pass — 3 → 2, the victim is gone, both survivors alive and still attached |
| 9 | Others remain functional | Pass — survivors still valid `HWND`s, still `Progman` children |
| 10 | Close the final note, app must not crash | Pass — 0 notes, Electron still running; log: `all notes closed - staying resident` |

**Resizing does not break desktop attachment:** after the minimum-size resize the harness
re-checked the parent chain and confirmed note C was still a direct child of `Progman`
("note C still a desktop child after min-resize → parent chain intact"), and note B was
still resolvable through `WindowFromPoint` after being resized.

**One real bug was found and fixed during this verification.** At the minimum window size
(180×140) the `.note` element overflowed the window and the header controls were pushed
out of position, because a flex item has an implicit `min-width: auto` and refused to
shrink below its content. Fixed in `note.css` (`.note { min-width: 0; min-height: 0 }`,
plus truncation rules for the title and footer and `flex: 0 0 auto` on the header actions
and footer). The 24/0 run above is the result **after** that fix.

---

## 8. Windows version tested

| Item | Value |
| --- | --- |
| OS | Microsoft Windows 11 Home |
| Version | 10.0.26300 (24H2 / 26H2 feature level) |
| Architecture | x64 |
| Display scale | 150 % (single primary display) |
| Node.js | v24.22.1 |
| npm | 11.19.1 |
| Electron | 45.8.1 |
| koffi | 3.5.1 |
| Vite | 8.4.4 |
| TypeScript | 7.1.2 |
| React | 19.3.1 |

Windows 10 support is by design (the same `Progman`/`WorkerW` approach is used) but was
**not** re-tested in this phase — only the machine above was available.

---

## 9. Known limitations

- **No persistence.** Notes are in-memory only; everything is recreated on launch. This is
  by design for Phase 2.
- **The `+` control is a temporary development aid**, not the dashboard.
- **Single display / single desktop layer.** Notes attach to the primary display's
  `Progman`; the desktop layer is not re-resolved when displays change.
- **Resizing is clamped** to 180×140 … 900×700 CSS pixels.
- **Resize uses the pointer's display scale factor**, captured at the start of the drag.
  Resizing across a mixed-DPI boundary would need re-capturing the scale.
- **The rounding of the in-memory model** to integer CSS pixels can differ by ±1 px from
  the exact Win32 rectangle on a scaled display.
- **A note on the desktop is behind normal windows by design.** You must show the desktop
  (`Win+D`) before interacting with a note — this is Phase 1 behaviour, unchanged.
- **Undocumented shell behaviour.** `0x052C` / the `Progman` layout are not officially
  documented and can change between Windows builds.
- **No title bar, no native frame** — so there is no OS-provided move/resize affordance;
  all of it is the custom implementation described above.

---

## 10. Commands to run the application

```powershell
# install (only needed on a fresh clone)
npm install

# develop with hot reload
npm run dev

# build + run the production bundle
npm run build
npx electron .

# run the pure resize-geometry unit tests
npm test

# investigate the Windows desktop shell hierarchy (no Electron needed)
npm run probe

# replay the Phase 2 manual test plan (with the app already running)
powershell -ExecutionPolicy Bypass -File scripts/verify-phase2.ps1 -Stage all
```

---

## 11. Scope notes

Explicitly **not** implemented in Phase 2, as requested: SQLite/JSON persistence, automatic
saving, Windows startup integration, dashboard, search, collections, rich-text editor,
illuminated initials, ink colour selection, paper material selection, advanced paper edges,
cloud synchronization and user accounts.

**Phase 2 is complete. Stopping here for review before Phase 3.**
