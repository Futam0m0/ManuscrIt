# Phase 6C7 — Edge and Curl Vocabulary Correction

**Goal.** Present **Curled Corners** as an independent paper *detail*, not a selectable paper
*edge*, while keeping existing note files readable and round-tripping unchanged.

**Motivation.** The Phase 6C6 audit found (**H1**) that `curled` was part of the selectable
edge vocabulary but had no edge-rendering CSS of its own, so pressing "Curled" in the popover
changed nothing until the separate "Curled Corners" detail was also switched on. This phase
removes `curled` from the *choices the user is offered* without removing it from the *persisted
vocabulary*.

This phase changed no schema version, added no dependency, and did not touch the autosave queue,
the IPC architecture, the storage layout, or any unrelated paper setting or note behaviour.
No commit was made.

---

## 1. Files changed

Application code:

- `src/shared/paper.ts` — separated the **persisted** edge vocabulary from the **selectable**
  options:
  - kept `PaperEdgeId` and `PAPER_EDGES` exactly as before, so `curled` still validates and
    round-trips;
  - added `PaperEdgeChoiceId` (`'straight' | 'deckled' | 'torn'`), `PaperEdgeChoiceOption`, and
    `PAPER_EDGE_OPTIONS` — the three choices the picker offers, which deliberately excludes
    `curled`;
  - added `paperEdgeSelection(edge)` — the effective selected option for a stored edge
    (a real choice selects itself; the legacy `curled`, or anything unknown, reads as
    `straight`);
  - updated the module comment and the `PAPER_EDGES` doc comment to say `curled` is a
    compatibility value, not a user choice.
- `src/renderer/src/components/PaperAppearancePopover.tsx` — the edge radiogroup now iterates
  `PAPER_EDGE_OPTIONS` (three radios) and marks a radio selected with
  `paperEdgeSelection(appearance.edge)`. The Curled Corners detail toggle is unchanged. The
  header comment was updated. No accessibility, keyboard, label or layout change.
- `src/renderer/src/paperAppearance.ts` — **not changed.** `setMaterial`, `setEdge`, `setDetail`
  and `toggleDetail` already spread the current appearance and re-normalise it, so they already
  preserve the raw `edge` (including a legacy `curled`); `setEdge` already replaces it. No edit
  was necessary.
- `src/renderer/src/styles/note.css` — **not changed.** There was never a `.paper-edge--curled`
  rule; none is needed because `curled` is no longer selectable and its legacy rendering (no
  silhouette) is unchanged.

Tests:

- `src/shared/paper.test.mjs` — updated for the persisted/selectable split and the new helper.
- `src/renderer/src/paperAppearance.test.mjs` — added the legacy-`curled` helper tests.

Harness:

- `scripts/verify-phase6c5.mjs` — Test 4 now checks three edges (never Curled); Test 11's
  control count is 12 (was 13); a new Test 13 exercises a note stored with `edge: "curled"`;
  header and helper comments updated to say "three edges".
- `scripts/phase6c5-results.txt` — regenerated transcript of that (now modified) harness.

Documentation:

- `PHASE6C7_REPORT.md` — this report (new).

The transcripts and screenshots produced by the *unmodified* harnesses were restored to their
committed state after the verification runs, so no historical transcript or screenshot was
rewritten. Historical phase reports were not edited.

---

## 2. How persisted compatibility is preserved

The persisted vocabulary is untouched:

- `PaperEdgeId` still includes `'curled'`; `PAPER_EDGES` still ends with `Curled`.
- `isPaperEdge('curled')` is therefore still `true`, so `normalizePaper({ edge: 'curled' })`
  keeps `edge: 'curled'` and never rewrites it to another value.
- `paperFromStyle` reads a stored `paperEdge: "curled"` back exactly, and `withPaper` writes it
  back exactly. A legacy note therefore still round-trips byte-for-byte through the shared model.
- No schema version was changed and no stored field was renamed or dropped.

The user choices are separated, not substituted: `PAPER_EDGE_OPTIONS` is a *new* list holding
only `straight`, `deckled`, `torn`. Everything that validates or persists still uses
`PAPER_EDGES`; only the popover uses `PAPER_EDGE_OPTIONS`.

---

## 3. How legacy `curled` appears in the popover

For a note whose stored edge is `curled`:

- The **stored value is never changed** by opening the panel or by rendering the note.
- The note **renders exactly as before** (no silhouette, same as `straight`), because the stored
  value is passed through untouched to `paperClasses`.
