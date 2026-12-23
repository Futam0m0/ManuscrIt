# Phase 6C6 — Paper Appearance Audit Report

**Project:** Medieval Sticky Notes
**Scope:** Inspection and reporting only. No application code, CSS, tests, dependencies, storage schema or historical artefacts were changed, and no commits were made.
**Baseline commit:** `6fc34e9 feat: add paper appearance popover for notes` (working tree clean at the start of the audit)
**Audit date:** 2026-12-23
**Environment:** Windows 11 Home, Node v24.22.1, Electron 45.8.1 (Chromium as shipped with Electron 45), electron-vite 6 / Vite 8.4.4, React 19.3.1, TypeScript 7.1.2.

---

## 1. Executive summary

The paper appearance system is **technically sound and behaves as documented**. Every automated check passes (see §11): the full unit suite, typecheck, build and all eight phase harnesses (Phase 3 → Phase 6C5) are green, and I additionally launched the real built application and captured 21 screenshots of the actual rendered appearance (§10).

Findings in one paragraph:

- **Architecture and persistence are honest.** `setPaper()` means *accepted by the main process*, not *written to disk*; the renderer previews optimistically, rolls back only on a failure it can actually see, and never claims the disk write succeeded. The distinction is correct and well tested.
- **Materials are distinguishable and the default is unchanged.** Aged parchment still renders the exact Phase 5 recipe; vellum, weathered parchment and handmade paper each have a clearly different base colour, and weathered/handmade add per-note variation.
- **Details combine correctly and are lightweight.** All five toggles act independently, no toggle resets another, every effect is static (no animations, no `prefers-reduced-motion` concern), and the heaviest primitives are a 34px inset shadow and two small tiled SVGs.
- **Two genuine usability weaknesses** stand out: (1) the **"Curled" *edge* is visually a no-op** — it looks identical to "Straight" until the separate "Curled Corners" *detail* is switched on, so a first-time user pressing "Curled" sees nothing happen; and (2) **deckled vs torn are hard to tell apart at small note sizes**, and the individual detail effects are subtle enough that several toggles read as "did nothing" on a small note.
- **No critical defects.** Nothing observes an interactive region outside the rectangular note window; the decorative layer is `pointer-events: none` and the masks only ever *remove* pixels, never add them.

No defects were invented; every item below is either an observed behaviour or an explicitly-flagged architectural observation.

---

## 2. Files inspected

**Shared model / persistence contract**

- `src/shared/paper.ts` — the closed vocabularies (`PAPER_MATERIALS`, `PAPER_EDGES`, `PAPER_DETAILS`), `DEFAULT_PAPER`, `normalizePaper`, `paperFromStyle`, `withPaper`, `paperClasses`.
- `src/shared/paper.test.mjs` — ~40 unit tests.
- `src/shared/notes.ts` — `SetPaperResult`, `NOTE_LIMITS` (min width 180).

**Main process**

- `src/main/windows/noteManager.ts` — `setNotePaper()` (lines ~436–447).
- `src/main/storage/noteRepository.ts` — `createWriteQueue` wiring, `update()` → `queue.schedule(id)` (lines ~107–199).
- `src/main/storage/writeQueue.ts` — the debounced, per-key serial write queue.

**Renderer**

- `src/renderer/src/paperSurface.ts` — FNV-1a `hashNoteId`, mulberry32 `makeRandom`, `stainPositions`, `stainVars`.
- `src/renderer/src/paperSurface.test.mjs`
- `src/renderer/src/paperAppearance.ts` — the pure helpers (`setMaterial` / `setEdge` / `toggleDetail`) and the save bookkeeping (`paperSaveState`, `beginPaperSave`, `settlePaperSave`).
- `src/renderer/src/paperAppearance.test.mjs` — 20 tests.
- `src/renderer/src/components/NoteWindow.tsx` — state, preview, save, panel open/close, stain style.
- `src/renderer/src/components/PaperAppearancePopover.tsx` — the panel (stateless).
- `src/renderer/src/editor/FormatToolbar.tsx` — the toolbar button.
- `src/renderer/src/editor/NoteEditor.tsx` — threading `paperOpen` / `onTogglePaper`.
- `src/renderer/src/styles/note.css` — the paper layer, materials, edges, details, popover.
- `src/renderer/src/styles/editor.css` — `.format-toolbar` (anchor name, overflow).

**Harnesses / reports**

