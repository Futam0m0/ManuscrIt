# Phase 7D6C — Medium-Risk Paper Compatibility Cleanup Audit

**Type:** read-only audit. No source file, test, `package.json`, documentation, CSS or asset was
modified, and no commit was made.

---

## 1. Baseline commit and Git status

- **Commit hash:** `b992a5d09be2ba2427312b68c924b3b0a93391d8`
- **Branch:** `main` (up to date with `origin/main`)
- **`git status`:** `nothing to commit, working tree clean` (no tracked or untracked changes;
  the 7D6B work is committed)

The audit started from a clean tree and ended from a clean tree (§9).

---

## 2. Every audited symbol and its usage

Reference method: whole-repository grep (all of `src/`, `scripts/`, docs) for each symbol, plus a
grep restricted to non-test files to separate runtime use from test use.

### 2.1 `src/renderer/src/paperAppearance.ts`

| Symbol | Definition | Non-test (runtime) references | Test references |
|---|---|---|---|
| `setEdge` | L55–57 | **none** | `paperAppearance.test.mjs` L50, 80, 108, 114, 217, 258 |
| `setDetail` | L60–66 | **none** | `paperAppearance.test.mjs` L49, 81, 120, 122, 134, 141, 175, 199, 259, 263 |
| `toggleDetail` | L69–71 (calls `setDetail`) | **none** | `paperAppearance.test.mjs` L53, 82, 148, 152, 162, 166, 194, 197, 208, 260 |

The only runtime caller in this module is `setMaterial` (L50) — the file's own header confirms the
palette now offers only the material. `QuillPalette.tsx` imports **only** `setMaterial`
(L19, used L329); it does not import `setEdge`/`setDetail`/`toggleDetail`. The save-bookkeeping
exports (`PaperSaveState`, `paperSaveState`, `beginPaperSave`, `settlePaperSave`) are runtime-used
by `NoteWindow.tsx` and are **not** part of this audit.

### 2.2 `src/shared/paper.ts`

| Symbol | Definition | Non-test (runtime) references | Test references |
|---|---|---|---|
| `withPaper` | L309–317 | **none** | `paper.test.mjs` L40, 350–448, 770–793; `paperAppearance.test.mjs` L44, 235 |
| `PAPER_EDGE_OPTIONS` | L94–98 | **none** (only consumed by `paperEdgeSelection`, itself test-only) | `paper.test.mjs` L29, 83, 87, 90, 93, 270–271, 692, 701 |
| `paperEdgeSelection` | L108–112 | **none** | `paper.test.mjs` L38, 268–278; `paperAppearance.test.mjs` L42, 227 |
| `isPaperDetailId` | L229–231 | **none** | `paper.test.mjs` L32, 141, 147, 151 |
| `PAPER_DETAIL_IDS` | L138–140 | **none** | `paper.test.mjs` L28, 109, 130, 694 |

**Associated types/constants used by these helpers:**

| Type | Definition | Used by | Runtime use? |
|---|---|---|---|
| `PaperEdgeId` | L58 | `PaperAppearance.edge`, `PAPER_EDGES`, `isPaperEdge`, `DEFAULT_PAPER_EDGE`, `setEdge` | **Yes** (kept regardless) |
| `PaperEdgeChoiceId` | L61 | `PaperEdgeChoiceOption.id`, `paperEdgeSelection` | No — orphaned if the two go |
| `PaperEdgeOption` | L63 | `PAPER_EDGES` | **Yes** (via `isPaperEdge`) |
| `PaperEdgeChoiceOption` | L68 | `PAPER_EDGE_OPTIONS` | No — orphaned if it goes |
| `PaperDetailId` | L117 | `PAPER_DETAILS` (`PaperDetailOption.id`), `isPaperDetailId`, `setDetail`/`toggleDetail` | **Yes** (via `PAPER_DETAILS`) |
| `PaperDetailOption` | L119 | `PAPER_DETAILS` | **Yes** |
| `StyleWithPaper` | L172 | return type of `withPaper` **and** `withPaperMaterial` | **Yes** (kept regardless) |

**Important neighbours that are NOT deferred and ARE runtime-load-bearing:**

