# Phase 11 — Comprehensive Codebase Cleanup

One comprehensive cleanup pass over the Medieval Sticky Notes repository before final
packaging. This was a **cleanup phase**: no feature work, no behaviour change, no storage
format change, no dependency or Electron-version change and no installer change.

> **Status: cleanup applied, verification complete.** All five verification commands in §5
> **passed** (see §5.1). During the cleanup session the shell host stopped responding — every
> command, including a trivial `Write-Output "ping"`, timed out at the tool's ~630-second cap.
> A **fresh terminal session** resolved it; **no application change was needed to recover**, and
> the repository remained on the **same baseline commit** throughout. No commit was made.

---

## 1. Baseline

| Item | Value |
| --- | --- |
| Branch | `main` |
| HEAD commit | `997f84135cfe357938e83f3b412ccb5a36cc42da` — "feat: add recoverable note deletion with Deleted Notes area" |
| Working tree at start | **clean** (`git status --porcelain` empty); ignored entries only: `.electron-userdata*/`, `.verify-run.log`, `dist/`, `node_modules/`, `out/`, `scripts/verify/results/` |
| Tracked files | 117 |
| Pre-cleanup `npm test` | **446 tests, 446 pass, 0 fail, 0 skipped, 0 todo** |

Recent history: `997f841` recoverable note deletion + Deleted Notes area · `5c185c6` per-note
display and global Windows-startup settings · `195e72b` automatic note restoration on startup ·
`87afd0` windows login integration, single instance, safe dashboard · `aadf45b` focus handling
for notes on the Windows desktop.

The repository was reviewed as a whole: `src/main` (index, windows, library, storage, startup),
`src/preload`, `src/renderer` (components, editor, styles, assets), `src/shared`, `scripts/verify`,
all `*.test.mjs` files, `package.json`, `electron.vite.config.ts`, the `tsconfig*` files,
`.gitignore`, `README.md`, `CREDITS.md`, the `assets/` originals and the root-level reports.

---

## 2. Files changed

### Modified (5)

