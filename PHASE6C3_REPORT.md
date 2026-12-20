# Phase 6C3 — Paper Appearance Persistence and IPC

Implementation report for **Medieval Sticky Notes** (Electron 45 · React 19 · TypeScript · Vite).

Phase 6C3 connects the shared paper vocabulary created in Phase 6C2 to the existing note
persistence layer and the secure IPC boundary. It adds **no user interface**: no toolbar
control, no CSS, no rendering. A note still looks exactly as it did before this phase.

---

## 1. Summary of implementation

The phase adds one operation, carried end-to-end through the existing layers:

| Layer | Name | File |
| --- | --- | --- |
| Shared contract | `SetPaperResult` (interface) | [notes.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/notes.ts) |
| Main-process manager | `setNotePaper(noteId, appearance)` | [noteManager.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts) |
| Main-process IPC | `note:set-paper` (`ipcMain.handle`) | [index.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts) |
| Preload bridge | `noteApi.setPaper(paper)` | [index.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/preload/index.ts) |
| Renderer types | `NoteApi.setPaper` | [global.d.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/types/global.d.ts) |

The operation:

1. Accepts a note id and an **untrusted** paper-appearance value.
2. Rejects unusable ids before the registry is touched (`isSafeNoteId`).
3. Reports a missing note as a **failure result**, not a throw.
4. Normalises the appearance with the Phase 6C2 helper (`withPaper` → `normalizePaper`).
5. Writes **only** `style.paperMaterial`, `style.paperEdge` and `style.paperDetails`.
6. Persists through the existing debounced autosave queue and atomic writer.
7. Keeps the in-memory note identical to what will be written.
8. Announces the change through the existing note-change listeners (`notifyChanged()`).
9. Returns only the **normalised** `PaperAppearance` — never the note, its document or its file.

No second storage system, repository, autosave queue, note registry or read channel was added.
The existing `note:get-state` still reports the appearance, so no redundant read channel exists.

---

## 2. Exact files added and modified

**Added**

- [scripts/verify-phase6c3.mjs](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/verify-phase6c3.mjs) — new focused Phase 6C3 Windows verification harness.
- `PHASE6C3_REPORT.md` — this report.
- (runtime output) `scripts/phase6c3-results.txt` — the harness transcript.

**Modified**

- [src/shared/notes.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/notes.ts) — added the `SetPaperResult` result type; imports `PaperAppearance` from `paper.ts` (reused, not restated).
- [src/main/windows/noteManager.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts) — added `setNotePaper`, mirroring `setNoteInk` / `setNoteInitials`.
- [src/main/index.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts) — registered the `note:set-paper` handler inside the existing `registerNoteIpc()`.
- [src/preload/index.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/preload/index.ts) — added `noteApi.setPaper`.
- [src/renderer/src/types/global.d.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/types/global.d.ts) — declared `NoteApi.setPaper`.
- [src/main/storage/autosave.test.mjs](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/autosave.test.mjs) — added 13 focused tests (plus a `setPaper` mirror of the manager operation).
- [scripts/verify-phase6b2.mjs](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/verify-phase6b2.mjs) — its `noteApi`-surface assertion now expects the new `setPaper` key (one-line change).

`package.json`, the note JSON schema, the CSS, the renderer components and the dashboard were
**not** modified.

---

## 3. New manager, IPC and preload API names

- **Manager:** `setNotePaper(noteId: string, appearance: unknown): SetPaperResult`
- **IPC channel:** `note:set-paper` — `ipcMain.handle`, payload `{ paper }`, resolves to `SetPaperResult`
- **Preload:** `window.noteApi.setPaper(paper: PaperAppearance): Promise<SetPaperResult>`
- **Shared type:** `SetPaperResult` — `{ ok: boolean; paper?: PaperAppearance; error?: string }`

---

## 4. How normalisation and persistence work

**Normalisation** happens in exactly one place — inside the manager, via the shared helper:

```ts
const next = repo.update(noteId, { style: withPaper(current.style, appearance) })
```

