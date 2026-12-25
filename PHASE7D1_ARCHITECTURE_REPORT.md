# Phase 7D1 — Paper Texture Integration Architecture Report

**Status:** inspection only. No source, CSS, test, dependency, asset or note-data change was made.
**Date:** 25 December 2026.
**Baseline commit:** `1d209c87c840b2d79e05e938982bf445e6044e9c` — `docs(assets/paper): add paper textures and evaluation docs`.
**Working tree at time of writing:** clean (`git status --porcelain` empty). The only new file this phase produces is this report.

This report is built only from files that were actually read. Where a claim depends on runtime
behaviour that was **not** executed, it is marked *(not yet verified)*.

---

## 1. Current architecture and exact file references

### 1.1 Windows and processes

| Concern | File | Key references |
| --- | --- | --- |
| Main-process entry, all IPC registration | [index.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts) | `registerNoteIpc()`, `registerLibraryIpc()`, `registerDevIpc()`; `note:set-paper` handler at L184–189 |
| Note window lifecycle + native move/resize | [noteManager.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts) | `openWindowFor()` L186–243; `setNotePaper()` L436–447; `moveNoteBy()` L455–466 |
| Win32 desktop re-parenting | [desktopIntegration.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts) | `attachToDesktop()`, `moveByNative()`, `getBoundsNative()`, `setBoundsNative()` |
| In-memory registry + debounced autosave | [noteRepository.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteRepository.ts) | `create()`, `update()` L152–159 (`queue.schedule`), `flush()` |
| Preload bridge | [index.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/preload/index.ts) | `noteApi.setPaper: (paper) => ipcRenderer.invoke('note:set-paper', { paper })` |
| Note window renderer | [NoteWindow.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx) | root `<div className="stage"><div className="note">…` L319–415 |

### 1.2 Renderer entry and window routing

- [main.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/main.tsx) imports the four stylesheets (`note.css`, `editor.css`, `dev.css`, `dashboard.css`) and the `@fontsource/*` faces, then mounts `<App/>`.
- [App.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/App.tsx) chooses the window: `?panel=1` → `DevPanel`, `?dashboard=1` → `Dashboard`, otherwise `NoteWindow`. All three share one build target.
- [index.html](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/index.html) carries the CSP meta tag (L5–8) and the `/src/main.tsx` module entry.
- [electron.vite.config.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/electron.vite.config.ts) declares three targets; the renderer is `{ plugins: [react()] }` with **no** custom asset, `base` or `assetsInlineLimit` configuration.

### 1.3 Shared vocabulary modules (import-free at runtime, loadable by plain Node tests)

| Module | Purpose | Notable exports |
| --- | --- | --- |
| [noteFile.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/noteFile.ts) | Persisted note format | `NOTE_SCHEMA_VERSION = 1` (L13), `NoteStyle` (L71–78: `paperMaterial?`, `paperEdge?`, `fontFamily?`, `inkColour?`, `illuminatedInitials?`, `pinned?`), `applyNotePatch()` L340–353 |
| [paper.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/paper.ts) | Paper vocabulary | `PAPER_MATERIALS`, `PAPER_EDGES`, `PAPER_EDGE_OPTIONS`, `PAPER_DETAILS`, `PaperAppearance`, `normalizePaper()`, `paperFromStyle()`, `withPaper()`, `paperClasses()`, `paperEdgeSelection()` |
| [richText.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/richText.ts) | Ink + font vocabulary, formatting read | `INK_COLOURS`, `NOTE_FONTS`, `readFormatting()`, `sameFormatting()`, `withInk()` |
| [illuminatedInitials.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/illuminatedInitials.ts) | Initial vocabulary | `INITIALS_MODES/TREATMENTS/SIZES/FACES`, `withInitials()`, `collectInitialLetters()` |
| [notes.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/notes.ts) | IPC contracts + limits | `SetPaperResult` L84–90, `NOTE_LIMITS {180,140,900,700}` L108–113, `DEFAULT_NOTE_SIZE {320,240}`, `RESIZE_DIRECTIONS` |

### 1.4 Renderer paper / editor modules

| Module | Role |
| --- | --- |
| [paperAppearance.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/paperAppearance.ts) | `setMaterial/setEdge/setDetail/toggleDetail` (L46–67) and the `PaperSaveState` bookkeeping (`paperSaveState`, `beginPaperSave`, `settlePaperSave`) |
| [paperSurface.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/paperSurface.ts) | Deterministic per-note stain anchors: `stainPositions()`, `stainVars()` (FNV‑1a + mulberry32) |
| [PaperAppearancePopover.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/PaperAppearancePopover.tsx) | Material grid (4) + Edge grid (3) + Details toggles (5) |
| [NoteEditor.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/NoteEditor.tsx) | TipTap `useEditor`, applies whole-note ink as inherited colour |
| [FormatToolbar.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/FormatToolbar.tsx) | All formatting controls + the `❧` paper button |
| [extensions.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/extensions.ts) | StarterKit (headings/blockquote/code/link off) + `TextStyle`/`Color`/`FontFamily` + `IlluminatedInitials` |
| [illuminatedInitials.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/illuminatedInitials.ts) | ProseMirror decoration plugin (rendering only) |

### 1.5 Assets

`assets/paper/` holds exactly the four approved PNG sources and nothing else:

```
assets/paper/aged-parchment.png
assets/paper/vellum.png
assets/paper/weathered-parchment.png
assets/paper/handmade-paper.png
```