- The edge selector shows **three radios** (Straight, Deckled, Torn). `Curled` is not among them.
- **Straight shows as the selected radio**, computed by `paperEdgeSelection(appearance.edge)`
  (`curled` → `straight`). This is an *effective-selection mapping only*: it decides which radio
  looks chosen and does **not** rewrite `appearance.edge`, so the note keeps storing `curled`.
- The **Curled Corners detail toggle is not auto-enabled**; it stays off unless the user turns it
  on.
- The selector is never left with no selected option: exactly one of the three radios is always
  marked.

Verified live in the harness (Test 13): a note applied with `edge: "curled"` yields an edge
radiogroup of `["Straight:true","Deckled:false","Torn:false"]`, three radios in total, the paper
class still `paper-edge--curled`, and the Curled Corners detail `pressed="false"`.

---

## 4. Confirmation that material/detail changes preserve legacy `curled`

`setMaterial`, `setDetail` and `toggleDetail` build the next appearance as
`normalizePaper({ ...appearance, … })`, changing only their own axis. Because
`normalizePaper` keeps a valid `curled` edge, the stored `curled` is carried through every
material change and every detail toggle/set.

Verified:

- Unit (`paperAppearance.test.mjs`): "a legacy curled edge is preserved by a material change"
  and "a legacy curled edge is preserved by toggling (or setting) any detail" (all five
  details). "the legacy curled edge does not turn the curled-corner detail on by itself".
- Harness (Test 13): after changing the material the file on disk still reads
  `paperEdge: "curled"` (`{"edge":"curled","material":"vellum"}`); after toggling a detail it
  still reads `paperEdge: "curled"` (`{"edge":"curled","fibres":true}`).

The application source for these helpers was **not modified** — the behaviour was already
correct and is now locked down by tests.

---

## 5. Confirmation that explicit edge selection replaces it

`setEdge(appearance, chosen)` sets the edge field to the chosen value; because the chosen value
is a real edge id, `normalizePaper` keeps it and the stored `curled` is replaced.

Verified:

- Unit (`paperAppearance.test.mjs`): "explicitly selecting an edge replaces the legacy curled
  value" — choosing `straight`, `deckled` and `torn` each replaces `curled`.
- Harness (Test 13): after pressing Deckled the file on disk reads `paperEdge: "deckled"`
  (`"deckled"`), and the picker marks `Deckled` as the selected radio.

---

## 6. Tests added and results

New / updated unit tests (all pass):

`src/shared/paper.test.mjs`:

- "the persisted edge vocabulary is the approved ids and labels, straight first" (renamed; still
  `['straight','deckled','torn','curled']`).
- "the selectable edges are Straight, Deckled and Torn - never Curled" (new) — asserts
  `PAPER_EDGE_OPTIONS` is exactly `['straight','deckled','torn']`, first entry is the default,
  and it contains no `curled`.
- "a legacy stored curled edge stays valid and keeps its own value" (new) — `paperFromStyle`,
  `isPaperEdge('curled')`, `normalizePaper({edge:'curled'})`, and the curl detail staying off.
- "paperEdgeSelection reads the stored edge as one of the three choices" (new) — each choice
  selects itself; `curled`/`undefined`/unknown map to `straight`.
- Updated the frozen-vocabulary tests to include `PAPER_EDGE_OPTIONS`.

`src/renderer/src/paperAppearance.test.mjs` (replacing the single old curl test with seven):

- "the curled corner detail is a setting of its own, independent of the edge".
- "a legacy curled edge is preserved by a material change".
- "a legacy curled edge is preserved by toggling (or setting) any detail".
- "the legacy curled edge does not turn the curled-corner detail on by itself".
- "explicitly selecting an edge replaces the legacy curled value".
- "mapping a legacy edge to its selected radio never rewrites the appearance".
- "a legacy curled appearance round-trips through the helpers and back to a style".

Harness additions/changes (`scripts/verify-phase6c5.mjs`):

- Test 4 now asserts three edge radios in order (`['Straight','Deckled','Torn']`), that they are
  radios, focusable, single-selection, and that choosing an edge never switches the Curled
  Corners detail on (the four-edge list and the "Curled" press were removed).
- Test 11's minimum-size control count is now 12 (four materials + three edges + five details).
- Test 13 (new) — the legacy `curled` note: renders with `paper-edge--curled`; the picker offers
  three edges and never Curled; Straight reads as selected; the Curled Corners detail stays off;
  a material change preserves `curled` on disk; a detail toggle preserves `curled` on disk; an
  explicit Deckled choice replaces it; the picker then marks Deckled.

