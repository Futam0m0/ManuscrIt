# Medieval Sticky Notes — Phase 3 Report

**Local JSON Storage and Autosave**

Phase 1 (desktop-layer placement) and Phase 2 (multi-note windows, custom resizing) are
unchanged and still work exactly as verified before. Phase 3 adds **durable local
storage**: one JSON file per note, written atomically, saved automatically, and reloaded
into memory on the next launch — with no internet connection, database server, account or
cloud service.

Everything here is free and open source: no dependency was added, removed or upgraded in
this phase.

---

## 1. Files created and modified

### Created

| File | Purpose |
| --- | --- |
| `src/shared/noteFile.ts` | The persisted note format (`PersistedNote`, `TipTapDoc`, `NoteStyle`), `NOTE_SCHEMA_VERSION`, and the document/patch helpers (`createEmptyDoc`, `docFromText`, `textFromDoc`, `createNoteRecord`, `applyNotePatch`). Has **no imports**. |
| `src/shared/noteFile.test.mjs` | 8 unit tests for the persisted note format |
| `src/main/storage/noteStore.ts` | Storage layer: folder layout, safe id/path resolution, `parseStoredNote`, `writeFileAtomic`, `loadAll` with error reporting, `save`, `remove`, preferences |
| `src/main/storage/writeQueue.ts` | Debounced, serialised write queue (per-key timers + per-key promise chain). Has **no imports**. |
| `src/main/storage/writeQueue.test.mjs` | 12 unit tests for the autosave queue |
| `src/main/storage/noteRepository.ts` | In-memory registry + autosave orchestration over the store and the queue |
| `src/main/storage/noteStore.test.mjs` | 17 unit tests for the storage layer |
| `src/renderer/src/components/DevPanel.tsx` | Temporary Phase 3 development-control panel |
| `src/renderer/src/styles/dev.css` | Styling for the development panel |
| `scripts/verify-phase3.mjs` | Automated replay of the Phase 3 manual test plan (drives the real app over CDP and verifies the JSON on disk) |

### Modified

| File | Change |
| --- | --- |
| `src/shared/notes.ts` | Re-exports `PersistedNote`/`NoteMeta`; adds `NoteReports`, `DeleteNoteResult`, `NotePaths`; the note model is now the persisted model |
| `src/main/windows/noteManager.ts` | Note data moved into the repository; `closeNote` (window only) and `deleteNote` (file + registry) split; rename / startup-preference / flush; `reassertBounds` (see §9) |
| `src/main/index.ts` | `initialiseStorage()` (`createNoteStore(app.getPath('documents'))`), note IPC (rename, startup preference), the `dev:*` IPC surface, storage-folder error dialogs, flush on `before-quit` |
| `src/preload/index.ts` | `noteApi` gained `rename` / `setDisplayOnStartup`; new `devApi` bridge |
| `src/renderer/src/components/NoteWindow.tsx` | Editable title, startup toggle |
| `src/renderer/src/styles/note.css` | Title / toggle styling |
| `src/renderer/src/types/global.d.ts` | Types for the expanded `noteApi` and the new `devApi` |
| `src/renderer/src/App.tsx` / `main.tsx` | Route to the development panel (`?panel=1`) |
| `package.json` | `npm test` now runs all four test files |
| `README.md` | Phase 3 status, storage/autosave section, updated layout, scripts, security and limitations |
| `tsconfig.node.json` / `tsconfig.web.json` | Include `src/main/storage` / `src/shared` |

---

## 2. Storage architecture

Two layers, both isolated from Electron so they are testable with plain Node:

```
renderer (React)              main process                              disk
NoteWindow.tsx  ──IPC──►  index.ts (validation)                     Documents/Medieval Sticky Notes/
DevPanel.tsx              └─ noteManager.ts (window lifecycle)        ├─ Notes/<id>.note.json
                              └─ noteRepository.ts  ← in-memory registry + autosave
                                   ├─ writeQueue.ts   (debounce + serialise)
                                   └─ noteStore.ts    (atomic IO, layout, validation)
```