There is **no** `src/renderer/src/assets/` directory today (`LS` confirmed it does not exist). The
renderer currently pulls its only "assets" (fonts) from `node_modules` via `@fontsource/*` CSS
imports; there is no precedent for a binary image import in the renderer.

---

## 2. Current rendering and native Electron composition

### 2.1 The native note window is genuinely transparent

[noteManager.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L189-L212) creates each note window as:

```ts
new BrowserWindow({
  width, height, x, y,
  frame: false,
  transparent: true,
  backgroundColor: '#00000000',   // fully transparent ARGB
  hasShadow: false,
  resizable: false,                // custom resizing over IPC
  minimizable: false, maximizable: false, fullscreenable: false,
  skipTaskbar: true,
  show: false,
  title,
  webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false }
})
```

Consequences that matter for Phase 7D:

- `transparent: true` makes the window a **per-pixel-alpha** window. Any pixel the DOM does not
  paint opaquely shows whatever is behind the window — i.e. the desktop wallpaper and icons.
- Setting a CSS background does **not** by itself make the *native* window opaque; opacity is a
  property of the composited DOM surface, not of the window. Only a CSS `background-color` with
  `alpha = 1` painted over the whole viewport makes every pixel opaque.
- `backgroundColor: '#00000000'` gives no opaque fallback. With `transparent: true` this value is
  what the window composites before content paints, so the "native background" is *also*
  transparent — it cannot be used to guarantee opacity.
- The window is then re-parented into the Windows desktop layer via `attachToDesktop()`
  ([desktopIntegration.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts))
  and revealed with `window.showInactive()` (L227). The desktop integration applies Win32 styles
  (`WS_POPUP`→`WS_CHILD`, `WS_EX_LAYERED`/`NOACTIVATE`/`TOOLWINDOW`) to the note HWND; transparency
  and the layered style travel together, so **transparency is part of the desktop-integration
  contract, not just a cosmetic flag**. Changing it is not a CSS-only decision.

*(not yet verified)* The exact interaction between `backgroundColor` and `transparent: true` in
Electron 45 is version-sensitive; the recommendation below deliberately does not depend on it.

### 2.2 The visible background is drawn by a decorative layer, not by the window

[note.css](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css):

- `body { background: transparent; … }` (L16–24) — the document itself paints nothing.
- `.stage { height:100%; width:100%; padding:12px; display:flex; }` (L27–32) — **the 12px padding
  is the only reason there is no paper at the window edge.** Its comment states it exists to keep
  the drop shadow inside the window.
- `.note { position:relative; flex:1; …; border:1px solid transparent; border-radius:4px;
  isolation:isolate; }` (L43–55) — the note is *only a layout container*; the comment says
  "nothing is *painted* here any more".
- `.note__paper { position:absolute; inset:-1px; z-index:-1; pointer-events:none; border-radius:4px;
  box-shadow: 0 10px 22px …; --stain-1-x:…; … }` (L72–90) — the entire paper appearance:
  - `.note__paper::before` (L92–113) paints `border: 1px solid rgba(122,86,45,.55)`, two `inset`
    box-shadows and `background-image: var(--paper-ageing,none), var(--paper-fibres,none),
    var(--paper-texture,none), var(--paper-material,none)`.
  - `.note__paper::after` (L230–247, only under `.paper-detail--curl`) paints the lifted corner.
- `.note::after` (L250–258) paints a worn-edge vignette (`mix-blend-mode: multiply`).

So the current "paper" is: **`.note__paper` + `::before` (material gradients, border, inner
shadows, optional edge mask) + `::after` (curl) + `.note::after` (vignette)**. The four material
classes (L117–148) are CSS gradients (plus one inline SVG data-URL for handmade paper); the edge
masks (L165–196) are stretched SVG `mask-image` data-URLs; the five detail classes (L200–247) add
tiled SVG/data gradients and shadows.

### 2.3 Layout gaps that would expose wallpaper

Under the current design these transparent areas are **intentional** (they hold the shadow):

| Region | Why it is transparent |
| --- | --- |
| 12px `.stage` padding on all four sides | room for `.note__paper`'s `box-shadow` |
| The 1px `.note` border box edge | `.note__paper` sits at `inset:-1px`, i.e. its own border-radius corners |
| Rounded corners (`.note`/`.note__paper` `border-radius: 4px`) | corner triangles are never painted |
| Any pixel where a detail/edge mask cuts the silhouette | the deckled/torn masks deliberately clip the paper |

For the approved full-window design **all of these must go**: `.stage` padding → 0, `.note`
`border`/`border-radius` → 0, and the whole `.note__paper` layer + `.note::after` removed.

### 2.4 Can `.note__paper` be removed cleanly?

Yes. It is a single `aria-hidden` `div` with `pointer-events:none` at `z-index:-1`
([NoteWindow.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L322-L326)),
plus two pseudo-elements and one `.note::after` overlay — none of them take input and none are
referenced by any handler. Removing them cannot change pointer routing:

- Text/editor input flows through `.note__body` → `.note-editor` ([editor.css](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/editor.css)).
- Drag is only on `.note__header` (L327–334).
- Resize grips are `.note__handle*` at `z-index: 3` (note.css L356–438).
- The paper popover is at `z-index: 4` (note.css L493).
- `isolation: isolate` on `.note` exists **only** so the `z-index:-1` layer stays behind the text but
  not behind `.stage`; once the layer is gone, `isolation` is no longer required (harmless to leave,
  safe to remove).

Because the texture would be painted on `.note` itself (`background-clip: border-box` by default),
the text, grips and popover keep compositing above it exactly as they do above `::before` today.

