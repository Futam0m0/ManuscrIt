# Phase 10A — Release Readiness Fixes

Implementation phase. The smallest practical set of changes addressing the confirmed Phase 10
findings. No redesign, no optional features, no collections, no cloud/database/paid
dependencies, and the comprehensive cleanup was **not** started.

**Nothing was committed.** Phase 11 and Phase 12 were **not** started.

---

## 1. Deleted-note recovery

Deletion is now recoverable. `noteStore.remove(id)` **moves** the note file into
`Documents/Medieval Sticky Notes/Backups/Deleted/` instead of unlinking it; the file keeps its
UUID and its complete JSON (`rename` is content-preserving, so the bytes are identical).

- **Store** — [`noteStore.ts`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteStore.ts):
  `moveToDeleted`, `listDeleted`, `restoreDeleted`, `purgeDeleted`; `deletedPath` guards unsafe
  ids; `moveToDeleted` stamps the file's mtime so the area can show *when* it happened and treats
  a missing file as a no-op. `listDeleted` lists a file that cannot be read as a note
  (`restorable: false` with an `error`) rather than hiding it, and never lets one corrupt file
  stop the others from appearing. `restoreDeleted` refuses (a) an unreadable file, and (b) an id
  that is already active (`access()` on the destination), so an id can never be duplicated and a
  live note can never be overwritten.
- **Repository** — [`noteRepository.ts`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteRepository.ts):
  `listDeleted` / `restoreDeleted` / `purgeDeleted`; `restoreDeleted` double-guards the id
  (in-memory `notes.has(id)` then the store) and registers the returned note with **no**
  scheduled write.
- **Manager** — [`noteManager.ts`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts):
  `listDeletedNotes`, `restoreDeletedNote` (broadcasts `notes:changed` only on success),
  `purgeDeletedNote` (always broadcasts).
- **IPC** — [`index.ts`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts):
  `notes:list-deleted`, `notes:restore-deleted`, `notes:purge-deleted`. Permanent removal is
  confirmed with a native dialog whose buttons are `["Delete permanently", "Keep note"]`
  (`defaultId: 1`). The active-note delete dialog text was corrected to stay accurate: *"The note
  is moved to Deleted Notes, where you can restore it or remove it for good."*
- **Bridge / types** — [`preload/index.ts`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/preload/index.ts)
  and [`global.d.ts`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/types/global.d.ts):
  `libraryApi.listDeleted / restoreDeleted / purgeDeleted`. The exposed key set is now
  `close, create, list, listDeleted, onChanged, open, purgeDeleted, remove, restoreDeleted`.
- **Dashboard** — a new, simple **Deleted notes** area at the foot of the existing dashboard:
  [`Dashboard.tsx`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/Dashboard.tsx)
  (state, `loadDeleted`, restore/purge handlers, markup),
  [`DeletedNoteCard.tsx`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/DeletedNoteCard.tsx)
  (one entry: title, "Deleted <time>", Restore, Delete permanently),
  [`dashboard.css`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/dashboard.css)
  (styles), and outcome helpers in
  [`dashboardModel.ts`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/dashboardModel.ts)
  (`restoreOutcome`, `purgeOutcome`). The area refreshes on mount, on the `notes:changed` push and
  on window focus — the same signals as the library list.

The note JSON schema was **not** changed.

## 2. Note backups made functional

`Backups/Versions/` is now populated. Before `save` replaces an existing note file,
`preservePreviousVersion(file, id, nextData)` copies the **previous contents** to
`Backups/Versions/<id>/<stamp>.note.json`.

**Retention behaviour (documented in the `noteStore.ts` header, the `save`/`preservePreviousVersion`
doc comments, and the README):**

- **Bounded history:** at most **five** previous versions per note (`MAX_NOTE_BACKUPS = 5`); the
  oldest are pruned after each backup.
- **Only real changes:** a backup is made only when an existing file **is a valid note** (its id
  matches) **and** the write is not byte-identical. The first save (no previous file) and a
  redundant re-save (which the autosave queue can redeliver) produce no backup — so there is no
  per-keystroke backup.
- **Safe names / identity preserved:** the stamp is `new Date().toISOString()` with `:` and `.`
  replaced (`backupStamp()`), and the copied file keeps the note's whole JSON including its UUID.
- **Best-effort:** the entire routine is wrapped so **every** failure is swallowed; a backup can
  never corrupt or prevent the primary atomic save that follows it.
- **Separate from recovery:** deleted notes remain under `Backups/Deleted/`, distinctly apart from
  `Backups/Versions/`.

