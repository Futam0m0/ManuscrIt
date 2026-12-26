# Phase 7D5 — Quill Dropdown Redesign

**Status:** implementation complete, verified, **not committed**.
Per the brief, work stops here for review; Phase 7D6 cleanup has **not** started.

**Review round 2:** three targeted follow-up corrections were applied and re-verified —
(1) the permanent toolbar no longer draws a decorative frame, (2) every resize grip stays
reachable while the quill palette is open, and (3) the paper harness now proves grip
hit-testing instead of merely counting grips. See §2. No storage, IPC, schema or
main-process code was touched.

---

## 1. What changed

The note's formatting interface was split in two:

- A **minimal, permanently visible toolbar** holding only the basic text-formatting
  controls (Bold, Italic, Underline, Strikethrough, Bullet list, Numbered list, Font).
- A **floating quill dropdown** (`QuillPalette`), opened from the quill button in the note
  header, holding every secondary setting in three labelled sections: **Ink**,
  **Illuminated initials**, **Paper material**.

All secondary toolbar rows that previously sat beneath the basic row were removed. The note
content now begins directly beneath the compact toolbar.

The paper rendering (material image as a `cover`/`center`/`no-repeat` sheet), the storage
layer, the autosave queue, the dashboard and the Windows desktop attachment are unchanged.

---

## 2. Follow-up corrections (review round 2)

Three targeted corrections were made after the first review. They touch presentation CSS and
the test harness only; **no storage, IPC, JSON schema or main-process code was modified.**

### 2.1 The permanent toolbar no longer draws a frame

`src/renderer/src/styles/editor.css` — the `.format-toolbar` container's **border**,
**border-radius** and **background gradient** were removed, so the toolbar sits directly on the
parchment instead of reading as a separate framed panel. Everything else is unchanged: all
seven controls (Bold, Italic, Underline, Strikethrough, Bullet list, Numbered list, Font), the
individual button styling and `is-active` states, the divider/field/label/select/swatch rules,
the layout (`flex`, `flex-wrap`, `gap: 4px`, `padding: 3px 4px`), the `max-height`/`overflow-y`
wrapping-and-scrolling behaviour, and the toolbar's `role`/`aria-label` and keyboard behaviour.

### 2.2 All eight resize grips stay reachable while the palette is open

`src/renderer/src/styles/note.css` — the smallest reliable change was geometric. The palette
keeps `z-index: 4` (it must stay above the grips, a stacking order a passing check pins), so
the fix is its **inset**: `right` / `bottom` / `left` were widened from **8px to 14px** (`top`
is unchanged — still anchored below the quill button).

Reasoning: the four **corner** grips are 16×16 at `-3px` offsets, so they overhang the note by
3px and reach 13px inward; an 8px palette inset therefore overlapped them. A 14px inset clears
them with a pixel to spare. The four **edge** grips are only 8px thick at `-2px` offsets and
reach 6px inward, so they were never at risk. The change is inert while the palette is closed
(the element is absent), so the note stays editable and drag/resize are unchanged. The palette
still scrolls at 180×140 and still stays inside the note window.

### 2.3 The paper harness now proves grip hit-testing

`scripts/verify/paper.mjs` — a new `gripsReachability(cdp)` helper samples every integer point
inside each grip's box (inset 2px to avoid the grips' own 2px rounded corners, clamped to the
window, with a centre-point fallback if the inset empties the box) and resolves each point with
`document.elementFromPoint`. A point that lands on *any* `.note__handle` counts as reachable
(the corner grips overlap by design); a point landing on `.quill-palette` is recorded as
`onPanel`. Two checks were added to the 180×140 block:

- all eight resize grips exist while the palette is open, and
- every grip's intended hit-test area is reachable — **not one sampled point resolves to the
  palette** — the check fails if any point does.

This is a **DOM-level** hit-test (which element the pointer reaches), not an OS-level window
hit-test; that limitation is stated in the helper's docblock. The existing checks for
outside-click, Escape, material selection and persistence still run and still pass.

---

## 3. Changed and added files

`git diff --stat` (working tree vs. HEAD):

| File | Change |
| --- | --- |
| `src/renderer/src/editor/FormatToolbar.tsx` | **modified** — trimmed to the 7 basic controls |
| `src/renderer/src/editor/NoteEditor.tsx` | **modified** — passes the editor up via `onEditorReady` |
| `src/renderer/src/components/NoteWindow.tsx` | **modified** — quill button, palette state, close-on-outside/Escape |
| `src/renderer/src/components/QuillPalette.tsx` | **added** — the three-section floating palette |
| `src/renderer/src/components/PaperAppearancePopover.tsx` | **deleted** — obsolete edge/detail popover |
| `src/renderer/src/styles/note.css` | **modified** — `.note__quill`, `.quill-palette*` styles; palette inset 8px→14px (§2.2) |
| `src/renderer/src/styles/editor.css` | **modified** — dropped the toolbar anchor; `.format-toolbar` frame removed (§2.1) |
| `scripts/verify/editor.mjs` | **modified** — opens the palette around ink/initials snapshots |
| `scripts/verify/paper.mjs` | **modified** — Section 3 rewritten for the quill palette; legacy section updated; grip hit-test checks added (§2.3) |
| `PHASE7D5_toolbar.png` | **added** — screenshot |
| `PHASE7D5_palette.png` | **added** — screenshot |

