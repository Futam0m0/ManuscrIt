# Phase 6C4 — Paper Appearance Rendering

**Project:** Medieval Sticky Notes
**Phase:** 6C4 — renderer-side visual implementation of paper materials, edges and details
**Status at time of writing:** implementation complete, all verification run, **not committed**
**Predecessor:** Phase 6C3 (paper appearance persistence + IPC) — committed and approved

---

## 1. Summary of rendering changes

Phase 6C3 persisted a note's paper appearance (`paperMaterial`, `paperEdge`, `paperDetails`)
through the existing `NoteStyle`, but nothing drew it. Phase 6C4 makes the note *render* that
stored appearance, without adding a single user-facing control (those belong to Phase 6C5).

The changes are confined to the note renderer:

1. **A dedicated paper layer was introduced.** The visible paper used to be painted directly on
   the `.note` box (its `background`, `border`, `box-shadow`). A masked or irregular silhouette
   cannot be produced by a rectangular `border`/`box-shadow`, so the paint was moved onto a new
   absolutely-positioned, `pointer-events: none` child, `.note__paper`. `.note` is now a
   transparent layout box only.
2. **The paint is composed from CSS custom properties.** Each axis of the appearance writes a
   different custom property (`--paper-material`, `--paper-texture`, `--paper-fibres`,
   `--paper-ageing`, `--edge-mask`); the paper layer's `background-image` is a *static* list of
   `var(…, none)` layers. Any material × edge × detail combination therefore composes with no
   per-combination rules.
3. **All four materials, four edges and five details are implemented**, using CSS gradients and
   small reusable inline SVG tiles/masks — no new dependencies, no large rasters, no animation.
4. **Deterministic ageing** is derived from the note id in a new pure module (`paperSurface.ts`)
   and passed to the layer as `--stain-*` custom properties. No coordinates are persisted.
5. **Compatibility is preserved byte-for-byte by default.** A note with no paper fields renders
   the exact Phase 5 parchment recipe (same gradients, border, inner shadows, outer shadow and
   multiply vignette). `.note` no longer paints anything, so the geometry is unchanged.

No storage, IPC, preload, note-manager, dashboard, DevPanel or desktop-attachment code was
touched.

---

## 2. Files added and modified

### Added
| File | Purpose |
| --- | --- |
| `src/renderer/src/paperSurface.ts` | Pure, runtime-import-free module: deterministic note-id → stain-anchor derivation. |
| `src/renderer/src/paperSurface.test.mjs` | Unit tests for the stain derivation *and* the stylesheet contract (11 tests). |
| `scripts/verify-phase6c4.mjs` | Phase 6C4 verification harness (drives the real built app over CDP). |
| `scripts/phase6c4-results.txt` | Transcript written by the harness (generated; left untracked). |

### Modified
| File | Change |
| --- | --- |
| `src/renderer/src/styles/note.css` | Paint moved off `.note` onto `.note__paper`; added 4 material rules, 2 mask/edge rules, 5 detail rules, edge-shadow handling; default recipe kept verbatim. |
| `src/renderer/src/components/NoteWindow.tsx` | Adds the `.note__paper` element, reads the appearance from `NoteStyle` via `paperFromStyle()`, and passes `stainVars(noteId)` as inline style. |
| `package.json` | Registers `src/renderer/src/paperSurface.test.mjs` in the `npm test` file list. |
| `scripts/verify-phase6c3.mjs` | Reconciled: its two now-obsolete "no rendering in this phase" assertions were replaced with the rendering the phase actually produces (see §9). |

### Restored (generated artifacts dirtied by the §9 re-runs, then reverted with `git restore`)
`scripts/phase3-results.txt`, `scripts/phase4-results.txt`, `scripts/phase5-results.txt`,
`scripts/phase6b2-results.txt`, `scripts/phase6b3-results.txt`, `scripts/phase6c3-results.txt`,
and eight `scripts/screenshots/phase5-*.png` files.

### Not modified (scope discipline)
Storage/autosave architecture, IPC and preload APIs, `noteManager.ts`, desktop attachment,
dashboard, DevPanel, `src/shared/paper.ts` (the shared vocabulary), note window sizing/positioning.

---

## 3. Material implementation details

All four material IDs from `src/shared/paper.ts` are implemented as
`.note__paper.paper-material--<id>` rules that set the `--paper-material` custom property
(the bottom layer of the `background-image` list).

