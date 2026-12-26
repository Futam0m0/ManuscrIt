# Phase 7D6A — Post-Redesign Cleanup Audit

**Type:** inspection only. No application file was modified, renamed, deleted or created
(apart from this report). No formatter, linter autofix or codemod was run.

**Baseline commit:** `3a49543eec234c315d86f6a711e0fb7da5dea2b7` (branch `main`)
**`git status` before the audit:** clean (no modified, staged or untracked files).
**`git status` after the audit:** clean — the only new path is this report, which is untracked
and is not an application file.

---

## 1. Executive summary

Phase 7D5 replaced the old paper-appearance popover with the Quill writing-settings palette and
reduced paper persistence to the **material only**. The application is functionally consistent:
the note is a full-window parchment rectangle with no edges, details, masks or stains, and the
palette stores just `style.paperMaterial`.

The audit found three categories of leftovers:

1. **Confirmed obsolete — safe to remove (low risk).**
   - `src/renderer/src/paperSurface.ts` — the per-note stain-anchor helpers. It is imported by
     **nothing but its own test**; `.note__paper` no longer reads any `--stain-*` custom property.
   - `src/renderer/src/paperSurface.test.mjs` — its stain half tests only the module above. Its
     second half (a stylesheet contract) still asserts the *current* design and partially
     duplicates the runtime harness, so it should be **relocated, not simply deleted**.
   - **Stale prose** in five places describing the deleted popover / `setPreview` / 8 px palette
     inset / a `style.paper` field that does not exist.

2. **Potentially obsolete — needs a decision (medium risk).** The edge/detail vocabulary in
   `src/shared/paper.ts` and three helpers in `src/renderer/src/paperAppearance.ts`
   (`setEdge`, `setDetail`, `toggleDetail`) have **no runtime consumer** but are pinned by unit
   tests and — more importantly — several of the same symbols are still used **internally** by
   the runtime path (`normalizePaper` → `paperClasses`, driven by `setMaterial`). They cannot be
   removed naively without rewriting the material path.

3. **Must be preserved.** The material vocabulary/writers, `paperClasses`, the note schema,
   the legacy `paperEdge`/`paperDetails`/unknown-field round-tripping, the four WebP assets and
   their attribution, and the entire verification surface for the current design.

No obsolete CSS selectors, no unused imports, no duplicate helpers, no redundant IPC/API code and
no deleted-but-still-referenced components were found (the popover component itself was already
removed in 7D5). The functional risk of the whole cleanup is low; the main hazard is
**test churn** around the edge/detail helpers.

---

## 2. Files and directories inspected

Renderer (paper feature):
- `src/renderer/src/paperSurface.ts` (96 lines, full read)
- `src/renderer/src/paperSurface.test.mjs` (full read)
- `src/renderer/src/paperTextures.ts` (27 lines, full read)
- `src/renderer/src/paperAppearance.ts` (183 lines, full read)
- `src/renderer/src/paperAppearance.test.mjs` (483 lines, full read)
- `src/renderer/src/components/NoteWindow.tsx` (471 lines, full read)
- `src/renderer/src/components/QuillPalette.tsx` (344 lines, full read)
- `src/renderer/src/editor/FormatToolbar.tsx` (168 lines, full read)
- `src/renderer/src/styles/note.css` (442 lines, full read)
- `src/renderer/src/styles/editor.css` (359 lines, full read)
- `src/renderer/src/styles/dev.css`, `dashboard.css` (scanned for paper selectors)

Shared / main / preload:
- `src/shared/paper.ts` (363 lines, full read)
- `src/shared/paper.test.mjs` (referenced by grep)
- `src/shared/noteFile.ts`, `src/shared/notes.ts`, `src/shared/richText.ts`,
  `src/shared/illuminatedInitials.ts` (reference checks)
- `src/preload/index.ts` (paper lines read)
- `src/renderer/src/types/global.d.ts` (paper lines read)
- `src/main/windows/noteManager.ts` (lines ~420–450 read)
- `src/main/storage/autosave.test.mjs`, `noteRepository.ts` (reference checks)

