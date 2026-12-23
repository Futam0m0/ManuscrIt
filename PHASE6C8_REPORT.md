# Phase 6C8 — Deckled and Torn Edge Refinement

## Summary

Phase 6C6's audit (issue **M1**) found that the Deckled and Torn paper edges "become almost
indistinguishable" at the minimum note size of 180 × 140 CSS pixels, while being "clearly
different at 760 × 600". The two edges did not actually share a shape — they shared a *shape
language*. Both were smooth single-cubic (`C`) chains with roughly one wiggle per ~10 viewBox
units, differing only in amplitude. Once the 0–100 mask box is stretched down to a 180 × 140
note, a ~10-unit wiggle is only a few device pixels wide, so both outlines average out to the
same gentle ripple and the amplitude difference is no longer legible.

Phase 6C8 fixes this by making the difference **structural** rather than one of degree:

* **Deckled** is now a *fine* edge — a dense chain of small, shallow, softly-rounded scallops
  (quadratic `Q` segments, ~4.5 units apart), the fibrous silhouette of handmade paper.
* **Torn** is now a *coarse* edge — far fewer segments (~12 units apart) joined by straight,
  angular lines, each displaced by a deep, irregular notch or protrusion, with the occasional
  extra-deep tear.

The two now differ in **shape language** (rounded vs angular), **frequency** (~88 vs 32
vertices) and **amplitude** (≈2.3 vs ≈5.5 units of top-edge deviation), so the distinction
survives down-scaling to the 180 × 140 minimum.

Only the two `--edge-mask` data-URI values in `src/renderer/src/styles/note.css` changed, plus
three new focused unit tests in `src/renderer/src/paperSurface.test.mjs`. No vocabulary,
schema, IPC, persistence, autosave, dependency or layout change was made.

---

## 1. Root cause of the small-size similarity

Before this phase both masks were single smooth cubic chains:

| Edge (before) | Construction | Wiggles per edge | Amplitude |
| --- | --- | --- | --- |
| Deckled | `C` chain, ~10 control units apart | ~4–5 | ~1.1 units |
| Torn | `C` chain, ~7 control units apart | ~6–7 | ~1.9 units |

The mask is drawn in a `viewBox="0 0 100 100"` with `preserveAspectRatio="none"` and
`mask-size: 100% 100%` ([note.css](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L171-L179)),
so every viewBox unit maps to ~1.57 px horizontally and ~1.17 px vertically on a 180 × 140
note. A 10-unit wiggle therefore spans only ~12–16 px, and a 1–2 unit amplitude only ~1–2 px.
At that scale a rounded cubic ripple and a slightly larger rounded cubic ripple are visually
the same gentle waviness. Because both edges were *smooth and low-frequency*, the only thing
that ever separated them was amplitude — and amplitude is the first thing that disappears when
you shrink the box. Hence: distinguishable at 760 × 600, near-identical at 180 × 140.

The fix is to give the two edges *different kinds of outline*, not just different sizes of the
same outline, so that at least one separable property (frequency, angularity, depth ratio)
remains visible no matter how small the note is rendered.

---

## 2. Exact CSS / SVG changes

### 2.1 Files touched

* `src/renderer/src/styles/note.css` — the two `--edge-mask` values only (plus an explanatory
  comment). The mask *rule* (`mask-image` / `mask-size: 100% 100%`), the `drop-shadow` rule,
  the straight edge, every material and the default aged-parchment recipe are untouched.
* `src/renderer/src/paperSurface.test.mjs` — three new tests and two small decode helpers; the
  pre-existing mask-scaling test is preserved verbatim.

### 2.2 Deckled — fine, rounded, frequent

The outline is a closed **quadratic** (`Q`) chain through ~88 scallop vertices (~4.5 units
apart). Each scallop is shallow (deviation ≈ ±0.6–1.4 viewBox units), so the silhouette reads
as softly uneven, fibrous handmade paper rather than a saw edge. There are no straight-line
segments and no large missing chunks.