- `PAPER_EDGES` (L82) → `isPaperEdge` (L225) → `normalizePaper` (L258). Runtime.
- `PAPER_DETAILS` (L129) → `paperClasses` (L358) and `isPaperDetailId` (L230). Runtime.
- `DEFAULT_PAPER_EDGE` (L190) → `normalizePaper` (L258). Runtime.
- `DEFAULT_PAPER_DETAILS` (L193) → `DEFAULT_PAPER` (L209) → `NoteWindow.tsx`. Runtime.
- `normalizePaper`, `paperFromStyle`, `withPaperMaterial`, `paperClasses`, `normalizePaperMaterial`,
  `isPaperMaterial`, `isPaperEdge` — all runtime.

**Per-symbol answers to the five audit questions:**

1. **Production/runtime consumer?** None of the eight has one.
2. **Only referenced by tests?** Yes for all eight.
3. **Legacy participation (read/validate/normalize/round-trip)?** No for all eight. The runtime
   path reads/normalises/writes legacy fields through `normalizePaper`, `paperFromStyle`,
   `withPaperMaterial` and `paperClasses` — none of which calls any deferred symbol. `isPaperEdge`
   (which validates the legacy `curled` edge) is **not** deferred.
4. **Would removal require changing other helpers / public types?**
   - `setEdge`, `setDetail`, `toggleDetail`: no.
   - `withPaper`: no (`StyleWithPaper` is retained by `withPaperMaterial`).
   - `PAPER_EDGE_OPTIONS` + `paperEdgeSelection`: **coupled** — they must go together, and doing so
     orphans `PaperEdgeChoiceId` and `PaperEdgeChoiceOption`.
   - `isPaperDetailId`, `PAPER_DETAIL_IDS`: no (`PaperDetailId`/`PaperDetailOption` stay, kept alive
     by the runtime `PAPER_DETAILS`).
5. **Do associated tests protect compatibility or obsolete UI?** Mixed — see §4.

---

## 3. Compatibility analysis

**Legacy note JSON.** An older note may carry `style.paperEdge` (including `"curled"`) and
`style.paperDetails` (five optional booleans). These are read and normalised by:

- `paperFromStyle` (L289) → `normalizePaper` (L252), which validates the edge with `isPaperEdge`
  (using `PAPER_EDGES`) and the material with `isPaperMaterial`, and coerces each detail with the
  private `normalizeDetail`.
- `withPaperMaterial` (L332) — the **material-only** writer on the persistence path — carries the
  legacy edge and details through **untouched** (spread only, no normalisation of those fields).
- `paperClasses` (L354) still emits `paper-edge--<edge>` (and enabled `paper-detail--<id>`)
  classes, so a legacy value round-trips visually as a class even though no CSS paints it.

**None of the eight deferred symbols appears in that chain.** Removing every one of them would
leave legacy reading, validation, normalisation, round-tripping and the `curled` edge entirely
intact, because those guarantees are carried by `PAPER_EDGES`, `PAPER_DETAILS`, `isPaperEdge`,
`isPaperMaterial`, `DEFAULT_PAPER_EDGE`, `DEFAULT_PAPER_DETAILS`, `normalizePaper`,
`paperFromStyle`, `withPaperMaterial` and `paperClasses` — all outside the audit's scope and all
runtime-used.

**Schema and unknown fields.** `schemaVersion: 1` is untouched by all eight symbols.
`withPaper` writes the three paper fields but is not invoked anywhere; the runtime writer
(`withPaperMaterial`) preserves unknown/future style fields via spread, and that is unaffected.
`withPaper`'s own "preserves unknown fields" test (paper.test.mjs L370) is mirrored by the runtime
`withPaperMaterial` test.

**Material-only IPC / autosave.** The chain `QuillPalette → setMaterial → noteApi.setPaper →
noteManager.setNotePaper → withPaperMaterial → noteRepository.update → WriteQueue` never touches a
deferred symbol. No deferred symbol touches `note:set-paper`, the preload surface, or autosave.