- `scripts/verify-phase6c4.mjs`, `scripts/verify-phase6c5.mjs`, `scripts/verify-phase5.mjs` (screenshot mechanism).
- Previous phase reports (`PHASE5_REPORT.md`, `PHASE6C3_REPORT.md`, `PHASE6C4_REPORT.md`, `PHASE6C5A_ARCHITECTURE_REPORT.md`, `PHASE6C5B_REPORT.md`).

---

## 3. Architecture and data-flow findings

The flow traced from "user picks an option" to "appearance reconstructed after reopen":

1. **Press.** The popover is stateless: it is handed the appearance on screen and reports the *complete* next appearance, computed by the pure helpers in `paperAppearance.ts` (`setMaterial` / `setEdge` / `toggleDetail`). `PaperAppearancePopover.tsx` decides nothing.
2. **Preview.** `NoteWindow.handlePaperChange` calls `setPaperChoice(next)` **immediately**, before the IPC is even sent (`NoteWindow.tsx` ~line 293). The note repaints from `paperChoice` on the same render — the standard note window is never re-opened.
3. **IPC.** `window.noteApi.setPaper(next)` carries a **complete** payload.
4. **Main process.** `setNotePaper(noteId, appearance)` validates the id, requires the note to exist, and applies `withPaper(current.style, appearance)`. `withPaper` is a **full replacement** — a partial payload would reset the edge to `straight` and all five details off — which is exactly why the renderer always sends every field.
5. **Repository.** `repo.update(...)` replaces the in-memory note and calls `queue.schedule(id)`.
6. **Autosave.** `writeQueue.ts` debounces the write (`autosaveDelayMs ?? 400` ms), serialises writes per note id, and swallows write errors into `onError` → `saveErrors`. A failing write **never rejects a `flush`** and is **never returned** through `setPaper()`.
7. **Reopen.** On reopen the note reads `state.note.style` → `paperFromStyle(...)` and repaints. Stains are **derived**, not stored: `stainVars(note.id)` produces the `--stain-N-x/y` custom properties inline on the paper layer.

**Key architectural conclusions**

- **Accepted ≠ scheduled ≠ written.** A resolved `setPaper()` means only that the main process took the appearance into its **in-memory** state. Scheduling happens in `update()`. The disk write happens later in the queue. The renderer cannot observe steps after (4).
- **One source of truth for the paper class.** Both the note and every popover swatch use `paperClasses(...)`, so a swatch and the note can never drift apart.
- **Two independent axes for the curl look.** `curled` is an *edge* id with **no CSS rule**; the visible corner peel is the independent `curl` *detail* (`.paper-detail--curl::after`). Verified: `grep 'paper-edge--'` in `note.css` matches only `deckled` and `torn`; `12-edge-curled-normal.png` is indistinguishable from `10-default-normal.png`.
- **Decorative paint is inert and bounded.** `.note__paper` is `position:absolute; inset:-1px; z-index:-1; pointer-events:none` (`note.css` 72–90). Deckled/torn masks are drawn inside a `0 0 100 100` viewBox and stretched with `mask-size: 100% 100%`, so the silhouette never leaves the note box. The 30×30px curl sits in the note's own corner. No effect adds an interactive or painted region outside the rectangular window.

---

## 4. Material-by-material evaluation

Inspected statically (`note.css` 115–148) and visually (normal size, plus large for three).

| Material | Recipe (base) | Visual identity | Verdict |
|---|---|---|---|
| **Aged parchment** (default) | `linear-gradient(135deg, #efe0b8, #e6d3a3, #dcc691)` + a light top-left glow and a bottom-right shade | Warm golden tan, soft vignette. **Identical to the Phase 5 recipe**, byte-for-byte in the CSS. | ✅ Distinct; default preserved. |
| **Vellum** | `#fbf6ea → #f6efdd → #ede2c8` + a diagonal white sheen | Bright, cool ivory; the palest and lowest-contrast of the four. | ✅ Clearly different from aged parchment. |
| **Weathered parchment** | `#ddd1ad → #d3c49c → #c7b588` + three per-note blotches at the stain vars | Noticeably darker, desaturated amber with large soft mottling. | ✅ Different, but the **closest pair with aged parchment** (both warm tans). Distinguishable at all sizes. |
| **Handmade paper** | `#ede5d0 → #e4dac1 → #dcd0b3` + a baked-in 64×64 fibre-fleck tile | Cream with a faint regular grid and scattered flecks. | ✅ Clearly different; reads as laid handmade paper. |