```
.note__paper.paper-edge--deckled {
  --edge-mask: url("data:image/svg+xml,<svg … viewBox='0 0 100 100' preserveAspectRatio='none'><path fill='%23fff' d='M1.15 2.75 Q1.7 1.7 3.95 1.19 Q6.2 0.68 8.45 1.62 … Q0.6 3.8 1.15 2.75 Z'/></svg>");
}
```

Measured from the rule (top-edge band, x∈[12,88]):

| Metric | Value |
| --- | --- |
| Commands | `Q` only (no `L`) |
| Vertices / coordinate pairs | ~88 scallops → 177 pairs |
| Top-edge samples | 34 |
| Top-edge deviation spread | **2.32 units** |
| Path bounds | x ∈ [0.60, 99.45], y ∈ [0.56, 99.42] |

### 2.3 Torn — coarse, angular, deep

The outline is a closed chain of **straight** (`L`) segments through 32 vertices (~12 units
apart). Deviations are large and uneven (≈ ±1.5–2.9 units, with occasional deeper notches),
producing a ragged, physically torn silhouette. There are no quadratic/cubic segments.

```
.note__paper.paper-edge--torn {
  --edge-mask: url("data:image/svg+xml,<svg … viewBox='0 0 100 100' preserveAspectRatio='none'><path fill='%23fff' d='M3.4 3.4 L12.4 5.4 L21.4 0.64 … L5.61 7.6 Z'/></svg>");
}
```

| Metric | Value |
| --- | --- |
| Commands | `L` only (no `Q`) |
| Vertices / coordinate pairs | 32 |
| Top-edge samples | 6 |
| Top-edge deviation spread | **5.53 units** |
| Path bounds | x ∈ [0.87, 98.75], y ∈ [0.64, 99.13] |

### 2.4 Why this is structural, not cosmetic

* **Shape language** — deckled has only `Q`; torn has only `L`. The test asserts exactly this,
  so the two can never silently collapse back to the same shape family.
* **Frequency** — deckled carries ~5–6× more top-edge samples than torn (34 vs 6), so at
  180 × 140 deckled still reads as *many* small bumps while torn reads as *few* big ones.
* **Amplitude ratio** — torn's top-edge spread (5.53) is ~2.4× deckled's (2.32), and the test
  requires torn > 1.5 × deckled, so the depth difference is enforced by a ratio, not a raw
  number, and remains true after uniform down-scaling.
* **Containment** — every vertex stays inside the 0–100 box (verified), so the mask only ever
  *subtracts* pixels. The paper never exceeds its own element bounds, so there is no external
  halo over the desktop and no clipping.

---

## 3. Screenshots (real built Electron, CDP, deviceScaleFactor 2)

Captured from the actual built application (`npx electron .` over the DevTools protocol),
creating a note via the real `libraryApi`/`devApi`, setting the edge through the real
`noteApi.setPaper(...)` IPC boundary, closing and reopening the note so the renderer rebuilds
the paper classes (the same visibility pattern `verify-phase6c4.mjs` uses), then applying
`Emulation.setDeviceMetricsOverride` at each size on a neutral `#c9d0d8` backdrop. Straight is
included only for reference. Folder: `scripts/screenshots/phase6c8/`.

### Minimum — 180 × 140 CSS px

![180x140 — Straight / Deckled / Torn](scripts/screenshots/phase6c8/compare-min-180x140.png)

At the minimum size Deckled is visibly a fine, many-bump scalloped edge on all four sides,
while Torn shows a small number of much deeper, angular notches. The distinction that was lost
in 6C6 is now legible at this size.

Individual captures:
[straight-min-180x140.png](scripts/screenshots/phase6c8/straight-min-180x140.png) ·
[deckled-min-180x140.png](scripts/screenshots/phase6c8/deckled-min-180x140.png) ·
[torn-min-180x140.png](scripts/screenshots/phase6c8/torn-min-180x140.png)

