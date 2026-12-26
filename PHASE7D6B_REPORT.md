# Phase 7D6B — Low-Risk Post-Redesign Cleanup Report

**Scope implemented:** only the approved low-risk items from `PHASE7D6A_CLEANUP_AUDIT.md` —
stale comment/documentation fixes, relocation of the stylesheet-contract tests, and removal of
the obsolete stain helpers. The deferred helpers were **not** touched.

**Baseline commit:** `3a49543eec234c315d86f6a711e0fb7da5dea2b7`
**Commit made:** none. The working tree is uncommitted.

---

## 1. Files modified, created, deleted

### Modified (7)
| File | Change |
|---|---|
| `src/renderer/src/styles/note.css` | Stale comment: palette inset "8px" → "14px". |
| `scripts/verify/harness.mjs` | Removed the deleted-popover / nonexistent `setPreview` prose; describes the Quill palette. |
| `scripts/verify/paper.mjs` | Header description updated; `sectionPopover` renamed to `sectionQuillPalette` (definition + call site). |
| `src/renderer/src/paperAppearance.ts` | Header docstring: dropped the deleted popover; describes the palette and material-only preview. |
| `src/renderer/src/paperAppearance.test.mjs` | Header docstring: "the rules the popover depends on" → "the rules the appearance helpers depend on". |
| `README.md` | Removed the deleted `PaperAppearancePopover.tsx`; fixed the test-file listing; corrected the paper-controls description; corrected persistence to `style.paperMaterial`. |
| `package.json` | `test` script: `paperSurface.test.mjs` → `noteStyles.test.mjs`. |

### Created (1)
| File | Purpose |
|---|---|
| `src/renderer/src/noteStyles.test.mjs` | Relocated stylesheet-contract tests (see §3). |

### Deleted (2)
| File | Reason |
|---|---|
| `src/renderer/src/paperSurface.ts` | Obsolete per-note stain-anchor helpers; imported by nothing but its own test. |
| `src/renderer/src/paperSurface.test.mjs` | Its stain half tested only the module above; its stylesheet half was relocated first. |

---

## 2. Summary of each change

1. **`note.css`** — the `.quill-palette` doc block said "…down to 8px above the note's bottom
   edge" while the rule sets `bottom: 14px` (and the same block already said "a 14px inset").
   Corrected to 14px. No rule changed.
2. **`harness.mjs`** — `applyAppearance`'s doc comment referenced "the popover" and
   "`setPreview` in paper.mjs", neither of which exists. Rewritten to state that the palette
   offers only the material, so no edge/detail control remains to drive. No code changed.
3. **`paper.mjs`** — header's "6C5 popover" origin note rewritten to "6C5 the paper-appearance
   controls … have since become the Quill writing-settings palette (Phase 7D5)". The function
   `sectionPopover` renamed to `sectionQuillPalette` at its definition (line ~986) and its single
   call site (line ~1754). **Assertions and behaviour unchanged.**
4. **`paperAppearance.ts`** — header docstring only (confirmed comment-only in §6): dropped
   "paper-appearance popover (Phase 6C5B)", "The popover changes one thing at a time", and
   "the popover only ever offers real ids"; added an accurate note that the palette now offers
   only the material while legacy values are carried through. No exported symbol changed.
5. **`paperAppearance.test.mjs`** — one docstring line: "the rules the popover depends on" →
   "the rules the appearance helpers depend on". No test body changed.
6. **`README.md`** — four edits: (a) the Paper-appearance feature paragraph now describes a
   material chosen from the Quill palette, with legacy edge/detail fields preserved but no longer
   offered/drawn; (b) the unit-test table row for `paperSurface.test.mjs` replaced with
   `noteStyles.test.mjs`; (c) the component tree line for the deleted `PaperAppearancePopover.tsx`
   replaced with the active `QuillPalette.tsx`; (d) the persistence section now says the material
   is validated with `normalizePaperMaterial()` and stored as `style.paperMaterial` (was
   "material, edge and details … stored as `style.paper`"). Accurate historical notes elsewhere
   were left in place.
7. **`package.json`** — the explicit `test` file list now names `noteStyles.test.mjs` instead of
   the deleted `paperSurface.test.mjs`, so the relocated tests run under `npm test`.

---

## 3. Where the stylesheet-contract tests were relocated

The still-valid assertions were moved into a new dedicated file,
**`src/renderer/src/noteStyles.test.mjs`**, which reads `./styles/note.css` and pins:

- `.note__paper` uses `cover`, `center` and `no-repeat`;
- no `paper-material--` / `paper-edge--` / `paper-detail--` recipe remains;
- no `mask-image`, `--edge-mask`, `clip-path` or `data:image/svg` silhouette remains;
- `.stage`/`.note` reintroduce no `padding` / `border` / `border-radius` / `box-shadow` / `margin`;
- a legacy note with no paper fields still reads as the default tokens
  (`paper-material--aged-parchment paper-edge--straight`).

The assertions are copied verbatim from `paperSurface.test.mjs` L100–141 — **not weakened**. The
file is registered in `package.json`'s `test` script and is executed by the runner (name appears
in §5 results).

---

## 4. Confirmation that the deferred helpers were untouched

All deferred symbols are still present and unmodified (verified by grep + `git diff`):