- **Base colour and temperature:** four distinct hues (bright ivory → golden tan → dark amber → cream). No two collide.
- **Colour variation:** weathered parchment and handmade paper carry variation **in the material itself** (per-note blotches / a baked tile), so they look mottled even with all details off. Aged parchment and vellum are smooth without details.
- **Grain and fibre visibility:** the material tiles are subtle (`fill-opacity 0.08`); the separate *texture* and *fibres* details add finer grain/strokes on top.
- **Ageing and stains:** `weathered-parchment` uses the per-note stain anchors, so it varies per note even with the *ageing* detail off — a nice touch.
- **Contrast and readability:** all four keep `#3b2a17` body text on a light surface; contrast is comfortable in every capture.
- **Realism:** the large-size handmade + torn capture (`22-combined-large.png`) is the most convincing — fibre flecks, mottling, a torn silhouette and a peeled corner all read as a real scrap of paper.
- **Details overpowering the material:** no. Even with all five details on, the material remains the dominant signal.
- **Similarity:** aged vs weathered parchment is the only borderline pair; both are warm tans, but weathered is visibly darker and mottled, so they remain distinguishable.

**Finding:** the four materials have distinct visual identities and the default is unchanged. No redesign needed.

---

## 5. Edge-by-edge evaluation

| Edge | Mask | Visual effect | Verdict |
|---|---|---|---|
| **Straight** (default) | none | Rectangular, 4px radius, `box-shadow`. | ✅ Unchanged from Phase 5. |
| **Deckled** | Smooth SVG: ~10 gentle C-curves per side, amplitude ≈1–2 units | Rounded, scalloped silhouette; the shadow follows via `drop-shadow`. | ✅ Convincing; scales. |
| **Torn** | Sharper SVG: ~9 higher-frequency zigzags, amplitude ≈0.5–5.6 units | Choppier, more irregular silhouette; sharper jags than deckled. | ✅ Convincing; scales. |
| **Curled** | **none** | **Renders exactly like Straight.** | ⚠️ See issue **H1** — the visible curl is the separate *detail*. |

- **Deckled vs torn distinguishable?** At **large** size, yes — deckled is rounded, torn is jagged (`21-vellum-deckled-large.png` vs `22-combined-large.png`). At **180×140** they are much harder to tell apart (both read as "wavy edge"). See **M1**.
- **Mask scaling:** deckled/torn use `mask-size: 100% 100%` with `preserveAspectRatio="none"` inside a `0 0 100 100` viewBox, so the silhouette stretches with the box (never a fixed `clip-path: path()`). Verified visually at 180×140 and 760×600 — the jagged edge is clearly present and proportionate at both extremes.
- **Border follows the silhouette:** for deckled/torn the rectangular `box-shadow` is replaced by `filter: drop-shadow(0 9px 15px rgba(0,0,0,.45))` on the unmasked wrapper, so the shadow follows the masked silhouette. The published check in `verify-phase6c4.mjs` confirms `box-shadow: none` + a `drop-shadow` filter. ✅
- **Curl independence:** the `curl` detail composes with every edge (including torn), and choosing the `curled` edge never switches the `curl` detail on. ✅ (asserted by both `paper.test.mjs` and `verify-phase6c4.mjs`).
- **Artefacts:** none obvious. Masks stay inside the viewBox so nothing leaves the window; the paper layer is `pointer-events: none`. The one *potential* artefact is the rectangular `.note::after` vignette under a torn silhouette — see **L1** (not visually objectionable, not pixel-verified).
- **Rectangular input region:** honoured. Masks only subtract pixels; no painted or interactive surface is created outside the note window. The window itself stays rectangular, so the desktop-attached attachment mechanism is untouched.

---

## 6. Detail-by-detail evaluation

All five details live on the same `::before` `background-image` layer list (`note.css` 102–112), each contributing a `none` layer when off — so they combine independently with any material and any edge and never reset one another. Verified in the captures and by `verify-phase6c4.mjs` Test 4.

| Detail | Implementation | Observable effect | Verdict |
|---|---|---|---|
| **Surface Texture** | 96×96 tiled SVG speckles, `fill-opacity 0.05` | Faint speckling. | ⚠️ Subtle (**M2**). |
| **Visible Fibres** | 72×72 tiled SVG short strokes, `stroke-opacity 0.08` | Faint fibre strokes. | ⚠️ Subtle; reads a little like confetti at large size. |
| **Ageing and Stains** | Three soft radial gradients at the per-note stain anchors (`0.12–0.20` alpha) | Low-contrast blotches; more visible on weathered parchment. | ⚠️ Very subtle on aged parchment (**M2**). |
| **Depth** | Keeps the baseline inner shadows and adds `inset 0 1px 0 rgba(255,252,240,.55)` + `inset 0 -3px 8px rgba(96,64,28,.3)` | A slightly lifted top edge and darkened bottom. | ⚠️ Barely perceptible (**M2**). |
| **Curled Corners** | 30×30px `::after` corner peel with a fold gradient + `drop-shadow` | A clear, convincing peeled corner. | ✅ Clearly observable. |