### Normal — 360 × 320 CSS px

![360x320 — Straight / Deckled / Torn](scripts/screenshots/phase6c8/compare-normal-360x320.png)

Deckled shows an even, shallow ripple; Torn shows pronounced, irregular tears (a large notch on
the left edge and chunkier corners). The toolbars, resize grips and the illuminated initial all
render normally.

Individual captures:
[straight-normal-360x320.png](scripts/screenshots/phase6c8/straight-normal-360x320.png) ·
[deckled-normal-360x320.png](scripts/screenshots/phase6c8/deckled-normal-360x320.png) ·
[torn-normal-360x320.png](scripts/screenshots/phase6c8/torn-normal-360x320.png)

### Large — 760 × 600 CSS px

![760x600 — Straight / Deckled / Torn](scripts/screenshots/phase6c8/compare-large-760x600.png)

At the large size the two edges are unmistakable: Deckled is a dense, soft, fibrous scallop
border; Torn is a ragged, angular, deeply-notched outline. Scaling up does not distort either
mask (both are stretched with `preserveAspectRatio="none"`).

Individual captures:
[straight-large-760x600.png](scripts/screenshots/phase6c8/straight-large-760x600.png) ·
[deckled-large-760x600.png](scripts/screenshots/phase6c8/deckled-large-760x600.png) ·
[torn-large-760x600.png](scripts/screenshots/phase6c8/torn-large-760x600.png)

### Containment evidence

`scripts/screenshots/phase6c8/bounds.json` records the `.note__paper`
`getBoundingClientRect()` and the viewport for every size × edge combination. In every case the
paper rect lies strictly inside the viewport, e.g. at the minimum size:

```
viewport 180 × 140
paper    x [11.67, 168.33], y [11.67, 128.33]   (width 156.67, height 116.67)
```

and the class list confirms the correct edge applied (e.g.
`note__paper paper-material--aged-parchment paper-edge--torn`). Because the mask only
subtracts, the painted paper can never exceed this rect.

---

## 4. Tests

Added to `src/renderer/src/paperSurface.test.mjs` (the pre-existing mask test is preserved
unchanged):

1. **`deckled and torn use two genuinely different mask definitions`** — decodes the actual
   `d` attribute of each `--edge-mask` (not just the variable name), asserts the two paths are
   not equal, that deckled uses `Q` and no `L`, that torn uses `L` and no `Q`, and that both
   close with `Z`.
2. **`deckled is a fine, frequent edge while torn is coarse and deep`** — samples each outline's
   top edge, asserts deckled has ≥10 samples and more than 1.5× torn's sample count (frequency),
   and that torn's vertical spread is more than 1.5× deckled's (depth).
3. **`both irregular masks stay inside the 0-100 box (no halo, no clipping)`** — every decoded
   vertex of both masks must lie within 0–100.

Two local helpers, `edgeMaskPath(edgeId)` and `pathPoints(d)`, decode the data-URI back to SVG
and extract the real coordinates, so the assertions are tied to the actual outlines rather than
to CSS variable names. Both decode `preserveAspectRatio="none"` and the `0 0 100 100` viewBox,
keeping the "remains scalable" check real.

### Test and harness results (actual exit codes)