- `src/renderer/src/paperAppearance.ts`: `setEdge`, `setDetail`, `toggleDetail` — present.
- `src/shared/paper.ts`: `withPaper`, `PAPER_EDGE_OPTIONS`, `paperEdgeSelection`,
  `isPaperDetailId`, `PAPER_DETAIL_IDS` — present.
- Their associated tests in `paper.test.mjs` and `paperAppearance.test.mjs` still pass unchanged
  (e.g. "setEdge changes only the edge", "withPaper writes the material, edge and all five detail
  booleans", "the selectable edges are Straight, Deckled and Torn – never Curled").

Compatibility code also untouched: `schemaVersion: 1`; `normalizePaper`, `paperFromStyle`,
`withPaperMaterial`, `paperClasses`; `PAPER_EDGES`, `PAPER_DETAILS` and their validation; the
`paperEdge` / `paperDetails` legacy fields and unknown note fields; the material-only IPC/preload/
storage/autosave/note-manager path; the four WebP assets and attribution.

`git diff` of `paperAppearance.ts` confirms the only hunks are inside the file's leading `/** … */`
docstring — no code line changed.

---

## 5. Test / typecheck / build / verification results

| Command | Result |
|---|---|
| `npm test` | **359 passed, 0 failed** (was 366; −7 obsolete stain tests, +5 relocated stylesheet tests, all green) |
| `npm run typecheck` | **exit 0** (node + web projects) |
| `npm run build` | **exit 0** — 4 WebP emitted: `aged-parchment`, `weathered-parchment`, `vellum`, `handmade-paper` |
| `node scripts/verify/desktop.mjs` | **44 passed, 0 failed** |
| `node scripts/verify/editor.mjs` | **142 passed, 0 failed** |
| `node scripts/verify/dashboard.mjs` | **21 passed, 0 failed** |
| `node scripts/verify/paper.mjs` | **146 passed, 0 failed** — Section 3 now runs as "the quill writing-settings palette" |
| `node scripts/verify/smoke.mjs` | **38 passed, 0 failed** |
| `npm run verify` equivalent | **391 passed, 0 failed** (44 + 142 + 21 + 146 + 38) |
| `git diff --check` | **exit 0** — only the repo's usual LF→CRLF notices, no whitespace errors |

Confirmations requested by the brief:

- **All existing relevant tests still pass** — 359/359 unit, 391/391 harness checks.
- **Relocated stylesheet tests execute under `npm test`** — the five contract tests appear in the
  runner output ("the paper layer is one covering image…", "the stylesheet carries no material,
  edge or detail recipe any more", "no mask, clip path or inline silhouette cuts the paper",
  "the note and the stage leave no margin, border, radius or shadow…", "a legacy note with no
  paper fields still reads as the default material tokens").
- **No references to the deleted stain helpers remain** — grep for `paperSurface` across the repo
  (excluding historical `PHASE*.md`) returns only the intentional origin note in the new test's
  header. `STAIN_COUNT`, `stainPositions`, `stainVars` are gone from `src/` and `scripts/`.
- **No deferred helper or compatibility code was removed** — see §4.
- **All four WebP assets still build correctly** — confirmed in the build output above.

---

## 6. Failures and limitations

- **None.** No test, typecheck, build or harness failure occurred.
- Minor note: the harnesses (and `npm test`) print a benign `LF will be replaced by CRLF` warning
  from Git; this is the repository's existing line-ending configuration and not an error.
- The harnesses were run individually (equivalent to `npm run verify`) so each result could be
  reported separately. Zombie Electron processes were cleared before each run.

---

## 7. `git diff --stat`

```
 README.md                                 |  17 ++--
 package.json                              |   2 +-
 scripts/verify/harness.mjs                |   7 +-
 scripts/verify/paper.mjs                  |  11 +--
 src/renderer/src/paperAppearance.test.mjs |   2 +-
 src/renderer/src/paperAppearance.ts       |  20 ++---
 src/renderer/src/paperSurface.test.mjs    | 141 ------------------------------
 src/renderer/src/paperSurface.ts          |  96 --------------------
 src/renderer/src/styles/note.css          |   2 +-
 9 files changed, 31 insertions(+), 267 deletions(-)
```

Plus one new untracked file created this phase: `src/renderer/src/noteStyles.test.mjs`.

---

## 8. `git status`

```
On branch main
Your branch is up to date with 'origin/main'.

Changes not staged for commit:
	modified:   README.md
	modified:   package.json
	modified:   scripts/verify/harness.mjs
	modified:   scripts/verify/paper.mjs
	modified:   src/renderer/src/paperAppearance.test.mjs
	modified:   src/renderer/src/paperAppearance.ts
	deleted:    src/renderer/src/paperSurface.test.mjs
	deleted:    src/renderer/src/paperSurface.ts
	modified:   src/renderer/src/styles/note.css

Untracked files:
	PHASE7D6A_CLEANUP_AUDIT.md
	src/renderer/src/noteStyles.test.mjs

no changes added to commit
```

---

## 9. Commit hash

- **Current commit hash: `3a49543eec234c315d86f6a711e0fb7da5dea2b7`** — **unchanged**.
- **No commit was made.** The changes remain in the working tree, staged for the user's review.

**Stop.** Phase 7D6C has not been started.