- **`noteStore.ts`** owns *where* and *how* data is written. It receives the base directory
  from the caller (`app.getPath('documents')` in the app, a temp folder in tests) and
  imports **nothing from Electron** — only `node:*` built-ins, plus type-only imports.
- **`noteRepository.ts`** is the single source of truth for every note, whether or not it
  has a window open. `init()` loads them all at startup; `create`/`update`/`touch`
  register changes and schedule a debounced save; `remove` deletes; `flush` writes
  everything pending.
- **`writeQueue.ts`** provides the debounce and the serialisation guarantee (see §5).

---

## 3. Folder locations

Resolved at runtime from Electron's `app.getPath('documents')` — **no hard-coded user name
or absolute path anywhere in the code**. Created automatically on first launch:

```
Documents/Medieval Sticky Notes/
├── Notes/                 one <id>.note.json per note
├── Settings/
│   └── preferences.json   application preferences  ({"schemaVersion": 1})
└── Backups/               reserved for a later phase
```

On the verification machine that is:

```
C:\Users\Thricey Leow\Documents\Medieval Sticky Notes\
```

The folder is created idempotently (`mkdir { recursive: true }`), and `preferences.json`
is written with the `wx` flag so an existing user file is **never** overwritten.

---

## 4. JSON schema example

A real file written by the app during verification,
`Notes/note-35a0bdc3-881c-4a8a-93fd-2624a2c0b92c.note.json`:

```json
{
  "id": "note-35a0bdc3-881c-4a8a-93fd-2624a2c0b92c",
  "schemaVersion": 1,
  "title": "Parchment 1",
  "content": {
    "type": "doc",
    "content": [
      {
        "type": "paragraph",
        "content": [
          {
            "type": "text",
            "text": "Hear ye, hear ye. This parchment lives on the Windows desktop - drag the header to move it, drag an edge to resize it."
          }
        ]
      }
    ]
  },
  "x": 341,
  "y": 182,
  "width": 320,
  "height": 240,
  "displayOnStartup": true,
  "createdAt": "2026-12-18T06:18:31.156Z",
  "updatedAt": "2026-12-18T06:18:31.420Z"
}
```

Notes on the model:

- **`id`** is a UUID (`note-<uuid>`) and **is also the file name**. Renaming a note changes
  `title` only, so identity and file name never change and a rename cannot clobber another
  note.
- **`content`** is a TipTap-compatible document. An empty note is the valid document
  `{ "type": "doc", "content": [ { "type": "paragraph" } ] }`, so the future rich-text
  editor can read today's files with no format change.
- **`schemaVersion`** is `1` (`NOTE_SCHEMA_VERSION`). A file with a *newer* version than
  the build understands is reported and **left untouched** — never rewritten or dropped.
- **`displayOnStartup`** defaults to `true` for a new note. It is stored now but the
  automatic startup display that reads it belongs to a later phase.
- A reserved, optional **`style`** block (`paperMaterial`, `paperEdge`, `fontFamily`,
  `inkColour`, `illuminatedInitials`, `pinned`) is accepted and preserved on load, so a
  file written by a future phase stays readable. Phase 3 has **no UI for it and never
  writes it**.

---

## 5. Autosave implementation

`noteRepository.ts` routes every change through `writeQueue.ts`.

**What is saved**

| Action | How |
| --- | --- |
| Create a note | `create()` writes it **immediately** (`writeNow`, no debounce) |
| Change the title | `update({ title })` → debounced |
| Change the content | `update({ content })` → debounced |
| Move a note | `touch()` after the native move → debounced |
| Resize a note | `touch()` on resize end → debounced |
| Change the startup preference | `setDisplayOnStartup` → `update()` → debounced |
| Quit the application | `before-quit` → `repository.flush()` |

**Debounce.** `schedule(key)` clears any pending timer for that note and sets a new one
(default 400 ms, injected for tests). A drag that fires hundreds of `moveBy` messages
therefore results in **one** write once the gesture settles — nothing is written per mouse
movement.