Existing paper helper and save-state tests continue to pass (the save bookkeeping half of
`paperAppearance.test.mjs` is unchanged and green).

`npm test`: **354 tests passed, 0 failed** (exit code 0).

---

## 7. Full verification results

Each command's own exit code is reported below. The Trae shell wrapper may itself report a
non-zero status after an Electron harness has exited 0; where that happened, the harness's own
exit code (printed by the harness) is reported separately and is the authoritative one.

| Check | Result | Harness exit code |
| --- | --- | --- |
| `npm test` | 354 passed, 0 failed | exit 0 (npm) |
| `npm run typecheck` | clean (`typecheck:node` + `typecheck:web`) | exit 0 |
| `npm run build` | built successfully | exit 0 |
| Phase 6C5 harness (`node scripts/verify-phase6c5.mjs`) | 90 passed, 0 failed | exit 0 |
| Phase 6C4 harness | 60 passed, 0 failed | exit 0 |
| Phase 6C3 harness | 22 passed, 0 failed | exit 0 |
| Phase 6B3 harness | 38 passed, 0 failed | exit 0 |
| Phase 6B2 harness | 68 passed, 0 failed | exit 0 |
| Phase 5 harness | 108 passed, 0 failed | exit 0 |
| Phase 4 harness | 77 passed, 0 failed | exit 0 |
| Phase 3 harness | 67 passed, 0 failed | exit 0 |
| `git diff --check` | no whitespace errors | exit 0 |

`git diff --check` reported only `core.autocrlf` LF→CRLF notices (this checkout has
`core.autocrlf = true`), which are not whitespace errors — consistent with the baseline
behaviour.

**Diff review.** `git diff --stat` after restoring the untouched artifacts:

```
 scripts/phase6c5-results.txt                       |  40 ++++++--
 scripts/verify-phase6c5.mjs                        | 101 ++++++++++++++++++---
 src/renderer/src/components/PaperAppearancePopover.tsx  |  20 ++--
 src/renderer/src/paperAppearance.test.mjs          |  92 +++++++++++++++----
 src/shared/paper.test.mjs                          |  56 +++++++++++-
 src/shared/paper.ts                                |  53 +++++++++--
 6 files changed, 307 insertions(+), 55 deletions(-)
```

Only C7-related application code, its tests, the C7-modified 6C5 harness (and its regenerated
transcript), and this report changed. `src/renderer/src/paperAppearance.ts`, `note.css`, the
schema and every other harness are untouched.

---

## 8. Deviations, limitations, and unresolved concerns

- **No deviation from the required user-facing behaviour.** The picker offers Straight, Deckled
  and Torn; Curled Corners remains a separate detail toggle; legacy `curled` is preserved but
  read as Straight.
- **Design choice (as allowed by the brief).** Compatibility was preserved by *adding* a separate
  selectable list (`PAPER_EDGE_OPTIONS`) rather than by deleting `curled` from `PAPER_EDGES`. The
  brief explicitly required the ability to read and round-trip `paperEdge: "curled"`, which a
  deletion would not have provided.
- **`paperAppearance.ts` was intentionally left unchanged.** Its helpers already preserve the raw
  edge; the requirements for material/detail preservation were already satisfied and are now
  covered by tests rather than by a code change. This avoids an unnecessary edit.
- **No CSS change.** A legacy `curled` note paints no silhouette, exactly as before. Because
  `curled` is no longer selectable, no `.paper-edge--curled` rule is needed; adding one would be
  an unrelated visual improvement and is out of scope for C7.
- **The popover's effective-selection mapping is verified live**, because Node's type-stripping
  cannot load `.tsx`. The mapping logic itself (`paperEdgeSelection`) is unit-tested, and its
  on-screen effect (Straight marked for a legacy note) is asserted in the 6C5 harness against the
  real built application.
- **Not addressed here (deliberately deferred to later phases):** deckled vs torn being hard to
  distinguish at small sizes (M1 → 6C8), subtle detail effects and material swatches inheriting
  the current edge (M2/L2 → 6C9), the popover covering a minimum-size note (M3 → 6CA), and the
  rectangular vignette / clipped shadow (L1/L4 → 6CB). C7 made **no** unrelated visual change.
- **No unresolved concern.** All required checks pass; each harness reported its own exit code
  (0), distinct from any shell-wrapper status.

Stop here: not committed, and Phase 6C8 was not started.