**Conclusion:** from a *data-compatibility* standpoint, **none of the eight is necessary to preserve
existing note data.** The reason to be cautious is not the data path but the **tests** attached to
them (several encode the legacy-`curled` / "never offer curled" / no-mutation invariants), per §4.

No schema migration is recommended, and no legacy field should be deleted.

---

## 4. Test analysis

Classification keys: **RT** = current runtime behaviour · **LC** = legacy compatibility guarantee ·
**UI** = obsolete UI/helper behaviour · **RED** = redundant coverage.

### 4.1 `src/renderer/src/paperAppearance.test.mjs`

| Lines | Test | Class | Notes |
|---|---|---|---|
| L77 | every helper returns the complete appearance the note is saved with | RT + UI | `setMaterial` half is runtime; `setEdge`/`setDetail`/`toggleDetail` half is UI |
| L85 | a bare partial is still normalised into a complete appearance | RT | documents why `setMaterial` calls `normalizePaper` |
| L95 | setMaterial changes only the material | RT | |
| L108 | setEdge changes only the edge | UI | |
| L120 | setDetail changes only the named detail | UI | |
| L132 | each of the five details can be turned on and off independently | UI | |
| L146 | all five details can be on at once… | UI | |
| L160 | toggleDetail flips exactly one switch… | UI | |
| L174 | the curled corner detail is a setting of its own, independent of the edge | UI + RT | uses `setDetail` but asserts the runtime `paperClasses` mapping |
| L181 | a legacy curled edge is preserved by a material change | **LC** | via `setMaterial` — runtime path; keep |
| L191 | a legacy curled edge is preserved by toggling (or setting) any detail | **LC** | helper-encoded; invariant also covered by `withPaperMaterial`/autosave |
| L204 | the legacy curled edge does not turn the curled-corner detail on by itself | **LC** | helper-encoded |
| L215 | explicitly selecting an edge replaces the legacy curled value | UI | `setEdge` only |
| L223 | mapping a legacy edge to its selected radio never rewrites the appearance | UI | `paperEdgeSelection` policy |
| L232 | a legacy curled appearance round-trips through the helpers and back to a style | **LC** | uses `withPaper` + `setMaterial`; the runtime round-trip is covered by `withPaperMaterial` (paper.test.mjs L480–489 region) |
| L245 | a value outside the shared vocabulary falls back to the default, never through | RT | via `setMaterial` |
| L254 | no helper mutates the appearance it is handed | RT + UI | `setMaterial` half is RT |
| L311–483 | the save-bookkeeping tests (8 tests) | **RT** | driven exactly as `NoteWindow.tsx` drives them |

### 4.2 `src/shared/paper.test.mjs`

| Lines | Test | Class | Notes |
|---|---|---|---|
| L46, L59 | material vocabulary | RT | |
| L69 | the persisted edge vocabulary… straight first | RT | `PAPER_EDGES` |
| L81 | the selectable edges are Straight, Deckled and Torn - never Curled | UI | `PAPER_EDGE_OPTIONS`; encodes the "never offer curled" policy |
| L98 | the edge ids are unique and machine-safe | RT | `PAPER_EDGES` |
| L108 | the five details are the approved ids and labels, all off by default | RT + RED | `PAPER_DETAILS`/`DEFAULT_PAPER_DETAILS` are RT; the `PAPER_DETAIL_IDS` order assertion is the UI part |
| L129 | every detail id is unique and machine-safe | UI | `PAPER_DETAIL_IDS` only |
| L138 | the guards accept exactly the closed vocabularies | RT + UI | `isPaperMaterial`/`isPaperEdge` are RT; the `isPaperDetailId` lines are UI |
| L157, L161 | every material/edge id is accepted by normalisePaper | RT | |
| L258 | a legacy stored curled edge stays valid and keeps its own value | **LC** | runtime (`isPaperEdge`, `normalizePaper`) |
| L268 | paperEdgeSelection reads the stored edge as one of the three choices | UI | policy |
| L300, L315, L330, L343 | `paperFromStyle` reading/malformed/valid/no-mutation | RT | |
| L352, L370, L406, L414, L428, L437 | the six `withPaper` tests | UI (+ LC at L437) | L437 ("round-trips through paperFromStyle", legacy `curled`) encodes a legacy guarantee; the rest are obsolete-helper behaviour — redundant with the `withPaperMaterial` tests |
| L459, L465 | `normalizePaperMaterial` | RT | |
| L689, L697 | every vocabulary array / option object is frozen | RT + UI | includes `PAPER_EDGE_OPTIONS` and `PAPER_DETAIL_IDS` |
| L770, L787 | `withPaper` returns fresh, mutable objects / editable copy | UI | obsolete-helper behaviour, redundant with the equivalent `normalizePaper` RT tests |

