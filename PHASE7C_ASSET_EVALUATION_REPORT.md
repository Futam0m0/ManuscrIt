# Phase 7C — Paper Texture Asset Evaluation

**Status:** asset-evaluation only. **No** application source code, CSS, tests, package files,
dependencies or note data were modified. **No** candidate was integrated into the app.
**No** original candidate file was converted, resized, compressed, renamed or deleted. Nothing
was committed.

**Scope.** Assess the four candidate paper textures in `assets/paper/` against the agreed
Phase 7B design (the **entire rectangular note window is the parchment**; four materials, each
**one seamless repeating texture** filling the window edge-to-edge; **no** edges, masks, borders,
shadows, vignettes, curled corners or ornaments) and against the sourcing spec in
[PHASE7B_PAPER_SIMPLIFICATION_REPORT.md](file:///c:/Users/Thricey%20Leow/ManuscrIt/PHASE7B_PAPER_SIMPLIFICATION_REPORT.md) §5.2.

**How the images were inspected (and what was actually verified).**

- **Metadata** was read with GDI+ (`System.Drawing.Image`): real pixel dimensions, decoded pixel
  format, alpha presence, DPI, PNG container and exact byte size.
- **Pixel statistics** were computed from the **original files** (no re-encoding) by sampling the
  decoded bitmaps: per-image mean/σ/min/max luminance, mean RGB, opposite-edge difference
  (`SeamLR` = mean |left column − right column|, `SeamTB` = mean |top row − bottom row|), a local
  neighbour-difference reference (`NeighRef` = mean |centre column − next column|), an edge-frame
  mean (border/lighting-rim test), 12-band horizontal and vertical luminance profiles (gradient
  test) and a per-column/per-row rim test.
- **Visual** checks were done by **viewing** the decoded images: (a) one downscaled whole-image
  view per candidate, (b) a **3×3 tiled preview** per candidate, and (c) a **native-resolution
  (1:1) wrap-junction montage** per candidate (the real right→left and bottom→top join, no
  resampling).
- **Caveat I corrected mid-way:** my first 3×3 previews resized each tile individually with
  high-quality bicubic, which introduced spurious **bright grid lines at every tile edge for all
  four images**. I re-tiled at **native resolution** (texture-brush tiling, single final
  downscale) and added the 1:1 junction montage. The "grid" disappeared for three candidates and
  **persisted only for aged-parchment** — so only that one carries a real seam. If I had stopped
  at the first preview I would have reported four false seams; the corrected method is the basis
  of the seam verdicts below.
- **Temporary artifacts** were written to `%TEMP%\msn-paper\` (`metrics.txt`, `rim.txt`,
  `profiles.txt`, `*-single.png`, `*-tile3x3.png`, `*-tilebrush.png`, `*-seam.png`). Originals were
  opened read-only and were not altered.

**Legend:** **[VERIFIED]** measured/decode-confirmed · **[OBSERVED]** seen in a viewed image ·
**[UNKNOWN]** not supplied and not inferable.

---

## 1. Candidates and technical properties  [VERIFIED]

Exactly four candidate files exist and there are **no** sidecar, licence, readme or metadata files
anywhere under `assets/` ([LS of assets](file:///c:/Users/Thricey%20Leow/ManuscrIt/assets)).

| Candidate file | Format | Dimensions (px) | Aspect | Bytes | MiB | Colour model | Alpha | Opaque? | Intrinsic DPI |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `aged-parchment.png` | PNG | 2048 × 1201 | 1.705 : 1 (wide) | 5,668,206 | 5.41 | 24-bpp RGB | none | **Yes** | 96 × 96 |
| `handmade-paper.png` | PNG | 2048 × 2048 | 1 : 1 (square) | 6,785,799 | 6.47 | 24-bpp RGB | none | **Yes** | 96 × 96 |
| `vellum.png` | PNG | 2048 × 1201 | 1.705 : 1 (wide) | 1,997,926 | 1.91 | 24-bpp RGB | none | **Yes** | 600 × 600 |
| `weathered-parchment.png` | PNG | 2048 × 2048 | 1 : 1 (square) | 6,722,012 | 6.41 | 24-bpp RGB | none | **Yes** | 11.13 × 11.15 |

Notes on the technical properties:

- **Opaque.** All four decode as `Format24bppRgb` — **no alpha channel**, so they cannot contain
  transparency. This is what the agreed design needs (a transparent strip must never be able to
  appear).
- **Not the spec's target shape/format.** The 7B §5.2 spec asks for **square, ~1024 × 1024 WebP,
  ≤ ~150–300 KB each (set < ~1 MB)**. Every candidate is a **2048 px PNG**, two of them are
  **non-square (2048 × 1201)** and the set totals **~20 MiB** (≈ 20× the whole-set budget). This
  is a *packaging* gap, not a quality gap, and is deferred (see §7).
- **Provenance hints.** The inconsistent intrinsic DPI (96, 96, 600, 11.13) suggests four files
  from different sources/export pipelines. This is a *clue*, not licence evidence.

---

## 2. Visual assessment by material category  [OBSERVED]

Luminance values below are the simple weighted luma (0–255) used consistently in the tables;
relative luminance (WCAG) and contrast ratios are in §4.

### 2.1 Aged parchment — `aged-parchment.png`

- **Look:** a warm **gold/tan** surface (mean RGB 215, 187, 130) with a **fine crinkled /
  dimpled relief** — it reads more like creased leather or a gold-foil/leather panel than flat
  parchment. No writing, no sheet edge, no fold, no border.
- **Evenness:** local contrast is the **highest of the four** (σ = 30.2, range min 75.9 → max 249.9).
  Band profile is flat (no broad lighting gradient), so the spread comes from **high-frequency
  relief shading** rather than a directional light. Baked relief this strong is exactly what the
  spec's "flat and evenly lit, low local contrast" clause warns against.
- **Unwanted features:** no vignette/rim (edge frame ≈ overall mean, Δ 0.0), no shadow or
  border. Faint darker vertical banding is present (see §3).
- **Fit for "aged parchment":** colour is plausible (aged/golden) but the surface character is
  crinkled rather than fibrous; the material identity is acceptable but not ideal.

### 2.2 Vellum — `vellum.png`

- **Look:** a **near-white, faintly cool/neutral** surface (mean RGB 244, 243, 242) with only a
  **very fine grain**; essentially a clean bright sheet.
- **Evenness:** the **flattest** candidate (σ = 3.3, range 215.1 → 254.9). No gradients, no rim.
- **Unwanted features:** none visible — no shadow, fold, stain, writing, edge or border.
- **Fit for "vellum":** technically excellent and the brightest, **but the material identity is
  weak** — it reads as plain white/printer paper, not distinctive vellum (which is typically warm
  ivory and slightly translucent). This is a *design-perception* judgement, not a defect.

### 2.3 Weathered parchment — `weathered-parchment.png`

- **Look:** a **fairly uniform mid-brown / kraft** surface (mean RGB 165, 135, 104) with a very
  fine speckle. It reads closer to **brown kraft/cardboard** than to weathered parchment.
- **Evenness:** flat (σ = 5.7, range 84.3 → 186.6); no gradients, no rim, no fold or sheet edge.
- **Unwanted features:** none of shadows/folds/stains/writing/edges. However there is **no actual
  weathering** — no blotches, mottling or tonal variation — despite the name.
- **Fit for "weathered parchment":** colour direction is right (brown) but it is **the darkest
  candidate (mean luma 139)** and therefore carries the **readability risk** in §4.

### 2.4 Handmade paper — `handmade-paper.png`

- **Look:** a **warm cream / off-white** surface (mean RGB 215, 207, 198) with **clearly visible
  plant fibres, flecks and a few dark specks/inclusions** — convincing handmade/rice-paper
  character. No writing, edge, fold, border or shadow.
- **Evenness:** moderate texture from the fibres (σ = 12.8) but no gradients, no rim. The dark
  specks (min 18.2) are genuine handmade character, not defects.
- **Fit for "handmade paper":** **strong** — the most convincingly material-specific of the four.

---

## 3. Seam and repetition observations  [VERIFIED + OBSERVED]

| Candidate | Mean luma | σ (local contrast) | Mean RGB | `SeamLR` | `SeamTB` | `NeighRef` (local) | Seam verdict |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `aged-parchment` | 188.6 | **30.2** | 215,187,130 | **24.22** | **32.31** | 17.93 | **Visible repeat — not seamless** |
| `handmade-paper` | 207.9 | 12.8 | 215,207,198 | 5.70 | 3.51 | 6.06 | Effectively seamless |
| `vellum` | 243.5 | 3.3 | 244,243,242 | 1.97 | 2.46 | 1.67 | Essentially seamless |
| `weathered-parchment` | 139.2 | 5.7 | 165,135,104 | 4.52 | 4.47 | 4.32 | Effectively seamless |

*(`SeamLR`/`SeamTB` are mean opposite-edge differences; `NeighRef` is the typical adjacent-column
difference — a seam is only "visible" when it is clearly larger than the texture's own local
variation.)*

- **aged-parchment — the one real problem.** Its edge-to-edge difference (24.2 horizontal, 32.3
  vertical) is **4–6× larger than every other candidate** and **~1.4–1.8× its own local
  variation**, so the join is not hidden by the grain. In the **native-resolution** tiled preview
  a **faint repeating vertical and horizontal band** was visible at the tile boundaries (persisting
  after I eliminated the resampling artifact described in the header). Verdict: **tiling this
  texture as-is would show a repeating grid.** Repetition would be **distracting**, and at the
  maximum note size (900 px) it appears ~4 times across. Cause is baked-in large-scale tonal
  structure near the edges, which cannot be fixed without editing the image (out of scope here).
- **handmade-paper / vellum / weathered-parchment — seamless.** Their seam differences are equal
  to or *below* the texture's own local variation (`SeamLR` 5.70/1.97/4.52 vs `NeighRef`
  6.06/1.67/4.32), and no join was visible in the 1:1 junction montage. Vellum's faint edge band is
  at ~2/255 and imperceptible.
- **Repetition beyond the seam.** Independently of seams: at the intended display size a 900-px
  note shows ~1.8 tiles across, so **the whole tile repeats within a large note**. For the three
  subtle textures this is unremarkable; for handmade-paper the relatively **coarse** fibres/flakes
  mean a distinctive feature (e.g. a large flake cluster) could recur and be noticeable. Because
  each note is a separate window, repetition is **never seen across notes** — only within one large
  note.

---

## 4. Readability and colour observations  [VERIFIED]

Contrast was computed (WCAG 2.x) between each texture's **mean colour** and the app's **default ink
`#3b2a17`** (from [note.css](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L20)).
The ink is user-selectable, so these are the *default* figures.

| Candidate | Mean colour | Relative luminance | Contrast vs `#3b2a17` | WCAG (normal text) |
| --- | --- | --- | --- | --- |
| `vellum` | 244,243,242 | 0.90 | **12.4 : 1** | AAA |
| `handmade-paper` | 215,207,198 | 0.63 | **8.9 : 1** | AAA |
| `aged-parchment` | 215,187,130 | 0.52 | **7.4 : 1** | AAA (≥7) |
| `weathered-parchment` | 165,135,104 | 0.26 | **4.1 : 1** | **Fails AA for normal text (< 4.5)** |

- **Three of four are comfortably readable.** vellum, handmade-paper and aged-parchment all keep
  the default dark-brown ink well above the AA 4.5 threshold.
- **Weathered parchment is a readability risk.** At 4.1 : 1 the default ink is below AA for body
  text, and its **darkest region (min luma 84.3)** is darker still, so contrast drops further
  locally. Options (owner's call, §7): use a **darker default ink** for this material, lighten the
  texture, or re-source a paler "weathered" tile.
- **Light-valued spec.** 7B §5.2 asked for light-valued tiles. By relative luminance only **vellum
  (0.90)** meets "L ≳ 0.75"; handmade (0.63) and aged (0.52) are mid-valued; weathered (0.26) is
  dark. Where the spec's "light" intent is really *"dark ink readable"*, the operative test is the
  contrast table above.
- **Distinctness (asked in §5.2).** The four are clearly different at a glance: vellum = bright
  white; handmade = warm cream with prominent fibres; aged = saturated gold; weathered = plain
  brown. Distinctness **passes**, though "aged" and "weathered" are both in the brown/tan family
  and are distinguished mainly by **luminance** (188 vs 139), not hue.

---

## 5. Licensing and attribution  [UNKNOWN — must be supplied]

**No licence, source URL, author or attribution information exists for any candidate.** I searched
the repository (including all Markdown) for `assets/paper`, `CC0`, `Creative Commons`,
`unsplash`, `pexels`, `pixabay`, `licen[cs]e` and `attribution`; the only hits are the **7B spec's
own requirements text** and unrelated code. There are **no** sidecar files, no `LICENSE`/
`CREDITS` entry for these images, and no embedded metadata beyond the PNG container/dimensions.

| Candidate | Source URL | Author / publisher | Licence | Attribution required? | Verification status |
| --- | --- | --- | --- | --- | --- |
| `aged-parchment.png` | **Not supplied** | **Not supplied** | **Unknown** | **Unknown** | **UNVERIFIED** |
| `handmade-paper.png` | **Not supplied** | **Not supplied** | **Unknown** | **Unknown** | **UNVERIFIED** |
| `vellum.png` | **Not supplied** | **Not supplied** | **Unknown** | **Unknown** | **UNVERIFIED** |
| `weathered-parchment.png` | **Not supplied** | **Not supplied** | **Unknown** | **Unknown** | **UNVERIFIED** |

**I have not assumed CC0 or any other licence.** Being freely downloadable does **not** make an
asset CC0, and I will not invent terms. **All four assets are blocked for shipping until the owner
supplies, for each file, the source URL and licence (and any required attribution).** If a
candidate is later confirmed CC0/public-domain, no attribution is needed; if it is CC-BY or
similar, the attribution text must be recorded and shipped.

Note: 7B §5.4 requires the textures to ship under the project's **MIT-compatible** terms — that
requirement cannot be confirmed for any candidate from the repository alone.

---

## 6. Recommended candidate per material

Assessed against the agreed design (opaque, seamless, flat, dark-ink readable) **and** the 7B §5.2
sourcing spec. Each material's namesake file is treated as its candidate.

| Material | Candidate | Verdict | Reason |
| --- | --- | --- | --- |
| **Aged parchment** | `aged-parchment.png` | **Not suitable as-is** | **Real, visible tiling seam/banding** (§3) and the highest baked relief (σ 30.2) against the "flat, low-contrast" spec. Needs re-sourcing or edge-blending (image editing — out of scope). |
| **Vellum** | `vellum.png` | **Suitable (with a design caveat)** | Technically the cleanest: fully seamless, opaque, brightest, best contrast (12.4 : 1). Caveat: nearly featureless near-white → **weak "vellum" identity**; approve only if a plain bright-white vellum is acceptable. |
| **Weathered parchment** | `weathered-parchment.png` | **Suitable for tiling, but flagged** | Seamless and clean; but it is a **plain brown kraft with no actual weathering** and its **default-ink contrast is 4.1 : 1 (below AA)**. Approve only with a darker default ink for this material, or re-source a paler/mottled tile. |
| **Handmade paper** | `handmade-paper.png` | **Recommended** | Best overall: seamless, opaque, distinct handmade fibre character, strong contrast (8.9 : 1), no unwanted features. Closest to the spec's intent. |

**Summary:** one clear recommendation (handmade paper), two conditional (vellum, weathered
parchment), and one **not suitable as-is** (aged parchment). **No material has been integrated.**

---

## 7. Remaining problems requiring the owner's decision

1. **Licensing is unverified for all four (blocking).** Supply the source URL + licence (+ any
   attribution) per file, or replace the assets. Nothing may ship without this (§5).
2. **Aged parchment is not seamless.** Decide: re-source a seamless aged-parchment tile, accept a
   visible repeat, or (future phase) feather/blend the edges. The other three need no seam work.
3. **Weathered parchment readability.** Decide: darker default ink for this material, a lighter
   re-sourced tile, or accept sub-AA body-text contrast on brown.
4. **Vellum identity.** Decide whether a near-featureless, near-white "vellum" is acceptable, or
   whether a warmer/ivory vellum should be sourced so the material reads distinctly.
5. **Packaging vs the 7B §5.2 spec (deferred, not blocking evaluation).** Decide whether to keep
   these 2048 px PNGs, crop the two non-square files (aged/vellum, 2048 × 1201) to square, and
   convert/optimise to ~1024 px opaque WebP within the ≤ ~150–300 KB/file budget — and where they
   live (spec target is `src/renderer/src/assets/paper/materials/*.webp`; candidates currently sit
   in repo-root `assets/paper/`). These conversions were deliberately **not** done here.
6. **Uniform style across the set.** The four have inconsistent intrinsic DPI (96/96/600/11.13),
   which hints at mixed provenance; if provenance matters for attribution, confirm each file
   individually.

**I have not integrated any candidate, converted/resized/compressed/renamed/deleted any original,
or committed anything. Awaiting your selection and approval of assets before implementation
begins.**
