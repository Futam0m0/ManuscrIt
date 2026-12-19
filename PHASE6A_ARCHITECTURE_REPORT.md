# Phase 6A — Dashboard & Note Management: Architecture Inspection

**Medieval Sticky Notes · Phase 6A**
Inspection and planning only. **No source file was modified, and the dashboard was not
implemented.**

Phases 1–5 are complete, tested and committed. Phase 6A answers one question: *what does the
existing application already provide, and what is the smallest, safest way to add a
manuscript-library dashboard on top of it without disturbing any Phase 1–5 behaviour?*

---

## 1. Existing architecture summary

### 1.1 Process and window model

The application is a single Electron process with three build targets
([`electron.vite.config.ts`](./electron.vite.config.ts)): `main`, `preload` and `renderer`.
There is **one renderer bundle** and **one HTML entry**
([`src/renderer/index.html`](./src/renderer/index.html)); different windows are distinguished
by a query parameter, not by a second build target.

There are already **two kinds of window**, and they are deliberately different:

| | Note window | Development panel |
| --- | --- | --- |
| Created by | `openWindowFor()` in [`noteManager.ts`](./src/main/windows/noteManager.ts#L181-L238) | `openDevPanel()` in [`index.ts`](./src/main/index.ts#L241-L267) |
| Shape | `frame: false`, `transparent: true`, `resizable: false`, `skipTaskbar: true`, `show: false` then `showInactive()` | normal framed window, `show: false` then `show()`, `setMenu(null)` |
| Desktop | re-parented into `Progman` via `attachToDesktop()` — behind every normal window | **not** attached; an ordinary application window |
| Renderer | default (no query) | `?panel=1` |
| Body | `NoteWindow.tsx` | `DevPanel.tsx` |

The development panel is therefore an **exact precedent for the dashboard**: a normal
application window that is not attached to the desktop, chosen in
[`App.tsx`](./src/renderer/src/App.tsx#L11-L14) by a query parameter:

```tsx
export default function App() {
  const isDevPanel = new URLSearchParams(window.location.search).has('panel')
  return isDevPanel ? <DevPanel /> : <NoteWindow />
}
```

### 1.2 Application lifecycle

[`src/main/index.ts`](./src/main/index.ts) owns startup:

1. `app.whenReady()` → `Menu.setApplicationMenu(null)` → `hardenWebContents()` (denies new
   windows and blocks navigation on every `web-contents-created`).
2. `initialiseStorage()` — creates the store from `app.getPath('documents')`, calls
   `store.ensureLayout()`, builds the repository, `await repository.init()` (loads **every**
   saved note into memory), then `setNoteRepository(repository)`.
3. `registerNoteIpc()` and `registerDevIpc()`.
4. `openDevPanel()`.

Two lifecycle decisions matter for Phase 6:

- `app.on('window-all-closed')` **does not quit** (Phase 2 requirement) — the process stays
  resident, which is exactly what a dashboard needs.
- `app.on('activate')` reopens the development panel when no window remains. On Windows this
  event is not triggered by a taskbar click, so it is a weak fallback.
- `app.on('before-quit')` holds the quit open until `flushPending()` resolves, so a change
  made moments before exiting is never lost.

### 1.3 Data model and persistence

| Layer | File | Responsibility |
| --- | --- | --- |
| Storage folder | [`noteStore.ts`](./src/main/storage/noteStore.ts) | `Documents/Medieval Sticky Notes/{Notes,Settings,Backups}`; atomic writes (`writeFileAtomic`, temp file → flush → rename); validation (`parseStoredNote`); `isSafeNoteId`; `loadAll` / `load` / `save` / `remove` |
| Registry | [`noteRepository.ts`](./src/main/storage/noteRepository.ts) | The **single in-memory source of truth** for every note, open or not: `all()`, `get()`, `has()`, `create()`, `update()`, `persist()`, `flush()`, `remove()`, plus `loadErrors` / `saveErrors` |
| Autosave | [`writeQueue.ts`](./src/main/storage/writeQueue.ts) | Debounced (400 ms) and serialised per note id; reads state at write time so a stale snapshot can never win |
| Shape | [`noteFile.ts`](./src/shared/noteFile.ts) | `PersistedNote`, `NoteMeta`, `NoteStyle`, `TipTapDoc`; `docFromText` / `textFromDoc`; `normalizeDoc`; `createNoteRecord` / `applyNotePatch` |
| Counts | [`notes.ts`](./src/shared/notes.ts) | `NoteState`, `NoteReport`, `NotePaths`, `DeleteNoteResult`, `NOTE_LIMITS`, `DEFAULT_NOTE_SIZE`, `NOTE_CASCADE_STEP`, `RESIZE_DIRECTIONS` |

`PersistedNote` (the file) carries `id`, `schemaVersion`, `title`, `content` (TipTap JSON),
`x`, `y`, `width`, `height`, `displayOnStartup`, `createdAt`, `updatedAt` and an optional
`style`. The id is `note-<uuid>` and **is** the file name, validated by
`SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/`.

`NoteMeta` (the summary) carries `id`, `title`, `x`, `y`, `width`, `height`,
`displayOnStartup`, `createdAt`, `updatedAt` and **`open`** — the flag that says whether the
note currently has a desktop window.

### 1.4 Window manager

[`noteManager.ts`](./src/main/windows/noteManager.ts) owns a `Map<string, ManagedNote>` of
*open windows*, a subset of the repository. Its public surface:

| Function | Behaviour |
| --- | --- |
| `createNote(options?)` | Registers a note (`repo.create`), seeds it with `DEFAULT_NOTE_TEXT` and `withInitials(undefined, DEFAULT_INITIALS)`, cascades its position, opens its window, returns `NoteMeta` |
| `openNote(id)` | `openWindowFor(note)` — **early-returns when `windows.has(note.id)`**, so it is already idempotent |
| `closeNote(id)` | Persists any pending change, then closes **the window only**; file + registry entry survive (`dev:*` and the dashboard both rely on this) |
| `deleteNote(id)` | Closes the window, then `repo.remove(id)` — file and registry entry are gone |
| `listNotes()` | `repo.all().map(metaFor)` — every note, open or not |
| `noteMeta(id)` | One note's summary |
| `renameNote()`, `setDisplayOnStartup()`, `setNoteContent()`, `setNoteInk()`, `setNoteInitials()` | Summary-preserving updates, each `notifyChanged()` |
| `moveNoteBy()`, `beginResize()`, `applyResize()`, `endResize()` | Native geometry; untouched by Phase 6 |
| `flushPending()`, `noteCount()`, `isResizeDirection()`, `noteIdForWindow()` | Support |
| `onNotesChanged(listener)` / `notifyChanged()` | **A change-notification hook that already exists and is already called from eleven places — but nothing subscribes to it yet.** |

That last point is the single most useful finding of this inspection: the dashboard does not
need a new event mechanism, and it does not need the development panel's 2-second poll.

---

## 2. Relevant source files and their responsibilities

### Main process

| File | Responsibility relevant to Phase 6 |
| --- | --- |
| [`src/main/index.ts`](./src/main/index.ts) | App lifecycle, storage bootstrap, `registerNoteIpc()` (`note:*`), `registerDevIpc()` (`dev:*`), `openDevPanel()`, title clamping (`normalizeTitle`, `MAX_TITLE_LENGTH = 120`), payload validation, the confirmed-deletion guard, the flush-on-quit hook |
| [`src/main/windows/noteManager.ts`](./src/main/windows/noteManager.ts) | Note window lifecycle + registry-backed queries; `onNotesChanged` hook |
| [`src/main/windows/desktopIntegration.ts`](./src/main/windows/desktopIntegration.ts) | **All** Win32 work: `attachToDesktop`, `getBoundsNative`, `moveByNative`, `setBoundsNative`. **Not touched by Phase 6.** |
| [`src/main/storage/noteRepository.ts`](./src/main/storage/noteRepository.ts) | The one registry; autosave and deletion semantics |
| [`src/main/storage/noteStore.ts`](./src/main/storage/noteStore.ts) | File layout, atomic write, `isSafeNoteId` |
| [`src/main/storage/writeQueue.ts`](./src/main/storage/writeQueue.ts) | Debounce + serialisation |

### Preload and shared

| File | Responsibility |
| --- | --- |
| [`src/preload/index.ts`](./src/preload/index.ts) | The only bridge. `noteApi` (`note:*`, resolved from the sender window) and `devApi` (`dev:*`, may name a note by id). Exposed through `contextBridge` when `process.contextIsolated` is true |
| [`src/renderer/src/types/global.d.ts`](./src/renderer/src/types/global.d.ts) | `NoteApi` / `DevApi` interfaces and the `Window` augmentation |
| [`src/shared/notes.ts`](./src/shared/notes.ts) | Shared types + limits |
| [`src/shared/noteFile.ts`](./src/shared/noteFile.ts) | `PersistedNote`, `NoteMeta`, `textFromDoc()` (already the exact tool a preview needs) |

### Renderer

| File | Responsibility |
| --- | --- |
| [`src/renderer/src/App.tsx`](./src/renderer/src/App.tsx) | Chooses the window flavour from the query string |
| [`src/renderer/src/components/DevPanel.tsx`](./src/renderer/src/components/DevPanel.tsx) | A working prototype of most dashboard actions: list, create, reopen, close, two-step-arm delete, storage paths, error reports, `flush`, and a 2-second poll for freshness |
| [`src/renderer/src/components/NoteWindow.tsx`](./src/renderer/src/components/NoteWindow.tsx) | The parchment note: heading-only drag, eight resize handles, title editing, startup toggle, editor, footer status |
| [`src/renderer/src/main.tsx`](./src/renderer/src/main.tsx) | React root and the four `@fontsource` imports (EB Garamond, Cormorant Garamond, IM Fell English, MedievalSharp) |
| [`src/renderer/src/styles/dev.css`](./src/renderer/src/styles/dev.css) | The dev panel's deliberately plain styling (a **counter-example** — the dashboard must be parchment-styled) |
| [`src/renderer/index.html`](./src/renderer/index.html) | CSP: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:` — no remote anything |

---

## 3. Proposed dashboard architecture

The governing principle is **add a view, not a second system**.

```
┌─ main process ────────────────────────────────────────────────────────┐
│  index.ts            app lifecycle · IPC registration · window factory │
│    ├─ notes:*        the dashboard's channels (new, thin)              │
│    └─ dev:*          unchanged, still used by DevPanel & verify-phase3 │
│  dashboard.ts        ONE singleton normal BrowserWindow                │
│  windows/noteManager.ts   the existing manager  ← both call this       │
│  storage/*           the existing repository / store / queue           │
└───────────────────────────────────────────────────────────────────────┘
                              ▲  preload: libraryApi (new third surface)
                              │
┌─ renderer (same bundle, ?dashboard=1) ────────────────────────────────┐
│  App.tsx  →  Dashboard.tsx → NoteCard / SearchField / EmptyState       │
│           →  NoteWindow.tsx (default)  ·  DevPanel.tsx (?panel=1)      │
└───────────────────────────────────────────────────────────────────────┘
```

1. **The dashboard is one normal `BrowserWindow`**, created by a new
   `src/main/windows/dashboard.ts`. It is framed, resizable, has a native title bar, is
   **not** attached to the desktop, and is **never** `alwaysOnTop`. Because the note windows
   are `WS_CHILD` children of `Progman` (the bottom-most top-level window), a normal window
   already covers them — no z-order work is required or wanted.
2. **A singleton.** `openDashboard()` focuses the existing window when there is one and
   creates it otherwise, so the dashboard can never be duplicated. `app.on('activate')`
   calls `openDashboard()` instead of `openDevPanel()`.
3. **The same renderer bundle**, selected with `?dashboard=1` — exactly the mechanism the
   development panel already uses. No second HTML entry, no second Vite target, no CSP change.
4. **One manager, one registry.** Every dashboard action calls the functions
   `noteManager.ts` already exports (`listNotes`, `openNote`, `closeNote`, `deleteNote`,
   `createNote`). The dashboard gets no storage code of its own, no cache and no second
   index.
5. **Push, not poll.** `noteManager.onNotesChanged()` (already called from eleven places) is
   subscribed to once, in the main process, to broadcast a `notes:changed` message to the
   dashboard window. The dashboard refetches on that message. This replaces the development
   panel's 2-second timer; the development panel itself is left exactly as it is.
6. **Search and previews in the main process**, over `repo.all()` — the notes are already in
   memory with their full documents, so nothing needs re-reading from disk and no index
   needs building.

### 3.1 Communication path of each required dashboard function

| Dashboard function | Path |
| --- | --- |
| List all saved notes | `libraryApi.list()` → `notes:list` → `listLibraryNotes()` → `repo.all()` |
| Create a new note | `libraryApi.create()` → `notes:create` → `createNote()` (unchanged cascade + defaults) |
| Open a note on the desktop | `libraryApi.open(id)` → `notes:open` → `isSafeNoteId` → `openNote(id)` (already idempotent) |
| Close a note window (file kept) | `libraryApi.close(id)` → `notes:close` → `closeNote(id)` |
| Search note contents | `libraryApi.list(query)` → the same `notes:list` handler, filtered by `searchNotes()` |
| Note previews | The `excerpt` field computed in the main process from `textFromDoc(note.content)` |
| Delete after confirmation | `libraryApi.remove(id, confirmed)` → `notes:delete` → `deleteNote(id)` |
| Empty state | Pure renderer logic when the list is empty |

---

## 4. Proposed UI component structure

The visual language is the **scriptorium**: aged parchment, dark-brown manuscript
typography, hairline ornamental rules, and preview cards that look like small leaves of
parchment. Restraint is the rule — no animation, no gloss, no RPG furniture.

```
src/renderer/src/
  components/
    Dashboard.tsx        the library window: header, search, list, empty state, status
    NoteCard.tsx         one parchment preview card: title, excerpt, meta, actions
    SearchField.tsx      the single search input (aria-label, clear button)
    EmptyState.tsx       the "your library is empty" leaf, with the create action
    ConfirmDelete.tsx    an inline, two-step confirmation (or a dialog) — never one click
  styles/
    dashboard.css        parchment cards, ornamental dividers, manuscript type
```

**`Dashboard.tsx`** holds the state: `query`, `notes`, `loading`, `error`, `busyId`. It
subscribes to `notes:changed` and refetches; it never polls. As a safety net it refetches
once on focus, in case a broadcast was ever missed.

**`NoteCard.tsx`** shows:

- the **title** in small-caps, as the note header already does;
- the **excerpt** — `textFromDoc()` of the note's document, whitespace collapsed, clipped to
  about 160 characters — in the body face, so the card previews the handwriting rather than
  describing it;
- a **meta line**: last saved time, `width×height`, and `startup: on/off`;
- a **state marker**: an "on desktop" seal (matching the dev panel's badge, but parchment)
  when `note.open` is true;
- **actions**: **Open** (disabled when `note.open` — see §7), **Close** (disabled when not
  open), **Delete** (arming, then confirming).

The card is a `<li>` inside a `<ul>`; the whole card is not a button, so a click cannot
accidentally open a note. Actions carry `aria-label` and `title`.

**`EmptyState.tsx`** is the manuscript equivalent of a blank page: a short line explaining
that no notes have been written yet, plus the create action. It is a real component (not an
inline ternary) because it is one of the brief's eight requirements and deserves its own
copy.

**Colour and type**: reuse the existing tokens rather than inventing a second palette —
`note.css`'s parchment gradient (`#efe0b8 → #e6d3a1 → #dcc691`), border `rgba(122, 86, 45,
0.55)`, ink `#4a3218`, accent gold `#8a6a1f`. Typography uses Georgia for body text and the
already-bundled faces (EB Garamond, IM Fell English, MedievalSharp, Cormorant Garamond) for
headings and seals. Nothing new is downloaded.

---

## 5. Proposed IPC changes

**Additive only.** No existing channel changes name, shape or behaviour.

### 5.1 New channels

| Channel | Kind | Handler (in `index.ts`) | Calls |
| --- | --- | --- | --- |
| `notes:list` | `invoke` → `LibraryNote[]` | `library:list` | `listLibraryNotes(query)` |
| `notes:create` | `invoke` → `NoteMeta \| null` | `library:create` | `createNote()` |
| `notes:open` | `invoke` → `NoteMeta \| null` | `library:open` | `isSafeNoteId(id) ? openNote(id) : null` |
| `notes:close` | `invoke` → `boolean` | `library:close` | `isSafeNoteId(id) ? closeNote(id)` |
| `notes:delete` | `invoke` → `DeleteNoteResult` | `library:delete` | `confirmed === true && isSafeNoteId(id) ? deleteNote(id)` |
| `notes:changed` | `send` (main → dashboard) | — | Broadcast on `onNotesChanged()` |

Every payload is validated exactly as the `dev:*` handlers already validate theirs:
`isSafeNoteId` before any id reaches the filesystem, `confirmed === true` before any
deletion, and **no path is ever accepted from the renderer**.

### 5.2 Why new names rather than reusing `dev:*`

`dev:*` is not dead code: [`scripts/verify-phase3.mjs`](./scripts/verify-phase3.mjs) drives
the Phase 3 harness through `window.devApi` and asserts its exact results, and
[`DevPanel.tsx`](./src/renderer/src/components/DevPanel.tsx) uses it. Renaming the channels
would mean editing a passing harness — the opposite of "preserve all existing behaviour".
Adding `notes:*` costs one small `registerLibraryIpc()` function and **zero** risk to Phases
3–5. This is decision **D1** in §10.

### 5.3 Preload

A third surface, `libraryApi`, is added to [`src/preload/index.ts`](./src/preload/index.ts)
and exposed alongside the other two:

```ts
const libraryApi = {
  list: (query = ''): Promise<LibraryNote[]> => ipcRenderer.invoke('notes:list', { query }),
  create: (): Promise<NoteMeta | null> => ipcRenderer.invoke('notes:create'),
  open: (id: string): Promise<NoteMeta | null> => ipcRenderer.invoke('notes:open', { id }),
  close: (id: string): Promise<boolean> => ipcRenderer.invoke('notes:close', { id }),
  remove: (id: string, confirmed: boolean): Promise<DeleteNoteResult> =>
    ipcRenderer.invoke('notes:delete', { id, confirmed }),
  onChanged: (listener: () => void): void => { ipcRenderer.on('notes:changed', () => listener()) }
}
```

`contextIsolation`, `nodeIntegration: false` and `sandbox: true` are unchanged; the new
surface exposes nothing the `dev:*` surface does not already expose, minus the path/report
diagnostics the dashboard does not need.

### 5.4 Main-process additions

| File | Addition |
| --- | --- |
| [`src/main/windows/dashboard.ts`](./src/main/windows/dashboard.ts) | `openDashboard()` / `getDashboardWindow()` — the singleton normal window |
| [`src/main/windows/noteManager.ts`](./src/main/windows/noteManager.ts) | `listLibraryNotes(query)` (read-only; wraps `repo.all()` through `noteExcerpt` + `searchNotes`) and a subscription to `onNotesChanged` |
| [`src/main/index.ts`](./src/main/index.ts) | `registerLibraryIpc()`, call `openDashboard()` in `whenReady` and in `activate`, broadcast `notes:changed` |
| [`src/shared/library.ts`](./src/shared/library.ts) *(new)* | `LibraryNote`, `noteExcerpt()`, `searchNotes()` — import-free, so plain Node tests can load it |
| [`src/shared/library.test.mjs`](./src/shared/library.test.mjs) *(new)* | Unit tests |
| [`src/preload/index.ts`](./src/preload/index.ts), [`global.d.ts`](./src/renderer/src/types/global.d.ts) | `libraryApi` + `LibraryApi` typing |
| [`src/renderer/src/App.tsx`](./src/renderer/src/App.tsx) | The `?dashboard=1` branch |
| [`src/renderer/src/components/Dashboard.tsx`](./src/renderer/src/components/Dashboard.tsx) and friends *(new)* | The UI |
| [`src/renderer/src/styles/dashboard.css`](./src/renderer/src/styles/dashboard.css) *(new)* + [`main.tsx`](./src/renderer/src/main.tsx) | Styling, one import line |

---

## 6. Proposed note-list and search implementation

### 6.1 Preview and search shape

```ts
// src/shared/library.ts  (import-free at runtime)
export interface LibraryNote {
  meta: NoteMeta     // id, title, geometry, timestamps, open
  excerpt: string    // the note's words, whitespace collapsed and clipped
}

export function noteExcerpt(doc: TipTapDoc | null | undefined, limit = 160): string
export function searchNotes(notes: LibraryNote[], query: string): LibraryNote[]
```

`noteExcerpt()` reuses **`textFromDoc()`** from
[`noteFile.ts`](./src/shared/noteFile.ts#L141-L150) — the exact inverse of `docFromText()` —
then collapses runs of whitespace and clips on a word boundary. No HTML is produced, no
marks are interpreted, and the document is never modified.

`searchNotes()` is a case-insensitive substring match over **the excerpt *and* the full note
text**; callers pass the text they searched, or `LibraryNote` carries a private
`searchText` field. Matching against the full text rather than only the excerpt matters:
otherwise a note could be reported as "not found" while the phrase really is in it.

### 6.2 Why this runs in the main process

- The notes are **already in memory** in `noteRepository` with their complete documents, so a
  search touches no disk and needs no index or cache.
- Shipping every document to the renderer to search there would duplicate the registry in
  the renderer and grow the IPC payload with content the dashboard never draws.
- Keeping `searchNotes()` in a shared, import-free module means it is **unit-testable in
  plain Node**, exactly like `resize.ts`, `richText.ts` and `illuminatedInitials.ts`.

### 6.3 Sorting and freshness

- Default order: `updatedAt` descending — the leaf most recently written is nearest the top,
  which matches a physical desk.
- `notes:changed` (already broadcast from `notifyChanged()`) keeps the list fresh after a
  note is created, opened, closed, renamed, edited or deleted.
- **`setContent` currently does *not* call `notifyChanged()`** (correctly — see the comment in
  `setNoteContent`, it deliberately avoids echoing state back mid-sentence). So a note's
  excerpt will not live-update while the user is typing in it; it updates when the note is
  closed or renamed. Refreshing on dashboard focus covers the rest. This is decision **D6**.

---

## 7. Potential regressions and how to avoid them

| Risk | Why it could happen | Prevention |
| --- | --- | --- |
| **Desktop attachment disturbed** | any change to `openWindowFor` or the note `BrowserWindow` options | Phase 6 does not touch `desktopIntegration.ts`, the note window options, `attachToDesktop`, `showInactive`, or `reAnchor`. The dashboard is a **separate** window |
| **Notes stop being covered by normal windows** | adding `alwaysOnTop`, or giving the dashboard `type: 'toolbar'` / `skipTaskbar` tricks | The dashboard is created with default behaviour and **never** `alwaysOnTop`. Note windows remain `WS_CHILD` of `Progman` |
| **Closing a note deletes it** | wiring the dashboard's X to `deleteNote` | The dashboard calls `closeNote` for "Close" and `deleteNote` only from the arming/confirm control; `notes:delete` additionally requires `confirmed === true` in the main process, so a buggy renderer still cannot delete without confirming |
| **Deleting the wrong note / more than one** | a bulk path or an unvalidated id | One id per request, validated by `isSafeNoteId`, checked against `noteMeta(id)` before deletion, and `deleteNote` removes exactly that file — the existing Phase 3 behaviour, reused verbatim |
| **Duplicate note windows** | re-opening a note that is already open | `openWindowFor()` already early-returns when `windows.has(note.id)`; the dashboard also disables **Open** while `note.open` is true and shows the "on desktop" seal instead |
| **Duplicate dashboard windows** | clicking the entry point twice | `openDashboard()` returns the existing window and calls `focus()`; the window is held in a module-level singleton |
| **Phase 3 harness breaks** | renaming or removing `dev:*` | `dev:*` and `DevPanel.tsx` are left untouched, and `verify-phase3.mjs` continues to pass unchanged (D1) |
| **Phase 4/5 harnesses break** | adding a field to `NoteMeta`, which the harnesses compare | The chosen design **wraps** `NoteMeta` in `LibraryNote` rather than extending it, so `dev:list-notes` output is byte-identical (D2) |
| **Note JSON schema changes** | adding a new persisted field | Nothing new is persisted. `NOTE_SCHEMA_VERSION` stays **1**; search and preview are derived values computed at read time |
| **Autosave bypassed** | the dashboard writing files itself | The dashboard has no storage code. Rename (if added later) must go through `renameNote`. All writes continue through the Phase 3 debounced, serialised, atomic queue |
| **Search mutates notes** | reusing `update()` for anything search-related | `listLibraryNotes()` is strictly read-only: it calls `repo.all()` and computes derived values. It must never call `update()`/`touch()`, so `updatedAt` cannot move |
| **Path escape / traversal** | a dashboard action naming a path | No IPC payload carries a path. Every id is validated by `isSafeNoteId`; `notePath()` additionally re-checks that the resolved path stays inside the notes folder |
| **A corrupt note breaks the dashboard** | one unreadable file throwing during list | `repo.init()` already isolates per-file failures into `loadErrors` and loads the rest; `listLibraryNotes()` only reads the registry, so a corrupt file is simply absent (and still reportable through the existing `dev:get-reports`) |
| **The window renders before it is ready** | showing an empty white frame | Follow the existing pattern: `show: false` + `once('ready-to-show', …)`, with `backgroundColor` set to the parchment tone |
| **The notes' layout lesson (Phase 5)** | a taller/shorter toolbar changing which scroller yields | The notes' layout is untouched; the dashboard is a different window at different dimensions, so the Phase 4/5 geometry results are unaffected |

---

## 8. Suggested implementation sequence

Deliberately ordered so that each step is independently verifiable, and so that **no step
can break Phases 1–5**.

1. **Shared vocabulary (pure, no Electron).** `src/shared/library.ts` (`LibraryNote`,
   `noteExcerpt`, `searchNotes`) + `src/shared/library.test.mjs`. Run `npm test`,
   `npm run typecheck`. *Nothing else changes yet.*
2. **Main-process query.** `listLibraryNotes(query)` + the `onNotesChanged` subscription in
   `noteManager.ts`. Still no UI.
3. **IPC.** `registerLibraryIpc()` in `index.ts`, the `notes:*` handlers, and the
   `notes:changed` broadcast. Verify with an existing harness run: `verify-phase3`,
   `verify-phase4`, `verify-phase5` must all stay green — they exercise the same manager and
   would catch any accidental change to `listNotes`, `openNote`, `closeNote` or `deleteNote`.
4. **Window factory.** `src/main/windows/dashboard.ts` (`openDashboard()` singleton, normal
   framed window, `?dashboard=1`), wired into `whenReady` and `activate`.
5. **Bridge.** `libraryApi` in the preload + `LibraryApi` in `global.d.ts`. Verify
   `npm test`, `npm run typecheck`, `npm run build`.
6. **Renderer skeleton.** The `?dashboard=1` branch in `App.tsx`, a minimal list that only
   lists and opens notes. Confirm the desktop layer is untouched (notes still attach, are
   still covered, are still interactive).
7. **Full dashboard UI.** Cards, excerpt, search, empty state, create/close/delete with
   confirmation, parchment styling (`dashboard.css`), fonts, ornamental rules, accessible
   labels, keyboard focus.
8. **Live refresh.** Replace any temporary refetch with the `notes:changed` subscription;
   refetch on focus as a backstop.
9. **Harness.** A new `scripts/verify-phase6.mjs` in the established CDP style (real clicks,
   assertions against the JSON on disk), plus a re-run of the Phase 3, 4 and 5 harnesses and
   `npm test`, `npm run typecheck`, `npm run build`.
10. **Documentation.** `README.md` and a Phase 6 report.

Steps 1–5 are invisible to the user; step 6 is the first visible change, and it is where a
visual check against the desktop layer should happen before the styling work begins.

---

## 9. Files that would need modification

### Added

| File | Purpose |
| --- | --- |
| `src/shared/library.ts` | `LibraryNote`, `noteExcerpt()`, `searchNotes()` — import-free, unit-testable |
| `src/shared/library.test.mjs` | Unit tests for the above |
| `src/main/windows/dashboard.ts` | The dashboard window singleton |
| `src/renderer/src/components/Dashboard.tsx` | The library view |
| `src/renderer/src/components/NoteCard.tsx` | One preview card |
| `src/renderer/src/components/SearchField.tsx` | The search input |
| `src/renderer/src/components/EmptyState.tsx` | The empty state |
| `src/renderer/src/styles/dashboard.css` | Parchment library styling |
| `scripts/verify-phase6.mjs` | The Phase 6 Windows harness (written at step 9) |

### Modified

| File | Change | Risk |
| --- | --- | --- |
| `src/main/index.ts` | `registerLibraryIpc()`; call `openDashboard()` in `whenReady` and `activate` | Low — additive; `dev:*` untouched |
| `src/main/windows/noteManager.ts` | `listLibraryNotes(query)`; subscribe to `onNotesChanged` | Low — a new read-only function beside the existing ones |
| `src/preload/index.ts` | Add the `libraryApi` surface and expose it | Low |
| `src/renderer/src/types/global.d.ts` | Add `LibraryApi` and the `Window` entry | Low |
| `src/renderer/src/App.tsx` | Add the `?dashboard=1` branch | Low — the `?panel=1` branch is preserved |
| `src/renderer/src/main.tsx` | One `import './styles/dashboard.css'` | Very low |
| `README.md` | Phase 6 documentation | None |

### Explicitly **not** modified

- `src/main/windows/desktopIntegration.ts` — all Win32 / desktop-layer code.
- `src/main/storage/**` — store, repository and write queue.
- `src/shared/noteFile.ts`, `notes.ts`, `richText.ts`, `illuminatedInitials.ts`, `resize.ts`
  — no schema, type or vocabulary change.
- `src/renderer/src/components/NoteWindow.tsx`, `DevPanel.tsx`, `DevPanel` styling.
- `scripts/verify-phase3.mjs`, `verify-phase4.mjs`, `verify-phase5.mjs`.
- `src/renderer/index.html` — no CSP change is needed.
- `package.json` — **no dependency added or removed.**

---

## 10. Uncertainties and decisions requiring approval

| # | Decision | Options | Recommendation |
| --- | --- | --- | --- |
| **D1** | `dev:*` channels | **(a)** keep them untouched and add `notes:*`; **(b)** rename `dev:*` → `notes:*` and update `DevPanel.tsx` **and** `scripts/verify-phase3.mjs` | **(a)** — zero risk to a passing Phase 3 harness. Cost: two thin wrappers over one manager |
| **D2** | Where the preview lives | **(a)** wrap in `LibraryNote { meta, excerpt }`; **(b)** add `excerpt` to `NoteMeta` | **(a)** — `dev:list-notes` output stays byte-identical, so no harness assertion can shift |
| **D3** | The development panel's fate | **(a)** keep both for now (dashboard at startup, panel still reachable); **(b)** replace the panel at startup and delete it in this phase | **(a)** — the brief says not to begin later phases, and the panel is still the only surface for `loadErrors` / `saveErrors` |
| **D4** | Window chrome | **(a)** normal framed window with the native title bar; **(b)** frameless with a custom parchment title bar | **(a)** — the brief says "a normal application window"; a frameless window would also need custom drag handling and risks looking like a note |
| **D5** | Reopening the dashboard after it is closed | **(a)** accept that a relaunch is needed (no tray in this phase); **(b)** quit the app when the dashboard closes **and** no note is open; **(c)** minimize-to-nothing is not an option | **(a)**, with **a change of behaviour at the user's discretion**: **(b)** would alter Phase 2's "stay resident" rule, so it should not be done without explicit approval |
| **D6** | Live excerpt updates while typing | **(a)** refresh on `notes:changed` + on focus (excerpt updates when the note is closed/renamed); **(b)** call `notifyChanged()` from `setNoteContent`, which would echo note state mid-typing | **(a)** — **(b)** risks the Phase 4 caret problem the code explicitly avoids |
| **D7** | Dashboard actions in scope for Phase 6 | **(a)** list, create, open, close, search, preview, delete, empty state only; **(b)** also rename, startup toggle, whole-note ink and illuminated-initial settings | **(a)** — exactly the eight functions the brief lists; **(b)** is scope creep and would duplicate note-window controls |
| **D8** | Search semantics | **(a)** case-insensitive substring over title **and** full text; **(b)** also match geometry/date/state | **(a)** — the brief says "searching note contents" |
| **D9** | Search location | **(a)** main process over the in-memory registry; **(b)** renderer, given full documents | **(a)** — no duplicated registry, no index, no disk access |
| **D10** | Deleting from the dashboard | **(a)** in-card two-step arming (as the panel does) **and** the existing `confirmed: true` guard; **(b)** a native `dialog.showMessageBox` confirmation | **(b)** for its clarity (the main process already imports `dialog` for the delete-failure message), with **(a)** as the fallback if a modal proves awkward to drive in the harness |
| **D11** | Sort order | **(a)** `updatedAt` descending; **(b)** title; **(c)** a user-selectable sort | **(a)** for Phase 6; **(c)** is a later phase |
| **D12** | Does the dashboard window count as "a window" for `activate`? | `app.on('activate')` currently reopens the dev panel only when `BrowserWindow.getAllWindows().length === 0` | Call `openDashboard()` unconditionally on `activate` — it focuses the singleton, so it is a no-op when one already exists |

### Open questions

1. **Should the dashboard be the application's startup window?** Phase 2 deliberately made
   the app start with no desktop notes shown. Starting with a dashboard window does not
   violate that (the dashboard is not a note), but it does change what the user sees on
   launch. Recommendation: yes, start with the dashboard — it is the only way to reach a
   saved note until startup restoration exists in a later phase.
2. **Should a deleted note be reported to the dashboard when deletion fails?** The existing
   `dev:delete-note` reports the failure both as a return value and as a native error
   dialog. Recommendation: reuse both, and show the message on the card as well.
3. **Are there notes whose excerpt would be misleading?** A note containing only formatting,
   an empty paragraph, or a very long first line. Recommendation: fall back to an italic
   "empty parchment" line on the card rather than an empty box.

---

## Inspection complete

The existing architecture already provides everything the dashboard needs: a single
in-memory registry, a window manager whose `open`/`close`/`delete` semantics are exactly the
ones the brief requires, an idempotent `openNote`, a per-window query-parameter pattern for
building a second kind of window, a ready-made `onNotesChanged` notification hook, and
`textFromDoc()` for previews.

The proposal adds **one view, one window singleton and one thin IPC namespace**, and changes
no storage, no schema, no desktop-integration code and no existing IPC channel. Eleven
decisions (D1–D12) and three open questions are listed above for approval before any source
file is modified.

**No source file was modified during this inspection.** Awaiting approval before beginning
Phase 6B.