**Serialise (no stale overwrite).** Each key has its own promise chain in the queue, so two
writes for the same note can never overlap. Crucially the queue does **not** capture a
snapshot when the write is *scheduled*: `write(key)` looks the note up **at write time**:

```ts
write: async (id) => {
  // Read the state at write time, not when the write was queued: the last write in a
  // burst is therefore guaranteed to carry the newest data.
  const note = notes.get(id)
  if (!note) return
  await store.save(note)
}
```

So even if an older write is slow to reach the disk, the newest write runs after it and the
file ends up holding the **latest** position. This is verified both by unit test
("a slower write in flight cannot overwrite a newer position") and by the on-disk check in
the Windows harness (§10, Test 14).

**Flush.** `flushAll()` clears every pending timer, queues a write for each, and awaits
those plus every write already in flight. It is awaited on `before-quit`, so a pending
change is never lost on exit. A failed write is reported and never rejects the flush.

---

## 6. Atomic write implementation

`writeFileAtomic()` in `noteStore.ts`:

```ts
export async function writeFileAtomic(targetPath: string, data: string): Promise<void> {
  const directory = dirname(targetPath)
  const tempPath = `${targetPath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
  let handle: FileHandle | null = null

  try {
    await mkdir(directory, { recursive: true })
    handle = await open(tempPath, 'w')      // 1. temp file in the SAME directory
    await handle.writeFile(data, 'utf8')
    await handle.sync()                     // 2. flush the bytes to disk
    await handle.close()
    handle = null
    await rename(tempPath, targetPath)      // 3. atomic publish (NTFS/POSIX)
  } catch (error) {
    if (handle) { try { await handle.close() } catch { /* keep the original error */ } }
    try { await unlink(tempPath) } catch { /* may not exist; nothing to clean up */ }
    throw error                             // 4. no half-written file is ever left behind
  }
}
```

- The temporary file is a **sibling** (same volume), so step 3 is a real `rename`, which is
  atomic on NTFS: a reader sees either the complete old file or the complete new one.
- The temporary name embeds the process id and a random suffix, so two writers can never
  collide.
- On any failure the temporary file is removed and the **original file is left intact** —
  user data is never truncated to zero bytes.
- `ensureLayout()` also sweeps any leftover `*.tmp` files at startup, so an interrupted
  write (crash, power loss) cannot accumulate garbage. A leftover temp file is never read
  as a note, because only `*.note.json` files are considered.

---

## 7. IPC methods

File operations all happen in the **main process**. The renderer can name a note only by
**id**, and ids are validated (`isSafeNoteId`) before they ever reach the filesystem.
**React can never supply a path.**

**`noteApi` — used by a note window** (the note is resolved from
`BrowserWindow.fromWebContents(event.sender)`, so a note can only affect itself):

| Channel | Type | Purpose |
| --- | --- | --- |
| `note:get-state` | invoke | This note's data + desktop attachment |
| `note:close` | send | Close this window (file and registry entry survive) |
| `note:move-by` | send | Move by a CSS-pixel delta |
| `note:resize-start` | send | Begin a resize drag |
| `note:resize-move` | send | Continue a resize drag (total delta) |
| `note:resize-end` | send | Finish a resize drag |
| `note:rename` | invoke | Change the title (id/file unchanged) |
| `note:set-display-on-startup` | invoke | Toggle the startup preference |
| `note:create` | send | Temporary control: create another note |
| `note:state` | event | Push note-state updates to the renderer |

**`devApi` — temporary Phase 3 development controls** (may name a note by id; every id is
validated, deletion requires confirmation, no request can carry a path):

| Channel | Purpose |
| --- | --- |
| `dev:create-note` | Create a note and show it |
| `dev:list-notes` | Metadata for **every** registered note (open or not) |
| `dev:open-note` | Show a stored note on the desktop |
| `dev:close-note` | Close a note's window (keeps its file) |
| `dev:delete-note` | Permanently delete (needs `confirmed: true`) |
| `dev:get-paths` | The storage folder layout (display only) |
| `dev:get-reports` | Every load/save problem met so far |
| `dev:flush` | Write every pending change now |

Security is unchanged: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`,
a restrictive CSP, `setWindowOpenHandler` denying new windows, `will-navigate` prevented.
No Node, no filesystem and no shell is exposed to React.

