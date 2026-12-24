# Phase 7C — Final Paper Asset Audit

**Status:** audit only. **No** application source code, CSS, tests, dependencies or package files
were modified. **No** asset was integrated into the application. **No** original file was
converted, resized, compressed, renamed or deleted. All temporary previews were written **outside**
the production asset directory (to `%TEMP%\msn-paper\`). Nothing was committed.

**Scope.** Verify and document the four selected Phase 7C paper textures, test them for seamless
repetition, compare them as a set against the default ink `#3b2a17`, and record their origins and
licensing. Read as basis: [PHASE7B_PAPER_SIMPLIFICATION_REPORT.md](file:///c:/Users/Thricey%20Leow/ManuscrIt/PHASE7B_PAPER_SIMPLIFICATION_REPORT.md)
(§1 full-window parchment design, §5.2 asset spec) and
[PHASE7C_ASSET_EVALUATION_REPORT.md](file:///c:/Users/Thricey%20Leow/ManuscrIt/PHASE7C_ASSET_EVALUATION_REPORT.md).

---

## 0. Audit basis, and discrepancies the owner must be aware of

**0.1 The four files audited (PNG originals, not WebP).**
Exactly **four** candidate files exist under `assets/paper/`, and all four are **PNG**:

```
assets/paper/aged-parchment.png
assets/paper/handmade-paper.png
assets/paper/vellum.png
assets/paper/weathered-parchment.png
```

A repo-wide search for `*.webp` (and for any image file outside `node_modules`) returned **no
WebP files anywhere in the project**. **The PNG originals are accepted for Phase 7C.** WebP
conversion and packaging optimisation are **deferred to Phase 7D**. No original is converted,
resized, recompressed, renamed or deleted here.

**0.2 Two files changed since the previous evaluation.** `handmade-paper.png` and `vellum.png` are
**byte-identical** to the Phase 7C evaluation. `aged-parchment.png` and `weathered-parchment.png`
have been **replaced** (new dimensions, size and hash). The earlier evaluation's findings for aged
parchment (a visible tile seam) and weathered parchment (a dark brown, low-contrast surface)
describe the **old** files and are now **superseded** by §2–§5 below. The two procedural files are
now **1024×1024**.

**0.3 How the images were inspected (what was actually done).**

- **Metadata** read with GDI+ (`System.Drawing.Image`): real pixel dimensions, decoded pixel
  format (alpha present or not), intrinsic DPI, container identity and exact byte size; SHA-256
  recorded for each file so the audited revision is unambiguous (§1).
- **Pixel statistics** computed from the originals (no re-encoding): mean/σ/min/max luminance,
  mean RGB, opposite-edge difference (`SeamLR` = mean |left column − right column|, `SeamTB` = mean
  |top row − bottom row|), a local neighbour-difference reference (`NeighRef` = mean |centre column
  − next column|), a 12-band horizontal and vertical luminance profile, and a per-edge rim test.
- **Visual** inspection, by actually opening the images: one downscaled whole-image view, a **3×3
  tiled preview**, and a **native-resolution (1:1) wrap-junction montage** (the real right→left and
  bottom→top join, with no resampling) for **each** of the four files.
- **Methodology correction.** My first tiled previews resized each tile individually with
  high-quality bicubic, which manufactures bright grid lines at every tile edge. I therefore tile
  at **native resolution** (texture-brush tiling, one final downscale) and confirmed every seam
  verdict against the **1:1** junction montage as well as the numeric metrics.
- **Limitation (stated honestly):** I did **not** render real note text over the textures (that
  would require changing application code, which is out of scope). "Readability" in §5 is therefore
  derived from **measured contrast** against `#3b2a17` plus the textures' tonal ranges, not from a
  rendered note.

---

## 1. Final asset inventory

| # | Material | File (path) | Provenance (**confirmed by owner**) | Bytes | SHA-256 (audited revision) |
| --- | --- | --- | --- | --- | --- |
| 1 | Aged parchment | [`assets/paper/aged-parchment.png`](file:///c:/Users/Thricey%20Leow/ManuscrIt/assets/paper/aged-parchment.png) | **Procedural** — output of a Python script written by Claude (Anthropic), 24 Dec 2026; no third-party source images | 1,255,824 | `AD21FF52B7F641C3F03C444220A207457527A2348D1F27C980E2AF5161BA369E` |
| 2 | Vellum | [`assets/paper/vellum.png`](file:///c:/Users/Thricey%20Leow/ManuscrIt/assets/paper/vellum.png) | ambientCG **Paper001**, **CC0 1.0** | 1,997,926 | `B8E4232D71B969EE750AE6BCEA52195DA466B33BCB886276694E12E7DF472F3C` |
| 3 | Weathered parchment | [`assets/paper/weathered-parchment.png`](file:///c:/Users/Thricey%20Leow/ManuscrIt/assets/paper/weathered-parchment.png) | **Procedural** — output of a Python script written by Claude (Anthropic), 24 Dec 2026; no third-party source images | 1,288,167 | `E67AD4EC716502142D5DA7BA196B83622E23C75ECA9EE10CE71A6E3485428279` |
| 4 | Handmade paper | [`assets/paper/handmade-paper.png`](file:///c:/Users/Thricey%20Leow/ManuscrIt/assets/paper/handmade-paper.png) | Meshy **Handmade Cotton Paper** (Free plan), **CC BY 4.0** | 6,785,799 | `0E0BA7100AFDF4D1F9A28EFF493E1F07C0069030C6F25F6F2BBF065302585C91` |

- The **provenance column records the owner's confirmed sources**; licence and attribution details
  are expanded in §6.
- `handmade-paper.png` and `vellum.png` are unchanged from the previous evaluation; the two
  procedural files are new revisions (see §0.2).

---

## 2. Technical properties

| File | Dimensions (px) | Aspect | Format | File size | Colour mode | Alpha | Opaque? | Intrinsic DPI | Seamless-tile suitable? (visual, §3) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `aged-parchment.png` | 1024 × 1024 | 1 : 1 | PNG | 1,255,824 B (1.20 MiB) | 24-bpp RGB | none | **Yes** | 96 × 96 | **Yes** (§3) |
| `vellum.png` | 2048 × 1201 | 1.705 : 1 | PNG | 1,997,926 B (1.91 MiB) | 24-bpp RGB | none | **Yes** | 600 × 600 | **Yes** (§3) |
| `weathered-parchment.png` | 1024 × 1024 | 1 : 1 | PNG | 1,288,167 B (1.23 MiB) | 24-bpp RGB | none | **Yes** | 96 × 96 | **Yes** (§3) |
| `handmade-paper.png` | 2048 × 2048 | 1 : 1 | PNG | 6,785,799 B (6.47 MiB) | 24-bpp RGB | none | **Yes** | 96 × 96 | **Yes** (§3) |

**Unwanted features (borders, shadows, folds, writing, lighting gradients):**

| File | Border / rim | Baked shadow | Fold | Writing | Lighting gradient | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| `aged-parchment.png` | none (edge ≈ interior, Δ ≈ 0) | none | none seen | none seen | none (band range 1.3) | **Clean** |
| `vellum.png` | none (Δ ≈ 0) | none | none seen | none seen | none (band range 1.3 / 0.7) | **Clean** |
| `weathered-parchment.png` | none (Δ ≈ 0) | none | none seen | none seen | none (band range 1.1 / 1.4) | **Clean** |
| `handmade-paper.png` | none (Δ ≈ 0) | none | none seen | none seen | none (band range 5.6 / 3.4) | **Clean** (see note) |

- **Opaque.** All four decode as `Format24bppRgb` — **no alpha channel**, so they cannot contain
  transparent pixels. This is exactly what the full-window design requires (a transparent strip must
  never be able to appear).
- The **rim test** (edge row/column mean vs interior) is within ~1–2 luminance levels for all four,
  and the **12-band profiles are flat** → no baked border, vignette or lighting gradient. Handmade
  paper's larger band range (5.6) is non-directional fibre variation, not a gradient.
- **Packaging vs the 7B §5.2 spec.** The spec asks for **~1024×1024 WebP, opaque, ≤ ~150–300 KB
  each**. Current state: **PNG (all four)**, 1024×1024 (two), 2048-wide (two), 1.2–6.47 MiB each
  (**~11 MiB total** vs a ~1 MB budget). **The PNG originals are accepted for Phase 7C**; the
  format/compression gap is a packaging task **deferred to Phase 7D**, not a quality or licensing
  gap. The two procedural files already match the target **dimensions** (1024×1024) but not the
  target format/size.

---

## 3. Seam and repetition results

Numeric seam test (computed on the originals):

| File | Mean RGB | Mean luma | σ | Min luma | Max luma | `SeamLR` | `SeamTB` | `NeighRef` (local) | Numeric threshold passed? | Visual (1:1 montage) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `aged-parchment.png` | 226, 207, 164 | 207.9 | 4.7 | 189.7 | 227.9 | 2.47 | 2.77 | 2.57 | **No** — `SeamTB` 2.77 > 2.57 | No seam seen |
| `vellum.png` | 244, 243, 242 | 243.6 | 3.3 | 182.2 | 255.0 | 1.97 | 2.46 | 1.67 | **No** — `SeamLR` 1.97 and `SeamTB` 2.46 both > 1.67 | No seam seen |
| `weathered-parchment.png` | 204, 192, 170 | 193.0 | 5.7 | 167.0 | 216.8 | 2.96 | 2.99 | 2.94 | **No** — `SeamLR` 2.96 and `SeamTB` 2.99 both > 2.94 | No seam seen |
| `handmade-paper.png` | 215, 207, 198 | 207.9 | 12.9 | 14.3 | 255.0 | 5.70 | 3.51 | 6.06 | **Yes** — `SeamLR` 5.70 and `SeamTB` 3.51 both ≤ 6.06 | No seam seen |

*(The numeric threshold is `SeamLR ≤ NeighRef` **and** `SeamTB ≤ NeighRef`, i.e. the opposite-edge
difference is no larger than the texture's own local variation. **Only `handmade-paper.png` passes
both comparisons.** The other three exceed it on at least one axis — notably the top/bottom edge.
The overruns are small (≈ 0.05–0.8 luma levels), far below a perceptible step, but the numeric test
alone is therefore **not** satisfied by all four and is not treated as the deciding criterion; the
native-resolution visual check below is.)*

**What I saw, not just the numbers:**

- **No visible seam on any of the four — but this is a visual finding, not a numeric one.** In the
  **native-resolution 1:1 junction montage** the right-edge→left-edge and bottom-edge→top-edge joins
  are not detectable on any texture: no hard line, no tone step, no thin band. **The "no distracting
  seam" conclusion rests on this visual inspection of the montages, not on the numeric threshold** —
  three of the four files (aged, vellum, weathered) fail the strict `SeamLR`/`SeamTB ≤ NeighRef`
  comparison above, their opposite-edge differences being within ≈ 0.8 luma levels of the local
  variation (not a perceptible step). Only `handmade-paper.png` passes the numeric test outright.
- **Repetition (the join is clean, but the pattern does repeat).** Because the design uses a
  **repeating** tile, the whole tile recurs at its display size. At the 7B §5.3 display size
  (~512 CSS px) a maximum-size note (900 px wide) shows **~1.8 tiles across**, so the tile repeats
  roughly once within a full-width note. Assessed visually in the 3×3 previews:
  - **aged-parchment** — its texture is a **large, soft, cloud-like mottle**. The same light/dark
    "clouds" are recognisable when the tile repeats. This is **the most visible repetition of the
    four**, but because the features are amorphous and low-contrast (σ 4.7) it reads as gentle
    unevenness rather than an obvious stamped pattern. **Mildly noticeable, not strongly
    distracting.**
  - **weathered-parchment** — a fine speckle with slightly lighter flecks; the fleck clusters repeat
    at the tile period. Similar to aged parchment: **mildly noticeable**, not strongly distracting.
  - **handmade-paper** — the fibres are organic, but the **coarsest features (large flakes and dark
    specks) recur** at the tile period, so a distinctive fleck can be spotted twice in a large note.
    **Slightly noticeable.** Within a small note (< one tile) it never repeats.
  - **vellum** — essentially featureless (σ 3.3); **no perceptible repetition.**
- **Never seen across notes.** Each note is its own window, so repetition is only ever possible
  *within* one large note, never between notes.
- Conclusion: **no candidate has a visually distracting seam.** This is based on the
  native-resolution montage inspection; the strict numeric threshold (§3 table) is **not** met by
  three of the four files. The only repetition concern is **within a single large note** for
  aged-parchment, weathered-parchment and handmade-paper, and it is mild.

---

## 4. Visual comparison of the four materials

| Material | Colour & character (viewed) | Distinct identity | Closest to |
| --- | --- | --- | --- |
| **Vellum** | Near-white, faintly cool/neutral (244,243,242); almost no visible texture — a clean, bright sheet. | **Weak-medium.** Reads as pristine white paper; "vellum" identity comes mostly from its brightness/smoothness rather than a distinctive surface. | — |
| **Aged parchment** | Warm butter/cream-yellow (226,207,164) with a soft, cloudy mottle; evenly lit. | **Strong as a colour, medium as "age".** Reads as warm aged cream paper; the mottling gives age without stains or folds. | Weathered parchment |
| **Weathered parchment** | Warm greige / grey-beige (204,192,170) with fine speckle; a touch darker and more desaturated than aged. | **Medium.** The greyer, duller tone reads as "weathered", but it is fairly uniform — no blotches or heavy wear. | Aged parchment |
| **Handmade paper** | Warm cream (215,207,198) with clearly visible plant fibres, flecks and a few dark specks. | **Strong.** Unmistakably fibrous handmade paper. | Weathered parchment |

- **Are the four sufficiently different?** Yes, **as a set**: near-white (vellum) → cream with
  fibres (handmade) → butter-yellow mottle (aged) → grey-beige mottle (weathered). They are easy to
  tell apart at a glance.
- **The one weak pair is aged vs weathered parchment.** Both are light, warm, softly mottled
  papers; the difference is mainly **hue/saturation** (aged is distinctly more yellow, R−B = 62;
  weathered is greyer, R−B = 34) with a small lightness gap (luma 208 vs 193). They **are**
  distinguishable, but they are the **closest pair** and are the ones most at risk of reading as
  "two similar tans" at 180×140. Worth a deliberate check (see §7).
- **Palette coherence:** good — all four sit in the warm/neutral light-paper family, so switching
  material will not jar. Vellum is the only neutral-cool member, which is appropriate for vellum.
- **Distinctness of handmade paper** is excellent (the fibres alone separate it from the rest).

---

## 5. Readability and contrast results

Contrast measured against the app default ink **`#3b2a17`** (from
[note.css](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L20)), WCAG 2.x.
The ink is user-selectable, so these are the **default** figures.

| File | Mean colour | Contrast at mean | Minimum contrast | % of surface ≥ AA (4.5) | % of surface ≥ AAA (7.0) | WCAG (normal text, mean) |
| --- | --- | --- | --- | --- | --- | --- |
| `vellum.png` | 244,243,242 | **12.39 : 1** | 6.79 : 1 | 100 % | 100 % | **AAA** |
| `aged-parchment.png` | 226,207,164 | **8.95 : 1** | 7.41 : 1 | 100 % | 100 % | **AAA** |
| `handmade-paper.png` | 215,207,198 | **8.91 : 1** | 1.00 : 1 | 99.5 % | 96.2 % | **AAA** |
| `weathered-parchment.png` | 204,192,170 | **7.64 : 1** | 5.72 : 1 | 100 % | 92.9 % | **AAA** |

- **All four keep the default ink at AAA (≥ 7 : 1) at their mean value**, and 3 of 4 do so across
  100 % of their surface.
- **handmade-paper is the only exception, and it is localised.** Its **minimum measured contrast is
  1.00 : 1** (where the paper is as dark as the ink), and approximately **0.5 % of its measured area
  falls below WCAG AA (4.5 : 1)** for the chosen default ink `#3b2a17` — these are the handful of
  dark specks/inclusions. AAA still holds across 96.2 % of the surface.
- **The previous weathered-parchment readability problem is gone.** The old dark-brown file failed
  AA (4.1 : 1); the new greige file is **7.64 : 1 (AAA)**.
- **180×140:** at the smallest note size the window shows a **crop of a single tile** — no
  repetition — and every material is AAA at its mean.
- **900×700:** contrast is unchanged (same textures); the only difference is that the **tile repeats
  ~1.8×** within the note (§3), which is a *look* consideration, not a contrast one.

**Limitations of this contrast test (explicit):**

- **Mean contrast does not guarantee readable text at every location.** A high mean can mask small
  dark patches where ink loses contrast; the **minimum** and **"% ≥ AA"** columns above are what
  capture that, and handmade-paper's minimum (1.00 : 1) is the one case where local contrast fails.
- The figures measure **paper-vs-ink colour contrast only** against the fixed default ink. They do
  **not** account for font, weight, size, antialiasing, or the illuminated initials (whose own ink
  may differ).
- **Actual rendered note text has not yet been visually tested** over these textures — this audit
  modified no application code, so no real note was rendered. The numbers are a colour-contrast
  computation, not a legibility test.
- **Final text-readability validation is deferred to Phase 7D**, which must render **real text** over
  **each** material at **both 180×140 and 900×700** note sizes and confirm legibility.

---

## 6. Source and licensing records

| Material | File | Source (confirmed) | Source URL | Licence | Attribution required? | Status |
| --- | --- | --- | --- | --- | --- | --- |
| Vellum | `vellum.png` | ambientCG **Paper001** | https://ambientcg.com/view?id=Paper001 | **CC0 1.0 Universal** | **No** | **Confirmed** |
| Handmade paper | `handmade-paper.png` | Meshy **Handmade Cotton Paper** (downloaded on the **Free plan**) | https://www.meshy.ai/textures/paper/handmade-cotton-paper | **CC BY 4.0** | **Yes** | **Recorded** |
| Aged parchment | `aged-parchment.png` | **Procedural** — Python script written by Claude (Anthropic), 24 Dec 2026; no third-party source images | — (no download URL) | Not a stock licence; **not CC0**; no copyright status asserted | n/a | **Provenance documented** |
| Weathered parchment | `weathered-parchment.png` | **Procedural** — Python script written by Claude (Anthropic), 24 Dec 2026; no third-party source images | — (no download URL) | Not a stock licence; **not CC0**; no copyright status asserted | n/a | **Provenance documented** |

**ambientCG Paper001 — confirmed CC0 1.0.** ambientCG states on its licence page that **all assets
are provided under the Creative Commons CC0 1.0 Universal License**, applying to the downloadable
asset files and their previews; CC0 permits copying, modification, distribution and commercial use
with **no permission needed**, and **credit is not required**. Source:
https://ambientcg.com/view?id=Paper001. **Attribution is therefore not required** for `vellum.png`
(the owner may optionally credit "Created using Paper001 from ambientCG.com, licensed under CC0
1.0").

**Meshy Handmade Cotton Paper — CC BY 4.0; attribution required.** The asset was downloaded on the
**Meshy Free plan**, whose terms license the asset under **Creative Commons Attribution 4.0
International (CC BY 4.0)** — commercial use is allowed but **attribution to Meshy is required**.
Source: https://www.meshy.ai/textures/paper/handmade-cotton-paper. The project currently ships no
attribution, so the following line **must be included** with the shipped app:

> Handmade Cotton Paper — created with Meshy. Licensed under Creative Commons Attribution 4.0
> International (CC BY 4.0).

**Procedural assets (aged & weathered parchment) — provenance documented; NOT CC0; no legal claim.**
These two files are **procedural outputs**: they were produced by a **Python script written by
Claude (Anthropic) on 24 December 2026**, using **no third-party source images**. They are therefore
**not** images generated directly by Claude's image-generation service, and they are **not stock
photos**. Accordingly they carry **no CC0 or stock licence**, and they must **not** be described as
CC0 or assigned a specific copyright status that has not been established. Recorded here as: source
= "procedural Python script written by Claude (Anthropic), 24 Dec 2026"; licence = none asserted
(no legal claim made either way). **This is a factual provenance record, not legal advice, and no
guarantee about licensing is made.**

**Do not conflate.** The procedural assets do **not** share the licence of the ambientCG asset: only
`vellum.png` is CC0 1.0 (no attribution), while `handmade-paper.png` is CC BY 4.0 (attribution
required) and the two procedural files have no established licence.

---

## 7. Final approval recommendation

| # | Material | File | **Status** | Basis | Remaining issue |
| --- | --- | --- | --- | --- | --- |
| 1 | Aged parchment | `aged-parchment.png` | **Approved (visual candidate)** | No visible seam; opaque; no borders/gradients; 8.95 : 1 contrast (AAA); provenance documented. | Procedural provenance (no licence asserted, not CC0); soft-mottle repetition in a large note; closely resembles weathered parchment. |
| 2 | Vellum | `vellum.png` | **Approved (visual candidate)** | No visible seam; opaque; clean; best contrast (12.39 : 1, AAA); **CC0 1.0 confirmed** (no attribution needed). | Near-featureless (weak "vellum" identity) and non-square (2048×1201) — a design/packaging note, not a defect. |
| 3 | Weathered parchment | `weathered-parchment.png` | **Approved (visual candidate)** | No visible seam; opaque; no borders/gradients; 7.64 : 1 contrast (AAA) — the previous readability failure is resolved; provenance documented. | Procedural provenance (no licence asserted, not CC0); fairly uniform (little actual "weathering"); closely resembles aged parchment. |
| 4 | Handmade paper | `handmade-paper.png` | **Approved (visual candidate)** | No visible seam; opaque; strongest material identity; 8.91 : 1 contrast (AAA); no borders/gradients. | **CC BY 4.0 attribution required** (Meshy Free plan) — an attribution line must ship; coarse flecks repeat in a large note. |

**All four assets are approved as visual candidates.** None is rejected on technical or visual
grounds — all four are opaque, free of borders/shadows/folds/writing/gradients, and free of any
visually distracting seam (per the §3 montage inspection). The remaining items are **licensing
formalities and a few design notes**, not texture defects.

**Licensing summary (as recorded):**

- **ambientCG `vellum.png`** — CC0 1.0 **confirmed**; no attribution required.
- **Meshy `handmade-paper.png`** — downloaded on the **Free plan**; licence is **CC BY 4.0**, so
  **attribution to Meshy is required** (attribution line supplied in §6).
- **Procedural assets (`aged-parchment.png`, `weathered-parchment.png`)** — generation provenance
  **documented** (Python script written by Claude, 24 Dec 2026; no third-party source images), with
  **no CC0 claim and no unsupported copyright claim**.

**Remaining issues requiring your decision:**

1. **Attribution (action item before shipping).** Add the Meshy **CC BY 4.0** attribution line (§6) to
   the shipped app (credits/About). The ambientCG CC0 asset needs none; the two procedural assets
   carry no attribution requirement that has been established.
2. **Asset format (§0.1).** Confirmed: the four source assets are **PNG**, not WebP. PNG is accepted
   for Phase 7C; **WebP conversion and packaging optimisation are deferred to Phase 7D**.
3. **Aged vs weathered distinctness.** Confirm the two read as clearly different at **180×140**; if
   not, consider re-sourcing one (e.g. a greyer/paler weathered tile, or a more distinctly "aged"
   amber). Neither needs replacing for technical reasons.
4. **Repetition in large notes.** Confirm the **mild** tile repetition at 900×700 for
   aged-parchment, weathered-parchment and handmade-paper is acceptable (or plan a larger display
   size / a rotation between repeats in a later phase).
5. **Vellum identity.** Confirm a near-featureless near-white "vellum" is the intended look, or
   re-source a warmer/ivory vellum.
6. **Text readability (deferred to 7D).** Render real text over each material at **180×140 and
   900×700**; the contrast figures in §5 are measured colour contrast only (§5 limitations).
7. **Packaging (deferred to 7D).** Convert/optimise to the 7B §5.2 target (~1024×1024 opaque WebP,
   ≤ ~150–300 KB each), crop/repad the non-square `vellum.png` if a square tile is required, and
   confirm the final asset location (`src/renderer/src/assets/paper/materials/` per the spec vs the
   current repo-root `assets/paper/`). Deliberately **not** done in this audit.

**No image needs replacement for correctness**; replacement is only a consideration if you judge
aged/weathered to be too similar or vellum too plain.

---

## Sources

- [Paper 001 | ambientCG](https://ambientcg.com/view?id=Paper001)
- [License — ambientCG Docs (all assets CC0 1.0)](https://docs.ambientcg.com/license/)
- [Handmade Cotton Paper — Meshy](https://www.meshy.ai/textures/paper/handmade-cotton-paper)
- [Meshy — Can I use Meshy assets commercially? (Free = CC BY 4.0, attribution required; paid = owned)](https://help.meshy.ai/en/articles/16102098-can-i-use-meshy-assets-commercially)
- [Meshy — Terms of Use](https://www.meshy.ai/terms-of-use)

*(No licence source is cited for the two procedural assets: they are outputs of a Python script
written by Claude and no licence or copyright status is asserted for them in this report.)*