The note schema and the existing autosave contract were **not** changed.

## 3. Production packaging configuration

An explicit `electron-builder` allow-list was added to
[`package.json`](file:///c:/Users/Thricey%20Leow/ManuscrIt/package.json) after inspecting the
actual build output and runtime imports — **not** guessed:

```json
"build": {
  "appId": "com.electron.medieval-sticky-notes",
  "productName": "Medieval Sticky Notes",
  "directories": { "output": "dist" },
  "files": [ "out/**/*" ],
  "win": { "target": [ "nsis" ] }
}
```

Why `out/**/*` is sufficient and correct (evidence):

- Every runtime file path is under `out/`: `preload: join(__dirname, '../preload/index.js')` and
  `loadFile(join(__dirname, '../renderer/index.html'))` in `src/main/index.ts`; `main` is
  `./out/main/index.js`. A project-wide search found no other runtime file path.
- The build emits **exactly** the three compiled entry points (`out/main/index.js`,
  `out/preload/index.js`, `out/renderer/index.html`) plus hashed renderer assets, verified from
  the `npm run build` output: **4 paper WebP** (`aged-parchment`, `vellum`,
  `weathered-parchment`, `handmade-paper`) and **14 font files** (7 `@fontsource` style entry
  points × `.woff2`/`.woff`), which land in `out/renderer/assets/` — all inside `out/**/*`.
- Production dependencies (`react`, `@tiptap/*`, `@fontsource/*`, `koffi`, …) are **externalised**
  by `externalizeDepsPlugin()` and are collected automatically by electron-builder from
  `node_modules`; per the electron-builder sources they must **not** be hand-listed in `files`.
- Development-only material (`scripts/`, `src/`, `dist/`, test fixtures, verification harnesses,
  reports, `.git`, temp files) is excluded: none of it is under `out/**/*`, and the allow-list
  contains no such path.

Application identity (`appId`, `productName`) and the Windows **NSIS** target are preserved. The
login item is unaffected (it uses `process.execPath`). A source-level test asserts the above
(see §6); **no claim is made that the packaged app runs** — installer testing belongs to Phase 12.

## 4. README corrections

[`README.md`](file:///c:/Users/Thricey%20Leow/ManuscrIt/README.md):

- **Fixed the stale Display-on-Startup claim.** The old "not wired up yet" bullet is replaced by
  an accurate limitation: *"Display on Startup restores notes only once the application is
  running."* (Startup restoration **is** wired — Phase 9B2, via `planStartup()` /
  `createStartupRestorer()`.)
- **Documented the current startup settings** — the two independent settings: the application-wide
  "Launch when Windows starts" login-item switch, and the per-note "Display on Startup"
  preference.
- **Documented Deleted-Notes recovery and backup retention** — recoverable deletion into
  `Backups/Deleted/` with Restore / Delete permanently; bounded five-version history under
  `Backups/Versions/<id>/`; the storage tree and the `libraryApi` list were updated to match.
- **Run/build instructions match evidence** — added the missing `scripts/verify/startup-restore.mjs`
  row to the harness table (it is part of `npm run verify`).
- **Windows compatibility matches evidence** — `Target platform: **Windows 11** (x64)` /
  `Windows 10 has not been tested`. No Windows 10 or multi-monitor support is claimed.

## 5. Compatibility restrictions

Preserved, unchanged: the note JSON schema and legacy fields (`style.paperMaterial`, legacy edge
and detail fields); storage locations; atomic writes and the debounced/serialised autosave queue;
startup restoration and login-item integration; desktop attachment and real keyboard focus;
existing note ids and active-note handling; all paper assets and font licensing credits. No
collections, no cloud services, no databases, no paid dependencies, no unrelated features, and no
comprehensive cleanup.

## 6. Verification

All commands were run from the repository root on Windows 11 (x64).

| Check | Command | Result |
| --- | --- | --- |
| Unit tests | `npm test` | **446 tests, 446 pass, 0 fail, 0 skipped** |
| Typecheck | `npm run typecheck` | **clean** (exit 0) |
| Build | `npm run build` | **success** (main, preload, renderer; 4 WebP + 14 fonts emitted into `out/renderer/assets/`) |
| Integration | `npm run verify` | **all 6 harnesses, 0 failures** |

Integration harnesses (`npm run verify`):

| Harness | Result |
| --- | --- |
| `scripts/verify/desktop.mjs` (note-window lifecycle) | 44 passed, 0 failed |
| `scripts/verify/editor.mjs` | 142 passed, 0 failed |
| `scripts/verify/dashboard.mjs` | 28 passed, 0 failed |
| `scripts/verify/paper.mjs` | 146 passed, 0 failed |
| `scripts/verify/smoke.mjs` | 38 passed, 0 failed |
| `scripts/verify/startup-restore.mjs` (startup lifecycle) | 26 passed, 0 failed |

The `desktop` and `startup-restore` harnesses were re-run because the storage layer (save path
and delete path) they exercise was changed. No harness asserted a deleted note's file was
*removed*, so the move-to-Deleted change needed no harness edits beyond `dashboard.mjs`.

### Tests added

**`src/main/storage/noteStore.test.mjs`** (store-level, real temp directories)

- Deleting and restoring a note — `a deleted note keeps its id and whole JSON, and can be restored`.
- Preventing duplicate-ID restoration — `restoring refuses to overwrite a note that is already in the library`.
- Permanently deleting a trashed note — `a trashed note can be removed for good, and removing a missing one is not an error`.
- Corrupt deleted-note isolation — `a corrupt deleted note is listed but cannot hide or block the readable ones`.
- Backup creation and retention limit — `saving over a note keeps a bounded history of its previous versions` (asserts exactly five kept, newest = previous content, oldest kept = `v2`, every file keeps its UUID).
- Backup failure not breaking the primary save — `a redundant save writes no version, and a failing backup never affects the save` (a redundant re-save writes nothing; with `Backups/Versions` sabotaged the primary save still lands).
- Also extended: the layout test now asserts `paths.deleted`/`paths.versions`; the delete test now asserts the file lands in `Backups/Deleted/`.

**`src/renderer/src/components/dashboardModel.test.mjs`**

- Five cases for `restoreOutcome` and `purgeOutcome` (success, duplicate-id/other failure with fallback, cancellation, `undefined`), plus a `.dashboard__deleted` assertion in the stylesheet contract test.

**`src/main/packaging.test.mjs`** (new; packaged-file allow-list, checkable without the installer)

- The allow-list is explicit (`["out/**/*"]`) and covers every runtime entry point (`main`,
  preload path, renderer page path).
- The Windows NSIS target and application identity are preserved.
- No development-only path is packaged; the list is neither empty nor negation-only.
- The four paper WebP textures and the bundled font entry points are real source assets.
- When `out/` has been built, it holds exactly the packaged contents (three entry points,
  4 WebP, ≥14 fonts) — skipped gracefully when `out/` is absent.

### Notes

- `scripts/verify/dashboard.mjs` was updated for the new behaviour: the exposed `libraryApi` key
  set, the "confirmed deletion moves the note into Deleted Notes" check with a new "restore
  returns it to the library" check, and the library-region scoping of `readDashboard`
  (`.dashboard__library .dash-card` / `.dashboard__library .dashboard__status--muted`) so the
  Deleted-Notes area is not mistaken for a library card or for the library's "no results" message.

---

## Changed files

**Modified**

- [`README.md`](file:///c:/Users/Thricey%20Leow/ManuscrIt/README.md)
- [`package.json`](file:///c:/Users/Thricey%20Leow/ManuscrIt/package.json) — `build` block + test list
- [`scripts/verify/dashboard.mjs`](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/verify/dashboard.mjs)
- [`src/main/index.ts`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts)
- [`src/main/storage/noteRepository.ts`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteRepository.ts)
- [`src/main/storage/noteStore.ts`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteStore.ts)
- [`src/main/storage/noteStore.test.mjs`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteStore.test.mjs)
- [`src/main/windows/noteManager.ts`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts)
- [`src/preload/index.ts`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/preload/index.ts)
- [`src/renderer/src/components/Dashboard.tsx`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/Dashboard.tsx)
- [`src/renderer/src/components/dashboardModel.ts`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/dashboardModel.ts)
- [`src/renderer/src/components/dashboardModel.test.mjs`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/dashboardModel.test.mjs)
- [`src/renderer/src/styles/dashboard.css`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/dashboard.css)
- [`src/renderer/src/types/global.d.ts`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/types/global.d.ts)
- [`src/shared/notes.ts`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/notes.ts)

**Added**

- [`src/renderer/src/components/DeletedNoteCard.tsx`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/DeletedNoteCard.tsx)
- [`src/main/packaging.test.mjs`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/packaging.test.mjs)
- `PHASE10A_REPORT.md` (this file)

Stop for review. Nothing committed; Phase 11 and Phase 12 not started.