**Summary of test classification.** The bulk of the tests attached to the deferred symbols are
**UI** (obsolete helper behaviour). A minority are **LC** (legacy-`curled` preservation,
"never offer curled", the `withPaper` legacy round-trip) — but in every LC case the *underlying
runtime guarantee is independently covered* by a non-deferred test
(`withPaperMaterial` in paper.test.mjs, the legacy note tests in autosave.test.mjs, and
`normalizePaper`/`paperFromStyle` tests). No compatibility guarantee would become **entirely
uncovered** by removal; some **helper-contract** assertions would simply disappear with their
helper.

---

## 5. Recommendation table

| Symbol | Runtime usage | Compatibility role | Recommendation | Risk |
|---|---|---|---|---|
| `setEdge` (paperAppearance.ts L55) | None | None — a pure, non-persisted preview builder | **DEFER** | Low |
| `setDetail` (L60) | None | None — pure preview builder | **DEFER** | Low |
| `toggleDetail` (L69) | None | None — pure preview builder | **DEFER** | Low |
| `withPaper` (paper.ts L309) | None | Writes the three paper fields, but is **not** on the persistence path (superseded by `withPaperMaterial`) | **DEFER** | Low |
| `PAPER_EDGE_OPTIONS` (L94) | None | Encodes the "`curled` is never offered" policy | **DEFER** | Low |
| `paperEdgeSelection` (L108) | None | Encodes the legacy `curled` → `straight` mapping | **DEFER** | Low |
| `isPaperDetailId` (L229) | None | None — a pure validator not used by `normalizePaper` | **REMOVE** | Low |
| `PAPER_DETAIL_IDS` (L138) | None | None — a derived id list; `paperClasses` iterates `PAPER_DETAILS` instead | **REMOVE** | Low |

### Justifications

- **`setEdge` / `setDetail` / `toggleDetail` — DEFER.** Each is a pure builder with no runtime
  caller and no persistence role, so removing all three **cannot affect old notes**. They are
  deferred rather than removed because their tests (paperAppearance.test.mjs L191, L204, L215)
  assert the legacy-`curled` invariants and the no-mutation contract; deleting them is a
  deliberate *test-consolidation* decision (remove helper **and** the now-orphaned assertions in
  one change), not a drive-by cleanup. The equivalent *runtime* guarantee is already covered by
  `setMaterial` (L181) and by `withPaperMaterial`/autosave.
- **`withPaper` — DEFER.** Runtime-dead and superseded by `withPaperMaterial`. Removing it is
  data-safe (`StyleWithPaper` is retained by `withPaperMaterial`), but it would delete the
  three-field writer's tests, one of which (L437) asserts a legacy-`curled` round-trip. Defer
  pending that consolidation.