Scripts:
- `scripts/verify/paper.mjs` (~1755 lines; header, section index, `sectionPopover`, legacy
  sections, grip checks read)
- `scripts/verify/harness.mjs` (stale-comment region read)
- `scripts/verify/desktop.mjs`, `editor.mjs`, `dashboard.mjs`, `smoke.mjs` (grep-scanned)

Documentation:
- `README.md` (paper references read)
- `PHASE7D1_ARCHITECTURE_REPORT.md`, `PHASE7B_PAPER_SIMPLIFICATION_REPORT.md`,
  `PHASE7D5_REPORT.md`, `PHASE6C7_REPORT.md`, `PHASE7C_*` (grep-scanned for
  `PaperAppearancePopover`, `paperSurface`, `setPreview`)
- `package.json` (`test`/`verify` scripts)

Reference method: `grep` across `src/`, `scripts/` and `*.md` for `paperSurface`, `stain`,
`PaperAppearancePopover`, `setPreview`, `popover`, `paper-edge--`, `paper-detail--`,
`paper-material--`, `--stain-`, `mask-image`, `clip-path`, and each exported paper symbol.

---

## 3. Confirmed obsolete code (with exact paths and line references)

### 3.1 `src/renderer/src/paperSurface.ts` — the stain-anchor helpers

- **Lines:** whole file, `1–96`. Key exports: `STAIN_COUNT` (L17), `StainPosition` (L24),
  `StainVars` (L31), `hashNoteId` (L38), `makeRandom` (L51), `stainPositions` (L69),
  `stainVars` (L89).
- **What it does today:** derives three deterministic stain anchor positions per note id
  (FNV-1a hash + mulberry32 PRNG) and returns them as `--stain-1-x … --stain-3-y` CSS custom
  properties, which the old paper layer consumed to scatter stains/ageing marks.
- **Why it is believed obsolete:** the redesigned `.note__paper` is a single covering `<img>`
  (`background-size: cover`) showing a bundled WebP. Verified:
  - `grep` for `--stain-`, `mask-image`, `clip-path` across `src/renderer/**/*.css` → **no
    matches**;
  - `grep` for `paperSurface|stainPositions|stainVars|STAIN_COUNT|hashNoteId|makeRandom`
    across all of `src/` → matches only inside `paperSurface.ts` and `paperSurface.test.mjs`.
- **References:** exactly one importer — `paperSurface.test.mjs` (L22–25). No import in
  `NoteWindow.tsx`, `QuillPalette.tsx`, preload, main, shared or any verify script.
- **Legacy-note impact:** none. The helpers are pure functions over a *note id*; they never read
  or write persisted note data, so removing them cannot change how an existing `.note.json`
  loads or round-trips.
- **Runtime impact:** none. Nothing renders their output.

### 3.2 `src/renderer/src/paperSurface.test.mjs` — split verdict

The file has two jobs:

- **(a) Stain-derivation tests (≈ L34–96).** They assert `stainPositions`/`stainVars` behaviour.
  **Obsolete** — they test only §3.1. Remove together with the module.
- **(b) Stylesheet-contract tests (≈ L98–141).** They assert against `note.css` that:
  - `.note__paper` is `cover` / `center` / `no-repeat` (L100–106);
  - no `paper-material--` / `paper-edge--` / `paper-detail--` recipe survives (L108–114);
  - no `mask-image` / `clip-path` / `data:image/svg` / `--edge-mask` (L116–121);
  - `.stage`/`.note` carry no padding/border/radius/shadow (L123–…).

  These assertions still describe the **current** design and overlap with `paper.mjs` §2
  (rendering) and the `note.css` comments. They are legitimate regression coverage. **Do not
  delete them blindly.** The implementation phase should **relocate** this half into a
  remaining stylesheet test (e.g. into `paperAppearance.test.mjs` or a small dedicated
  `styles.test.mjs`) before removing the file.
- **References:** loaded by `npm test` via the `.mjs` glob; listed in `README.md` L110.

### 3.3 Stale prose (documentation/comments describing removed features as current)