---

## 8. Error handling

Nothing is swallowed and nothing is silently discarded.

**Loading (`loadAll` reports and continues).** Each `*.note.json` is read, parsed and
validated independently. A problem in one file is pushed onto `loadErrors` with a code, the
file path and a message, and the loop **continues** — a corrupt note never stops the others
from loading. Reported codes:

| Code | Meaning |
| --- | --- |
| `invalid-json` | The file is not valid JSON |
| `invalid-shape` | Valid JSON, but not a complete note (or its `id` ≠ its file name) |
| `unsupported-schema-version` | Written by a newer build; **left untouched** |
| `duplicate-id` | Another file already claims this id; the first one wins |
| `read-failed` | The file (or the Notes folder) could not be read |
| `unsafe-id` | An id that could escape the storage folder (rejected pre-IO) |
| `write-failed` / `delete-failed` | A save or delete could not be completed |

A corrupt file is **kept on disk** — it is reported, not deleted and not overwritten, so
the user can recover it by hand.

**Saving (`saveErrors`).** A failed write is recorded with its code/path/message; the note
stays in memory and the next change retries. A delete failure **restores the note to the
registry** so memory and disk stay in step, then rethrows so the UI can report it — the
main process also shows an error dialog.

**Missing files.** Deleting a note whose file is already gone is not an error.

---

## 9. Notable defect found and fixed during verification

The harness found a **real size-drift bug** that no unit test could have caught: after a
note was attached to the desktop, `attachToDesktop()` (`SetParent` + `WS_POPUP → WS_CHILD`
style change) made Windows re-compute the non-client frame, so the window came back
**+3 px wider each open/close cycle** (320 → 323 → 326 …). Because the manager reads the
size back from the real Win32 rectangle, that nudge was being persisted to disk.

Fixed in `noteManager.ts` by re-applying the stored rectangle right after attachment:

```ts
entry.attachment = attachToDesktop(hwndOf(entry))
reassertBounds(entry)   // force the Win32 rect back to the stored geometry
syncFromNative(entry)
```

After the fix, create is exactly `320×240` and a close→reopen round-trip preserves
`320×240` (harness Test 6).

---

## 10. Windows manual verification results

Environment: **Windows 11 Home, build 10.0.26300**, 150 % display scaling, x64,
Node v24.22.1, Electron 45.8.1.

The manual test plan is replayed by [`scripts/verify-phase3.mjs`](./scripts/verify-phase3.mjs).
It launches the **real built application** (`electron .`) with Chromium's remote-debugging
port and drives every action through **the same preload bridge the UI itself uses**
(`window.noteApi` / `window.devApi`), then checks the outcome **independently by reading
the JSON files on disk** — so the harness cannot pass merely because the app *claims* it
saved. Transcript: `scripts/phase3-results.txt`.

**Result: `=== SUMMARY: 67 passed, 0 failed ===`**

| # | Requirement | Result |
| --- | --- | --- |
| 1 | Create three notes | PASS — 3 notes created, ids `note-<uuid>` (not title-derived) |
| 2 | Confirm three separate JSON files exist | PASS — 3 files, each with `schemaVersion`, a TipTap doc, timestamps, `displayOnStartup: true`, and a name matching its id |
| 3 | Move one note, verify its position is saved | PASS — `x 341→401 (+60)`, `y 182→222 (+40)` on disk; the other notes did not move |
| 4 | Resize one note, verify dimensions are saved | PASS — `320×240 → 400×300` on disk |
| 5 | Close one note, verify its file remains | PASS — file survives, window gone, note still in the registry and marked not displayed |
| 6 | Reopen a saved note, verify appearance and position | PASS — reopened at `413,242` and `320×240`, exactly as saved |
| 7 | Restart the application | PASS — second instance launched; 3 notes loaded |
| 8 | Verify all three notes are loaded into memory | PASS — all 3 restored, keeping their saved position and size |
| 9 | Verify none are automatically displayed | PASS — every restored note marked not displayed; `windows = 0` |
| 10 | Modify a note, verify `updatedAt` changes | PASS — `updatedAt` advanced, `createdAt` unchanged, id unchanged, startup toggle saved |
| 11 | Malformed JSON in one note does not prevent the others loading | PASS — corrupt file reported as `invalid-json`, all 3 good notes still loaded, **corrupt file kept on disk** |
| 12 | Deleting removes only the intended file | PASS — unconfirmed deletion refused, path-like id refused, confirmed deletion removed only that file and left the registry |
| 13 | The app can still create, move and close desktop notes | PASS |
| 14 | Rapid position updates do not let stale data win | PASS — 40 rapid updates ended at exactly the expected position, and the file on disk agrees with the latest in-memory position |