Net: 8 tracked files modified/deleted, 1 component added, 2 screenshots added.

### Deliberately **not** touched

- `src/shared/paper.ts` — the full legacy vocabulary (`PAPER_EDGES`, `PAPER_DETAILS`,
  `paperClasses`, `withPaperMaterial`) is intact. **No schema migration, no schema-version
  bump.**
- `src/shared/noteFile.ts` — note JSON shape and `schemaVersion: 1` unchanged.
- `src/renderer/src/paperAppearance.ts` — `setEdge`/`setDetail`/`toggleDetail` are still
  exported (consumed by `paperAppearance.test.mjs`) and unchanged.
- `src/renderer/src/paperTextures.ts` — the four material WebP still map to
  `cover`/`center`/`no-repeat`.
- `src/renderer/src/paperSurface.ts` — stain helpers now unused; **left in place on purpose**
  (its removal belongs to the deferred Phase 7D6 cleanup).
- `src/main/**` — the main process, IPC surface, window management and Progman attachment
  are untouched.

---

## 4. Removed obsolete controls (§4 of the brief)

Gone from the interface entirely: Straight / Deckled / Torn **edges**, **Curled** edge,
**Curled corners**, and the **Texture / Fibre / Ageing / Depth** detail toggles. There is no
edge selector and no paper-detail selector anywhere in the finished UI.

The legacy `paperEdge` and `paperDetails` fields in existing note JSON files are **not
deleted or rewritten**; they are preserved byte-for-byte and simply no longer influence
rendering (the shared module still names them in the element's classes, but those classes
paint nothing).

---

## 5. The quill dropdown (§2, §3, §6 of the brief)

- Lives in the note header, top-right, glyph `❧`, `aria-label="Writing settings"`,
  `aria-haspopup="dialog"`, `aria-expanded` reflecting state.
- Rendered as a **child of `.note`** (between `.note__body` and the resize grips), never of
  the formatting bar — so it is never clipped by `.note__body` overflow.
- Opens as `div.quill-palette[role="dialog"][aria-label="Writing settings"]`, anchored below
  the quill button via CSS anchor positioning (`anchor-name: --quill` /
  `top: anchor(--quill bottom, 34px)`, with a 34px fallback).
- **Closes on outside press** (a document `pointerdown` listener; palette and its controls
  stop propagation) and **on Escape**.
- Scrolls internally (`overflow-y: auto`, `overscroll-behavior: contain`) so it stays usable
  at the 180×140 minimum note size.
- Does not interfere with dragging or resizing: the grips keep `z-index: 3` and the palette sits
  above them, but the palette's 14px inset keeps it clear of all eight grips (§2.2), and the
  header drag surface is above the palette's top edge.
- When closed, the note is fully editable and the basic toolbar is visible.

Sections, in order:

1. **Ink** — *Note* list sets the whole-note default (`style.inkColour`); the swatch row
   (plus an "inherit" `×`) sets the **selection's** own colour as a `color` mark. The two are
   independent and never disturb each other.
2. **Illuminated initials** — Off / First letter of the note / First letter of each
   paragraph, plus colour treatment, size and decorative face. Defaults, stored values and
   rendering behaviour are preserved; the appearance lists hide while the mode is "None".
3. **Paper material** — exactly four options (Aged Parchment, Vellum, Weathered Parchment,
   Handmade Paper), each previewed with its **actual bundled WebP**. Selecting one updates
   the note immediately and persists through the existing material-only
   `noteApi.setPaper(material)`.

The palette reuses the existing control classes (`format-toolbar__select`, `__swatch`,
`__label`, `__field`, `__group`, `__initial-preview`) and helpers, so its controls look and
behave exactly like the ones that stayed in the bar.

---

## 6. Verification results

### Automated