- **Each toggle observable:** Curl is clearly observable; texture/fibres are faintly observable; ageing and depth are barely observable on aged parchment (better on weathered, whose material already varies).
- **Toggling one does not reset another:** confirmed. `toggleDetail` flips a single key; the class list gains exactly one `paper-detail--*` (asserted by `verify-phase6c4.mjs` Test 4 and by `paper.test.mjs`).
- **Combine with every material/edge:** confirmed — `13`–`16` and `22` show details over several materials and over torn/deckled.
- **Default unchanged with details off:** confirmed — `10-default-normal.png` is the Phase 5 look; the class list is `note__paper paper-material--aged-parchment paper-edge--straight` with no `paper-detail--*`.
- **Static and lightweight:** confirmed. **There are no animations or transitions anywhere in the paper CSS.** The heaviest primitives are the `inset 0 0 34px` inner shadow (straight + depth), one `drop-shadow(0 9px 15px)` filter (deckled/torn), one `mix-blend-mode: multiply` vignette (`.note::after`), and two small static SVG data-URIs. All are static; none is an expensive or animating technique.

---

## 7. Popover usability evaluation

Inspected statically (`PaperAppearancePopover.tsx`, `note.css` 521–669, `editor.css` 89–109) and visually (`03-popover-open-min.png`, `17-popover-open-normal.png`), plus the C5 harness Test 11.

