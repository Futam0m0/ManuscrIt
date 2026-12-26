# Phase 7D6D — Remove Two Unused Paper Helpers

Narrow cleanup implementation. Removed exactly two runtime-dead symbols identified as safe
cleanup candidates by the Phase 7D6C audit: `isPaperDetailId` and `PAPER_DETAIL_IDS`.

**No commit was made. Phase 7D6E was not started. The six deferred helpers were left untouched.**

---

## 1. Baseline

| Item | Value |
| --- | --- |
| Commit hash | `b992a5d09be2ba2427312b68c924b3b0a93391d8` |
| Branch | `main` |
| Working tree at start | clean apart from the untracked `PHASE7D6C_AUDIT_REPORT.md` (the prior phase's deliverable) |

The hash was re-verified unchanged after the edits (see §8).

---

## 2. Files changed

Two files only:

| File | Change |
| --- | --- |
| `src/shared/paper.ts` | Removed the `PAPER_DETAIL_IDS` constant and the `isPaperDetailId` function (10 lines deleted). |
| `src/shared/paper.test.mjs` | Removed the two imports and the five assertions that referenced the removed symbols; two assertions were re-sourced from `PAPER_DETAILS` so the underlying vocabulary stays verified (`6 insertions, 19 deletions` combined). |

`git diff --stat`:

```
 src/shared/paper.test.mjs | 15 ++++++---------
 src/shared/paper.ts       | 10 ----------
 2 files changed, 6 insertions(+), 19 deletions(-)
```

No other tracked file was touched. `PHASE7D6C_AUDIT_REPORT.md` remains an untracked artifact from the previous phase and was **not** modified by this phase.

---

## 3. Symbols and assertions removed

### 3.1 `src/shared/paper.ts`

**`PAPER_DETAIL_IDS`** — the derived id array:

```ts
/** The detail ids alone, in the same order, for iteration that needs no labels. */
export const PAPER_DETAIL_IDS: readonly PaperDetailId[] = Object.freeze(
  PAPER_DETAILS.map((detail) => detail.id)
)
```

**`isPaperDetailId`** — the detail type-guard:

```ts
/** True when `value` is one of the five detail ids. */
export function isPaperDetailId(value: unknown): value is PaperDetailId {
  return typeof value === 'string' && PAPER_DETAILS.some((option) => option.id === value)
}
```

Both definitions and their doc comments are gone. `PaperDetailId` and `PaperDetailOption` remain (still required by `PAPER_DETAILS`).

### 3.2 `src/shared/paper.test.mjs`

Imports removed (unused after the edits): `PAPER_DETAIL_IDS`, `isPaperDetailId`.

Assertions removed:

| Location (test) | Removed assertion | Kind |
| --- | --- | --- |
| "the five details are the approved ids and labels…" | `assert.deepEqual(PAPER_DETAIL_IDS, [...])` | ordering assertion — **re-sourced** to `PAPER_DETAILS.map((d) => d.id)` |
| "every detail id is unique and machine-safe" | `assert.equal(new Set(PAPER_DETAIL_IDS).size, PAPER_DETAIL_IDS.length)` | uniqueness assertion — **re-sourced** to `PAPER_DETAILS.map((d) => d.id)` |
| "the guards accept exactly the closed vocabularies" | `for (const detail of PAPER_DETAILS) assert.ok(isPaperDetailId(detail.id))` | `isPaperDetailId` only |
| "the guards accept exactly the closed vocabularies" | `assert.equal(isPaperDetailId('parchment'), false)` | `isPaperDetailId` only |
| "the guards accept exactly the closed vocabularies" | `assert.equal(isPaperDetailId(bad), false, …)` | `isPaperDetailId` only |
| "every exported vocabulary array is frozen at runtime" | `assert.ok(Object.isFrozen(PAPER_DETAIL_IDS), …)` | frozen-array assertion |

A now-stale half of a comment was also corrected: `// A material is not an edge is not a detail, and nothing unknown slips through.` → `// A material is not an edge, and nothing unknown slips through.`

**Why two assertions were re-sourced rather than deleted.** The brief allows removing assertions that *directly depend on the derived array*, but also requires that the `PAPER_DETAILS` vocabulary keep verifying "their IDs and labels". `PAPER_DETAIL_IDS` was merely `PAPER_DETAILS.map((detail) => detail.id)`, so mapping over `PAPER_DETAILS` preserves the identical id-order and id-uniqueness coverage while dropping the dependency on the removed constant. The test blocks were edited narrowly; no whole test was deleted.

---

## 4. Coverage retained

The following guarantees remain covered and passing:

- **All five detail definitions present, with correct IDs and labels** — "the five details are the approved ids and labels…" still deep-equals the id list and the label list from `PAPER_DETAILS`.
- **Detail ids unique and machine-safe** — "every detail id is unique and machine-safe" still checks uniqueness and the `[a-z][a-z-]*` fragment shape.
- **`PAPER_DETAILS` immutable** — "every exported vocabulary array is frozen at runtime" still asserts `Object.isFrozen(PAPER_DETAILS)`; "every option object inside the vocabularies is frozen" still iterates `PAPER_DETAILS`.
- **`isPaperEdge` accepts all legacy edge ids incl. `"curled"`** — untouched.
- **Invalid edge values normalise safely** — untouched (`normalizePaper` / `paperFromStyle` tests).
- **`normalizePaper` and `paperFromStyle` preserve valid legacy paper settings** — untouched.
- **`withPaperMaterial` changes only the material, preserving legacy edge/details and unknown style fields** — untouched.
- **Autosave and persistence compatibility tests** — untouched.

The runtime vocabulary that actually drives rendering and compatibility — `PAPER_EDGES`, `PAPER_DETAILS`, `PAPER_EDGE_OPTIONS`, `paperEdgeSelection`, `isPaperEdge`, `isPaperMaterial`, `normalizePaper`, `paperFromStyle`, `withPaper`, `withPaperMaterial`, `paperClasses`, `DEFAULT_PAPER_EDGE`, `DEFAULT_PAPER_DETAILS`, `DEFAULT_PAPER` — was **not** modified.

---

## 5. Verification results

All commands were actually executed and their output observed.

### 5.1 `npm test`

```
ℹ tests 359
ℹ suites 0
ℹ pass 359
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 3830.6786
```

**359 passed, 0 failed.** The total is unchanged from the pre-phase 359 because no `test(...)` block was removed — only assertions inside existing blocks were narrowed, and two were re-sourced. Exit code `0`.

### 5.2 TypeScript typecheck

`npm run typecheck` (`tsc --noEmit -p tsconfig.node.json --composite false && tsc --noEmit -p tsconfig.web.json --composite false`) — **exit code `0`, no diagnostics.**

### 5.3 Production build

`npm run build` (typecheck + `electron-vite build`) — **exit code `0`.** All four paper WebP assets were emitted:

```
out/renderer/assets/aged-parchment-BnVa8qIe.webp                196.85 kB
out/renderer/assets/weathered-parchment-6dq236we.webp           221.76 kB
out/renderer/assets/vellum-bcXjOWEH.webp                        258.29 kB
out/renderer/assets/handmade-paper-0eKVR89Q.webp                602.05 kB
```

### 5.4 `npm run verify` — per-harness results

Run individually against the freshly built app (each harness requires the build from §5.3):

| Harness | Result |
| --- | --- |
| `scripts/verify/desktop.mjs` | **44 passed, 0 failed** |
| `scripts/verify/editor.mjs` | **142 passed, 0 failed** |
| `scripts/verify/dashboard.mjs` | **21 passed, 0 failed** |
| `scripts/verify/paper.mjs` | **146 passed, 0 failed** |
| `scripts/verify/smoke.mjs` | **38 passed, 0 failed** |
| **Total** | **391 passed, 0 failed** |

Every harness exited `0`. `paper.mjs` includes the legacy-paper and legacy-`curled` round-trip sections and still reports `146 passed, 0 failed`.

---

## 6. Repository-wide search for the removed symbols

`grep` for `isPaperDetailId|PAPER_DETAIL_IDS` across the repository (excluding the historical phase-report Markdown files):

```
No matches found
```

There are **no remaining definitions, imports, references, or obsolete code comments** for either symbol anywhere in source, tests, scripts, `package.json`, CSS, or assets.

The only remaining textual mentions are inside the historical phase documents that recorded the audit trail — `PHASE7D6A_CLEANUP_AUDIT.md`, `PHASE7D6B_REPORT.md`, and `PHASE7D6C_AUDIT_REPORT.md`. Those are past-phase records describing the finding and are not code; they were deliberately left unmodified (rewriting prior audit history is out of scope).

---

## 7. `git diff --check`

```
warning: in the working copy of 'src/shared/paper.test.mjs', LF will be replaced by CRLF the next time Git touches it
warning: in the working copy of 'src/shared/paper.ts', LF will be replaced by CRLF the next time Git touches it
exit=0
```

**Exit code `0`.** The two messages are the repo's usual benign LF→CRLF line-ending notices (present on this repository for every edit); no whitespace errors were reported.

---

## 8. Final Git status and commit hash

`git status --short`:

```
 M src/shared/paper.test.mjs
 M src/shared/paper.ts
?? PHASE7D6C_AUDIT_REPORT.md
```

Only the two intended source/test files are modified. `PHASE7D6C_AUDIT_REPORT.md` is the untracked deliverable from the previous (7D6C) phase and is unrelated to this change.

`git rev-parse HEAD` → `b992a5d09be2ba2427312b68c924b3b0a93391d8` (unchanged).
`git branch --show-current` → `main`.

**No commit was made.**

---

## 9. Confirmation of scope

Explicitly confirmed **not changed** by this phase:

- **Persistence / schema** — `schemaVersion: 1` untouched; no migration introduced; the stored JSON format is unchanged.
- **Legacy fields** — `style.paperEdge` values (including `"curled"`) and `style.paperDetails` fields untouched; unknown/future style fields untouched; material-only persistence through `withPaperMaterial` untouched.
- **IPC / preload / autosave / write queues** — untouched.
- **Renderer UI, CSS, paper assets, credits** — untouched.
- **The six deferred helpers** — `setEdge`, `setDetail`, `toggleDetail`, `withPaper`, `PAPER_EDGE_OPTIONS`, `paperEdgeSelection` — untouched, together with all their types and tests.
- **Compatibility functions and public types** — `normalizePaper`, `paperFromStyle`, `paperClasses`, `isPaperEdge`, `isPaperMaterial`, `PAPER_EDGES`, `PAPER_DETAILS`, `PaperEdgeId`, `PaperEdgeOption`, `PaperDetailId`, `PaperDetailOption`, `PaperEdgeChoiceId`, `PaperEdgeChoiceOption`, `DEFAULT_PAPER*` — all present and unmodified.

No unrelated refactors or formatting changes were made.