| File | Change |
| --- | --- |
| [noteManager.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts) | Removed the unused `noteCount()` export |
| [note.css](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css) | Removed the stale duplicate `.note__title` rule |
| [preferences.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/startup/preferences.ts) | Dropped the unnecessary `export` on the two file-local constants |
| [storageDir.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/storageDir.ts) | Dropped the unnecessary `export` on the file-local `VERIFY_MODE_MARKER` |
| [README.md](file:///c:/Users/Thricey%20Leow/ManuscrIt/README.md) | Documentation corrections (§4) |

### Added (1)

| File | Purpose |
| --- | --- |
| `PHASE11_REPORT.md` | This report |

### Removed (0)

No files were deleted. See §7 for the clutter candidates that were deliberately retained.

---

## 3. Dead code and clutter removed

### 3.1 Unused `noteCount()` — `src/main/windows/noteManager.ts`

A repository-wide search (excluding `node_modules`) found **no reference** to `noteCount`
outside its own declaration — not in `src/main/index.ts`, not in any test, not in any verify
harness, not in any script. It was a leftover accessor ("Number of note windows currently open")
with no consumer. Removed. (`endResize()` above it is untouched and still used.)

### 3.2 Duplicate `.note__title` rule — `src/renderer/src/styles/note.css`

The stylesheet carried **two** rules with the same `.note__title` selector:

- an obsolete Phase-2 **label** rule (heading era) that declared
  `min-width`, `overflow`, `text-overflow`, `white-space`, `font-variant`, `letter-spacing`,
  `font-size`, `font-weight`, `color`; and
- the active **input** rule (the title is now an `<input>`, per the "title field" section).

Every paint-relevant declaration in the first rule (`min-width`, `font-variant`,
`letter-spacing`, `font-size`, `font-weight`, `color`) is re-declared identically by the active
rule; the remaining three (`overflow: hidden`, `text-overflow: ellipsis`, `white-space: nowrap`)
have no effect on a single-line `<input>`, which does not wrap, does not ellipsise and clips its
own value. The class is used **only** on that input (`NoteWindow.tsx:405`), so removing the
stale rule is behaviour-preserving. Removed.

### 3.3 Unnecessary `export` on file-local constants

Three constants were exported but consumed **only inside their own module** (confirmed by a
repository-wide search):

- `STARTUP_SECTION` and `OPEN_AT_LOGIN_KEY` — `src/main/startup/preferences.ts` (used only at
  lines 42/44/58/60/61 of the same file);
- `VERIFY_MODE_MARKER` — `src/main/storage/storageDir.ts` (used only at line 119 of the same
  file).

Their `export` keyword was dropped; the values, names and comments are unchanged, and no
module or test imported them. `VERIFY_MODE_ENV` and `STORAGE_DIR_ENV`, which *are* imported by
`storageDir.test.mjs`, were left exported.

### 3.4 Inspected and found clean (no change needed)

- No unused imports, locals or parameters anywhere — `noUnusedLocals` / `noUnusedParameters`
  are enabled by `@electron-toolkit/tsconfig` and the projects type-check today.
- No orphaned React components: every file under `components/` and `editor/` is rendered.
- No `TODO` / `FIXME` / commented-out code in production source.
- No unused runtime or development dependency (all six runtime dependencies and all development
  dependencies are reached from source or config — see §5).
- No behaviour-affecting duplicate CSS other than §3.2.

---

## 4. Documentation corrections (`README.md`)

1. **Obsolete interface described as current — fixed.** The *Project layout* block described
   `editor/FormatToolbar.tsx` as "the compact formatting bar (incl. the initial controls)". Since
   Phase 7D5 the initial controls live in the Quill dropdown (`QuillPalette.tsx`); the toolbar
   carries only bold, italic, underline, strikethrough, the two lists and the font list. The line
   now reads "the compact formatting bar (bold, italic, underline, strike, lists, font)".
2. **Incomplete unit-test table — completed.** The testing section listed 14 of the 21 test files
   run by `npm test`. Added the seven missing rows: `storageDir.test.mjs`, `packaging.test.mjs`,
   `loginItem.test.mjs`, `preferences.test.mjs`, `secondInstance.test.mjs`, `restore.test.mjs`,
   `settings.test.mjs`, each with an accurate one-line description taken from the test's own
   header.
3. **Incomplete project layout — completed.** The layout omitted real, current modules. Added
   `storage/storageDir.ts`; the whole `startup/` folder (`loginItem.ts`, `preferences.ts`,
   `secondInstance.ts`, `settings.ts`, `restore.ts`); `renderer/src/paperAppearance.ts` and
   `renderer/src/paperTextures.ts`; and `shared/startup.ts`.

The rest of the README was checked and left as-is: every command, path and feature claim
(setup/dev/build, the dashboard and recoverable deletion, parchment notes, rich text, the four
paper materials, the two independent startup settings, storage/autosave/backups/recovery, the
Windows desktop-integration description, the security surface and the scoped "verified on
Windows 11 (x64); Windows 10 not tested" claims) matches the current application. Asset and font
attribution is retained in `CREDITS.md` and cross-referenced from the README.

---

## 5. Verification

### 5.1 Result of running the required commands

Verification was originally blocked: the terminal / command-execution environment became
unresponsive during the cleanup session — every command timed out at the tool's ~630-second cap,
including commands that do not touch the build at all (`npm run typecheck`, `npx tsc --version`,
`Write-Output "ping"`, `git rev-parse HEAD`, `npm test`, `echo ok`). Because a trivial
`Write-Output "ping"` also hung, the fault was at the **shell / session-host** level — not a
test, type-check or build failure, not attributable to the cleanup, and not the repository or
the Node process.

**Recovery.** A **fresh terminal session** resolved it; the first trivial command (`echo ok`)
returned exit 0 and every command since ran normally. **No application change was needed to
recover**, and the repository remained on the **same baseline commit**
(`997f84135cfe357938e83f3b412ccb5a36cc42da`) throughout — `git status` confirmed only the five
cleanup files were modified, plus the untracked report.

All five commands were then run **individually**. **All passed:**

| # | Command | Exit code | Result |
| --- | --- | --- | --- |
| 1 | `npm test` | **0** | **446 tests — 446 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo** (≈4.09 s) |
| 2 | `npm run typecheck` | **0** | Passed — **both** TypeScript configurations (`tsconfig.node.json`, `tsconfig.web.json`) clean, no diagnostics |
| 3 | `npm run build` | **0** | Passed — `out/main/index.js` 128.52 kB, `out/preload/index.js` 6.92 kB, renderer bundle + stylesheet, **4 WebP paper textures + 14 font files** |
| 4 | `npm run verify` | **0** | **424 passed, 0 failed** across the six harnesses (below) |
| 5 | `git diff --check` | **0** | Passed — no whitespace errors |

**`npm run verify` — every individual harness (each ran to completion):**

| Harness | Passed | Failed |
| --- | --- | --- |
| `desktop.mjs` | 44 | 0 |
| `editor.mjs` | 142 | 0 |
| `dashboard.mjs` | 28 | 0 |
| `paper.mjs` | 146 | 0 |
| `smoke.mjs` | 38 | 0 |
| `startup-restore.mjs` | 26 | 0 |
| **Total** | **424** | **0** |

No `[FAIL]` line exists in any harness transcript. The harnesses drove the real built app over
CDP (Progman attachment, note movement/resize, the editor and toolbar, the dashboard, all four
paper materials plus legacy `torn`/`curled` edge preservation, the desktop-layer smoke facts and
startup restoration). They created and removed throwaway `.electron-userdata-*` /
`.verify-storage-*` directories (git-ignored) and left the real Documents library untouched.

The `git diff --check` run emitted only repo-wide `LF will be replaced by CRLF` notices from
`core.autocrlf=true` (there is no `.gitattributes`); `git ls-files --eol` confirms every tracked
file — including untouched ones — is `i/lf w/lf`, so this is pre-existing and not introduced by
the cleanup.

For reference, the **pre-cleanup** baseline was `npm test` → **446 tests, 446 pass, 0 fail,
0 skipped, 0 todo**, identical to the post-cleanup result.

### 5.2 Why the changes are not expected to regress

Each change was verified against the rest of the repository by search before it was applied:

- `noteCount` — zero references anywhere (grep, repo-wide, excluding `node_modules`).
- the duplicate `.note__title` rule — the `.note__title` class exists only on the title
  `<input>`; the [`noteStyles.test.mjs`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/noteStyles.test.mjs)
  contract test reads `note.css` but asserts only on `.note__paper`, `.stage`, `.note` and the
  absence of `paper-material--` / `paper-edge--` / `paper-detail--` / `mask-image` / `clip-path`
  — none of which were touched.
- `STARTUP_SECTION`, `OPEN_AT_LOGIN_KEY`, `VERIFY_MODE_MARKER` — each referenced only within its
  own file (grep, repo-wide).
- `README.md` — documentation only.

These static checks are now **confirmed** by the passing run in §5.1 — 446 unit tests and 424
integration assertions, both TypeScript projects clean, a successful build and a clean
`git diff --check`.

### 5.3 Dependency audit (static)

No dependency change was made or is proposed. For completeness, every declared dependency was
traced to a live use:

- Runtime — `@fontsource/{cormorant-garamond,eb-garamond,im-fell-english,medievalsharp}` (font
  faces imported in `main.tsx`), `@tiptap/{starter-kit,react,pm,extension-text-style}`
  (editor + decoration), `koffi` (`desktopIntegration.ts` FFI), `react` / `react-dom` (renderer).
- Development — `electron`, `electron-builder`, `electron-vite`, `vite`, `typescript`,
  `@electron-toolkit/tsconfig` (extended by both tsconfigs), `@vitejs/plugin-react`
  (`electron.vite.config.ts`), `@types/{node,react,react-dom}`, `jsdom` (editor test).

**No unused or unnecessary development dependency was found, so none was removed.**

---

## 6. Items deliberately retained for compatibility

Preserved unchanged, as required by the brief:

- **Legacy paper data and helpers.** `style.paperEdge` / `style.paperDetails`, the full
  `PAPER_EDGES` (incl. the legacy `curled`), `PAPER_EDGE_OPTIONS`, `PAPER_DETAILS`,
  `isPaperEdge`, `normalizePaper`, `paperEdgeSelection`, and the renderer helpers `setEdge` /
  `setDetail` / `toggleDetail` in `paperAppearance.ts`. These are no longer offered by the
  current UI but are still pinned by tests and keep legacy notes rendering and persisting
  correctly — they were **not** removed merely because the interface does not expose them.
- **`paper-material--*` / `paper-edge--*` / `paper-detail--*` class generation** on the paper
  layer (emitted by `paperClasses()` and asserted by `paper.test.mjs` / `noteStyles.test.mjs`).
  The classes have no CSS rules and are inert, but removing their generation would break tests
  and the legacy-compatibility contract, so the generation is kept.
- **`.note__body p { margin: 0 0 8px; }`** in `note.css`. It looked redundant against the newer
  `.note-editor__content p { margin: 0 0 8px; }` in `editor.css`, **but** it also matches the
  loading hint `<p class="note__hint">`, which it overrides with an 8px bottom margin
  (higher specificity). Removing it would visibly change that element, so it is **retained**.
- **Legacy style fields generally** — unknown / legacy note fields, `schemaVersion: 1`, UUID ids
  and all existing stored data are untouched. No storage-format change was made.
- **Unknown-note-field tolerance** and the Electron-free-module import convention were left
  intact.

Also preserved by the brief and confirmed present/unchanged: desktop attachment to Progman and
interactive note input; movement, resizing and independent windows; rich-text editing, fonts,
ink colours and illuminated initials; the four paper materials and their assets; the Quill
dropdown and formatting toolbar; note storage/autosave; deleted-note recovery and permanent
deletion; five-version backups; the dashboard/search/management; per-note Display on Startup;
global Launch when Windows starts; single-instance protection and startup restoration; the
preload/IPC security and focus behaviour; `build.files: ["out/**/*"]`, production dependency
collection and native `koffi` handling; and asset licensing with `CREDITS.md`.

---

## 7. Clutter reviewed and deliberately retained

Following "do not assume something is obsolete merely because it has no obvious runtime import,"
the following were reviewed and kept:

- **Root-level phase reports** (21 `PHASE*.md` + `CLEANUP_REPORT.md`). These are the project's
  development and verification record ("release evidence"). They are **not** part of the
  packaged app (the allow-list is `build.files: ["out/**/*"]`), so they do not affect the
  installer. Retained as history.
- **`PHASE7D5_palette.png` / `PHASE7D5_toolbar.png`** — referenced by `PHASE7D5_REPORT.md` as its
  supported evidence. Retained with that report.
- **`assets/paper/*.png`** (four originals) — the declared *source of truth* for the bundled
  WebP derivatives (`paperTextures.ts`), and cited in `CREDITS.md` for attribution. Not a runtime
  asset, but deliberately source-controlled. Retained.
- **`.verify-run.log`** — git-ignored, untracked. No repository action needed.
- **`scripts/verify/*.mjs` and all `*.test.mjs`** — kept in full, per "do not delete tests or
  harnesses simply to reduce the repository size."

---

## 8. Remaining known issues / risky candidates not actioned

- **Stale cross-reference inside a historical report.** `PHASE7D5_REPORT.md` §3 still refers to
  `src/renderer/src/paperSurface.ts`, which no longer exists. It is a dated, point-in-time
  report; rewriting history was judged out of scope and riskier than leaving it. Flagged only.
- **Broad "un-export" of internal types was not performed.** Many types
  (`PaperSaveSettlement`, `LibraryView`, `DeleteOutcome`, `RestoreOutcome`, `PurgeOutcome`,
  `EditorExtensionOptions`, `IlluminatedInitialsOptions`, `illuminatedInitialsKey`, and the
  ~three dozen "test-only" exports such as `isPaperMaterial`, `normalizePaper`,
  `APP_FOLDER_NAME`, `writeFileAtomic`, `loginItemTarget`, `matchLaunchItem`, …) are exported
  with no production importer by name — but each is either the declared type of an exported
  value or is imported directly by a test. Removing the `export` keyword would either be pure
  churn or break tests; per the brief ("fix regressions rather than weakening or deleting
  tests"), these were left as-is.
- **Duplicate `keepSelection` helper** in `FormatToolbar.tsx` and `QuillPalette.tsx` (a one-line
  `event.preventDefault()`). De-duplicating would add a shared module for a single line; judged
  unnecessary complexity and left in place.
- **Verification complete.** The five required commands all pass (see §5.1); no verification
  item remains outstanding for this phase.

---

## 9. Summary

The repository was already in good shape (a prior Phase 7A cleanup had removed the bulk of the
historical clutter). This pass removed the genuinely dead `noteCount()` accessor, a conflicting
duplicate CSS rule, and three pointless `export` keywords, and corrected three documentation
inaccuracies in `README.md` (a stale toolbar description, an incomplete test table, an incomplete
project layout). Nothing was deleted; every compatibility-sensitive item was retained. **All
five required verification commands pass** (§5.1): 446 unit tests and 424 integration
assertions, both TypeScript configurations clean, a successful build, and a clean
`git diff --check`. The shell host had stopped responding mid-cleanup; a fresh terminal session
resolved it with **no application change** and without leaving the baseline commit.

No commit was made. Phase 12 was not started.