- **`aged-parchment` (default)** — re-uses the *exact* Phase 5 recipe, character-for-character:
  the top-left `rgba(255,250,230,0.85)` highlight, the bottom-right `rgba(150,110,60,0.28)`
  shade, and the `linear-gradient(135deg, #efe0b8 0%, #e6d3a3 45%, #dcc691 100%)` base. Nothing
  about the default was redesigned.
- **`vellum`** — a paler near-white base (`#fbf6ea → #f6efdd → #ede2c8`) with a soft diagonal
  sheen and a corner highlight, giving a lighter, more delicate, subtly translucent surface.
- **`weathered-parchment`** — a desaturated base (`#ddd1ad → #d3c49c → #c7b588`) plus three
  soft blotches anchored at the per-note `--stain-*` positions (see §7), so its ageing is
  irregular and note-specific rather than a repeating pattern.
- **`handmade-paper`** — a cooler, slightly uneven tint (`#ede5d0 → #e4dac1 → #dcd0b3`) with a
  baked-in 64×64 inline-SVG tile of fibre flecks, giving a fibrous handmade surface rather than
  digital noise.

Text contrast is preserved: all four bases stay light and the darkest overlay used anywhere is a
low-opacity (≤0.22) brown, so the existing ink colours remain readable.

---

## 4. Edge implementation details

The four edge IDs are implemented without changing their meaning or names. `paperClasses()`
still emits `paper-edge--<id>` for every value.

- **`straight` (default)** — the original rectangle. It adds **no** mask rule, so the default
  silhouette is exactly the Phase 5 rectangle.
- **`deckled`** — a naturally irregular, gently wavy silhouette, applied as a stretched SVG mask.
- **`torn`** — a rougher, more visibly uneven silhouette, also a stretched SVG mask.
- **`curled`** — the vocabulary value established in the Phase 6C1 report. Like `straight`, it
  adds **no silhouette rule** of its own; the curled *look* is the independent `curl` detail
  (§5), so the `curled` edge composes with the independent curl rather than replacing it.

**Technique and constraints honoured:**
- Deckled/torn use `mask-image` with an inline SVG drawn in a `viewBox="0 0 100 100"` and
  `preserveAspectRatio="none"`, stretched with `mask-size: 100% 100%`. This scales with the
  window; **no fixed-size `clip-path: path()` is used** (asserted by a test).
- Because masking the layer would also clip its own `box-shadow`, for deckled/torn the outer
  `box-shadow` is dropped (`box-shadow: none`) and replaced by a `filter: drop-shadow(…)` on the
  *unmasked* wrapper, which follows the masked silhouette — so the shadow stays coherent around
  an irregular edge.
- Both masks are drawn entirely inside the 0–100 box, so the silhouette is intended never to leave
  the BrowserWindow rectangle and never to leave a transparent halo over the desktop — the Phase
  6C1 requirement that decorative effects must not create an external halo. The harness verifies
  the paper layer's **element bounds** stay inside the window at the tested sizes; it does **not**
  independently pixel-sample shadow pixels, so "no halo" is a design property of the masks, not a
  pixel-level test in this phase (see §9 and §10).
- The `.note` layout container and all harness selectors (`.note__header`, `.note__body`,
  `.note__handle`, `.format-toolbar`) are unchanged. The Electron desktop attachment and window
  bounds are untouched.

---

## 5. Five detail implementations

Each of the five persisted switches is implemented as `.note__paper.paper-detail--<id>` and is
independently controllable (the classes come from `paperClasses()`, driven by `paperDetails`).

| Detail | Implementation | Independent? |
| --- | --- | --- |
| `texture` | A 96×96 tiled inline-SVG of faint speckles (`--paper-texture`), repeated at its intrinsic size. | Yes — its own `var()` layer. |
| `fibres` | A 72×72 tiled inline-SVG of sparse short strokes (`--paper-fibres`). | Yes — its own `var()` layer. |
| `ageing` | Three soft radial stains (`--paper-ageing`) anchored at the per-note `--stain-*` positions. | Yes — its own `var()` layer. |
| `depth` | Restores the baseline inner shadows **and adds** a top highlight (`inset 0 1px 0 rgba(255,252,240,0.55)`) and a bottom shade (`inset 0 -3px 8px rgba(96,64,28,0.3)`) on `::before`. | Yes — its own rule; keeps the baseline. |
| `curl` | A 30×30 lifted bottom-right corner on `::after` (diagonal highlight gradient + a small `drop-shadow`). | Yes — separate pseudo-element; not a silhouette. |