### 2.5 What must change to guarantee full-window opaque rendering

Two independent requirements:

**(a) Paint the whole viewport.** Remove the transparent regions above so `.note` (or the root)
covers every pixel: no `.stage` padding, no `.note` border/radius, no mask/curl. `.note` already has
`flex:1` inside a full-height `.stage`, so with padding removed it fills the window.

**(b) Always paint an *opaque colour*, not only an image.** On the element that carries the texture,
set both:

```css
.note {
  background-color: <material base colour>;      /* alpha = 1: the guarantee */
  background-image: url(<material texture>);
  background-repeat: repeat;
  background-size: <fixed, aspect-preserving>;
}
```

A CSS `background-color` paints even if the image request fails; the image is decorative on top.
This makes the surface opaque against wallpaper even on an image error. Only a total stylesheet
failure could expose wallpaper, and the stylesheet is a locally bundled file loaded from
`out/renderer/`, so that risk is negligible. **The native `transparent: true` /
`backgroundColor: '#00000000'` pair should be left unchanged** — see §8 risk 1 and §10 question 1.

---

## 3. Material selection and persistence flow

### 3.1 The current three-axis appearance model

[paper.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/paper.ts) stores three independent
axes on `note.style`:

- `paperMaterial`: `aged-parchment | vellum | weathered-parchment | handmade-paper`
- `paperEdge`: `straight | deckled | torn | curled` (`curled` is **legacy/vocabulary-only**; it paints
  no silhouette — the corner peel is the separate `curl` *detail*)
- `paperDetails`: `{ texture?, fibres?, ageing?, depth?, curl? }` (five booleans)

Key functions:

- `normalizePaper(value)` (L252–267) — coerces anything into a complete `PaperAppearance`; unknown
  material → `aged-parchment`, unknown edge → `straight`, non-boolean detail → `false`.
- `paperFromStyle(style)` (L278–285) — reads a note's appearance; **a note with no paper fields reads
  as the defaults**, so older notes open unchanged. Render-only; never mutates.
- `withPaper(style, appearance)` (L298–306) — writes **all three** fields:
  `{ ...style, paperMaterial, paperEdge, paperDetails }`.
- `paperClasses(appearance)` (L323–332) — returns `paper-material--<id> paper-edge--<id>` plus one
  `paper-detail--<id>` per enabled detail.

`PAPER_EDGE_OPTIONS` (L94–98) offers only `straight|deckled|torn`;
`paperEdgeSelection(edge)` (L108–112) makes a stored legacy `curled` read as `straight` **in the UI
only** without rewriting it.

### 3.2 The known material-change defect

`setNotePaper` ([noteManager.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L436-L447)):

```ts
const next = repo.update(noteId, { style: withPaper(current.style, appearance) })
```