`withPaper()` spreads the existing style, then overwrites only the three paper fields, running
the supplied appearance through `normalizePaper()`. An unknown material, edge or detail id — or
a payload that is not an appearance at all — falls back to the approved defaults
(`aged-parchment`, `straight`, all five details off) instead of being written through. The IPC
handler deliberately hands the payload to the manager **unread**, so normalisation cannot be
bypassed at the boundary.

**Persistence** reuses the ink/initials pattern exactly: `repo.update(...)` applies a shallow
patch, re-pins identity (`id`/`schemaVersion`/`createdAt`) and schedules the existing debounced
(400 ms) write queue, which writes the newest state atomically (`writeFileAtomic`). No new write
path exists.

---

## 5. How unrelated style fields are preserved

`withPaper()` builds the new style by **spreading** the current style and then assigning the
three paper fields, so every unrelated field — ink colour, font, illuminated initials, pinning,
and any future property — is carried over untouched. This is verified at two layers:

- Unit: *"a paper change leaves every unrelated style field alone"* (checks ink, font, pinning,
  a synthetic unknown `futureFlag`, and `illuminatedInitials`).
- Harness: the illuminated-initial settings observed before the update are byte-identical on
  disk after it, and `note:get-state` still reports the other style fields.

---

## 6. Backward compatibility and schema-version confirmation

- Notes written **before** the paper existed carry no `paperMaterial`/`paperEdge`/`paperDetails`.
  `paperFromStyle()` reads them safely and returns the approved defaults; the note is not
  rewritten merely because it was read.
- The first paper update **adds** the three fields; nothing else changes.
- `NoteStyle` already tolerates the paper fields structurally, so **no schema migration** and no
  version bump were needed.
- **`NOTE_SCHEMA_VERSION` remains `1`** — asserted both in the new unit test and in the harness
  (the on-disk `schemaVersion` after an update is `1`).
- Unknown unrelated style fields remain preserved (spread preserved them; asserted in the unit test).

---

## 7. Tests and exact results

### 7.1 Node test suites (`npm test`) — exit **0**

```
ℹ tests 314
ℹ pass  314
ℹ fail  0
```

This is **13 more** than the 301 that Phase 6C2 left. The 13 new tests live in
[autosave.test.mjs](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/autosave.test.mjs)
and cover: a valid update returns the normalised appearance; the material is persisted; the edge
is persisted; all five detail switches persist; a pre-paper note reads as defaults and is still
updatable; unrelated style fields survive; unknown material/edge/detail normalise; a non-appearance
payload leaves a default parchment; unusable ids are rejected with no write; a valid-but-missing id
fails cleanly; per-note isolation; repeated updates leave only the latest in memory **and** on disk;
a change during an in-flight write lands last; and the update rides the existing queue with the
schema version unchanged.

### 7.2 Type-check and build — exit **0**

- `npm run typecheck` → exit **0** (`typecheck:node` and `typecheck:web` both clean).
- `npm run build` → exit **0** (main 87.63 kB, preload 5.34 kB, renderer built).

### 7.3 Windows verification harnesses

Each harness's **own** exit code is reported. (See §7.4 for the shell-wrapper exit codes.)

| Harness | Result | Harness exit code |
| --- | --- | --- |
| `verify-phase3.mjs` | 67 passed, 0 failed | **0** |
| `verify-phase4.mjs` | 77 passed, 0 failed | **0** |
| `verify-phase5.mjs` | 108 passed, 0 failed | **0** |
| `verify-phase6b2.mjs` | 68 passed, 0 failed | **0** |
| `verify-phase6b3.mjs` | 38 passed, 0 failed | **0** |
| `verify-phase6c3.mjs` (new) | 23 passed, 0 failed | **0** |

### 7.4 Distinguishing harness exit codes from shell-wrapper failures

For the harness commands the **shell wrapper returned exit 1** even though the harness itself
exited **0**. The non-zero wrapper exit came from a **trailing TRAE-sandbox write denial** that
fires *after* the harness finishes, when Electron/Chromium/Windows attempt to write caches to
system locations that the sandbox forbids — e.g. `C:\WINDOWS\system32\catroot`,
`...\LocalLow\AMD\DxCache\*.parc`, `...\Roaming\Microsoft\Spelling\...`,
`...\Roaming\Microsoft\Windows\Recent\...`. These writes are unrelated to the harness's
assertions. The harness's own `process.exit(fail === 0 ? 0 : 1)` printed `…_EXIT=0` in every
case, and every `=== SUMMARY ===` line reads `0 failed`. This is a sandbox/wrapper artefact, not
a test failure.