Because the `background-image` list is static and every detail contributes a transparent `none`
layer when off, **all five combine correctly with any material and any edge**, and multiple
details combine with each other. `curl` (a `::after` overlay) never replaces the selected edge —
it composes with `straight`, `deckled`, `torn` and `curled` alike, and is confined to the note's
own bottom-right corner so it cannot extend beyond the window.

---

## 6. Default and legacy compatibility behaviour

- **Legacy note (no paper fields):** `paperFromStyle(undefined)` returns `DEFAULT_PAPER`
  (`aged-parchment` / `straight` / all details off), and `paperClasses()` returns
  `paper-material--aged-parchment paper-edge--straight`. The rendered surface is the Phase 5
  recipe, so an old file renders exactly as before.
- **Visually indistinguishable default:** the default gradients, border colour, inner shadows,
  outer shadow and the `.note::after` multiply vignette are unchanged. The paint simply lives on
  `.note__paper` instead of `.note`; `inset: -1px` lines that layer up with `.note`'s former
  **border box**, and `.note` keeps a 1px transparent border so the content box — and therefore
  all text — is not nudged. Verified geometrically in the harness (the paper layer's element box
  lines up with the note's former border box, within the tolerance a fractional-DPI display needs:
  this machine runs at `devicePixelRatio` 1.5, where an authored `1px` is reported as
  `0.666667px`) and by asserting the exact recipe strings.
- **Unknown / invalid persisted values:** normalisation lives where it always did — in
  `src/shared/paper.ts` (`normalizePaper()` on write; `paperFromStyle()` defensively on read).
  Unknown values therefore render with the safe default. **Persisted values are not rewritten
  merely because they are unknown**, the schema version is unchanged, and no migration was
  introduced.
- **No second state / no persistence change:** the renderer holds **no** local paper state
  (`NoteWindow.tsx` reads `paperFromStyle(state.note.style)` every render). Autosave and storage
  are untouched.
- **Unrelated style settings preserved:** ink colour, font and illuminated initials are untouched
  (only the paper layer was added). Unknown future style properties are simply ignored by the
  paper code and left in the note JSON as before.

---

## 7. How deterministic ageing is implemented

The ageing stains (used by both the `ageing` detail and the `weathered-parchment` material) are
painted at three anchor positions. Those positions **must vary per note but never change for a
given note**, and **no coordinates may be persisted**. This is implemented in
`src/renderer/src/paperSurface.ts`:

1. The note id is hashed with **FNV-1a (32-bit)**.
2. The hash seeds **mulberry32**, a small deterministic PRNG.
3. `stainPositions(noteId)` draws three `{x, y}` pairs from the PRNG, each rounded into the
   **15–85%** band so an anchor is never pinned to an edge (where an irregular silhouette could
   slice it oddly). A non-string/empty id is treated as an empty id and never throws.
4. `stainVars(noteId)` returns `{ '--stain-1-x': 'NN%', '--stain-1-y': 'NN%', … }`, keyed exactly
   as the stylesheet reads them, so `NoteWindow.tsx` spreads them straight onto the paper layer's
   inline style.

Consequences: the same id always yields the same arrangement (reopening does not reshuffle it),
different ids generally differ, and nothing is written to the note file. The module imports
nothing at runtime (the only `import` is type-only and erased), so Node's test runner loads it
directly — the same pattern as `dashboardModel.ts`.

---

## 8. Performance considerations

- **Static CSS only.** No animation, transitions on painted layers, or JS-driven paint.
- **Small reusable SVG patterns**, encoded as short inline data URIs and tiled by the browser at
  their intrinsic size — the largest tile is 96×96. No large raster backgrounds.
- **No `backdrop-filter`**, no large blur radii, and **no live SVG `filter` effects**. The only
  filters are two small `drop-shadow`s used for the masked edges and the curl.
- **One `mix-blend-mode` per note** (the existing `.note::after` multiply vignette), as the Phase
  6C1 brief requires.
- **No cross-process texture-sharing assumption.** Each note window is its own renderer and
  decodes its own tiles; nothing relies on a shared decoded SVG or GPU texture.
- **No new dependencies.** The renderer CSS bundle (`out/renderer/assets/index-*.css`) is 40.24 kB
  after the build.