| Location | Text | Correction |
|---|---|---|
| `src/renderer/src/styles/note.css` L325–326 | "…down to **8px** above the note's bottom edge" | The actual inset is **14px** (`bottom: 14px`, L345). The same comment block already says "a 14px inset clears them" at L333 — it contradicts itself. |
| `scripts/verify/harness.mjs` L335–338 | "the edge and the five details the popover still offers preview on screen… a harness drives those through the note's own popover instead (see `setPreview` in paper.mjs)" | Point-inaccurate: there is no popover, and **`setPreview` does not exist** in `paper.mjs` (grep → no match). |
| `scripts/verify/paper.mjs` L6 | "…the three phase-specific paper harnesses (6C3 persistence and IPC, **6C4 rendering, 6C5 popover**)" | Historical origin note; the popover is gone. Harmless but misleading if read as current scope. |
| `scripts/verify/paper.mjs` L985 + call site L1753 | function `sectionPopover(...)` / `await sectionPopover(...)` | The function now drives the **Quill palette** (its own `log()` already says "the quill writing-settings palette", L987). The **name** is the only stale part. |
| `src/renderer/src/paperAppearance.ts` L2, L5, L16 | "the choices a user makes in the paper-appearance popover (Phase 6C5B)"; "The popover changes one thing at a time"; "the popover only ever offers real ids" | The popover was deleted in 7D5; only `setMaterial` remains in use. |
| `src/renderer/src/paperAppearance.test.mjs` L8 | "These lock down the rules **the popover** depends on" | Same removal. |
| `README.md` L110 | `| src/renderer/src/paperSurface.test.mjs | Paper CSS variables and surface classes |` | Lists a soon-obsolete test. |
| `README.md` L169 | `PaperAppearancePopover.tsx  # the paper material / edge / detail controls` | The component is **already deleted**; the line documents a file that no longer exists. |
| `README.md` L290–292 | "The chosen **material, edge and details** travel over `setPaper` … stored as `style.paper`" | Wrong on two counts: only the **material** travels (`{ paper: materialId }`), and it is stored as `style.paperMaterial`, not `style.paper`. |
| `README.md` L32–33 | "…edge style (straight, deckled, torn) and detail…" | Describes edge/detail as current user-facing paper features; they are no longer offered. |

All of the above are **comment/doc text only** — no runtime behaviour is attached. They are the
lowest-risk tier of the cleanup.

---

## 4. Potentially obsolete code requiring a decision

These symbols are **not referenced by runtime code** but are referenced by unit tests (and, in
one case, by historical reports). Removing them means editing those tests — a behavioural-green
decision the implementation phase must make explicitly.

### 4.1 `src/renderer/src/paperAppearance.ts`

| Symbol | Lines | Current role | References (non-test / test) | Decision |
|---|---|---|---|---|
| `setMaterial` | ~L49–52 | Builds a complete appearance with a new material; used by `QuillPalette.tsx` L329 | **runtime: QuillPalette** | **KEEP (active).** |
| `setEdge` | L55–57 | Returns appearance with a different edge | runtime: none / test: `paperAppearance.test.mjs` L80,108,114,217,258 | Candidate to remove **with its tests**. |
| `setDetail` | L60–66 | Sets one detail boolean | runtime: none / test: `paperAppearance.test.mjs` L81,120,122,134,141,175,199,263 | Candidate to remove **with its tests**. |
| `toggleDetail` | L69–71 | Flips one detail (calls `setDetail`) | runtime: none / test: `paperAppearance.test.mjs` L82,148,152,162,166,194,208,260 | Candidate to remove **with its tests**. |
| `PaperSaveState`, `paperSaveState`, `beginPaperSave`, `settlePaperSave` | L~90–183 | Save bookkeeping (last accepted material, in-flight saves) | runtime: `NoteWindow.tsx` | **KEEP (active).** |

- **What they do:** pure builders returning a *complete* `PaperAppearance` (material + edge +
  all five details) so one change never resets another axis.