### 7.5 The new Phase 6C3 harness

[verify-phase6c3.mjs](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/verify-phase6c3.mjs)
drives the **real built app** (`npx electron .`) over the CDP debugger and calls the new IPC
boundary exactly as a note window would, then reads the note JSON back from disk. It proves,
end-to-end, that:

1. The bridge exposes `setPaper`, no id-taking paper variant and no raw Node/Electron API.
2. A real note window updates its paper through `note:set-paper`; the return is `["ok","paper"]`
   only, normalised with all five details; material, edge and details reach the file; the
   pre-existing illuminated initial and `schemaVersion === 1` survive.
3. Unknown material/edge/detail fall back to the approved defaults on disk and in the reply.
4. A non-note window is refused (`{ ok: false, error: 'not a note window' }`) and changes no note.
5. `note:get-state` still reports the appearance, the DOM class tokens are **unchanged**, and no
   `paper-material--`/`paper-edge--`/`paper-detail--` class appears — i.e. nothing renders.
6. Each note keeps its own appearance.

---

## 8. Windows environment and manual checks

- OS: **Windows 11 Home**, build `10.0.26300`. Node **v24.22.1**. Electron 45.8.1.
- Storage: `C:\Users\Thricey Leow\Documents\Medieval Sticky Notes` (real user folder; the
  harnesses create and delete **only their own** notes).
- The harnesses use koffi/Win32 and CDP and ran against the real desktop (note windows attach to
  `Progman` in `progman-interactive` mode).
- **Manual check for this phase:** none is possible or expected — Phase 6C3 deliberately adds no
  control to click and nothing to look at. The "looks exactly the same" property is instead
  verified mechanically by the harness (identical DOM class tokens and identical note text
  before/after, and the absence of any paper class).

---

## 9. Limitations and unverified behaviour

- **IPC boundary in `node --test`:** `noteManager.ts` imports Electron, so it cannot be loaded by
  the plain Node test runner. The autosave test file therefore reproduces the handler logic
  line-for-line (a `setPaper` mirror of `setNotePaper`, as it already does for
  `setContent`/`setInk`/`setInitials`), and the genuine IPC boundary is exercised end-to-end by
  `verify-phase6c3.mjs` driving the real app. The unit-level IPC assertion is a mirror, not the
  live handler; the live handler is covered only by the Electron harness. This is stated rather
  than overstated.
- **Bridged function arity is not observable.** `contextBridge` wraps every bridged function, so
  every member of `noteApi` reports `.length === 0` in the isolated world regardless of its
  source signature. An earlier draft of the harness asserted `setPaper.length === 1`; that
  assertion was invalid (it fails for *any* bridged function) and was replaced with an observable
  check that the paper surface is a single, non-id-taking operation.
- **Harness side-effects.** Because the harnesses run the real app against the real Documents
  folder, running them rewrites the tracked transcripts `scripts/phase*-results.txt` and the
  tracked `scripts/screenshots/phase5-*.png`. Those are harness outputs, not source changes.
- **No read channel was added.** `note:get-state` already returns the style (including the paper
  fields) safely, so a dedicated read operation was intentionally omitted, as the brief directs.

---

## 10. Confirmation of scope

- **No visual rendering was added.** No note CSS, mask, texture, gradient, shadow or silhouette
  was touched; no paper class is emitted; the DOM class tokens and note text are byte-identical
  before and after a paper change (harness Test 5).
- **No toolbar or dashboard control was added.** The renderer components were not modified.
- **The note JSON schema version is unchanged** (`NOTE_SCHEMA_VERSION === 1`).
- **No dependency was added**, and no existing IPC behaviour, autosave guarantee, desktop
  attachment, Progman integration, window positioning/resizing or always-on-top behaviour was
  altered.

No commit has been made. Phase 6C4 and 6C5 have not been started.