- The paper layer is a single element plus two pseudo-elements per note.

---

## 9. Test results

Every command below was **actually run**. For each harness the harness's **own** exit code is
reported separately from the PowerShell/Trae shell-wrapper's exit code. The wrapper can exit
non-zero because the Trae sandbox denies a just-finished wrapped Electron process writes to system
locations (`C:\WINDOWS\system32\...`, AMD DxCache, etc.) *after* the harness has completed; that is a
sandbox artefact, **not** a harness failure, and it is never counted as one here.

| Command / harness | Result | Harness's own exit code | Wrapper exit code |
| --- | --- | --- | --- |
| `npm test` | **325 passed, 0 failed** | 0 | 0 |
| `npm run typecheck` | passes (node + web) | 0 | 0 |
| `npm run build` | succeeds (✓ built, CSS 40.24 kB) | 0 | 0 |
| Phase 3 harness (`verify-phase3.mjs`) | **67 passed, 0 failed** | 0 | 0 |
| Phase 4 harness (`verify-phase4.mjs`) | **77 passed, 0 failed** | 0 | 0 |
| Phase 5 harness (`verify-phase5.mjs`) | **108 passed, 0 failed** | 0 | 0 |
| Phase 6B2 harness (`verify-phase6b2.mjs`) | **68 passed, 0 failed** | 0 | 0 |
| Phase 6B3 harness (`verify-phase6b3.mjs`) | **38 passed, 0 failed** | 0 | 0 |
| Phase 6C3 harness (`verify-phase6c3.mjs`) | **22 passed, 0 failed** | 0 | 0 |
| Phase 6C4 harness (`verify-phase6c4.mjs`) | **60 passed, 0 failed** | 0 | 0 |

`git diff --check` reports no whitespace errors (only the expected LF→CRLF notices), exit 0.

### New Phase 6C4 harness (`scripts/verify-phase6c4.mjs`, 60 checks)

Drives the real built application over the Chromium DevTools protocol (port 9339, isolated
`--user-data-dir`), with an `applyAppearance(noteId, paper)` helper that sets the appearance via
the real `noteApi.setPaper` IPC and then **reopens** the note (the renderer applies its appearance
from `NoteStyle` on open; `setPaper` deliberately does not push state). Coverage:

1. **Defaults / legacy** — a note with no paper fields renders the Phase 5 recipe, a transparent
   `.note`, a single paper layer, no mask and no curl overlay, with the paper box 1px outside the
   note border box. The paper layer's `::before` is now asserted to still compute to the original
   `1px solid` border with colour `rgba(122, 86, 45, 0.55)` (compared against the browser's
   whitespace-normalised computed `rgba(...)` form), and the inner/outer shadow recipe is asserted
   separately, as before.
2. **Materials** — all four material classes appear and paint four distinct surfaces; the default
   is genuinely aged parchment.
3. **Edges** — all four edges are represented; deckled/torn render a stretched mask; the `curled`
   edge and the `curl` detail do not conflict, and curl composes with torn.
4. **Details** — all five reach their class independently; multiple details combine; `depth` keeps
   the baseline shadow/vignette.
5. **Deterministic ageing** — the DOM's `--stain-*` values equal `stainVars(noteId)`; no stain
   coordinates are written to the note file; reopening keeps the same arrangement; a second note
   derives a different one.
6. **Interaction safety** — the paper layer is `pointer-events: none`; an `elementFromPoint` scan
   never resolves to the paper; the 8 grips keep count/z-index/offsets; the toolbar is still in
   the note body and its buttons are clickable through the paper; text can be typed; the header
   still receives the drag pointer; the note stays attached and interactive.
7. **Dimensions (element bounds)** — at the minimum (180×140) and maximum (900×700) sizes the
   paper layer's *element bounding rectangle* stays inside the tested window/stage bounds, and the
   torn mask still covers the whole box (`100% 100%`). These checks measure the elements' boxes,
   **not** painted pixels: CSS shadow/effect pixels are **not** independently pixel-sampled in this
   phase, so they do not claim that every painted effect or shadow pixel stays inside the window
   (see §10).

### New unit tests (`src/renderer/src/paperSurface.test.mjs`, 11 tests)