Because `withPaper` writes all three fields and `applyNotePatch` ([noteFile.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/noteFile.ts#L340-L353)) shallow-merges
the whole `style` object, **any `setPaper` call replaces material, edge and every detail**. The
renderer works around this by always sending a *complete* appearance
([NoteWindow.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L271-L303) `handlePaperChange`) built by `setMaterial/setEdge/toggleDetail`. This workaround
becomes unnecessary once only one axis exists.

### 3.3 Full UI → disk → UI flow (today)

1. **UI**: `PaperAppearancePopover` calls `onChange(setMaterial(appearance, id))` → `handlePaperChange(next)`
   in `NoteWindow.tsx`.
2. **Preview**: `setPaperChoice(next)` re-renders immediately (no reopen needed).
3. **IPC**: `window.noteApi.setPaper(next)` → `ipcRenderer.invoke('note:set-paper', { paper })`.
4. **Main**: `note:set-paper` handler ([index.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L184-L189)) resolves the note from the sender window
   (`noteIdForEvent`) and calls `setNotePaper(noteId, payload.paper)`.
5. **Write**: `repo.update(...)` mutates in-memory state and schedules the 400 ms debounced
   `WriteQueue` ([noteRepository.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteRepository.ts#L107-L124)); the file is written at write time from the newest state.
6. **Reply**: `SetPaperResult { ok, paper }` — only the *normalised* appearance, never the note.
7. **Back to UI**: `settlePaperSave` folds the reply into `PaperSaveState`; a failed save rolls the
   preview back to the last **accepted** appearance. The main process deliberately never echoes a
   note state, so `paperChoice` is the only preview source until reopen.

### 3.4 What the new design keeps

Everything above survives the change **except** the payload shape and the write helper:

| Retain | Reason |
| --- | --- |
| `paperMaterial` on `style` | the authoritative single value |
| The narrow renderer-side preview + rollback bookkeeping (`paperSaveState`/`beginPaperSave`/`settlePaperSave`) | still needed because the main process never echoes state |
| The debounced autosave through `repo.update` | single persistence path, no second queue |
| `paperFromStyle`/`normalizePaper` fallback-to-default | keeps older/invalid notes safe |
| `SetPaperResult` envelope | minimal churn |
| `attachToDesktop`/move/resize/window config | untouched by this feature |

---

## 4. Floating palette reuse and migration plan

### 4.1 How the controls work today

[FormatToolbar.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/FormatToolbar.tsx) is a permanently visible bar inside `.note__body`:

- Bold/italic/underline/strike and bullet/ordered lists: `editor.chain().focus().toggleBold().run()` etc.
- Every **button** carries `onMouseDown={keepSelection}` (`event.preventDefault()`, L72–74) so pressing
  it does not blur the editable area and collapse the selection. **`<select>` elements deliberately do
  not** do this, or the list would not open.
- Font and Note-ink are `<select>`s; selection ink is eight swatches + a clear button.
- Illuminated initial: mode `<select>` plus three appearance `<select>`s, hidden while mode is `off`.
- The `❧` paper button (`onPointerDown={stopPropagation}`, `onClick={onTogglePaper}`) toggles the popover.
- Only the toolbar subscribes to selection (`useEditorState` + `readFormatting` + `sameFormatting`,
  L118–122), so typing does not re-render the note window.

The paper popover closing behaviour lives in the **note window**, not the toolbar:
[NoteWindow.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L123-L135) registers `document.addEventListener('pointerdown', close)` and an Escape `keydown`
while `paperOpen`; presses *inside* the popover are stopped by
[PaperAppearancePopover.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/PaperAppearancePopover.tsx#L62-L64) `keepPanelOpen`, and the toolbar button stops its own
`onPointerDown` so the button itself is not "outside".

### 4.2 What can be reused unchanged

| Reuse | Where |
| --- | --- |
| `ToolButton` (glyph + `aria-pressed` + tooltip + `keepSelection`) | FormatToolbar.tsx L87–105 |
| Selection-swatch rendering + `unsetColor`/`setColor` | FormatToolbar.tsx L213–243 |
| Font/Note-ink `<select>` + `applyFont` (`unsetFontFamily` for the default stack) | L124–129, L194–262 |
| Initials `<select>`s + preview | L266–368 |
| `readFormatting`/`sameFormatting` + `useEditorState` pattern | richText.ts + FormatToolbar.tsx L118–122 |
| Popover container + anchor pattern: `.paper-popover` and `anchor-name: --paper-toolbar` | note.css L493–516, editor.css L89–96 |
| Open/close-on-outside/Escape effect | NoteWindow.tsx L123–135 |
| The "popover is a child of `.note`, not of `.note__body`" rule | NoteWindow.tsx L394–402 comment |

### 4.3 What would need to move or change

1. **The controls move from a permanent bar into one palette.** The palette must be a child of
   `.note` (not `.note__body`, which is `overflow: clip` — note.css L330–340) so it can escape the
   body's clip and be bounded by the note box. The open/close state moves up to `NoteWindow` (or a
   small hook), exactly as `paperOpen` is today.
2. **The quill button must move to the note's top-right.** Today the note header
   (`NoteWindow.tsx` L327–375) holds the title input, `+` and `×`. The quill toggle belongs in
   `.note__header-actions`; its press must stop propagation (as `+`/`×` already do, L359, L369) so it
   does not start a header drag.
3. **Anchoring.** The current popover anchors to `anchor-name: --paper-toolbar` (the formatting bar).
   The palette anchors to the quill button instead — a new `anchor-name` on that button, and
   `.paper-popover`-style rules retargeted.
4. **The closed palette must not interfere with editing.** It already would not, if rendered
   conditionally (`{paletteOpen ? <Palette/> : null}` — the pattern used for `paperOpen`). It must not
   be a permanently-mounted invisible overlay.
5. **TipTap selection must survive palette interaction.** Buttons keep the existing
   `keepSelection` (`preventDefault` on `mousedown`); `<select>`s must keep *not* preventing default.
   Because the palette is outside the editable DOM, the same focus rules the bar relies on today
   apply unchanged.
6. **No duplicate editor state.** The palette's paper-material control must feed the **same**
   `handlePaperChange` path; `readFormatting` stays the single selection reader. Do not introduce a
   second formatting store.

This is a **consolidation**, not a rewrite: every control already exists and is already correct; the
work is moving them under one container and one open/close state.

---

## 5. Asset optimisation and packaging recommendation

### 5.1 Current asset handling

- `assets/paper/` holds four **PNG** originals (final audit §0.1). `.gitignore` does **not** ignore
  `assets/`, so they are tracked.
- The renderer has **no** image-asset precedent: fonts arrive as CSS via `@fontsource/*`
  ([main.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/main.tsx#L6-L12)).
- Vite default `assetsInlineLimit` is 4096 bytes → any imported asset ≤ 4 KB is inlined as a
  `data:` URL; a 150–300 KB WebP is **emitted as a file** to `out/renderer/assets/` and the import
  resolves to its URL. *(not yet verified)* the renderer's `base` is the electron-vite default
  (`./`), which is what makes those URLs work under `file://`.
- CSP ([index.html](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/index.html#L5-L8)):
  `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws://localhost:* http://localhost:*`.

### 5.2 Recommended final asset location

Put **derivatives** inside the renderer so Vite fingerprints and emits them:

```
src/renderer/src/assets/paper/materials/
  aged-parchment.webp
  vellum.webp
  weathered-parchment.webp
  handmade-paper.webp
```

Keep `assets/paper/*.png` untouched as the source of truth (per §2 of the brief). The mapping from
`PaperMaterialId` → URL must live in a **renderer-only** module (e.g.
`src/renderer/src/paperTextures.ts`) with four static `import ... from './assets/paper/materials/x.webp'`
statements, because [paper.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/paper.ts) is
shared with the main process and must stay bundler-agnostic (no image imports there).

### 5.3 Format, resolution and size budget

- **Format: WebP, opaque (no alpha), sRGB.** Best size/quality for photographic paper textures and
  universally supported by Electron 45's Chromium. Keep PNG originals as source only.
- **Target: ~1024×1024, 150–300 KB each** (matches 7B §5.2). Encode lossy (quality ≈ 80–85) or use a
  near-lossless mode if seams appear at quality 80 — seam quality must be re-checked after encoding
  because lossy compression can disturb tile edges.
- **Vellum is non-square.** Do **not** crop or distort it. Two acceptable options:
  1. Keep its native aspect ratio as the tile and rely on CSS `background-repeat: repeat` with a
     `background-size` that preserves the ratio (see §5.4). A non-square tile that is seamless on both
     axes tiles perfectly; no square padding is required.
  2. If a square derivative is desired for uniformity, extend the edges by **mirroring/edge-cloning**
     (not by adding a flat colour band), so the added border matches the adjacent pixels and does not
     create a visible band when tiled. *(This is a 7D2 decision; option 1 avoids the risk entirely.)*
- The **two procedural assets** and the **Meshy handmade** asset are already square-class; only vellum
  needs the aspect decision.

### 5.4 Preserving aspect ratio and seamless repetition

- `background-repeat: repeat` (tiles both axes).
- `background-size` must preserve the source ratio. For a square source: `background-size: 512px 512px`
  (or `512px auto`). For a non-square source: `background-size: 512px auto` (or `auto 512px`), i.e. pin
  one axis and let the other follow. Per-material values are acceptable and expected.
- The 7C audit found **mild repetition at 900×700**; a smaller display size increases visible
  repetition. Start from 7B §5.2's `512px` and tune in 7D6 (a larger display size shows more of the
  tile and reduces repetition but may reveal any encoding seams — tune both together).
- Do **not** use `background-size: 100% 100%` (that stretches and breaks ratio/seams).

### 5.5 Importing so production builds package the assets

```ts
// src/renderer/src/paperTextures.ts  (renderer-only; new file in 7D2)
import aged from './assets/paper/materials/aged-parchment.webp'
import vellum from './assets/paper/materials/vellum.webp'
import weathered from './assets/paper/materials/weathered-parchment.webp'
import handmade from './assets/paper/materials/handmade-paper.webp'
import type { PaperMaterialId } from '../../shared/paper'

export const PAPER_TEXTURE_URLS: Record<PaperMaterialId, string> = {
  'aged-parchment': aged, vellum, 'weathered-parchment': weathered, 'handmade-paper': handmade
}
```

Vite resolves each `.webp` to an emitted, fingerprinted URL at build time; `electron-vite build`
copies it into `out/renderer/assets/`, which `loadFile(join(__dirname, '../renderer/index.html'))`
([noteManager.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L237-L242)) then loads. The images are therefore packaged automatically — no `extraResources`,
no `public/` copying, no manual path.

### 5.6 CSP

No change is expected: emitted images are same-origin (`'self'`) and the URL is applied through a CSS
`background-image`, which is governed by `img-src`. **Verify** in 7D4 that a `background-image` from a
bundled `file://` asset is allowed by `img-src 'self'` under `file://`; if the renderer reports a CSP
violation, the minimal fix is to add `file:` to `img-src` (or import the texture as a `data:` URL,
which `img-src` already allows). Do not pre-emptively loosen CSP. *(not yet verified)*

---

## 6. Backward compatibility strategy

### 6.1 Fields and their fate

| Field | Today | Phase 7D |
| --- | --- | --- |
| `style.paperMaterial` | authoritative material | **stays authoritative**; only value the renderer writes |
| `style.paperEdge` | legacy; may be `curled` | **kept, never rewritten, ignored when rendering** |
| `style.paperDetails` | five booleans (`PaperStyleFields`; not declared on `NoteStyle`) | **kept, never rewritten, ignored when rendering** |

Note that `paperDetails` is deliberately **not** declared on `NoteStyle` — it is declared on
`PaperStyleFields` in [paper.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/paper.ts#L165-L169) so the field could be written without editing the shared schema. This is
why no schema change is needed.

### 6.2 Rules

1. **Existing files load.** `paperFromStyle`/`normalizePaper` already accept unknown/missing values
   and fall back — a note with no paper fields, or with `paperEdge: "curled"`, loads unchanged.
2. **Legacy values never error.** `isPaperEdge` recognises `curled`; `normalizePaper` falls back for
   anything else.
3. **Rendering ignores edge/detail.** In 7D4 the texture is chosen from `material` alone; the edge and
   detail classes simply stop being applied. Removing the CSS rules for edges/details is safe because
   nothing will reference those class names any more.
4. **Never delete or rewrite legacy fields.** Changing the material must write **only**
   `paperMaterial`. Because `applyNotePatch` shallow-merges `style`, the new writer must spread the
   current style first (see §6.3), which preserves `paperEdge`/`paperDetails` byte-for-byte.
5. **No schema bump.** `NOTE_SCHEMA_VERSION` stays `1`; the shape does not change.
6. **Safe fallback.** `materialFromStyle(style) = isPaperMaterial(style?.paperMaterial) ? value :
   DEFAULT_PAPER_MATERIAL` (or simply `paperFromStyle(style).material`, which already does this).

### 6.3 `setPaper` — narrow vs replace

**Recommendation: narrow the existing channel to material-only.** Reasons: minimal churn (channel,
preload signature and `SetPaperResult` envelope survive), the renderer already has exactly one call
site, and the whole `PaperSaveState` bookkeeping is reused as-is.

- Add a single-field writer in [paper.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/paper.ts), e.g. `withPaperMaterial(style, material)`:
  `{ ...(style ?? {}), paperMaterial: normalizePaperMaterial(material) }`. Because it spreads `style`,
  `paperEdge`/`paperDetails` (present at runtime as an unknown key) are preserved.
- Change `setNotePaper` ([noteManager.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L436-L447)) to call `withPaperMaterial` and to validate with
  `isPaperMaterial`.
- Change the payload: renderer sends `{ paper: materialId }` (or rename the payload key to `material`).
  Either way, the renderer sends **only** the selected material.
- Optionally rename `setNotePaper`→`setNoteMaterial` and the preload `setPaper`→`setMaterial`, keeping
  the IPC channel name `note:set-paper` to minimise churn — **a naming decision for you** (§10 Q2).
- Keep `withPaper`, `setEdge`, `setDetail`, `toggleDetail`, `paperEdgeSelection` (and the edge/detail
  vocabularies) present but unused, so historical compatibility code is not deleted and the existing
  unit tests continue to pass — removal is a 7D6 cleanup decision.

---

## 7. Exact files to add, modify and potentially remove in each phase

> Nothing is deleted in 7D1. "Potentially remove" entries are proposed only for 7D6 after 7D2–7D5 are
> committed.

### 7D2 — Asset optimisation and packaging
- **Add:** `src/renderer/src/assets/paper/materials/{aged-parchment,vellum,weathered-parchment,handmade-paper}.webp` (derivatives).
- **Add:** `src/renderer/src/paperTextures.ts` (material → URL map).
- **(No modification yet.)** Originals in `assets/paper/` remain untouched.
- **Gate:** derivatives committed; originals byte-identical (`git status` shows no change to `assets/paper`); production build emits the four files into `out/renderer/assets/`.

### 7D3 — Material-only persistence and backward compatibility
- **Modify:** [src/shared/paper.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/paper.ts) — add `withPaperMaterial` + `normalizePaperMaterial` (keep everything else).
- **Modify:** [src/main/windows/noteManager.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts) — `setNotePaper` writes material only.
- **Modify:** [src/main/index.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts) — `note:set-paper` validates a material.
- **Modify:** [src/preload/index.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/preload/index.ts) — send only the material.
- **Modify:** [src/renderer/src/paperAppearance.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/paperAppearance.ts) — `setMaterial` (or a material-only type); keep the save bookkeeping.
- **Modify:** [src/renderer/src/components/NoteWindow.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx) — send only the material.
- **Modify (tests):** [src/shared/paper.test.mjs](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/paper.test.mjs), [src/renderer/src/paperAppearance.test.mjs](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/paperAppearance.test.mjs) — add "material write preserves edge/details".
- **Gate:** `npm test`, `npm run typecheck`, existing `paper.mjs` section 1 still green; a hand-edited note with `paperEdge:"torn"` + details keeps them after a material change.

### 7D4 — Full-window paper texture rendering
- **Modify:** [src/renderer/src/styles/note.css](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css) — `.stage` padding → 0; `.note` border/radius → 0; remove `.note__paper` layer + `::before`/`::after`; remove `.note::after`; remove the edge/detail class blocks; add the material texture rules (opaque `background-color` + `background-image`/`repeat`/`size`).
- **Modify:** [src/renderer/src/components/NoteWindow.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx) — remove the `.note__paper` element and `paperStainStyle`; set the texture on `.note`.
- **Potentially obsolete after this phase:** [src/renderer/src/paperSurface.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/paperSurface.ts) + [paperSurface.test.mjs](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/paperSurface.test.mjs) (stain anchors no longer used) — **remove in 7D6 only**.
- **Gate:** all four materials render edge-to-edge; no wallpaper at any corner; 180×140 and 900×700; move/resize/desktop attachment unchanged (`desktop.mjs`, `smoke.mjs`).

### 7D5 — Consolidated floating formatting palette
- **Modify:** [src/renderer/src/editor/FormatToolbar.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/FormatToolbar.tsx) — reduce to the quill button + palette contents (or split into a new palette component).
- **Modify:** [src/renderer/src/editor/NoteEditor.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/NoteEditor.tsx) — pass open state/handlers.
- **Modify:** [src/renderer/src/components/NoteWindow.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx) — own the palette open state; move the quill button into `.note__header-actions`.
- **Modify:** [src/renderer/src/styles/editor.css](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/editor.css) (anchor name on the quill button) and [note.css](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css) (retarget `.paper-popover` rules).
- **Potentially obsolete:** [src/renderer/src/components/PaperAppearancePopover.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/PaperAppearancePopover.tsx) — folded into the palette; **remove in 7D6 only**.
- **Gate:** bold/italic/underline/strike/lists/font/inks/initials/material all work from the palette; closed palette does not intercept input; `editor.mjs` green.

### 7D6 — Visual verification, readability, regression and cleanup
- **Modify:** [scripts/verify/paper.mjs](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/verify/paper.mjs) — rewrite sections for texture rendering/coverage; drop edge/detail/popover assertions.
- **Add:** readability/coverage checks (screenshot capture + corner sampling) as described in §9.
- **Potentially remove:** `paperSurface.ts` + test, `PaperAppearancePopover.tsx`, the `.paper-popover__{grid,toggles}`/edge/detail CSS, `setEdge`/`setDetail`/`toggleDetail` (unless a test still needs them).
- **Must remain (backward compatibility, do not touch):** `PAPER_EDGES` (incl. `curled`), `PAPER_DETAILS`, `paperEdgeSelection`, `normalizePaper`'s acceptance of unknown edge/detail, `NoteStyle.paperEdge`, and reads of `paperDetails` — plus the four PNG originals.
- **Unrelated (do not touch):** dashboard, `dashboardModel`, `noteLibrary`, storage/write queue, `desktopIntegration.ts`, illuminated-initials plugin, ink/font vocabulary, DevPanel.

---

## 8. Risks and mitigations

| # | Risk | Mitigation |
| --- | --- | --- |
| 1 | **Wallpaper shows through** because the native window is transparent and only CSS makes it opaque. | Keep `transparent: true` (it is part of the desktop-integration contract) and make the root element paint an **opaque `background-color`** for the full viewport; remove the 12px `.stage` padding and the 1px/rounded note box. Do not rely on the native `backgroundColor`. (See §10 Q1 if you prefer switching the window to opaque.) |
| 2 | **Non-square vellum distorted** by a square conversion. | Keep its native aspect and tile with an aspect-preserving `background-size`; never `100% 100%`; if a square derivative is required, extend by mirroring/edge-cloning. |
| 3 | **Lossy WebP introduces seams.** | Re-check tile edges after encoding; raise quality or use near-lossless; verify with the 3×3 preview method from Phase 7C. |
| 4 | **CSP blocks bundled images under `file://`.** | Verify in 7D4; minimal fallback is adding `file:` to `img-src` or importing as a `data:` URL. Do not loosen CSP up front. |
| 5 | **Tab order/seams and content box shift** when `.stage` padding and the 1px border are removed. | The 1px border existed to keep the content box identical; removing padding+border changes the content box by 12px+1px. Re-check that `.note__header` and text don't shift relative to the window; the note body padding (note.css L337) is unchanged so text insets are preserved. |
| 6 | **Palette changes break TipTap selection.** | Keep `keepSelection` on buttons and *not* on `<select>`s; keep the palette outside the editable DOM; test with `editor.mjs`. |
| 7 | **Material change wipes legacy edge/detail.** | Write only `paperMaterial` via a spread-based `withPaperMaterial`; add a unit test that a `torn`+details note survives. |
| 8 | **Global palette state leaks between windows.** | Each note is its own `BrowserWindow`/document; state already lives per `NoteWindow`. No cross-window state exists. |
| 9 | **Removing the paper layer affects drag/resize/pointer.** | Verified by inspection (§2.4): the layer is `pointer-events:none` at `z-index:-1`; grips (z 3) and popover (z 4) are unaffected. Confirm with `desktop.mjs`/`smoke.mjs`. |

---

## 9. Test and verification plan

### 9.1 Existing verification setup (unchanged in structure)

- `npm test` — 14 `node --test` `.mjs` unit files, including [src/shared/paper.test.mjs](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/paper.test.mjs), [src/renderer/src/paperAppearance.test.mjs](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/paperAppearance.test.mjs), [src/renderer/src/paperSurface.test.mjs](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/paperSurface.test.mjs).
- `npm run typecheck` — `tsc` over [tsconfig.node.json](file:///c:/Users/Thricey%20Leow/ManuscrIt/tsconfig.node.json) and [tsconfig.web.json](file:///c:/Users/Thricey%20Leow/ManuscrIt/tsconfig.web.json), both `--noEmit`.
- `npm run build` — electron-vite build.
- `npm run verify` — `desktop.mjs && editor.mjs && dashboard.mjs && paper.mjs && smoke.mjs`.
- All harnesses drive the **real built app** over CDP via [harness.mjs](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/verify/harness.mjs) (`App`, `Cdp`, `readNoteFile`, `createReport`); `paper.mjs` imports `stainVars` and `paperClasses` directly.
- `smoke.mjs` inspects the live Win32 windows through `koffi` (real HWND facts).

### 9.2 Recommended new/updated checks (real note-window rendering only)

Driven through the `App` harness against `.note` in a real note window — **not** a standalone HTML
approximation. Use `App.openNoteWindow`, resize to the required sizes, and read computed style +
geometry via `cdp.evaluate`.

**Rendering / coverage (§, mapping to the 15 mandatory checks)**

1. **All four materials render** — set each material via `noteApi`, read `getComputedStyle(.note).backgroundImage` and assert it contains the expected textured `url(...)` (and that the four URLs differ).
2. **Entire window opaque** — assert `getComputedStyle(.note).backgroundColor` has **alpha 1** and that a full-cover element exists; sample pixels via CDP `Page.captureScreenshot` + a canvas in the page (or `elementFromPoint`) to confirm opacity.
3. **No wallpaper gaps at edges/corners** — `document.elementFromPoint(0,0)`, `(w-1,0)`, `(0,h-1)`, `(w-1,h-1)` and edge midpoints return `.note` or a descendant (never `html`/`body`); `.note`'s rect equals `{0,0,innerWidth,innerHeight}`.
4. **Min 180×140** — resize the window to the minimum and repeat 1–3.
5. **Max 900×700** — resize to the maximum and repeat 1–3.
6. **Real TipTap text readable over each material** — type real text; capture a screenshot per material and inspect (manual review in 7D6, since readability cannot be asserted numerically at every pixel — the 7C audit's caveat).
7. **Bold/italic/underline/strike/lists functional** — already covered by `editor.mjs` §1–2; keep green.
8. **Ink colours functional/readable** — `editor.mjs` §4; keep green.
9. **Illuminated initials** — `editor.mjs` §5; keep green.
10. **Closed palette does not interfere** — with the palette closed, `.note-editor__content` receives key input and typing reaches the file (`editor.mjs` typing already checks this; add an explicit "palette closed" case).
11. **Material previews immediately and persists** — change material, assert the preview changes without reopen, then reopen (`App.reopenNote`) and read `readNoteFile(...).style.paperMaterial`.
12. **Multiple notes, independent materials** — two notes, different materials, each file and each window show its own.
13. **Legacy fields load** — write a note file with `paperEdge:"curled"` and a `paperDetails` object (via the harness's file helpers or an app round-trip), open it, assert no error and that the file still contains those fields afterwards.
14. **Move/resize/desktop attachment unchanged** — `desktop.mjs` (sections 1–4) and `smoke.mjs` (sections 1–3) stay green; add a native bounds check that the HWND rect matches the rendered `.note` box ≤ 1px at 180×140 and 900×700.
15. **Dashboard/deletion/search/storage regression** — `dashboard.mjs` and the `npm test` storage suites stay green.

**Native geometry (Answer to the 7B §"strengthen full-window verification" requirement):** using
`smoke.mjs`'s `koffi` access, assert `GetWindowRect` for the note HWND equals the CSS viewport ×
`devicePixelRatio` (within rounding), and that the client area (no longer inset by a 12px CSS gap) is
fully covered — i.e. the window's client origin is the note's top-left. Repeat at 180×140 and 900×700,
and after a drag and a resize.

### 9.3 Gate for each phase

Every phase runs `npm test`, `npm run typecheck`, `npm run build`, and the relevant harnesses before
commit; 7D4 and 7D6 additionally run the CDP coverage/readability checks. No phase is committed until
its gate is green and reviewed.

---

## 10. Questions requiring your decision

1. **Native opacity.** Keep the note window `transparent: true` and guarantee opacity purely in CSS
   (recommended: the window stays layered, desktop integration untouched), or switch the note window
   to `transparent: false` with an opaque `backgroundColor` (guarantees a non-transparent OS surface
   but removes per-pixel alpha and may interfere with the Win32 `WS_EX_LAYERED` desktop-attachment
   path)? The recommended option is the former.
2. **API naming.** Keep the existing IPC channel `note:set-paper` with a narrowed `{ paper: materialId }`
   payload (minimum churn), or rename to `setNoteMaterial` / `setMaterial` throughout for clarity
   (clearer, but touches preload + types + harness)?
3. **Vellum handling.** Tile the non-square vellum at its native aspect ratio (recommended, safest for
   seams), or produce a square derivative by mirroring/edge-cloning the borders?
4. **Legacy cleanup timing.** Confirm that `paperSurface.ts`, `PaperAppearancePopover.tsx`, the
   edge/detail CSS and `setEdge`/`setDetail`/`toggleDetail` are removed in **7D6** (after 7D2–7D5 are
   committed), and that the edge/detail *vocabularies* and `NoteStyle.paperEdge`/`paperDetails` reads
   are **never** removed.
5. **Internal UI lines.** The `.note__header` dashed bottom border (note.css L265) and the toolbar's
   own border/background are UI chrome, not the paper frame. Keep them as UI affordances in the new
   design (recommended), or treat the design's "no border" rule as covering them too?

---

## Summary of files inspected

Main/config/build: [index.ts (main)](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts), [noteManager.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts), [desktopIntegration.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts), [noteRepository.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteRepository.ts), [preload/index.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/preload/index.ts), [package.json](file:///c:/Users/Thricey%20Leow/ManuscrIt/package.json), [electron.vite.config.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/electron.vite.config.ts), [index.html](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/index.html), [.gitignore](file:///c:/Users/Thricey%20Leow/ManuscrIt/.gitignore), [tsconfig.web.json](file:///c:/Users/Thricey%20Leow/ManuscrIt/tsconfig.web.json), [tsconfig.node.json](file:///c:/Users/Thricey%20Leow/ManuscrIt/tsconfig.node.json), [env.d.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/env.d.ts).

Renderer: [NoteWindow.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx), [NoteEditor.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/NoteEditor.tsx), [FormatToolbar.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/FormatToolbar.tsx), [extensions.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/extensions.ts), [illuminatedInitials.ts (renderer)](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/illuminatedInitials.ts), [PaperAppearancePopover.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/PaperAppearancePopover.tsx), [Dashboard.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/Dashboard.tsx), [paperAppearance.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/paperAppearance.ts), [paperSurface.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/paperSurface.ts), [App.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/App.tsx), [main.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/main.tsx), [note.css](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css), [editor.css](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/editor.css).

Shared: [paper.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/paper.ts), [noteFile.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/noteFile.ts), [notes.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/notes.ts), [richText.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/richText.ts), [illuminatedInitials.ts (shared)](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/illuminatedInitials.ts).

Tests/harnesses: [harness.mjs](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/verify/harness.mjs), [paper.mjs](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/verify/paper.mjs), [desktop.mjs](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/verify/desktop.mjs), [editor.mjs](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/verify/editor.mjs), [dashboard.mjs](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/verify/dashboard.mjs), [smoke.mjs](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/verify/smoke.mjs).

Assets: `assets/paper/{aged-parchment,vellum,weathered-parchment,handmade-paper}.png` (listed; **not opened or modified**).

---

## Completion report

- **Files inspected:** listed above (29 source/config/test files + the `assets/paper/` listing).
- **Report path:** `c:\Users\Thricey Leow\ManuscrIt\PHASE7D1_ARCHITECTURE_REPORT.md`.
- **Working tree changes from this inspection:** none to application code, CSS, tests, dependencies,
  assets or note data. The **only** new file is this report (currently untracked).
- **Current commit hash:** `1d209c87c840b2d79e05e938982bf445e6044e9c`.
- **Current `git status`:** clean working tree; this report is the single new untracked file.

Waiting for your review and approval before any implementation.