| Command | Result | Exit code |
| --- | --- | --- |
| `npm test` | **357 pass / 0 fail** (was 354; +3 new tests) | 0 |
| `npm run typecheck` | node + web projects clean | 0 |
| `npm run build` | `out/renderer` rebuilt, "✓ built" | 0 |
| `node scripts/verify-phase6c4.mjs` | **60 passed, 0 failed** | 0 |
| `node scripts/verify-phase6c5.mjs` | **93 passed, 0 failed** | 0 |
| `node scripts/verify-phase6c3.mjs` | **22 passed, 0 failed** | 0 |
| `node scripts/verify-phase6b3.mjs` | **38 passed, 0 failed** | 0 |
| `node scripts/verify-phase6b2.mjs` | **68 passed, 0 failed** | 0 |
| `node scripts/verify-phase5.mjs` | **108 passed, 0 failed** | 0 |
| `node scripts/verify-phase4.mjs` | **77 passed, 0 failed** | 0 |
| `node scripts/verify-phase3.mjs` | **67 passed, 0 failed** | 0 |
| `git diff --check` | only LF→CRLF notices (`core.autocrlf=true`) | 0 |

The Phase 6C4 harness reads `--edge-mask`, `mask-size` and `mask-image` but never pins the old
path data, so it stays green against the new masks (`60 passed, 0 failed` above confirms this).

**Exit-code note:** the Trae shell wrapper can report a non-zero *wrapper* exit after a harness
that exited 0 (observed when a pipe was closed early); each harness's **own** exit code is the
one reported above — all 0.

Historical artifacts rewritten by the unmodified harnesses were restored afterwards with
`git checkout --` (`scripts/phase{3,4,5,6b2,6b3,6c3,6c4,6c5}-results.txt` and
`scripts/screenshots/phase5-*.png`), so the working tree contains only this phase's intended
changes.

---

## 5. No persistence / schema / IPC / autosave / vocabulary change

Phase 6C8 touched **rendering only**. Confirmed unchanged:

* **Edge IDs** — `straight`, `deckled`, `torn` unchanged; `PAPER_EDGES` still includes the
  legacy `curled` value, which still round-trips for stored legacy notes.
* **`PAPER_EDGE_OPTIONS` / `paperEdgeSelection`** and the rest of the paper vocabulary — not
  modified.
* **Paper schema / schema version** — not modified.
* **IPC, preload, persistence, storage, autosave** — not modified.
* **Dependencies** — none added.
* **Straight edge and the aged-parchment default** — unchanged (the default-recipe unit test
  still passes).

`git status` shows only `src/renderer/src/styles/note.css` and
`src/renderer/src/paperSurface.test.mjs` modified, plus the new untracked
`scripts/screenshots/phase6c8/` folder.

---

## 6. Limitations / unverified claims

* **Pixel-level containment is not machine-verified.** The masks are proven, by test, to keep
  every vertex inside the 0–100 box, and `bounds.json` records that the `.note__paper` element
  rect stays inside the viewport, so the *mask* can never paint outside the element. The
  `filter: drop-shadow(...)` applied to the wrapper paints *outside* the element rect (by
  design, unchanged from Phase 6C4), and those shadow pixels are not sampled in this phase; the
  `.stage` 12 px padding continues to hold them, and the screenshots show no shadow bleeding
  into the desktop. No CSS code path was changed, so there is no regression relative to the
  Phase 6C4 behaviour.
* **Automated visual comparison is not performed.** The distinction between Deckled and Torn is
  asserted *structurally* (shape language, frequency ratio, depth ratio) and *visually* via the
  screenshots above; the tests deliberately do not attempt to compare rendered pixels, which
  would be brittle. The screenshots at all three sizes are the primary visual evidence.
* **The masks were generated deterministically** (seeded PRNG) for reproducibility, but the
  generator itself is a throwaway script and is not part of the repository; the committed
  artefact is the literal path data in `note.css`, which the tests decode and validate.
* **Note-size screenshots use CDP device-metrics override**, not the real native window resize
  (so window-cover/desktop-icon behaviour is exercised by the existing harnesses, not by these
  images). No layout, IPC or attachment code was changed, so that behaviour is unaffected;
  Phase 6C4 (60/0) and 6C5 (93/0) re-verify the layout, toolbar and resize-grip contracts.

---

## 7. Stop condition

Implementation and verification are complete. **Not committed.** Phase 6C9 not started.
Awaiting review.