- **Why possibly obsolete:** since Phase 7D5 the UI can only change the material; the edge and
  details are no longer selectable, so nothing in the running renderer calls these three.
- **Reference caveat:** the *reason* they return complete appearances ("`withPaper()` fills in a
  default for any field a payload leaves out") is only meaningful because `withPaper` exists —
  and `withPaper` is itself test-only (§4.2). The three helpers and their test form a closed
  test-only cluster.
- **Legacy-note impact:** none directly (pure functions). **Runtime impact:** none.
- **Risk:** removing them is trivial runtime-wise, but it deletes ~40 assertions that also pin
  the *legacy-`curled`* invariants. Recommendation: remove the three helpers **and** the
  now-orphaned portions of `paperAppearance.test.mjs`, keeping the save-bookkeeping tests.

### 4.2 `src/shared/paper.ts` — edge vocabulary, detail ids, `withPaper`

| Symbol | Lines | Runtime consumer? | Notes |
|---|---|---|---|
| `PAPER_MATERIALS`, `DEFAULT_PAPER_MATERIAL`, `normalizePaperMaterial`, `isPaperMaterial` | L? / L188 / L276 / L219 | **yes** (QuillPalette, noteManager) | **KEEP.** |
| `DEFAULT_PAPER`, `PaperAppearance`, `PaperMaterialId` | L206 / L179 / L? | **yes** | **KEEP.** |
| `normalizePaper` | L252 | **yes** — via `setMaterial` (L51) and `paperClasses` (L355) | **KEEP.** |
| `paperFromStyle` | L289 | **yes** — noteManager L444 area, NoteWindow, autosave.test | **KEEP.** |
| `withPaperMaterial` | L332 | **yes** — noteManager L41/444, autosave.test L124 | **KEEP.** |
| `paperClasses` | L354–363 | **yes** — `NoteWindow.tsx` L354 | **KEEP.** Emits `paper-edge--<edge>` + `paper-detail--<id>` classes (see §5). |
| `PAPER_EDGES` | L82–87 | **indirect** — `isPaperEdge` (L224) → `normalizePaper` (L258) | **KEEP unless `normalizePaper` is rewritten.** Load-bearing for validation. |
| `isPaperEdge` | L224 | **indirect** — `normalizePaper` | **KEEP** for the same reason. |
| `DEFAULT_PAPER_EDGE` | L190 | **indirect** — `normalizePaper` L258 | **KEEP.** |
| `PAPER_DETAILS` | L129–135 | **yes** — `paperClasses` L358, `isPaperDetailId` | **KEEP.** |
| `DEFAULT_PAPER_DETAILS` | L193 | **indirect** — `normalizePaper` (via detail defaults) | **KEEP.** |
| `PaperEdgeId`, `PaperDetailId` (types) | L58, L117 | **yes** — `PaperAppearance.edge`, `PaperDetailOption.id` | **KEEP.** |
| `PAPER_EDGE_OPTIONS` | L94–98 | **no** / test-only (`paper.test.mjs`, `paperAppearance.test.mjs`) | Candidate to remove (picker no longer exists). Removes the "three choices" concept. |
| `paperEdgeSelection` | L108–112 | **no** / test-only | Candidate to remove with `PAPER_EDGE_OPTIONS`. |
| `withPaper` | L309–317 | **no** / test-only (`paper.test.mjs` ~L352–438, `paperAppearance.test.mjs` L235) | Candidate to remove. Superseded by `withPaperMaterial`. |
| `isPaperDetailId` | L229 | **no** / test-only (`paper.test.mjs` L141–151) | Candidate to remove (only `normalizeDetail` is used at runtime). |
| `PAPER_DETAIL_IDS` | L138–140 | **no** / test-only (`paper.test.mjs` L109,130,694) | Candidate to remove. |
| UI-only types `PaperEdgeChoiceId`, `PaperEdgeOption`, `PaperEdgeChoiceOption`, `PaperDetailOption` | L61,63,68,119 | only typing + tests | Remove only with their owning constants. |

- **Why possibly obsolete:** with the popover gone, the "pick an edge / toggle a detail" surface
  and its data (`PAPER_EDGE_OPTIONS`, `paperEdgeSelection`, `withPaper`) are unused by the app.
- **Why the *whole* edge/detail vocabulary must NOT be stripped:** `normalizePaper` — reachable at
  runtime through `setMaterial` — validates/stores `edge` and `details`, and `paperClasses` emits
  the edge/detail class names. Removing `PAPER_EDGES`/`isPaperEdge`/`DEFAULT_PAPER_EDGE` or
  `PAPER_DETAILS` would require rewriting `normalizePaper` and `PaperAppearance`, which risks
  changing how legacy notes normalise. **Recommendation: keep validation, remove only the
  genuinely unused *selector* helpers.**
- **Legacy-note impact:** for the *candidates* above, none (they are pure builders/validators not
  on the persistence path). For the *kept* symbols, they are the compatibility guarantee.
- **Runtime impact:** for the candidates, none. Their tests must be trimmed in the same change.

---

## 5. Code that must be preserved for compatibility

Do **not** touch these in 7D6B (beyond the prose fixes in §3.3):

1. **Note schema & migration.** `schemaVersion: 1` in `src/shared/noteFile.ts`; the
   `paperEdge` / `paperDetails` / unknown-style-field round-tripping. `normalizePaper` and
   `paperFromStyle` deliberately read legacy fields and never invent or erase them.
2. **Material-only persistence.** `withPaperMaterial` (writes only `style.paperMaterial`),
   `setNotePaper` in `src/main/windows/noteManager.ts` (~L438–449), the `note:set-paper` IPC and
   the `setPaper(paper: PaperMaterialId)` preload surface (`src/preload/index.ts` L82–83;
   `global.d.ts` L30–31). Tests that pin "no legacy field is invented" (`paper.test.mjs`,
   `autosave.test.mjs`, `paper.mjs` L612–613, L637–638, L677–678, L1176–1190) **must stay**.
3. **`paperClasses` and its emitted classes.** `NoteWindow.tsx` L354 renders
   `note__paper ${paperClasses(paper)}`, which still produces `paper-edge--<edge>` (and any
   enabled `paper-detail--<id>`) even though no CSS matches them. `paper.mjs` asserts the exact
   class strings (L584, L691, L747, L1567, L1657, L1702). This is intentional legacy carrying —
   keep the mapping and the assertions.
4. **The four WebP assets + attribution.** `src/renderer/src/paperTextures.ts`
   (`PAPER_TEXTURE_URLS`) and the bundled WebP; the attribution record must remain. `QuillPalette`
   and `NoteWindow` both import the map.
5. **The preservation/conversion test coverage.** All checks in `paper.mjs` §4 (legacy paper
   fields, legacy `curled`) and the corresponding unit tests.
6. **Current visual/UX invariants:** full-window parchment (`cover`/`center`/`no-repeat`, reaches
   every boundary), the Quill dropdown behaviour, the seven toolbar controls, the 180×140
   minimum with palette scrolling, and **all eight** resize grips reachable.
7. **Desktop attachment / window management / storage / autosave / IPC / dashboard** — out of
   scope by instruction and unmodified.

---

## 6. CSS cleanup opportunities

Findings are modest — the 7D5 redesign already removed the edge/detail recipes.

- **No obsolete selectors found.** `grep` for `paper-material--`, `paper-edge--`,
  `paper-detail--`, `--stain-`, `mask-image`, `clip-path`, `popover` across
  `src/renderer/**/*.css` → **no matches**. `paperSurface.test.mjs` already pins the absence of
  these recipes (L108–121). There is no `.paper-popover__*` styling left.
- **One stale comment** (not a rule): `note.css` L325–326 says "8px above the note's bottom
  edge"; the rule is `bottom: 14px` (L345) and the same block says 14px at L333. Fix the prose.
- **`editor.css` `.format-toolbar` (L96–109):** already free of border/radius/background
  (Correction 1). Its individual button/swatch/field rules (L~120–305) remain active. No dead
  rules spotted.
- **`dashboard.css` / `dev.css`:** gradients, radii and shadows present there belong to the
  dashboard and dev panel, not the note, and are active. Not paper leftovers — leave alone.
- **Comments that describe the *current* design correctly** (`note.css` L28, L42, L66–67: "no
  border, radius or shadow… a clean rectangle") should **stay** — they are accurate.
- **Preserve:** `.note__paper` (full-window covering image), `.quill-palette` rules (including
  the `z-index: 4` / 14px insets), the toolbar control rules, and the eight `.note__handle` rules.

No duplicate or overridden paper rules were found.

---

## 7. Verification-script cleanup opportunities

`scripts/verify/*.mjs` are harnesses over the **built** app; the checks themselves are current
and valuable. The only issues are **naming/prose**, plus one already-stale reference.

- **`harness.mjs` L335–338** — comment references a `popover` and a `setPreview` that no longer
  exist. Prose fix only.
- **`paper.mjs` L6** — header still lists "6C5 popover" as part of what this harness replaced.
  Prose/历史 note; safe to reword.
- **`paper.mjs` L985 / L1753** — function `sectionPopover` now tests the Quill palette. Rename to
  e.g. `sectionQuillPalette` for clarity (rename + call site only; no assertion changes).
- **`README.md` L110 / L169 / L290–292 / L32–33** — see §3.3.

**Checks to KEEP unchanged** (all are current and double as regression coverage):
full-window paper coverage (`paper.mjs` §2), the four-material grid selection + material-only
persistence (L612–613, L1176–1190), last-write-wins and visible-save-failure, legacy field
preservation incl. legacy `curled` (§4, L1607–1709), the absence of any edge/detail control
(L283–284, L1042–1050), Quill open/close and the three sections, the seven toolbar controls
(L1031–1035), the 180×140 minimum with palette scrolling, **all eight grips reachable**
(`gripsReachability`, added in 7D5 Correction 3), and the editor/drag regression section.
`desktop.mjs`, `editor.mjs`, `dashboard.mjs` and `smoke.mjs` contain **no** popover/paper-surface
references (grep → no matches) and need no cleanup.

No check was found to be outdated, duplicated or misleading in a way that would justify
weakening coverage.

---

## 8. Risks and possible regressions

| Risk | Severity | Mitigation |
|---|---|---|
| Removing the stylesheet-contract half of `paperSurface.test.mjs` loses the "no recipe / no mask" guarantee | Medium | **Relocate** those assertions before deleting the file (§3.2). |
| Removing `setEdge`/`setDetail`/`toggleDetail` (and the `withPaper`/`PAPER_EDGE_OPTIONS` cluster) tumbles the test suite and the legacy-`curled` invariants | Medium | Remove helpers **and** their now-orphaned tests in the same, deliberate change; keep save-bookkeeping and legacy-field tests. |
| Accidentally stripping the **runtime** edge/detail vocabulary (`PAPER_EDGES`, `isPaperEdge`, `DEFAULT_PAPER_EDGE`, `PAPER_DETAILS`, `DEFAULT_PAPER_DETAILS`) instead of only the selector helpers | **High** if attempted | These are used by `normalizePaper`/`paperClasses`; leave them. Only `PAPER_EDGE_OPTIONS`/`paperEdgeSelection`/`withPaper`/`isPaperDetailId`/`PAPER_DETAIL_IDS` are runtime-dead. |
| Touching anything on the persistence path (`withPaperMaterial`, `setNotePaper`, IPC) could break legacy compatibility | High | Explicitly out of scope; §5 lists these as preserve-only. |
| Removing WebP assets or their attribution | High | Explicitly forbidden; §5 item 4. |
| Renaming `sectionPopover` without updating the call site | Low | Rename function + L1753 caller together; run `paper.mjs`. |
| Prose-only edits accidentally reflowing code | Low | Comment-only edits; re-run `git diff --check` and `npm test`/`typecheck`. |

No application behaviour change is expected from the §3 removals. The §4 decisions are the only
place where behaviour *tests* (not the app) change.

---

## 9. Proposed cleanup plan (lowest → highest risk)

1. **Prose fixes (no code paths):** `note.css` L325–326 (8px → 14px);
   `harness.mjs` L335–338 (drop popover/`setPreview`); `paper.mjs` L6 header;
   `paperAppearance.ts` L2/L5/L16 and `paperAppearance.test.mjs` L8 (drop "popover");
   `README.md` L110, L169, L290–292, L32–33.
2. **Rename `sectionPopover` → `sectionQuillPalette`** in `paper.mjs` (function + call site).
3. **Relocate the stylesheet-contract assertions** out of `paperSurface.test.mjs` into a
   remaining stylesheet test.
4. **Delete `paperSurface.ts` and `paperSurface.test.mjs`** (module + relocated test removed).
   Re-run `npm test`.
5. **Decide & execute the test-only helper removal** (`setEdge`/`setDetail`/`toggleDetail`,
   `withPaper`, `PAPER_EDGE_OPTIONS`/`paperEdgeSelection`, `isPaperDetailId`, `PAPER_DETAIL_IDS`,
   and their UI-only types) **together with** the affected tests in `paper.test.mjs` and
   `paperAppearance.test.mjs`, keeping all legacy-field and save-bookkeeping tests. Re-run
   `npm test`, `npm run typecheck`.
6. **Verification:** `npm run build`, then `npm run verify` (`desktop` → `editor` → `dashboard` →
   `paper` → `smoke`), one harness at a time; `git diff --check`; update `README.md` test/
   component tables and any phase report references.

Steps 1–4 are low risk and independent. Step 5 is the only one that changes tests and should be
done deliberately, after the user confirms the §4 decisions.

---

## 10. Files that would be modified in the implementation phase

**Definitely (prose / rename / relocation / removal):**
- `src/renderer/src/styles/note.css` (comment L325–326 only)
- `scripts/verify/harness.mjs` (comment L335–338)
- `scripts/verify/paper.mjs` (header comment L6; rename `sectionPopover` L985 + call L1753)
- `src/renderer/src/paperAppearance.ts` (docstrings L2/L5/L16) — *and, if step 5 is approved, the
  `setEdge`/`setDetail`/`toggleDetail` bodies*
- `src/renderer/src/paperAppearance.test.mjs` (docstring L8; *if step 5 approved, trim the
  edge/detail tests*)
- `src/shared/paper.ts` (*if step 5 approved: remove `PAPER_EDGE_OPTIONS`, `paperEdgeSelection`,
  `withPaper`, `isPaperDetailId`, `PAPER_DETAIL_IDS`, and orphaned types*)
- `src/shared/paper.test.mjs` (*if step 5 approved: trim the corresponding tests*)
- `README.md` (L32–33, L110, L169, L290–292)

**Files deleted:**
- `src/renderer/src/paperSurface.ts`
- `src/renderer/src/paperSurface.test.mjs` (after its stylesheet half is relocated)

**Files created:**
- the relocation target for the stylesheet-contract test (name TBD — a new small
  `styles.test.mjs` under `src/renderer/src/`, or an addition to `paperAppearance.test.mjs`).

**Explicitly NOT touched:** `paperTextures.ts` and the WebP assets/attribution; `noteFile.ts`;
`autosave`/`noteRepository`/`writeQueue`; `noteManager.ts` and the paper IPC; the preload/global
type surface; `NoteWindow.tsx`, `QuillPalette.tsx`, `FormatToolbar.tsx` (except any incidental
comment); `editor.css`'s active rules; `desktop.mjs`, `editor.mjs`, `dashboard.mjs`, `smoke.mjs`;
historical `PHASE*_REPORT.md` and attribution records.

---

## Verification of this phase

- `git status` **before**: clean.
- `git status` **after**: clean — no tracked application file modified; the sole untracked path is
  this report (`PHASE7D6A_CLEANUP_AUDIT.md`).
- **No application file was modified, renamed, deleted or created.**
- **Commit hash:** `3a49543eec234c315d86f6a711e0fb7da5dea2b7`.

**Stop.** Phase 7D6B implementation has not been started.