- **`PAPER_EDGE_OPTIONS` + `paperEdgeSelection` — DEFER.** Both are runtime-dead, but they encode
  the compatibility *policy* ("`curled` stays persisted but is never offered; a stored `curled`
  reads as Straight"). Removing them is coupled (they must go together) and would orphan the
  `PaperEdgeChoiceId` / `PaperEdgeChoiceOption` types and delete the policy tests. **Low risk to
  data**, but keep the policy discoverable for now.
- **`isPaperDetailId` — REMOVE.** A pure type-guard with **no** runtime caller:
  `normalizePaper` uses the private `normalizeDetail`, and nothing else consults it. It has no
  legacy or persistence role. Its only test lines (paper.test.mjs L141, L147, L151) live inside
  "the guards accept exactly the closed vocabularies", whose `isPaperMaterial`/`isPaperEdge`
  assertions (the runtime guards) would remain. Removal is data-neutral.
- **`PAPER_DETAIL_IDS` — REMOVE.** A derived array (`PAPER_DETAILS.map(d => d.id)`) with no
  runtime consumer. Its facts are carried by `PAPER_DETAILS` (which is runtime and separately
  frozen). Removal would drop three narrow assertions (order, uniqueness, frozen) that are
  trivially implied by `PAPER_DETAILS`. Data-neutral.

> Note on the brief's caution — "do not classify a symbol as obsolete merely because the current
> interface no longer exposes it": every recommendation above rests on **runtime-reference
> analysis plus compatibility analysis**, not on UI exposure. `PAPER_EDGES`, `PAPER_DETAILS`,
> `isPaperEdge`, `DEFAULT_PAPER_EDGE`, `DEFAULT_PAPER_DETAILS` are equally "not exposed" yet are
> **KEEP (runtime)**, because they are load-bearing — the same test applied to the deferred eight
> shows they are not.

---

## 6. Proposed low-risk cleanup candidates

Only two symbols pass both tests — *no runtime consumer* **and** *no compatibility/policy role*:

1. **`isPaperDetailId`** (paper.ts L229–231) — remove the function and the three `isPaperDetailId`
   assertions in paper.test.mjs L141/L147/L151 (`isPaperMaterial`/`isPaperEdge` assertions stay).
2. **`PAPER_DETAIL_IDS`** (paper.ts L138–140) — remove the constant and its three assertions
   (paper.test.mjs L109 order, L130 uniqueness, L694 frozen). The `PAPER_DETAILS` assertions stay.

Both are **data-neutral**: neither is read by the renderer, the main process, the preload, the
autosave path, or the `paper.mjs` verify harness, and neither influences how a legacy note is
read. Even so, both require editing an existing test file, so they are candidates for a **future,
explicitly approved** cleanup phase, not this audit.

**Not candidates (would touch compatibility semantics):** `setEdge`, `setDetail`, `toggleDetail`,
`withPaper`, `PAPER_EDGE_OPTIONS`, `paperEdgeSelection` — see §7.

---

## 7. Explicitly deferred items and reasons

| Item | Reason it is deferred |
|---|---|
| `setEdge`, `setDetail`, `toggleDetail` | Runtime-dead, but their tests pin the legacy-`curled` preservation and no-mutation contracts; removal must be bundled with a test-consolidation decision. |
| `withPaper` | Superseded by `withPaperMaterial`; its tests include a legacy-`curled` round-trip. Removing it is data-safe but deletes compatibility-adjacent assertions. |
| `PAPER_EDGE_OPTIONS` | Encodes the "`curled` is persisted but never offered" policy; coupled with `paperEdgeSelection`. |
| `paperEdgeSelection` | Encodes the legacy `curled` → `straight` mapping shown to the (now-removed) picker. |
| `PaperEdgeChoiceId`, `PaperEdgeChoiceOption` types | Coupled to the two above; must not be removed independently. |
| **ALL**: schema migration, legacy-field removal, changes to `normalizePaper` / `paperFromStyle` / `withPaperMaterial` / `paperClasses` / `PAPER_EDGES` / `PAPER_DETAILS` / `isPaperEdge` / `DEFAULT_PAPER_*` | Out of scope; these are the runtime compatibility surface and must be preserved. |

No deferred helper should be removed in a low-risk phase without first deciding how its tests are
retired.

---

## 8. Verification results

- **Tests run (read-only, unchanged tree):** `npm test` →
  ```
  ℹ tests 359
  ℹ pass 359
  ℹ fail 0
  ```
  (Actual output captured; no test was modified.)
- No autofix, formatter, or migration command was run.
- No source file, test, `package.json`, README, CSS, asset or credit was touched.

---

## 9. Final Git status and commit hash

- **`git status`:** `nothing to commit, working tree clean` (identical to the opening state —
  the audit created and modified **no** tracked or untracked files other than this report).
- **Commit hash:** `b992a5d09be2ba2427312b68c924b3b0a93391d8` — **unchanged**.
- **No commit was made.**

**Stop.** No recommendation has been implemented. Phase 7D6D has not been started.