- **Toolbar button placement:** the `❧` (U+2767) button sits at the end of `.format-toolbar`, `aria-label="Paper appearance"`, `aria-haspopup="dialog"`, `aria-expanded` reflecting state. It is an ordinary toolbar button of the same size as its neighbours. ✅
- **Panel positioning/anchoring:** the panel is a child of `.note` (not of the clipped toolbar), `position:absolute; z-index:4`, with `top: anchor(--paper-toolbar bottom, 8px)` and an `8px` fallback. **Tested in the actual Electron version:** the anchor resolves — in both open-popover captures the panel begins immediately below the formatting bar. ✅ (No evidence the anchor positioning is problematic in Electron 45's Chromium.)
- **Minimum note size (180×140):** the panel is bounded by `.note` and scrolls internally (`overflow-y:auto; overscroll-behavior:contain`); at 180×140 it covers nearly the whole note and shows only the title, "Material" and the first swatch before scrolling. Reachable, but cramped. See **M3**.
- **Normal size (360×320):** the panel shows the title, "Material", and the first row of material swatches; edges and details require a scroll.
- **Panel scrolling:** internal, `overscroll-behavior: contain` prevents scroll chaining to the note. ✅ (C5 Test 11 asserts `panel.scrollHeight > clientHeight` and `overflowY === 'auto'`.)
- **Every control reachable:** ✅ — 2-column grids (`repeat(2, minmax(0,1fr))`) keep every label legible and the panel scrolls; C5 Test 11 counts 13 tabbable controls.
- **Toolbar button clickable while open:** ✅ — the panel is anchored *below* the bar and is `z-index:4` (above the grips at `z-index:3`); the button is not covered. C5 Test 11 verifies the panel stays inside `.note` and all eight grips remain on top where they should be.
- **Keyboard / Escape:** the note window adds a `keydown` listener while open and closes on `Escape` (`NoteWindow.tsx` 134–146). Radios and toggles are real `<button>`s, so Tab/Enter/Space work; `:focus-visible` outlines are defined (`note.css` 665–669). ✅
- **Outside-click:** a `pointerdown` on the document closes the panel; presses inside the panel are stopped by `keepPanelOpen` (`stopPropagation`), so choosing an option never closes the panel under the pointer. ✅ (C5 Tests 2 and the outside-point helper verify this.)
- **Accessible labels / selected states:** the panel is `role="dialog" aria-label="Paper appearance"`; material and edge are `role="radiogroup"` with `role="radio"` + `aria-checked`; details are a `role="group"` of `aria-pressed` buttons; the save error is `role="alert"`. ✅
- **Swatch clarity:** material swatches use `paperClasses({ material, edge: appearance.edge, details: {} })` — a miniature of the note's own paper layer, so they cannot drift from the note. Edge swatches use the current material. Both are informative. One wrinkle: because material swatches pass the **current edge**, the material row silently re-shapes when the edge changes, and a deckled/torn swatch gets a 22px-tall `drop-shadow`. See **L2**.
- **Five detail toggles understandable?** Labels ("Surface Texture", "Visible Fibres", "Ageing and Stains", "Natural Shadows and Depth", "Curled Corners") plus a tick and an on/off tooltip. Semantics are clear; the only comprehension risk is that the effects themselves are subtle (**M2**) and that "Curled" appears as both an *edge* and a *detail* (**H1**).

---

## 8. Persistence and failure-semantics findings

Three distinct states are handled correctly and are **not** conflated:

| State | Where it happens | What the renderer can know |
|---|---|---|
| **Accepted by the main process** | `setNotePaper()` returns `{ ok: true, paper }` | Yes — a resolved `setPaper()` means the in-memory note was updated. |
| **Scheduled for autosave** | `repo.update()` → `queue.schedule(id)` (400 ms debounce) | No — entirely inside the main process. |
| **Successfully written to disk** | `writeQueue` write → `store.save(note)` | No — an asynchronous disk-write failure goes to `onError` → `saveErrors` and **never** returns through `setPaper()`. |

**Cases where the user can see an appearance that is not (yet) on disk** (all by design; the prompt says not to redesign the queue):

1. **Optimistic preview (immediate).** `setPaperChoice(next)` runs *before* the IPC is sent, so the new appearance is on screen before the main process has accepted anything (`NoteWindow.tsx` ~289–294).
2. **Debounce window (~400 ms).** After acceptance, the write is queued and delayed; an abrupt exit inside that window loses the appearance while the user saw it.
3. **Asynchronous disk-write failure.** If the write later throws, the note keeps showing the new appearance (the renderer never learns), while the file still holds the previous appearance until a later successful write.

**Renderer-visible failures are handled:** an IPC rejection or `{ ok: false }` rolls the preview back to the **last accepted** appearance (not the note's opening appearance) and shows the error via `role="alert"` (`paperAppearance.ts` save bookkeeping; `NoteWindow.tsx` `settle`). Out-of-order replies are settled by monotonic ids (`latest` / `acceptedRequest` / `pending`), so a late older success cannot overwrite a newer preview.

**Do the tests describe what they verify?**

- `src/renderer/src/paperAppearance.test.mjs` — pure, and now worded in terms of *accepted*, not *written*. Accurate.
- `verify-phase6c5.mjs` Test 7 verifies **disk** agreement, but only *after* the harness explicitly flushes the queue (`window.devApi.flush()`), and the transcript says so. Accurate and honest.
- `verify-phase6c5.mjs` Test 9 attempts to simulate a **visible** save failure by stubbing the `setPaper` IPC; because Electron freezes the exposed `noteApi` bridge (`Cannot redefine property: setPaper`), the two failure-path checks are **not counted** and the harness says so in a `[NOTE]`. It does **not** simulate an asynchronous disk-write failure (which `setPaper` cannot report). Accurate.
- The C5 summary is therefore **81 counted checks** (the two bridge-frozen checks remain uncounted).

**Conclusion:** the accepted / scheduled / written distinction is correct and correctly tested. No misleading claim was found.

---

## 9. Performance and multi-note findings

Verified by the existing harnesses (and, where I say "observed", by my own captures). I did **not** take memory or timing measurements, and I do not claim any.

- **Deterministic stains per note:** ✅ `verify-phase6c4.mjs` Test 5 confirms the DOM's `--stain-N-x/y` match `stainVars(note.id)` exactly, and that no stain coordinate is written to the note file. Stains are derived (FNV-1a + mulberry32), never stored.
- **Reopening the same note reproduces the appearance:** ✅ 6C4 Test 5 (stains unchanged across a reopen) and C4/C5`s re-open flows.
- **Different notes get different stains:** ✅ 6C4 Test 5 second-note check.
- **Static effects reasonably lightweight:** observed — no animations/transitions exist in the paper CSS; the effects are gradients, two small tiled SVG data-URIs, inset shadows, one `drop-shadow`, one `mix-blend-mode: multiply`. The single heaviest primitive is the `inset 0 0 34px` inner shadow.
- **Repeated open/close resource churn:** the paper feature adds no timers, intervals or global listeners of its own; the panel's `pointerdown`/`keydown` listeners are added only while open and removed on close (`NoteWindow.tsx` 134–146). No leak is apparent from inspection. (Not measured.)
- **Per-note isolation:** ✅ C5 Test 10 — a second note opens on its own appearance, not the first note's. `paperChoice`, `paperOpen`, `paperError` and `paperSaved` are per-`NoteWindow` component state; the paper save state is a per-window `useRef`.
- **Rapid changes:** ✅ C5 Test 8 (last selection wins and is what is stored) plus the pure out-of-order tests in `paperAppearance.test.mjs`.
- **Popover preview cost (observation):** while the panel is open it paints **13 miniature paper layers** (4 material swatches + 4 edge swatches + 5 detail toggles, each a full `.note__paper`). This is static and only while the panel is open, but it is the most repeated rendering work the feature introduces. Not measured; noted as an optional optimisation target.

---

## 10. Visual test results and screenshots

**Performed.** I launched the real built application (`npx electron .`, isolated `--user-data-dir`, remote debugging) and captured screenshots with `Page.captureScreenshot`, then inspected them directly.

**Screenshots are stored in a NEW directory** — `scripts/screenshots/phase6c6-audit/` — so **no historical phase screenshot or transcript is left modified.** (Running the mandated harnesses in §11 does rewrite their own tracked transcripts and the Phase 5 harness rewrites `phase5-*.png` as a side effect; those tracked files were **restored to their committed state** afterwards, so the only working-tree changes are this report and the new screenshot directory.)

| # | File | What it shows | Result |
|---|---|---|---|
| 1 | `01-default-min.png` | Default aged parchment, 180×140 | Warm tan; toolbar compressed to a scrolling strip |
| 2 | `02-torn-weathered-min.png` | Weathered + torn, 180×140 | Torn silhouette clearly visible at the minimum size |
| 3 | `03-popover-open-min.png` | Popover open, 180×140 | Panel fills the note, scrolls; shows title + "Material" only |
| 4 | `10-default-normal.png` | Default, 360×320 | Phase 5 look preserved |
| 5–8 | `11-material-*-normal.png` | The four materials, 360×320 | Four distinct surfaces |
| 9–12 | `12-edge-*-normal.png` | The four edges, 360×320 | deckled/torn reshaped; **curled == straight** |
| 13 | `13-texture-fibres-normal.png` | Texture + fibres | Faint speckles/strokes |
| 14 | `14-ageing-depth-normal.png` | Ageing + depth | Very subtle at a glance |
| 15 | `15-curl-detail-normal.png` | Curl detail | Clear peeled corner, bottom-right |
| 16 | `16-combined-normal.png` | Handmade + torn + all details | Everything combines correctly |
| 17 | `17-popover-open-normal.png` | Popover open, 360×320 | Anchored below the bar; material row + scrollbar |
| 18 | `20-default-large.png` | Default, 760×600 | Clean parchment |
| 19 | `21-vellum-deckled-large.png` | Vellum + deckled + texture/fibres | Rounded scalloped edge; bright ivory |
| 20 | `22-combined-large.png` | Handmade + torn + all details | The most convincing single view |
| 21 | `23-weathered-curled-large.png` | Weathered + curled edge + ageing/depth/curl | Dark amber; curled edge adds no silhouette |

**Popover states:** both the closed and open states were inspected at 180×140 and 360×320.

**Limitations of the visual inspection (stated honestly):**
- Screenshots are of the **note window's own viewport**, not the whole desktop, so I cannot speak to how the paper sits against a real desktop background or how the drop-shadow interacts with desktop icons.
- I did **not** pixel-sample; colour/contrast statements are visual judgements of the captures, not measured values.

---

## 11. Regression test results

Every command was run without modifying application code. Harnesses were run **sequentially** (they use fixed debug ports).

| Command | Exit code | Result |
|---|---|---|
| `npm test` | **0** | **345 passed, 0 failed** |
| `npm run typecheck` | **0** | clean (node + web projects, 0 errors) |
| `npm run build` | **0** | built (renderer 1,559.53 kB JS / 45.37 kB CSS) |
| `node scripts/verify-phase3.mjs` | **0** | **67 passed, 0 failed** |
| `node scripts/verify-phase4.mjs` | **0** | **77 passed, 0 failed** |
| `node scripts/verify-phase5.mjs` | **0** | **108 passed, 0 failed** |
| `node scripts/verify-phase6b2.mjs` | **0** | **68 passed, 0 failed** |
| `node scripts/verify-phase6b3.mjs` | **0** | **38 passed, 0 failed** |
| `node scripts/verify-phase6c3.mjs` | **0** | **22 passed, 0 failed** |
| `node scripts/verify-phase6c4.mjs` | **0** | **60 passed, 0 failed** |
| `node scripts/verify-phase6c5.mjs` | **0** | **81 passed, 0 failed** (2 bridge-frozen failure-path checks remain uncounted, as documented) |

**No failures. No code was changed to make anything pass.** Each harness verified its own cleanup (the previous note count was restored in every run).

---

## 12. Issues ranked by severity

### Critical
None.

### High

**H1 — "Curled" edge is visually a no-op on its own.**
- **File/location:** `src/shared/paper.ts` (`PAPER_EDGES` includes `curled`); `src/renderer/src/styles/note.css` (no `.paper-edge--curled` rule — only `deckled`/`torn` have one); `src/renderer/src/components/PaperAppearancePopover.tsx` (renders four edge radios).
- **Observed behaviour:** `12-edge-curled-normal.png` is indistinguishable from `10-default-normal.png`. Selecting "Curled" changes no pixel until the separate "Curled Corners" detail is also switched on.
- **Why it matters:** the popover presents "Curled" as a peer of "Deckled"/"Torn", so a first-time user presses it, sees nothing, and concludes the control (or the feature) is broken.
- **Suggested correction:** either hide/rename the `curled` edge in the UI (e.g. label it "Curled (use with Curled Corners)") and/or make selecting it also enable the `curl` detail — or drop it from the edge radiogroup and keep the curl purely as a detail. (Any of these touches `paper.ts`/the popover and needs its own phase.)
- **Classification:** usability defect (the behaviour is documented, but it is user-visible and confusing).

### Medium

**M1 — Deckled and torn are hard to distinguish at small sizes.**
- **File/location:** `note.css` 181–187 (the two mask paths).
- **Observed behaviour:** clearly different at 760×600 (rounded vs jagged); close to indistinguishable at 180×140.
- **Why it matters:** the user cannot tell which edge is selected from the note alone on a small note.
- **Suggested correction:** increase the character difference (larger amplitude / higher frequency for torn; broader, rounder scallops for deckled) so the distinction survives down-scaling.
- **Classification:** usability improvement.

**M2 — Several detail toggles are so subtle they read as "did nothing".**
- **File/location:** `note.css` texture (191–193), fibres (196–198), ageing (202–207), depth (211–217).
- **Observed behaviour:** `13-texture-fibres-normal.png` and `14-ageing-depth-normal.png` barely differ from the default at a glance, especially on aged parchment at small sizes; curl is clearly visible by contrast.
- **Why it matters:** §4 of the prompt asks that each toggle have an "observable and understandable effect". Curl meets this; texture/fibres only just; ageing/depth on aged parchment do not clearly.
- **Suggested correction:** modestly raise the alpha of the ageing/depth/texture primitives (or make the in-note preview of a toggle more pronounced while it is being pressed).
- **Classification:** usability improvement.

**M3 — At 180×140 the panel (and the toolbar) require scrolling; the paper button is not visible without it.**
- **File/location:** `editor.css` 89–92 (`.format-toolbar` `max-height` + `overflow-y:auto`); `note.css` 521–544 (`.paper-popover`).
- **Observed behaviour:** at the minimum size the formatting bar compresses into a short scrolling strip and the `❧` button is the last wrapped item; opening the panel covers nearly the whole note and shows only the title and "Material" before scrolling.
- **Why it matters:** reachability is preserved (the C5 harness finds the button and every control), but discoverability suffers on the smallest notes.
- **Suggested correction:** consider a compact panel layout (single column, or a shorter heading) tuned for the minimum size. Optional; the current behaviour is functional.
- **Classification:** usability improvement.

**M4 — Appearance can be seen before it is on disk (documented limitation).**
- **File/location:** `NoteWindow.tsx` ~289–294; `noteManager.ts setNotePaper`; `noteRepository.ts`; `writeQueue.ts`.
- **Observed behaviour:** the preview is optimistic (before the IPC) and the disk write is debounced (~400 ms); an asynchronous disk-write failure is invisible to the renderer, which keeps showing the new appearance.
- **Why it matters:** on an abrupt exit or a silent write failure the on-screen appearance and the file can differ.
- **Suggested correction:** none in this phase — the prompt explicitly says to preserve the autosave architecture. Flagged so it is a known, accepted limitation.
- **Classification:** known limitation (by design).

### Low

**L1 — The worn-edge vignette is rectangular under an irregular silhouette.**
- `note.css` 241–249 (`.note::after`, `mix-blend-mode: multiply`, not masked). In principle a faint brown fringe could appear in the deckled/torn notches just outside the masked paper. Not visually objectionable in any capture; **not pixel-verified**.
- **Suggested correction:** if it ever becomes visible, move the vignette onto the masked `::before` or mask `.note::after` with the same `--edge-mask`.
- **Classification:** optional polish (low confidence).

**L2 — Material swatches inherit the currently selected edge.**
- `PaperAppearancePopover.tsx` 97–102 passes `edge: appearance.edge`, so the material row re-shapes when the edge changes, and a deckled/torn swatch gets a 22px `drop-shadow` (`note.css` 615–623).
- **Suggested correction:** pass `edge: 'straight'` for material swatches (and no edge for details), keeping the swatches a pure material preview.
- **Classification:** optional polish.

**L3 — `withPaper` is a full replacement.**
- `src/shared/paper.ts`. A partial payload resets the edge to `straight` and clears all details. This is safe only because every caller sends a complete payload (`PaperAppearancePopover` + `NoteWindow`), which C5 Test 7 verifies. Informational.
- **Classification:** by design (no change needed).

**L4 — Outer shadow is clipped at the window boundary.**
- `note.css` 78–80: straight-edge `box-shadow: 0 10px 22px` exceeds the 12px `.stage` padding (`note.css` 27–32), so the outermost shadow is clipped by the transparent window. Pre-existing (Phase 5); cosmetic.
- **Classification:** optional polish.

---

## 13. Recommended fixes grouped into future implementation stages

Ordered so each stage is independently reviewable. None is started by this audit.

**Stage 6C7 — Clarity of the edge/curl vocabulary (addresses H1).**
Make the "Curled" edge honest in the UI: either remove it from the edge radiogroup (leaving the curl purely a detail), relabel it as dependent on the Curled Corners detail, or fold it into the detail. Touches `paper.ts` vocabulary presentation and `PaperAppearancePopover.tsx` only; no rendering change required.

**Stage 6C8 — Edge distinctiveness at small sizes (addresses M1).**
Adjust the deckled/torn mask paths so the two remain distinguishable at 180×140. CSS-only (`note.css`). Re-run `verify-phase6c4.mjs` (which asserts the masks remain stretched and inside the viewBox).

**Stage 6C9 — Detail legibility (addresses M2, L2).**
Raise the ageing/depth/texture alphas modestly and make material swatches a pure material preview. CSS-only + a one-line prop change in `PaperAppearancePopover.tsx`. Re-run `verify-phase6c4.mjs` / `verify-phase6c5.mjs`.

**Stage 6CA — Minimum-size panel layout (addresses M3).**
A compact popover layout for 180×140. CSS-only (`note.css`); the C5 layout assertions (panel inside `.note`, internal scroll, 13 tabbable controls, grips reachable) must still hold.

**Stage 6CB — Optional polish (addresses L1, L4).**
Move/mask the worn-edge vignette and review the outer shadow budget. Only if desired; both are cosmetic.

*(The persistence timing behaviour (M4) is intentionally out of scope and should not be changed unless a future phase explicitly revisits the autosave architecture.)*

---

## 14. What was not tested or not verified

Stated explicitly, to avoid over-claiming:

- **No memory, CPU or frame-time measurements.** Performance statements in §9 are architectural observations, not measurements.
- **No pixel sampling.** "Distinct", "subtle" and "convincing" are visual judgements of the captures; no colour or contrast values were measured.
- **No full-desktop inspection.** The screenshots capture the note window's viewport, not the desktop, so the interaction of the paper/shadow with desktop icons and the wallpaper was not assessed.
- **The asynchronous disk-write failure path was not exercised end to end.** It cannot be reached through `setPaper()`; only its *semantics* were read from the code. The visible-failure path (a stubbed `setPaper`) could not be simulated because Electron freezes the `noteApi` bridge — the C5 harness records this and does not count those checks.
- **No `prefers-reduced-motion` verification was needed** — there are no animations or transitions in the paper CSS to suppress.
- **The `.note::after` vignette under an irregular silhouette (L1) was not pixel-verified;** the observation is that the vignette element is rectangular and is not masked with `--edge-mask`.
- **Multiple notes were opened during the C4/C5 harness runs, but I did not run a sustained many-notes open/close soak** to look for resource churn; §9's churn statement is from code inspection only.
- **No historical phase report, screenshot or transcript was altered.** The 21 new captures live in `scripts/screenshots/phase6c6-audit/`; the throwaway capture script lives outside the repository.

---

*End of Phase 6C6 audit. Inspection and reporting only — no code, CSS, tests, dependencies, schema or commits were changed. Awaiting review before any implementation.*
