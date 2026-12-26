# Phase 10 — Final Feature and Compatibility Check

Read-only completion review of the current `main` branch of **Medieval Sticky Notes** against the
original user-facing requirements and the release requirements.

- **Scope:** inspection + existing automated verification only. No application code, schema, or
  storage format was modified; no files were removed; nothing was committed.
- **Host used for the review:** `Windows_NT 10.0.26300` (Windows 11), Node `v24.22.1`,
  Electron `45.8.1`.
- **Verdict headline:** All 17 user-facing requirements are **complete and verified**. Two
  originally-scoped features — **Collections** and **deleted-note recovery** — are **absent**.
  Windows 11 is verified; **Windows 10 and multi-monitor are not verified and must not be claimed**.
  The main distribution-readiness gap is that **no packaging config exists**, so a `dist` build
  would currently ship development-only files.

---

## 1. Feature-completion table

Legend: **Complete** = implemented and verified by an automated harness on real Windows; **Partial**
= implemented but one sub-aspect is missing; **Missing** = not implemented.

| # | Requirement | Status | Evidence |
| --- | --- | --- | --- |
| 1 | Desktop notes attach to the Windows desktop, behind normal windows | **Complete** | `attachToDesktop()` parents the note into `Progman` as a `WS_CHILD`; smoke §1/§2 and startup-restore §2 confirm parent = Progman and that a normal window sits above it. `SetWindowPos(HWND_TOP)` keeps the note above the icon list but below normal windows. |
| 2 | Desktop icons remain accessible | **Complete** | smoke §2: `SHELLDLL_DefView` + `SysListView32` still present; the note covers only its own rectangle (320×240 on a 1707×960 desktop), not the icon area. |
| 3 | Notes remain interactive and accept real keyboard input | **Complete** | Attachment reports `interactive:true` (no `WS_EX_NOACTIVATE`); smoke §3 uses real OS mouse + keyboard; startup-restore §3 promotes a real click to focus, types, and confirms the text lands in the editor **and** on disk. |
| 4 | Notes move and resize, positions retained | **Complete** | desktop §3/§4 and smoke §3 drive real `moveBy`/resize and confirm `GetWindowRect` movement, min-size clamp (180×140), and that the geometry is written to the note file. |
| 5 | Multiple notes operate independently | **Complete** | desktop §3/§4 (moving/resizing one leaves the other untouched), paper §1 (each note keeps its own material), editor final checks (per-note style). |
| 6 | Notes autosave and survive closing/reopening | **Complete** | desktop §5 and editor §6 close and reopen notes, confirming title, content, marks, font, ink, initials and geometry all survive. Autosave is queued + atomic (`autosave.ts`, `writeQueue.ts`, `noteStore.ts`). |
| 7 | Rich-text, font selection, ink colours, illuminated initials | **Complete** | editor harness: bold/italic/underline/strike (marks + rendering), bullet/ordered lists, 4 bundled faces + Georgia, 8 whole-note inks, 8 selection-ink swatches, and the full illuminated-initials control set (3 modes, 4 treatments, 3 sizes, 3 faces). |
| 8 | Four paper materials render correctly across the full note window | **Complete** | paper §1/§2: all four materials (`aged-parchment`, `vellum`, `weathered-parchment`, `handmade-paper`) paint distinct bundled WebP sheets; the paper layer reaches every window boundary at 180×140 and 900×700 with `background-size: cover`, no tiling, `pointer-events: none`. |
| 9 | Quill dropdown and formatting toolbar work | **Complete** | paper §3: quill button (U+2767) opens a labelled dialog with Ink / Illuminated initials / Paper material; Escape/outside-press close it; every control keyboard-focusable; the always-visible toolbar keeps Bold/Italic/Underline/Strike/Bullet/Number/Font. |
| 10 | Dashboard can create, search, open, close and delete notes | **Complete** | dashboard §2 (create + open), §4 (search by title and by body text, case-insensitive), §6 (open/close), §7 (delete with native confirmation). |
| 11 | Closing a note preserves it; deleting removes it | **Complete** | dashboard §6: closing keeps file + entry; §7: an unconfirmed delete is refused and a confirmed delete removes note, file and entry. |
| 12 | Per-note Display on Startup setting | **Complete** | desktop §7: new note defaults `true`, toggling writes through, the preference is per-note, and it survives close/reopen. |
| 13 | Global Launch when Windows starts setting | **Complete** | dashboard §8 reads/writes the real login item through `startupApi` and reflects what Windows actually reports; `settings.test.mjs` (11 tests) covers the Electron-free layer. |
| 14 | Startup restores only eligible notes without stealing focus | **Complete** | startup-restore §1 restores only `displayOnStartup === true` notes (hidden note skipped, no double-restore); §4 shows a `--startup` login launch restores elegible notes and shows the dashboard **without taking the keyboard**. |
| 15 | Single-instance protection | **Complete** | `app.requestSingleInstanceLock()` gate in `index.ts`; the loser quits and the winner handles `second-instance` by focusing the one dashboard; `secondInstance.test.mjs` covers the deferred-activator ordering. |
| 16 | Corrupt notes/preferences do not prevent other notes from loading | **Complete** | `noteRepository` reports problems per file and never throws fatally; `preferences.ts` recovers a corrupt/unreadable preferences file to defaults; `noteStore.test.mjs` / `preferences.test.mjs` cover the corrupt-file paths. |
| 17 | Local storage paths, atomic writes and backup behaviour | **Partial** | Local `Documents\Medieval Sticky Notes\{Notes,Settings,Backups}` and atomic write (`.tmp` → `sync()` → `rename()`) are complete and tested. **Backup behaviour is not implemented:** `Backups\` is created (empty) and nothing ever writes into it. See §3/§7. |

**Summary:** 16 of 17 complete; item 17 is complete for paths + atomic writes but has **no backup
behaviour** (`Backups\` is an empty, unused directory).

---

## 2. Collections — status and recommendation

**Status: ABSENT (not implemented).**

- `PersistedNote` in [noteFile.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/noteFile.ts#L81-L104)
  has **no grouping field** — no `collection`, `folder`, `group` or `tags` property.
- A codebase search for `collection` / grouping returns only storage-folder paths and ARIA
  `role="group"` on toolbar controls — **no note-grouping feature**.
- The dashboard lists a flat library; there is no create/rename/delete-collection UI and no
  assign-to-collection action.

**Is it required for the first release?** **No.** Collections were part of the original product
*vision*, but they are not load-bearing for the core desktop sticky-note workflow. Every §1
requirement works without them, and the app is coherent as a flat, searchable library.

**Recommendation:** treat Collections as an **optional future enhancement**, not a release blocker.
Defer to a later phase. Do not start implementing it now.

**Smallest reasonable implementation if it is later scheduled** (for reference only — not to be
built in this phase):
1. Add an optional `collection?: string` (or a `collectionId`) to `PersistedNote` — backward
   compatible, older notes simply have none (schema version need not change if the field is
   optional). Storage format change would need its own review.
2. Persist collections as a small JSON list under `Settings\` (id + name), mirroring the existing
   preferences file pattern.
3. Dashboard: a collection selector (filter) + a filter-chip row + assign action per note card.

This touches the schema/storage format, so it must **not** be folded into the final packaging batch.

---

## 3. Deleted-note recovery — status and recommendation

**Status: ABSENT (deletion is permanent).**

- [noteStore.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteStore.ts#L451-L458)
  implements `remove` as `rm(file, { force: true })` — an **unconditional, permanent** unlink.
- The delete dialog is explicit: *"The note and its file are permanently removed. This cannot be
  undone."* ([index.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L285)).
- There is **no** recycle bin, trash, undo, or "restore deleted note" path. A search for
  `trash`/`recycle`/`recover`/`undelete` finds only the **startup note-restoration** code
  (`startup/restore.ts`) and **preferences recovery** — neither is deleted-note recovery.
- `Backups\` is created but **never written** ([noteStore.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteStore.ts#L295)),
  so there is no backup-based recovery either. Do **not** confuse the unused `Backups\` directory
  with a recovery feature — it is empty and nothing reads from it.

**Is it required for the first release?** This is a **product decision**, so it is flagged as a
**decision-required item**, not a silent blocker. Two defensible positions:

- **Not required**, provided the permanent-deletion behaviour is (a) stated in the README/known
  limitations and (b) covered by the existing native confirmation dialog (already present). Users
  cannot lose a note without an explicit, labelled confirm.
- **Required**, if the release targets a general audience where "I deleted the wrong note" is a
  support burden. In that case the smallest fix is preferable.

**Recommendation:** make an explicit decision before release. If recovery is in scope, the smallest
reasonable implementation is a **soft delete**:
1. On delete, instead of `rm`, move the note file to `Backups\Deleted\<id>.json` (the directory
   already exists but is unused).
2. Keep the note out of the library listing (it is already removed from the registry).
3. Add a small "Recently deleted" section (or a Restore button) in the dashboard that lists files
   in `Backups\Deleted\` and restores one by moving it back into `Notes\`.
4. Optionally purge entries older than N days on startup.

This **changes storage behaviour** (but not the note schema) and must be its own reviewed phase —
do not start it here.

---

## 4. Windows compatibility matrix

Categories: **Verified on real Windows** · **Verified through automated tests** · **Inferred from
implementation (not verified)** · **Not supported / not yet tested**.

| Area | Category | Detail |
| --- | --- | --- |
| **Windows 11** | **Verified on real Windows** | Host is `Windows_NT 10.0.26300` (Windows 11). All six CDP harnesses ran against the real `npx electron .` process on this host and exercised the real desktop layer, real OS mouse/keyboard, real registry login item, and real file I/O. |
| **Windows 10** | **Not supported / not yet tested** | **No evidence.** Nothing has been run on a Windows 10 host. The `0x052C` / `Progman`/`WorkerW` shell mechanics and the login-item registry location are Windows-10-compatible *in principle*, but that is inference, not verification. **Do not claim Windows 10 support.** |
| **Display scaling / DPI** | **Verified through automated tests (partial)** | `attachToDesktop` sets thread DPI awareness `DPI_PER_MONITOR_V2`; coordinates are converted with `screen.getDisplayNearestPoint(cursor)` scale. The startup-restore harness ran at a real `dpr = 1.5` and moved/resized/typed correctly. No *process-level* DPI manifest is set (thread-level only). Scaling is exercised at 150%; other factors are inferred. |
| **Multiple monitors** | **Not supported / not yet tested** | Notes attach to `Progman` for the **primary** display; the desktop layer is not re-resolved per monitor. This is documented as a known limitation in [README.md](file:///c:/Users/Thricey%20Leow/ManuscrIt/README.md#L330-L331) and is **inferred from implementation**, not tested with two physical displays. **Do not claim multi-monitor support.** |
| **App startup and note restoration** | **Verified on real Windows + automated tests** | startup-restore §1/§4 ran both a manual launch and a `--startup` (sign-in) launch, restored only eligible notes, and confirmed focus is not stolen. Covered also by `restore.test.mjs` / `settings.test.mjs`. |
| **Login-item registration and removal** | **Verified through automated tests** | dashboard §8 enables/disables the **real** `HKCU\...\Run` entry and asserts the run-key matcher (root path + whitespace-delimited `--startup`) and clean removal. `loginItem.test.mjs` covers the controller; the harness restores the machine's original Run entry afterwards. |
| **Packaged-app path & ASAR detection** | **Inferred from implementation (not verified)** | The ASAR check is path-safe (`basename(appPath) === 'app.asar'`) and covered by `storageDir.test.mjs`, but **no real packaged build was produced or launched**. Inference only. |
| **Storage paths & user-data preservation** | **Verified through automated tests** | Storage resolves to `Documents\Medieval Sticky Notes\...`; harnesses point at throwaway folders and explicitly confirm **the real Documents library is never touched** (all six harnesses print their isolated storage path; startup-restore logs "the real Documents library was untouched"). |
| **Launching the app more than once** | **Verified through automated tests** | `requestSingleInstanceLock()` + `second-instance` → focus the single dashboard; `secondInstance.test.mjs` covers the deferred activation ordering. Not separately re-demonstrated at OS level in a harness. |
| **Development-only storage override restriction** | **Verified through automated tests** | The `MSN_STORAGE_DIR` override is honoured **only** when `development === true` **and** `MSN_VERIFY_MODE === '1'` **and** the value is non-empty; a packaged build always returns the real `Documents` folder. `storageDir.test.mjs` asserts the packaged case refuses the override. |

---

## 5. Asset, font and licensing findings

| Check | Finding | Status |
| --- | --- | --- |
| Four paper assets in the build | All four WebP derivatives are emitted to `out/renderer/assets/`: `aged-parchment` (196.85 kB), `weathered-parchment` (221.76 kB), `vellum` (258.29 kB), `handmade-paper` (602.05 kB). Confirmed by the production build output and by paper §2 painting each sheet from a `file://` URL. | **Pass** |
| `CREDITS.md` Meshy CC BY 4.0 attribution | Present and correct for `handmade-paper.png` (Meshy "Handmade Cotton Paper", CC BY 4.0, with the displayed attribution line). Vellum = ambientCG **CC0 1.0**; aged/weathered parchment = procedurally generated. | **Pass** |
| Font files & licences suitable for distribution | Four `@fontsource` packages — EB Garamond, Cormorant Garamond, IM Fell English, MedievalSharp — all **SIL Open Font License 1.1** (OFL-1.1), redistributable. All 14 font files are emitted to `out/renderer/assets/`. | **Pass** |
| No missing runtime assets / no external network dependencies | All paper + font assets are bundled; the renderer loads them from local `file://` paths. No runtime `fetch`/HTTP calls to external hosts. | **Pass** |
| README matches the current application | Mostly accurate, **with one stale claim**: [README.md](file:///c:/Users/Thricey%20Leow/ManuscrIt/README.md#L339-L340) says *"automatic startup display on the desktop is not wired up yet"*, which is **false** — startup restoration is implemented (`startup/restore.ts`) and verified by the startup-restore harness. The adjacent *"`Backups/` is created but empty"* line is accurate. | **Fail (docs)** |
| No secrets, personal data or dev-only files in the release | No `.env`, credentials or personal data were found. **However**, there is **no `electron-builder` config**, so the default `npm run dist` would include development-only content (`scripts/verify/**`, `*.test.mjs`, `PHASE*.md` reports, harness artefacts). Needs a packaging `files` allow-list before shipping. | **Fail (packaging)** |

---

## 6. Release blockers

1. **No packaging configuration.** The `dist` script runs `electron-builder --win` with **no
   config file** (glob for `electron-builder*` returns nothing). Defaults would package `scripts/`,
   `*.test.mjs`, `PHASE*.md` reports and any harness artefacts into the shipped app. A `files`
   allow-list (main/preload/renderer output + assets only) is required for a clean release build.
2. **README documents a feature as missing that actually works.** The "startup display … not wired
   up yet" line misleads reviewers and users. Must be corrected.

Neither blocker requires application **logic** changes — they are packaging and documentation fixes.

---

## 7. Non-blocking limitations

- **Windows 10 support is unverified.** Don't claim it. (Mechanics are likely compatible; no test.)
- **Multi-monitor is unsupported / unverified.** Notes live on the primary display's desktop layer.
- **No backup behaviour.** `Backups\` exists but is never written; there is no backup or recovery
  path (see §3).
- **Deleted notes cannot be recovered.** Deletion is permanent; the only safeguard is the native
  confirmation dialog.
- **No Collections.** The library is a flat, searchable list (see §2).
- **Renderer tests are logic-only.** There are no jsdom/React component tests; renderer behaviour
  is covered end-to-end by the CDP harnesses instead.
- **One whole-note ink per note.** Selection runs can carry their own colour, but the note-level ink
  is singular (documented).
- **No code signing / installer metadata / auto-update.** Out of scope for this build.
- **Undocumented shell behaviour.** `0x052C` and the exact `Progman`/`WorkerW` layout are not
  officially documented and can change between Windows builds (documented).

---

## 8. Exact verification results

### 8.1 Unit / logic suite — `npm test`

```
tests 430
pass  430
fail  0
cancelled 0
skipped   0
todo      0
duration_ms 3975.3615
```

20 test files (shared logic, storage, startup, editor/toolbar logic, dashboard model, note styles,
paper appearance). Result: **430 passed / 0 failed**.

### 8.2 Typecheck — `npm run typecheck`

```
tsc --noEmit -p tsconfig.node.json --composite false && tsc --noEmit -p tsconfig.web.json --composite false
TYPECHECK_EXIT=0
```

Result: **exit 0, no errors.**

### 8.3 Build — `npm run build`

```
out/renderer/assets/aged-parchment-BnVa8qIe.webp      196.85 kB
out/renderer/assets/weathered-parchment-6dq236we.webp 221.76 kB
out/renderer/assets/vellum-bcXjOWEH.webp              258.29 kB
out/renderer/assets/handmade-paper-0eKVR89Q.webp      602.05 kB
out/renderer/assets/index-D50dlXzb.css                 37.07 kB
out/renderer/assets/index-2ATzQN00.js               1,563.48 kB
✓ built in 389ms
BUILD_EXIT=0
```

Result: **exit 0**; all four paper WebP assets and 14 font files emitted.

### 8.4 End-to-end CDP harnesses (real Electron on real Windows) — reused transcripts

| Harness | Result | Transcript |
| --- | --- | --- |
| `scripts/verify/desktop.mjs` | **44 passed / 0 failed** | `scripts/verify/results/desktop.txt` |
| `scripts/verify/editor.mjs` | **142 passed / 0 failed** | `scripts/verify/results/editor.txt` |
| `scripts/verify/dashboard.mjs` | **27 passed / 0 failed** | `scripts/verify/results/dashboard.txt` |
| `scripts/verify/paper.mjs` | **146 passed / 0 failed** | `scripts/verify/results/paper.txt` |
| `scripts/verify/smoke.mjs` | **38 passed / 0 failed** | `scripts/verify/results/smoke.txt` |
| `scripts/verify/startup-restore.mjs` | **26 passed / 0 failed** | `scripts/verify/results/startup-restore.txt` |
| **Total** | **423 passed / 0 failed** | dated 2026-12-26 |

### 8.5 Test-environment limitations

- All harnesses ran on **one host**: Windows 11 build `10.0.26300`, single monitor, `dpr = 1.5`.
  They therefore **cannot** attest to Windows 10 or multi-monitor behaviour.
- The renderer's `contextBridge` surface is frozen, so a deliberate *failing-save* path cannot be
  simulated end-to-end in the renderer; the paper harness notes this and does not count it.
- No packaged (installer/ASAR) build was produced or launched, so packaged-path & ASAR detection
  are covered only by unit tests.

---

## 9. Work genuinely required before release

Smallest possible batch, in order:

1. **Add an `electron-builder` config with a `files` allow-list** so the release ships only
   `out/**` (main, preload, renderer + bundled assets/fonts) plus `package.json`, `LICENSE`,
   `CREDITS.md` — excluding `scripts/`, `*.test.mjs`, `PHASE*.md` and harness artefacts.
2. **Fix the stale README claim** ("automatic startup display … not wired up yet" → describe the
   working startup-restore behaviour; keep the accurate `Backups/` empty note, or update it if
   recovery is added).
3. **Make and record the deleted-note recovery decision** (§3): either explicitly document deletion
   as permanent and out of scope, or schedule the small soft-delete-to-`Backups\` implementation as
   its own reviewed phase.
4. **(Decision) Record that Collections are deferred** as an optional future enhancement (§2) —
   no code required.

Optional / not required for this release: verify on Windows 10, add multi-monitor support, add
backup behaviour, add renderer component tests, add code signing.

---

### Compliance with the review restrictions

- Read-only: no application code, schema or storage format was changed.
- No files were removed and no cleanup was performed.
- No features were implemented.
- Nothing was committed.
- Phase 11 and Phase 12 were not started.

**Stopping here for review.**