Notes on the harness run:

- The harness keeps Chromium's profile inside the repository
  (`--user-data-dir=<repo>/.electron-userdata`) purely so it does not write to `%APPDATA%`
  in this sandboxed environment. **Note storage is unaffected** — it still comes from
  `app.getPath('documents')`.
- Before Test 11 the harness writes a `corrupt-harness.note.json` by hand; the app reports
  it and loads the three real notes normally.
- The harness cleans up every note it created (the Notes folder is back to its initial
  state at the end), so a run leaves no residue.

---

## 11. Automated test results

```
npm run build   →  typecheck clean (main + renderer); main 52.70 kB, preload 3.05 kB,
                   renderer 584.12 kB + 9.01 kB CSS; ✓ built
npm test        →  tests 50   pass 50   fail 0
```

| Test file | Tests | Covers |
| --- | --- | --- |
| `src/shared/resize.test.mjs` | 13 | Resize geometry (unchanged from Phase 2) |
| `src/shared/noteFile.test.mjs` | 8 | Empty doc validity, text round-trip, defaults, patch immutability, `displayOnStartup` |
| `src/main/storage/noteStore.test.mjs` | 17 | Folder layout, `preferences.json` kept, safe-id/path rejection, `parseStoredNote`, atomic write (and no leftover temp files), save/load round-trip, delete-only-its-own-file, corrupt note does not block others, newer schema reported not dropped, interrupted-write cleanup, **rapid updates leave only the latest position on disk** |
| `src/main/storage/writeQueue.test.mjs` | 12 | Debounce collapse, write-at-time state, **no stale overwrite**, no overlap per key, independent keys, `writeNow`, `cancel`, `flushAll`, failing writes reported without rejecting, empty flush |

The storage modules (`noteStore.ts`, `writeQueue.ts`, `noteFile.ts`) deliberately contain
**no runtime relative imports** — only `node:*` built-ins and type-only imports — so Node's
TypeScript type stripping can load them directly in the tests without a build step.

---

## 12. Known limitations

- **Saved notes are not displayed automatically at startup yet.** All saved notes are
  loaded into memory and validated, but no window is opened for them. Automatic startup
  display (and the dashboard) belong to later phases; for now they are reached through the
  temporary development panel.
- **The development panel is temporary.** It exercises create / close / reopen / list /
  delete and is not a substitute for the future dashboard.
- **`Backups/` is created but empty.** Backups, migration and repair are later phases.
- **No automatic repair of corrupt notes.** A corrupt file is reported and kept, but must
  be fixed or removed by hand.
- **Desktop-layer limitations carried over from Phase 1/2:** Windows only; anchored to the
  primary display's desktop; relies on undocumented shell behaviour (`0x052C`, the
  `Progman`/`WorkerW` layout).
- **`preferences.json` is created and validated but not yet used** for any user-facing
  setting; only `schemaVersion` is stored.
- **Reserved `style` fields are persisted but have no UI and are never written** by this
  phase (paper material, edge style, font family, ink colour, illuminated initials,
  pinning, text formatting).

---

## 13. Out of scope for Phase 3 (deferred)

Full dashboard, search, collections, rich-text editing toolbar, illuminated initials, ink
colour picker, paper customization UI, startup restoration, system tray, cloud
synchronization and user accounts. Phase 3 stops here, pending review, before Phase 4.