Covers the stain derivation (determinism for one id, anchor count, differentiation across 40 ids,
the 15–85% band, empty/non-string ids, and `stainVars` shape/freshness) and the **stylesheet
contract** (a rule exists for every material, edge — except `straight`/`curled`, which add no
silhouette — and detail; the default aged-parchment recipe and `.note::after` multiply vignette
are unchanged; a legacy note renders the default classes; deckled/torn are stretched masks with
no `clip-path: path()`).

### Phase 6C3 harness reconciliation (reported, not hidden)

Phase 6C3's harness asserted that **no** paper class was rendered ("no rendering in this phase").
Phase 6C4 renders those classes, so that assertion is now legitimately obsolete and was replaced:

- **Test 2** gained a check that a brand-new note renders `paper-material--aged-parchment
  paper-edge--straight`.
- **Test 5** now closes and reopens the note (via a new `App.reopenNote` helper) and asserts the
  DOM carries exactly the stored appearance
  (`paper-material--weathered-parchment paper-edge--torn paper-detail--ageing paper-detail--depth`).
  Reopening is the correct path: `setPaper` persists but never pushes state to an already-open
  window, so this is how a note actually renders a stored appearance — and it is robust to future
  live-preview changes.

### Harness connection lifecycle (both new harnesses)

Both harnesses drive note windows over CDP, and both scan repeatedly for open note windows
(`reopenNote()` polls in a loop, and each appearance change re-lists the windows). The original
`noteWindows()` opened a **new** `WebSocket` for every note page on every scan and kept each one in
an auxiliary `this.extra` array, so a polling scan accumulated connections for windows it had
already discovered.

The connection management was changed in `scripts/verify-phase6c4.mjs` **and**
`scripts/verify-phase6c3.mjs` to:

- cache connections in a `Map` keyed by the **stable CDP target id**;
- **reuse** the existing connection for a target that is still present (no new socket per scan);
- **close and delete** the cached connection for a target that has disappeared (so the cache holds
  exactly the live note windows, with no stale entries left behind);
- have `stop()` close **every** remaining cached connection and clear the map;
- remain **idempotent** (`stop()` is a no-op after the first call), so a failed launch or a failed
  `waitForPanel()` still tears down the Electron child *and* every connection established so far.

Note discovery, the polling loop, the test semantics and the existing cleanup safety nets are
unchanged; only *how* connections are held and released changed.

### Cleanup

Both new harnesses delete **only** the note ids they created, each id attempted independently,
inside a `finally` block that also tolerates an unavailable app/panel and removes the temporary
user-data directory. The transcripts record the count **attempted** and the count the main process
**confirmed** deleted (both runs: "confirmed deleted: 2 of 2"). No notes were left in the user's
real `Notes` folder.

---

## 10. Known limitations and remaining work

- **No user-facing controls.** As required, Phase 6C4 adds *no* toolbar controls; the appearance
  can only be set through the existing `noteApi.setPaper` IPC. The note-toolbar appearance
  controls are Phase 6C5.
- **`setPaper` does not live-update an open note.** This is pre-existing 6C3 behaviour (the note
  applies its appearance when opened). Phase 6C4 does not change it, and deliberately introduces
  no second appearance state. If Phase 6C5 wants an immediate preview while a control is used,
  that will be designed in Phase 6C5.
- **Dashboard previews are still deferred** (Phase 6C1 decision D7).
- **The curl corner is a fixed 30×30 detail**, not proportional to the note size. It stays inside
  the note at every supported size but does not grow with very large notes; this keeps the effect
  cheap and predictable.
- **Stain anchors are rounded to whole percentages**, so a vanishingly small set of ids could
  share an arrangement; the tests assert that the vast majority differ.
- A visual (pixel-diff) regression against a captured Phase 5 frame is not part of this phase; the
  default is instead protected by exact recipe-string assertions plus the geometric 1px-outset
  check.
- **Shadow-pixel bounds are not independently pixel-tested.** The harness's dimension checks assert
  that the paper layer's *element* bounding rectangle stays inside the window/stage at the tested
  sizes; they do not rasterise the window and sample the `box-shadow`/`drop-shadow` pixels. That the
  decorative effects create no external halo is therefore a property of how the masks and shadows
  are constructed (all inside the 0–100 box), not something proven by pixel sampling here.

---

## 11. Confirmation that Phase 6C5 was not started

**Phase 6C5 was not started.** No toolbar or other user-facing appearance controls were added; no
appearance-settings UI exists; no files outside the Phase 6C4 rendering scope were changed. Phase
6C4 stops here, uncommitted, for review.
