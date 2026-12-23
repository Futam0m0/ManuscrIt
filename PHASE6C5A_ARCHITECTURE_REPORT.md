# Phase 6C5A — Paper Appearance Controls: Architecture Inspection

**Medieval Sticky Notes · Phase 6C5A (inspection only)**

This document inspects the **actual current implementation** and proposes the safest way to
add a Paper Appearance popover in Phase 6C5. **No application source, CSS, test, harness,
dependency, `package.json`, storage file or schema was changed.** The only file created by
this phase is this report.

Every claim below is marked either:

- **Verified** — read directly from the current code in this repository (file + function
  named), or
- **Recommendation** — a proposal for Phase 6C5, not yet implemented.

> **A warning about earlier reports.** The Phase 6C1 architecture report
> ([PHASE6C1_ARCHITECTURE_REPORT.md](file:///c:/Users/Thricey%20Leow/ManuscrIt/PHASE6C1_ARCHITECTURE_REPORT.md))
> states in §8.3 that the formatting toolbar must stay **in the header** (`.note__header .format-toolbar`).
> That is **no longer true and never describes the code as it now stands.** See §2.4 — the
> current harness *asserts the opposite*. This report uses the code, not that report.

---

## 1. Executive summary

**Verified facts that shape the design**

1. The formatting toolbar is **`FormatToolbar`**, rendered by **`NoteEditor`**, inside
   **`.note__body`** — **not** in `.note__header`. Every existing harness agrees with this.
2. **`.note__body` uses `overflow: clip`.** Anything rendered *inside* the toolbar/body that
   tries to escape the body box is cut off. A popover therefore **must not** be a DOM child of
   the toolbar or the body.
3. Paper appearance is currently read **only** from the persisted style:
   `paperFromStyle(state.note.style)` in **`NoteWindow.tsx`**. There is no local paper state
   today (the code comments say so explicitly).
4. `noteApi.setPaper()` → `note:set-paper` → **`setNotePaper()`** persists through the **single
   existing** debounced autosave queue and **deliberately does not push a state update back to
   the note window** — exactly like `setInk` and `setInitials`.
5. Because of that, `NoteWindow.tsx` already solves the identical "immediate feedback" problem
   for ink and illuminated initials with **local choice state** (`inkChoice`, `initialsChoice`).
6. `setPaper` **fully replaces** the stored appearance (missing material/edge/details are
   filled with defaults by `normalizePaper`). It is **not** a merge.

**Recommendation in one line**

> Mirror the proven ink/initials pattern: keep the **complete** appearance in a local
> `paperChoice` React state in `NoteWindow.tsx`, render the paper layer from
> `paperChoice ?? paperFromStyle(state.note.style)` so it repaints instantly, and call the
> **existing** `window.noteApi.setPaper(...)` on every selection/toggle. The existing autosave
> queue coalesces rapid changes. No second storage system, no second queue, no new IPC.

**Biggest constraints**

- The minimum note window is **180 × 140 px**, and the 12 px `.stage` padding leaves only about
  **156 × 116 px** of `.note`. A panel holding 4 materials + 4 edges + 5 toggles **cannot fit
  without scrolling**. The panel must be bounded by the note box and scroll internally.
- The popover must live **outside `.note__body`** (because of `overflow: clip`) and must not
  overlap the eight resize grips.
- The full-replacement semantics of `setPaper` mean the control must **always send the whole
  appearance**, never a single field.

---

## 2. Actual current toolbar and renderer architecture

### 2.1 Renderer entry and component tree — Verified

[App.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/App.tsx) chooses the window
by query string; a note window renders `NoteWindow`. The tree for a note is:

```
.stage                                   (Stage: 12px padding, display:flex)
└─ .note                                  position:relative; isolation:isolate; border:1px solid transparent
   ├─ .note__paper   (+ paperClasses)     position:absolute; inset:-1px; z-index:-1; pointer-events:none
   ├─ .note__header                       the ONLY drag surface (drag is bound here only)
   │  ├─ input.note__title
   │  └─ .note__header-actions  ( +  /  × )
   ├─ .note__body                          flex:1; min-height:0; overflow:clip
   │  └─ .note-editor  (NoteEditor)
   │     ├─ .format-toolbar  (FormatToolbar)   <-- the toolbar lives HERE, not in the header
   │     └─ .note-editor__scroll > .note-editor__content  (TipTap editable)
   ├─ .note__footer
   └─ .note__handle ×8                     position:absolute; z-index:3
```

Verified in
[NoteWindow.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L224-L328),
[NoteEditor.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/NoteEditor.tsx)
and
[editor.css](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/editor.css#L13-L19).

### 2.2 `FormatToolbar` — Verified

[FormatToolbar.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/FormatToolbar.tsx)

- Props: `editor: Editor`, `inkColour: string`, `initials: IlluminatedInitialsStyle`,
  `onInkChange`, `onInitialsChange`.
- Root is `<div className="format-toolbar" role="toolbar" aria-label="Formatting">`, made of
  `role="group"` groups separated by `.format-toolbar__divider`.
- Reusable `ToolButton` renders `<button type="button" aria-label aria-pressed title
  onMouseDown={keepSelection} onClick>`, where `keepSelection(event){event.preventDefault()}` —
  **on every button, never on a `<select>`** (preventing default there would stop the list
  opening).
- Groups today, in order: **Text style** (B/I/U/S) · divider · **List** (•/1.) · divider ·
  **Font** `<select>` · divider · **selection-Ink swatches** (clear + 8) · divider · **Note ink**
  `<select>` · divider · **Illuminated initial** group (preview + mode `<select>` + three
  appearance `<select>`s, hidden when mode is `off`).
- Uses `useEditorState({editor, selector: readFormatting, equalityFn: sameFormatting})` so
  typing does not re-render the note (only the toolbar subscribes to selection state).

**Verified:** there is **no popover, dropdown, portal or outside-click pattern anywhere** in the
renderer. `createPortal`, `getBoundingClientRect`, `useLayoutEffect` are not used in
`src/renderer`; the only "dropdown" is a native `<select>`. The Paper control will be the first
popover of its kind.

### 2.3 `NoteEditor` — Verified

[NoteEditor.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/NoteEditor.tsx)
props: `doc`, `inkColour`, `initials`, `onChange`, `onInkChange`, `onInitialsChange`. It renders
`<div className="note-editor" style={{ color: inkColour }}>` containing `FormatToolbar` then
`EditorContent`. There is **no paper prop** threaded today; a paper control needs new props
passed down `NoteWindow → NoteEditor → FormatToolbar`.

### 2.4 Layout, clipping and stacking constraints — Verified

From [note.css](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css) and
[editor.css](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/editor.css):

- `.note` — `position: relative`, `isolation: isolate`, `border: 1px solid transparent`
  (a deliberate 1 px spacer so paint can move to the paper layer without nudging text).
- `.note__body` — [`overflow: clip`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L321-L331).
  **This is the decisive constraint:** a popover child of the toolbar/body would be clipped.
- `.note__paper` — `z-index: -1`, `pointer-events: none`. `.note::after` (worn-edge overlay) —
  no `z-index` (auto). `.note__handle` — `z-index: 3`; side handles sit at `left/right: -2px`
  with `width: 8px`; corner handles are `16px` at `-3px`. Eight grips span the note edges.
- `.format-toolbar` — `flex: 0 1 auto; max-height: max(80px, calc(100% - 32px)); overflow-y: auto;
  flex-wrap: wrap`. The bar is designed to **wrap and scroll rather than overflow**.
- Minimum sizes — `NOTE_LIMITS = { minWidth: 180, minHeight: 140, … }` in
  [notes.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/notes.ts#L107-L113).

**Verified correction to the 6C1 report:** `verify-phase5.mjs` asserts
`controls?.inHeader === false` —
[verify-phase5.mjs L678](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/verify-phase5.mjs#L675-L678) —
i.e. it requires the toolbar **not** to be in the header. `verify-phase6c4.mjs` asserts the
toolbar is in the body —
[L780](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/verify-phase6c4.mjs#L780). The 6C1
report's "keep the toolbar in the header" rule is obsolete.

---

## 3. Existing paper appearance state and persistence flow

### 3.1 The shared vocabulary — Verified (read-only; must not change)

[paper.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/paper.ts) exports the frozen
closed vocabularies and the pure helpers:

- `PAPER_MATERIALS` — `aged-parchment`, `vellum`, `weathered-parchment`, `handmade-paper`
  (labels `Aged Parchment`, `Vellum`, `Weathered Parchment`, `Handmade Paper`).
- `PAPER_EDGES` — `straight`, `deckled`, `torn`, `curled` (labels `Straight`, `Deckled`,
  `Torn`, `Curled`).
- `PAPER_DETAILS` / `PAPER_DETAIL_IDS` — `texture`, `fibres`, `ageing`, `depth`, `curl`
  (labels `Surface Texture`, `Visible Fibres`, `Ageing and Stains`, `Natural Shadows and
  Depth`, `Curled Corners`).
- `DEFAULT_PAPER` = aged parchment / straight / all details off (= today's look).
- `normalizePaper(value)` → a fresh `{material, edge, details}` with every unknown value falling
  back to the default; details missing from the input become `false`.
- `paperFromStyle(style)` → reads `style.paperMaterial` / `paperEdge` / `paperDetails`.
- `withPaper(style, appearance)` → `{...style, paperMaterial, paperEdge, paperDetails}`, i.e.
  **replaces** the three paper fields and carries every other style field over untouched.
- `paperClasses(appearance)` → `paper-material--<m> paper-edge--<e> [paper-detail--<d> …]`.

**Verified semantics that matter:** `withPaper` uses `normalizePaper(appearance)`, so a payload
containing **only** a material resets the edge to `straight` and every detail to off. Confirmed
by [paper.test.mjs L382-L389](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/paper.test.mjs#L382-L389)
and by the full-replacement sequences in
[autosave.test.mjs L806-L845](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/autosave.test.mjs#L806-L845).
**⇒ the Phase 6C5 control must always send the whole appearance.**

Also verified: `curled` (edge) never switches the `curl` (detail) on — the two are independent
([paper.test.mjs L215-L232](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/paper.test.mjs#L215-L232)).

### 3.2 How the renderer draws the appearance — Verified

[NoteWindow.tsx L215-L231](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L215-L231):

```tsx
const paper = state ? paperFromStyle(state.note.style) : DEFAULT_PAPER
const paperStainStyle = stainVars(state?.note.id ?? '') as CSSProperties
...
<div className={`note__paper ${paperClasses(paper)}`} style={paperStainStyle} aria-hidden="true" />
```

- `paper` is derived purely from the stored style; the comment at L215-L219 says there is **no**
  local paper choice.
- [`stainVars`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/paperSurface.ts#L89-L96)
  derives deterministic per-note `--stain-*-x/y` anchors from the note id (FNV-1a → mulberry32).
  They are never persisted and depend only on the id, so they are unaffected by any appearance
  change. Painted layers: `--paper-material`, `--paper-texture`, `--paper-fibres`,
  `--paper-ageing`, `--edge-mask` (see
  [note.css L92-L238](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L92-L238)).

**Consequence (verified):** `paperClasses(paper)` and `stainVars(id)` are pure functions of a
plain object **plus the note id**. If the renderer recomputes `paper` from React state, the paper
layer repaints on the very next render — no IPC round-trip is required for a visual update.

### 3.3 State delivery to the window — Verified

[NoteWindow.tsx L57-L71](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L57-L71)
calls `window.noteApi.getState()` once and subscribes to `window.noteApi.onState(...)`.
`note:state` is pushed by the main process (`pushState`) on **open, rename, and
setDisplayOnStartup** and on native move/resize sync —
[noteManager.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L172-L177).
It is **not** pushed for `setInk`/`setInitials`/`setPaper`.

### 3.4 The IPC and persistence route — Verified

| Layer | File / symbol | Behaviour |
| --- | --- | --- |
| Preload | [`noteApi.setPaper`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/preload/index.ts#L76-L82) | `ipcRenderer.invoke('note:set-paper', { paper })` → `Promise<SetPaperResult>` |
| Types | [`NoteApi.setPaper`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/types/global.d.ts#L30-L31) | `(paper: PaperAppearance) => Promise<SetPaperResult>` |
| Main handler | [`note:set-paper`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L179-L189) | Resolves the note from the sender, rejects a malformed payload, calls `setNotePaper` |
| Manager | [`setNotePaper`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L436-L447) | Validates the id → `repo.update(noteId, { style: withPaper(current.style, appearance) })` → `notifyChanged()` → returns `{ok, paper: paperFromStyle(next.style)}`. **Never pushes state.** |
| Repo | [`update`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteRepository.ts#L152-L159) | In-memory apply + `queue.schedule(id)` (debounced write) |
| Queue | [`createWriteQueue`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/writeQueue.ts) | Debounce (default **400 ms**) + per-key serialisation; the last snapshot wins |
| Result type | [`SetPaperResult`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/notes.ts#L77-L90) | `{ ok, paper?, error? }` — only the normalised appearance comes back |

`notifyChanged()` fans out to `onNotesChanged` listeners, and the only subscriber broadcasts
`notes:changed` to **non-note** windows (the dashboard/dev panel) —
[index.ts L207-L213, L475](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L199-L213).
So the note window itself never hears about its own `setPaper`.

### 3.5 The existing local-choice precedent — Verified

`NoteWindow.tsx` already keeps [`inkChoice`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L38-L47)
and `initialsChoice` because "the main process stores it but does not echo a note state back on
every edit" (L38-L41). They are applied as
`inkChoice ?? inkFromStyle(state.note.style)` and
`initialsChoice ?? initialsFromStyle(state.note.style)` (L286-L287), and the setters both update
the local state **and** fire the IPC (L194-L206). Paper has no equivalent yet.

---

## 4. Immediate-preview implementation recommendation

### 4.1 The problem restated — Verified

Phase 6C4 paints the paper from `paperFromStyle(state.note.style)`. Phase 6C3's `setPaper`
persists the change **without pushing a state update**, so after a live `setPaper` the open note
looks unchanged until it is reopened. Phase 6C5 must therefore supply the "down" direction
itself.

### 4.2 Comparison of the five candidate approaches

| # | Approach | Assessment |
| --- | --- | --- |
| A | **Local renderer state** for the previewed appearance (`paperChoice`), rendered as `paperChoice ?? paperFromStyle(stored)` | **Recommended.** Reuses a proven pattern (ink/initials), needs no new IPC, repaints synchronously, keeps `setPaper` as the only writer. |
| B | Update CSS variables/classes **directly** from React state | Effectively what A does — `paperClasses()` is already applied from a React-derived value. Hand-rolled imperative DOM/CSS-var mutation is unnecessary and would fight React. **Not needed.** |
| C | **Persist each selection immediately** via `noteApi.setPaper` | **Recommended together with A.** Persistence is already debounced+serialised by the existing queue, so immediate calls are cheap and safe. This is what makes requirement 6 true (each change is saved). |
| D | **Debounced persistence while previewing** | The write queue already debounces at 400 ms; adding a *second* debounce in the renderer would (a) duplicate the mechanism the prompt forbids and (b) risk dropping the last change if the window closes inside the debounce window. **Not recommended.** |
| E | **Save only when the popover closes** | Holds unsaved state in the renderer; a close/crash with the panel open loses the appearance; weakens requirement 6; needs its own lifecycle. **Not recommended.** |

### 4.3 Recommendation — A + C (local preview state + immediate persist)

**Recommendation:** add a single local state to `NoteWindow.tsx`, holding the **complete**
appearance, and drive both the paint and the persist from it:

```tsx
// NoteWindow.tsx — proposed
const [paperChoice, setPaperChoice] = useState<PaperAppearance | null>(null)
const [paperOpen, setPaperOpen] = useState(false)

const storedPaper = state ? paperFromStyle(state.note.style) : DEFAULT_PAPER
const paper = paperChoice ?? storedPaper            // instant preview
const paperStainStyle = stainVars(state?.note.id ?? '') as CSSProperties

const handlePaperChange = useCallback((next: PaperAppearance) => {
  setPaperChoice(next)                 // repaint now (React re-render)
  void window.noteApi.setPaper(next)   // persist through the existing IPC + queue
}, [])
```

Rendered layer (unchanged shape, new source):

```tsx
<div className={`note__paper ${paperClasses(paper)}`} style={paperStainStyle} aria-hidden="true" />
```

**Why this is the safest choice**

1. **It is the existing house pattern.** `inkChoice`/`initialsChoice` solve the identical
   "stored but not echoed" problem in the same file, so no new architecture is introduced.
2. **`setPaper` stays the single authoritative writer.** No second storage system, no second
   queue, no second persistence path, no schema change.
3. **Preview is instantaneous and offline.** `paperClasses`/`stainVars` are pure, so the layer
   repaints on the next render without waiting for IPC. Requirement 4, 5 and 9 are satisfied
   even if the main process is momentarily busy.
4. **`paperChoice` always holds the complete appearance**, which is mandatory because
   `setPaper` fully replaces the appearance (§3.1). The alternative of "send only what changed"
   would silently reset the edge/details.
5. **Rapid successive changes are already safe.** Each call sends the full appearance; the
   write queue serialises per note and the final snapshot wins (§3.4). No ordering bug is
   possible because every payload is self-contained.
6. **Reopening restores correctly** (requirement 7): the change was persisted immediately, and
   on reopen `paperChoice` is `null` so the stored style is read (§3.2).

**Two small rules to make it airtight**

- **Ignore the resolved `SetPaperResult`.** The value sent is already normalised by
  construction (built from the frozen vocabularies), so adopting the reply would only introduce
  an out-of-order-reconcile hazard. Use `void window.noteApi.setPaper(next)` so a rejection can
  never surface as an unhandled promise. (If the team prefers, the resolved `paper` may be
  adopted when it equals what was sent; this is optional, not required.)
- **Never clear `paperChoice` while the window is open.** Like `inkChoice`/`initialsChoice`, it
  simply outlives later state pushes; a rename/startup-toggle push that carries the stored style
  still renders `paperChoice` because it agrees with what was persisted.

**Explicitly out of scope:** no new IPC channel, no preload change, no `paper.ts` change, no
storage/schema change, no `alwaysOnTop`, no extra window.

---

## 5. Proposed popover component structure

**Recommendation:** one small presentational component plus thin prop threading.

### 5.1 New component `PaperAppearancePopover`

`src/renderer/src/components/PaperAppearancePopover.tsx` (new)

```
interface PaperAppearancePopoverProps {
  paper: PaperAppearance                 // the current (possibly previewed) appearance
  onChange: (next: PaperAppearance) => void
}
```

- Purely presentational. It holds **no** state and does **no** persistence; the owner
  (`NoteWindow`) owns `paperChoice`/`paperOpen` and the IPC call.
- Renders:
  - a **Material** `<select>` (options from `PAPER_MATERIALS`),
  - an **Edge** `<select>` (options from `PAPER_EDGES`),
  - a **Details** group of five toggle buttons (from `PAPER_DETAILS`), each
    `aria-pressed={paper.details[id]}`,
  - built with the existing idiom: `role="group"` + `aria-label`, `aria-label`/`title` on every
    control, and the frozen vocabularies for labels.
- `onChange` **always** builds a complete appearance, e.g.
  `onChange({ ...paper, material: id })` /
  `onChange({ ...paper, details: { ...paper.details, [id]: !paper.details[id] } })`.
- Container `role="dialog"` + `aria-label="Paper appearance"`; a class such as
  `.paper-popover`.

### 5.2 Toolbar button

`src/renderer/src/editor/FormatToolbar.tsx` (edit) — add a **new group at the end** of the bar,
after the illuminated-initial group, using the existing `ToolButton`:

- `aria-label="Paper appearance"`, `aria-pressed={paperOpen}`, `title="Paper appearance"`.
- Reuses `format-toolbar__button` styling; **`onMouseDown={keepSelection}`** like the others so
  pressing it does not disturb the editor selection.
- New props threaded through: `paper`, `paperOpen`, `onTogglePaper`.

### 5.3 Where the panel is rendered — and why it must not be inside the toolbar

**Recommendation:** render `<PaperAppearancePopover>` as a **direct child of `.note`** in
`NoteWindow.tsx`, i.e. a sibling of `.note__header` / `.note__body` / `.note__footer`.

Reason (Verified): `.note__body` has `overflow: clip`. A popover rendered inside the toolbar (a
descendant of `.note__body`) would be clipped at the body's box. `.note` itself has **no**
`overflow`, so a child of `.note` positioned `absolute` is free to overlay the body while
remaining inside the note window. This is the minimum change that keeps the panel visible.

The toggle button lives in the toolbar (in the body) while the panel lives in `.note`; the two
communicate only through `paperOpen` state in `NoteWindow`.

**Verified compatibility note:** the button is a **new** control with a new `aria-label`. Existing
harnesses enumerate buttons/swatches by their own `aria-label`s and assert group presence, so
adding one group does not disturb them (§9).

---

## 6. Proposed interaction and positioning behaviour

### 6.1 Button placement

**Recommendation:** the last group of the toolbar, after the illuminated-initial group —
consistent with "appearance" controls living at the end, and it wraps last in a narrow note.

### 6.2 Icon and accessible label

**Recommendation:** keep the existing text-glyph idiom (B/I/U/S/•/1.). Use a short, monochrome
glyph, e.g. `❧` (U+2767), with:

- `aria-label="Paper appearance"`, `aria-pressed={paperOpen}`, `title="Paper appearance"`.

*Decision point (see §10): the exact glyph.* Any single printable glyph renders identically
across the note windows (all notes share one bundled font set); no image asset is needed.

### 6.3 Above or below? Clipping and screen edges

**Recommendation (in-window panel):**

- Position the panel **absolutely inside `.note`**, anchored **under the header** and inset from
  the side/bottom edges so it never covers the resize grips:
  `position:absolute; left:8px; right:8px; top:<under header>; bottom:8px;` with
  `max-height: …; overflow-y:auto; z-index:4;`.
- Prefer opening **downward** (there is body + footer space below); the panel naturally becomes
  an overlay of the body area when the note is short. Internal scrolling keeps it usable at the
  minimum size (§6.7).
- **Screen-edge behaviour is automatic and needs no special handling.** The panel lives inside
  the note window; a real OS window cannot paint outside itself, so the panel can never spill
  onto the desktop or leave the note's bounds — which also satisfies the durable D5 rule that
  all paper effects stay inside `.note`. There is no need for a second, OS-level popup window.

*Why not a floating panel anchored to the button:* that would require measuring the button's
position and flipping/Clamping (more code, more edge cases) for a window as small as 156 px
wide. The inset overlay is simpler and deterministic. (Listed as a decision point in §10.)

### 6.4 Closing

**Recommendation:** three ways to close, all owned by `NoteWindow`:

1. **The toolbar button toggles** (`onTogglePaper`).
2. **Outside pointer-down** — while open, a `pointerdown` listener on `window` closes the panel
   unless the event target is inside the panel **or** is the toggle button. (Ignore the toggle
   button in this handler so the button's own `onClick` performs the toggle exactly once.)
3. **Escape** — a `keydown` listener while open closes the panel.

**Verified safety notes:** the title `<input>` already handles Escape **for title editing**
([NoteWindow.tsx L249-L256](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L249-L256));
the popover's Escape handler must **not** `preventDefault` typing and should only act while
`paperOpen` is true. Closing the panel must **never** call `noteApi.close()` — that is bound
solely to the header `×` (L150-L152, L269-L278).

### 6.5 Avoiding interference with selection, typing, dragging, resizing

**Recommendation:**

- **Dragging:** no risk — the drag handlers are bound to `.note__header` only
  (L232-L239); the panel is not inside the header. The panel must not add any drag handler.
- **Resizing:** insets of ≥ 8 px keep the panel clear of the side grips (`left/right:-2px`,
  `width:8px`) and the bottom corner grips (`-3px`, `16px`). With the insets, the `z-index:4`
  panel and the `z-index:3` grips never overlap, so grips stay grabbable while the panel is open.
- **Selection/typing:** the toggle button and the five detail toggles use
  `onMouseDown={keepSelection}` (preventDefault) so pressing them does not move the editor
  caret; the two `<select>`s deliberately **do not** (§2.2), because preventing default would
  stop the list opening.
- **Focus:** the panel is a light inline overlay, not a modal; the editor keeps its document and
  selection state throughout. Clicking inside the panel may blur the editor, which is normal and
  does not close the note or lose the document (the document is owned by TipTap and persisted as
  typed).
- **Pointer events:** the panel is interactive, so — unlike `.note__paper` and `.note::after`,
  which are `pointer-events:none` — it must **not** set `pointer-events:none`.

### 6.6 Grouping for clarity

**Recommendation:** three labelled groups inside the panel, in this order:

1. **Material** — the 4-way `<select>`.
2. **Edge** — the 4-way `<select>`.
3. **Details** — the 5 independent toggles (Texture, Fibres, Ageing, Depth, Curled Corners).

Each is a `role="group"` with an `aria-label`; the details group spells out that the curled
**edge** and the curled-**corner** detail are separate settings (they are: §3.1).

### 6.7 Compactness, minimum dimensions and aesthetic

**Verified constraint:** at the minimum window (180 × 140 px) `.note` is about **156 × 116 px**
after the 12 px `.stage` padding, minus the header and footer. Nine controls cannot fit at once,
so:

**Recommendation:** the panel is **bounded by the note box** (`left/right/bottom` inset,
`top` under the header) with `overflow-y: auto`, so at the minimum size it becomes a scrollable
overlay covering the tiny body. This is the honest way to meet "usable at the supported minimum
dimensions": nothing is clipped, and every control remains reachable by scrolling — exactly the
rule the formatting bar already follows (`max-height: max(80px, calc(100% - 32px))`,
§2.4).

**Aesthetic:** reuse the existing parchment palette and idiom — borders `rgba(122,86,45,…)`,
surfaces `rgba(255,248,225,…)` / `rgba(255,250,232,…)`, `Georgia, 'Times New Roman', serif`,
small-caps labels (`format-toolbar__label`), 3 px radii. Put the styles in
`note.css` (the panel lives in `.note`, next to the paper layer it controls) under a
`.paper-popover*` block; the toolbar button reuses `format-toolbar__button`, so `editor.css`
needs no change.

**Not recommended:** a live thumbnail preview of the paper inside the panel, keyboard shortcuts,
presets, or any other feature beyond material/edge/details. The brief says "do not invent
unnecessary features", and a thumbnail would need a second rendering of the paper layer.

---

## 7. Proposed file changes for implementation (Phase 6C5B)

**New**

| File | Purpose |
| --- | --- |
| `src/renderer/src/components/PaperAppearancePopover.tsx` | The presentational panel (selects + toggles). |
| `scripts/verify-phase6c5.mjs` | CDP harness in the established style (§8.4). |
| `PHASE6C5_REPORT.md` | Phase 6C5 completion report. |

**Edited**

| File | Change |
| --- | --- |
| [NoteWindow.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx) | Add `paperChoice` + `paperOpen` state; compute `paper = paperChoice ?? storedPaper`; add `handlePaperChange`; render `<PaperAppearancePopover>` as a child of `.note`; add the outside-click and Escape handlers; thread `paper`/`paperOpen`/`onTogglePaper` into `NoteEditor`. |
| [NoteEditor.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/NoteEditor.tsx) | Thread the three new props through to `FormatToolbar`. |
| [FormatToolbar.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/FormatToolbar.tsx) | Add the Paper group/button and its props. |
| [note.css](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css) | Add the `.paper-popover*` block. |
| [editor.css](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/editor.css) | Only if the button needs a modifier; likely none. |

**Explicitly unchanged:** `src/shared/paper.ts`, `src/shared/notes.ts`, `src/shared/noteFile.ts`,
`src/preload/index.ts`, `src/main/index.ts`, `src/main/windows/noteManager.ts`,
`src/main/storage/*`, `package.json` (no new dependency), and the storage schema.

---

## 8. Proposed test cases and verification strategy

### 8.1 What each layer can honestly test

| Layer | Can test | Cannot test |
| --- | --- | --- |
| **Unit** (`npm test`, Node + type stripping) | The vocabulary and helpers (`paper.test.mjs`), the deterministic stains (`paperSurface.test.mjs`) — already present; any new **pure** helper added in 6C5 would go here. | React rendering; the popover DOM (no React test renderer is installed and none may be added). |
| **Renderer / jsdom** | Only what exists today: TipTap behaviour in `editor.test.mjs`. **There is no React component-render harness and none may be added (no new dependency).** | The popover's React tree. Keep the popover logic trivial so it needs none. |
| **Real Electron harness** (CDP, `npx electron .`) | The actual UI: the button, the panel, clicks, immediate repaint, persistence across reopen, independence across two notes, min-size behaviour. This is where the existing UI checks live. | Nothing relevant is out of reach. |

### 8.2 Proposed unit tests (if any new pure logic is factored out)

Only if 6C5 extracts a pure helper (e.g. a `toggleDetail(paper, id)` reducer), add cases to
`paper.test.mjs`-style coverage. **Recommendation:** keep the popover logic so small that no new
unit test is required; the existing `paper.test.mjs` already pins the vocabulary that the
control drives.

### 8.3 Proposed real-Electron harness test cases (`verify-phase6c5.mjs`)

Driven exactly like the existing harnesses: launch `npx electron .` with
`--remote-debugging-port`, connect over CDP, drive real clicks on the real note window, read the
real DOM/ComputedStyle.

1. **Button present** — the note body toolbar contains a control with
   `aria-label="Paper appearance"`; `.note__body .format-toolbar` still exists.
2. **Open** — clicking the button paints `.paper-popover` inside `.note` (and **not** inside
   `.note__body`); `aria-pressed` becomes true.
3. **Close by button** — clicking it again removes the panel; `aria-pressed` false.
4. **Close by outside click** — clicking the editor removes the panel.
5. **Close by Escape** — a synthetic Escape keydown removes the panel.
6. **Closing does not close the note** — the note window and `.note-editor__content` still exist.
7. **Material selection** — choose each of the four materials; assert the paper layer's class
   becomes `paper-material--<id>` and the computed material layer (`--paper-material`) changes.
8. **Edge selection** — choose each of the four edges; assert `paper-edge--<id>`; deckled/torn
   get a mask, straight/curled do not.
9. **Each of the five toggles** — toggle each independently; assert its
   `paper-detail--<id>` class appears and the matching custom property (`--paper-texture`,
   `--paper-fibres`, `--paper-ageing`, `--paper-depth` shadow, `--paper-detail--curl::after`) is
   present; assert the other four stay unchanged.
10. **Curl independence** — selecting the `curled` **edge** must not enable the `curl` **detail**
    (and vice versa).
11. **Combining settings** — material + edge + several details together all reach their classes.
12. **Immediate preview** — after a click, the paper layer's class/computed style changes
    **without** reopening the note (this is the Phase 6C4 gap).
13. **Persistence after close + reopen** — close the note window, reopen it, and assert the
    stored style re-renders the same appearance (the persisted JSON in `Notes/<id>.note.json`
    also carries the new fields).
14. **Independent settings across two notes** — set appearance on note A and note B; each window
    renders its own.
15. **Rapid successive changes** — click several materials in quick succession; flush; assert the
    final state is the last chosen one (write-queue coalescing).
16. **Popover ↔ editor/toolbar interaction** — with the panel open, the editor still accepts
    focus/typing, the heading still drags the window, all eight grips still resize, and the
    toolbar's own groups still work.
17. **Minimum dimensions** — resize to `NOTE_LIMITS.minWidth × minHeight`; assert the panel is
    present, scrollable, and that every control can be reached and that the panel's element
    bounds stay inside `.note` and inside the window (no clipping of the panel itself).
18. **Default / legacy compatibility** — a note with no paper fields still renders the Phase 5
    parchment; unknown stored values still fall back to the defaults on screen.

### 8.4 Regression against the existing harnesses (must be re-run and stay green)

`npm test` (13 files), `npm run typecheck`, `npm run build`, then
`verify-phase3.mjs`, `verify-phase4.mjs`, `verify-phase5.mjs`, `verify-phase6b2.mjs`,
`verify-phase6b3.mjs`, `verify-phase6c3.mjs`, `verify-phase6c4.mjs` (and the jsdom
`dashboard-render-check.mjs`). Report each harness's **own** exit code separately from any
TRAE shell-wrapper/sandbox exit status. Targeted regressions to watch: phase 4's toolbar
snapshot, phase 5's `inHeader === false` and initial controls, phase 6C4's paper-layer
assertions and its `.note__body .format-toolbar` check, and phase 6C3's `reopenNote()`.

---

## 9. Compatibility and regression risks

| Risk | Why it matters (Verified) | Mitigation |
| --- | --- | --- |
| Popover clipped or invisible | `.note__body` is `overflow: clip` | Render the panel as a child of `.note`, never inside `.note__body` (§5.3) |
| Grips become ungrabbable | handles sit at `z-index:3` on the edges | Inset panel ≥ 8 px; panel `z-index:4`; no overlap |
| Partial payload resets the edge/details | `setPaper` **fully replaces** the appearance (`normalizePaper` fills defaults) | Always send the complete `{material, edge, details}` from `paperChoice` |
| Ink / initials / font disturbed | `withPaper` spreads the rest of the style, so no other field moves | Keep the change confined to the three paper fields — already guaranteed by `withPaper` |
| Toolbar DOM assertions break | phase 4 enumerates buttons/swatches; phase 5 asserts `inHeader === false`; 6C4 asserts `.note__body .format-toolbar` | Add a **new** group with a **new** `aria-label`; do not rename/move `.format-toolbar` or its existing groups |
| Toolbar grows too tall at min size | bar wraps/scrolls (`max-height: max(80px, …)`) | One compact button; the bar already scrolls |
| Minimum-size unusability | `.note` ≈ 156 × 116 px at the 180 × 140 min | Panel bounded by `.note` with internal scroll |
| Escape/outside-click stealing editor behaviour | the title input already uses Escape; the editor uses selection | Scope Escape to `paperOpen`; ignore the toggle button in the outside handler |
| Document / caret disturbed | TipTap reads its doc once; a state push never replaces content | Paper changes touch `style` only — never `content` |
| Desktop attachment / movement / resize / dashboard / schema | all out of scope here | No change to `desktopIntegration`, `noteManager` window logic, `noteStore`, or `schemaVersion` (stays 1) |
| Older notes with missing paper fields | must keep today's look | `paperFromStyle`/`normalizePaper` already default safely; `DEFAULT_PAPER` is the Phase 5 look |
| Unknown stored values when rendering | must fall back safely | `paperClasses` only ever emits closed-vocabulary class tokens (pinned by `paper.test.mjs`) |

**Verified non-risks:** `stainVars` depends only on the note id, so appearance changes never move
the stains; `.note`'s `isolation: isolate` keeps the `z-index:-1` paper layer from escaping behind
the stage; nothing in this plan touches `alwaysOnTop`, the Progman attachment, or the API surface.

---

## 10. Questions or decisions requiring user approval

1. **Panel shape.** Approve the **inset overlay inside `.note`** (simplest, always fits) — or do
   you want a button-anchored floating panel that measures and flips its position? *Recommendation:
   inset overlay.*
2. **Button glyph.** Approve `❧` (U+2767) with `aria-label="Paper appearance"`, or specify
   another glyph/wordmark. *Recommendation: `❧`.*
3. **Material/edge controls.** Approve two `<select>`s (matches the existing toolbar idiom and is
   the most compact) rather than swatch/button grids. *Recommendation: selects.*
4. **Persist timing.** Approve **persisting on every change** (approach A+C) rather than only on
   close. *Recommendation: persist on every change.*
5. **Result reconciliation.** Approve **ignoring** the resolved `SetPaperResult` (trust the
   locally-built, already-valid appearance) rather than adopting the reply. *Recommendation:
   ignore.*
6. **Panel scope.** Confirm the panel holds **only** material, edge and the five details — no
   thumbnail preview, presets or shortcuts. *Recommendation: exactly these.*
7. **Naming.** Approve `PaperAppearancePopover` / `.paper-popover` / `aria-label="Paper
   appearance"`. *Recommendation: use these.*
8. **Compatibility language.** Confirm we may record in the Phase 6C5 report that the 6C1 rule
   "keep the toolbar in the header" is obsolete (§2.4), since the current harness asserts the
   opposite.

---

## Final statement

- **Files inspected:** `src/renderer/src/App.tsx`,
  `src/renderer/src/components/NoteWindow.tsx`, `src/renderer/src/editor/NoteEditor.tsx`,
  `src/renderer/src/editor/FormatToolbar.tsx`, `src/renderer/src/editor/editor.test.mjs`,
  `src/renderer/src/paperSurface.ts`, `src/renderer/src/types/global.d.ts`,
  `src/renderer/src/styles/note.css`, `src/renderer/src/styles/editor.css`,
  `src/shared/paper.ts`, `src/shared/paper.test.mjs`, `src/shared/notes.ts`,
  `src/shared/noteFile.ts`, `src/preload/index.ts`, `src/main/index.ts`,
  `src/main/windows/noteManager.ts`, `src/main/storage/noteRepository.ts`,
  `src/main/storage/writeQueue.ts`, `src/main/storage/autosave.test.mjs`, `package.json`,
  `scripts/verify-phase6c4.mjs`, `scripts/verify-phase4.mjs`, `scripts/verify-phase5.mjs`
  (and the `scripts/` listing), `PHASE6C1_ARCHITECTURE_REPORT.md` (cross-reference only).
- **Files created:** `PHASE6C5A_ARCHITECTURE_REPORT.md` (this document) — **only**.
- **No application files were modified.** No source, CSS, test, harness, dependency,
  `package.json`, storage file or schema was changed.
- **Unresolved questions:** the eight decision points in §10. Phase 6C5 implementation has **not**
  begun, and Phase 6C5B has **not** been started.