| Command | Result |
| --- | --- |
| `npm test` | **366 passed, 0 failed** — exit 0 |
| `npm run typecheck` | exited **0** (`tsc --noEmit` ×2 projects, no diagnostics) |
| `npm run build` | exited **0** — main, preload and renderer built; the four material WebP emitted into `out/renderer/assets/` |
| `git diff --check` | exited **0** — no whitespace errors (only the repo's usual LF→CRLF line-ending notices) |
| `npm run verify` (run harness-by-harness) | **all green** (see below) |

`npm run verify` runs five harnesses against the **real built Electron app** over CDP. Run
individually (zombie Electron processes cleared between runs):

| Harness | Result |
| --- | --- |
| `desktop.mjs` | **44 passed, 0 failed** |
| `editor.mjs` | **142 passed, 0 failed** |
| `dashboard.mjs` | **21 passed, 0 failed** |
| `paper.mjs` | **146 passed, 0 failed** (was 144; +2 grip hit-test checks, §2.3) |
| `smoke.mjs` | **38 passed, 0 failed** |

**391 checks, 0 failures.**

The `paper.mjs` palette section specifically asserts: quill button label/glyph/ARIA/size;
basic controls present and palette controls absent while closed; **`edgeControls === 0` and
`detailControls === 0`**; open on press and `role="dialog"`; Escape closes; outside press
closes; second press closes; the four materials in order with the stored one selected; each
swatch previews the bundled sheet; immediate repaint; keyboard activation; material-only
persistence; no leakage between notes; layout at 180×140 (`scrollHeight > clientHeight`,
`overflow-y: auto`, tabbable ≥ 14); **all eight grips present and every sampled point of every
grip resolving to a grip and never to the palette** (e.g. the tightest, `se`: 25/25 samples
on-grip, 0 on-panel); and the **legacy** notes keep their `paperEdge`/
`paperDetails`/unknown fields on disk while `setPaper` writes only the material.

### Screenshots (captured from the real built app)

- Basic toolbar (frameless, §2.1): [PHASE7D5_toolbar.png](computer://c:\Users\Thricey Leow\ManuscrIt\PHASE7D5_toolbar.png)
- Open quill dropdown: [PHASE7D5_palette.png](computer://c:\Users\Thricey Leow\ManuscrIt\PHASE7D5_palette.png)

Both shots were re-captured after the §2.1 toolbar change. The toolbar shot shows only
Bold/Italic/Underline/Strikethrough, the two list buttons and the font list **sitting directly
on the parchment with no container frame**, with the quill button (`❧`), `+` and `×` in the
header, and content starting directly beneath. The palette shot shows the three labelled
sections and the four material previews rendered from the actual bundled images.

### Honest statement on manual checks

I did **not** click through the GUI by hand. Every behavioural claim above was produced by
driving the **real built Windows Electron app** (real `electron .` process, real `Progman`
attachment) over the DevTools protocol, and the two screenshots were captured from that same
real app via `Page.captureScreenshot`. Claims I could not substantiate this way are **not**
made.

---

## 7. Legacy JSON confirmation

`paper.mjs` Section 4 writes two notes into the notes folder *before* launch, in the exact
shape an earlier phase stored them — one with `paperEdge: "torn"` + all five `paperDetails`
switches + an unknown `futureFlag`, one with `paperEdge: "curled"` — then, after a material
change through the real UI, reads the files back. Confirmed on disk:

- `paperEdge` (`"torn"` / `"curled"`), all five `paperDetails` and the unknown field survive
  the material change unchanged.
- `schemaVersion` is still `1`; no migration ran.
- The legacy classes still reach the paper layer (`paper-edge--torn`, `paper-detail--*`,
  `paper-edge--curled`) but paint nothing: the surface remains a plain rectangle
  (`background-size: cover`, `no-repeat`, `mask-image: none`, `clip-path: none`,
  `box-shadow: none`, `border-radius: 0`).

---

## 8. Deviations and known limitations

- **Harness fix during verification.** The torn-legacy block originally changed the material
  with a bare `window.noteApi.setPaper('vellum')`. That call updates the main process but does
  **not** repaint the note window (the main process deliberately never echoes a note state
  back; the window repaints only from its own local choice). The block now drives the change
  through the palette — the real user path — matching the curled block, and the acceptance
  check reads `getState()` instead of the (necessarily stale) element class. This is a
  test-harness correction; application behaviour is unchanged.
- **`paperSurface.ts` retained.** Its stain helpers are now unreferenced but were intentionally
  left for the deferred 7D6 cleanup (per the brief, obsolete code is removed only when no
  longer referenced, and 7D6 is the designated cleanup phase).
- **No human GUI interaction** beyond the automated real-app runs and screenshots described in
  §5/§6.
- **Hit-testing is verified at the DOM level, not the OS level.** The new grip check uses
  `document.elementFromPoint`, which proves which element the pointer reaches *inside the
  page*. It does not prove that the OS window manager would deliver a click at the same
  coordinate (e.g. it cannot detect an overlapping transparent window owned by another process,
  nor exercise the native resize path end to end). This limitation is stated in the helper's
  docblock; the check is an honest DOM-level guarantee and is **not** reported as a full
  OS-level one.
- **Palette stacking order.** The palette keeps `z-index: 4`, above the grips' `z-index: 3`
  (a stacking order that an existing passing check pins). Reachability is therefore guaranteed
  geometrically — the 14px inset (§2.2) — rather than by z-order. The palette is anchored below
  the header button as required, and the toolbar remains visible whenever the palette is
  closed, which is what §6 of the brief specifies.

---

## 9. Next step

The implementation and all three review-round-2 corrections are complete and verified. Per the
brief this work stops here; **nothing was committed**. Awaiting review and approval before
Phase 7D6 cleanup.
