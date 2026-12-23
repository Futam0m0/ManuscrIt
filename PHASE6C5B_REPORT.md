# Phase 6C5B — Paper Appearance Popover

**Project:** Medieval Sticky Notes
**Phase:** 6C5B — the paper-appearance popover (controls, immediate preview, persistence)
**Status at time of writing:** implementation complete, three corrections applied (§11, §12, §13),
all verification re-run, **not committed**
**Predecessor:** Phase 6C5A (architecture inspection) — report written and approved
**Governing spec:** the Phase 6C5B prompt, plus three follow-up reviews — the first found the
persistence-failure fallback bug (§11), the second found that a late success left the visible
preview behind the appearance the main process had accepted (§12), and the third found that the
save bookkeeping described a successful `setPaper` as "written to disk" when it only means
*accepted by the main process* (§13). Where the prompt differs from
[PHASE6C5A_ARCHITECTURE_REPORT.md](file:///c:/Users/Thricey%20Leow/ManuscrIt/PHASE6C5A_ARCHITECTURE_REPORT.md),
the prompt wins, and §4 below records every place that happened.

---

## 1. Implementation summary

Phase 6C3 stored a note's paper appearance and Phase 6C4 rendered it, but the appearance could
only be changed by writing the JSON file. Phase 6C5B adds the missing control surface: a `❧`
toolbar button in each note that opens a panel offering

- **four materials** (aged parchment, vellum, weathered parchment, handmade paper),
- **four edges** (straight, deckled, torn, curled), and
- **five independent details** (texture, fibres, ageing, depth, curled corner),

with every change previewed **immediately** and saved through the **existing** paper IPC, which
hands it to the **existing** autosave infrastructure for the actual disk write.

The shape of the change:

1. **A new panel component**, `PaperAppearancePopover`, and its `.paper-popover` stylesheet.
2. **A toolbar button** appended as the *last* group of the existing formatting bar, so no
   existing control moved (asserted by the harness).
3. **A local appearance state in `NoteWindow`** (`paperChoice`), exactly mirroring the proven
   `inkChoice` / `initialsChoice` pattern: the main process stores the appearance but deliberately
   never echoes a state back, so a local copy is what makes a change visible without re-opening
   the note.
4. **A pure helper module** (`paperAppearance.ts`) that turns one choice into a **complete**
   appearance, because `withPaper()` normalises a payload and fills in defaults for anything it
   is not given.
5. **Save bookkeeping** (`paperSaved` in `NoteWindow`, with the rules in the same helper module)
   recording which appearance the main process has **accepted** — the last appearance it took into
   its in-memory state, which is as much as the renderer can honestly know — **and which saves are
   still in flight**, so a save the renderer can see fail puts the note back to the last accepted
   one rather than to the one the note opened with, and a save the main process accepts late brings
   the preview back into line with it. Added by the §11 correction, extended by the §12 correction,
   and reworded by the §13 correction: a reply means *accepted*, not *written*.

No second storage system, no second autosave queue, no new IPC channel, no duplicated vocabulary
and no schema change: everything goes through `window.noteApi.setPaper()`, which already existed.

---

## 2. Files added and modified

### Added

| File | Purpose |
| --- | --- |
| `src/renderer/src/components/PaperAppearancePopover.tsx` | The panel: material grid, edge grid, five detail switches, error line. Stateless. |
| `src/renderer/src/paperAppearance.ts` | Pure helpers `setMaterial`, `setEdge`, `setDetail`, `toggleDetail` — each returns a *complete* `normalizePaper()` result — plus the save bookkeeping (`paperSaveState`, `beginPaperSave`, `settlePaperSave`) added by the §11 correction and extended with the pending set by the §12 correction. |
| `src/renderer/src/paperAppearance.test.mjs` | 20 unit tests: 11 for the choice helpers, 9 for the save bookkeeping (§11, §12; renamed by §13). |
| `scripts/verify-phase6c5.mjs` | Phase 6C5B verification harness: 12 groups, 81 checks, drives the real built app over CDP. |
| `scripts/phase6c5-results.txt` | Transcript written by that harness (generated artifact, left untracked as the earlier phases left theirs). |
| `PHASE6C5B_REPORT.md` | This report. |

### Modified

| File | Change |
| --- | --- |
| `src/renderer/src/editor/FormatToolbar.tsx` | Two new props (`paperOpen`, `onTogglePaper`) and one new group appended last: the `❧` button. |
| `src/renderer/src/editor/NoteEditor.tsx` | Threads those two props through to `FormatToolbar`. No other change. |
| `src/renderer/src/components/NoteWindow.tsx` | `paperChoice` / `paperOpen` / `paperError` / `paperSaved`; the open-close effect; the seeding effect; `handlePaperChange`; the effective appearance; renders the panel as a child of `.note`. |
| `src/renderer/src/styles/note.css` | A new `.paper-popover*` block appended at the end (~171 lines). **No existing rule was touched**, so the paper rendering itself is unchanged. |
| `src/renderer/src/styles/editor.css` | 4 lines: `anchor-name: --paper-toolbar` on `.format-toolbar` (see §4). |
| `package.json` | Registers `src/renderer/src/paperAppearance.test.mjs` in the `npm test` file list. |

### Changed by the §11 and §12 corrections

Only three source files: `src/renderer/src/paperAppearance.ts` (the save bookkeeping added by §11,
the pending set added by §12), `src/renderer/src/components/NoteWindow.tsx` (the `paperRequest`
counter replaced by `paperSaved` and the failure branch rewritten by §11; the `settle` closure
extended to move the preview on a late success by §12), and
`src/renderer/src/paperAppearance.test.mjs` (7 new tests in §11, 2 more in §12). Nothing else in the
phase changed: the panel component, the toolbar, both stylesheets, the persistence payload, the IPC
and the schema are exactly as §3–§8 describe.

### Changed by the §12 correction only

`PaperSaveState` gained a `pending` field and `PaperSaveSettlement`'s `rollback` became a
`preview` + `error` pair, so `settlePaperSave` can now say *what the preview should show* after a
reply as well as what to roll back to. `NoteWindow`'s four-line `settle` closure consumes it. The
seven §11 tests still hold (the failure cases roll the same way); two tests were added and the
ordering tests were extended to assert the **final preview** as well as the final accepted
appearance. See §12.

### Changed by the §13 correction only

Terminology and documentation, not behaviour. `PaperSaveState.confirmed` became `accepted` and
`confirmedRequest` became `acceptedRequest` (the ordering algorithm is untouched), and every
comment, test name and report passage that described a successful `setPaper` as written to disk was
rewritten to say **accepted by the main process**. See §13.

### Regenerated by the §7 re-runs (generated artifacts, not source changes)

`scripts/phase3-results.txt`, `phase4-results.txt`, `phase5-results.txt`, `phase6b2-results.txt`,
`phase6b3-results.txt`, `phase6c3-results.txt`, `phase6c4-results.txt` and
`scripts/screenshots/phase5-*.png` were rewritten when the earlier harnesses were re-run for this
phase. They are the harnesses' own output, not hand-edited.

### Not modified (scope discipline)

`src/shared/paper.ts` (the vocabulary), `src/shared/notes.ts`, `src/shared/noteFile.ts`,
`src/main/**` (IPC handlers, autosave queue, note manager, desktop attachment), the preload
bridge, the dashboard, and `paperSurface.ts` / `stainVars()`.

---

## 3. Component and state architecture

```
NoteWindow (owns everything)
├─ .note__paper            paperClasses(paper)          ← repaints on every choice
├─ .note__body
│   └─ NoteEditor
│       └─ FormatToolbar
│           └─ …existing groups…
│           └─ [new] Paper appearance  ❧ button   ── onTogglePaper ──┐
└─ [new] PaperAppearancePopover  ── appearance / error / onChange ────┘
        (rendered only while paperOpen)
```

**`NoteWindow` owns the state; the panel decides nothing.** Four pieces of state:

| State | Role |
| --- | --- |
| `paperChoice: PaperAppearance \| null` | The appearance the user has just chosen — the preview. `null` means "show what is stored". |
| `paperOpen: boolean` | Whether the panel is showing. Also drives the toolbar button's `is-active` / `aria-expanded`. |
| `paperError: string \| null` | The problem the last save reported, if it failed. |
| `paperSaved` (ref, `PaperSaveState`) | What the main process has **accepted**: the last accepted appearance, the save ids that tell a stale reply from a current one, and which saves are still in flight — see below and §6. |

**The effective appearance** (the single line everything else follows from):

```tsx
const storedPaper = state ? paperFromStyle(state.note.style) : DEFAULT_PAPER
const paper = paperChoice ?? storedPaper
```

`paperFromStyle()` is the existing pure helper, so a note with no paper fields of its own reads
as `DEFAULT_PAPER` (the Phase 5 look it has always had) and an unknown stored value falls back
the same way. `paperClasses(paper)` and `stainVars(noteId)` are also used exactly as Phase 6C4
used them — the preview is produced by the *same* code path as a normal render, not by a second
one.

**What the main process has accepted** — `paperSaved`, added by the §11 correction, extended by §12
and renamed by §13:

```ts
interface PaperSaveState {
  accepted: PaperAppearance    // the appearance the main process last accepted over IPC
  latest: number               // the id of the newest save started
  acceptedRequest: number      // the id of the save that produced `accepted`
  pending: number[]            // the ids of the saves started but not yet answered
}
```

`accepted` is seeded from `paperFromStyle(state.note.style)` when the note state first arrives —
the appearance the note *opened* with is the first one the main process is known to be holding —
and moves forward only when a save is accepted. It has to exist as a separate value because the main
process never echoes a note state back: nothing else in the renderer knows what the note now says,
so a save that fails has no other honest place to fall back to. Note carefully what "accepted"
means: `noteApi.setPaper()` resolves once the main process has taken the appearance into its
in-memory state and scheduled the existing debounced write, **not** once it has reached the disk. A
disk write can still fail afterwards, and that failure is recorded inside the main process's own
write queue (see §6) — it is never returned through `setPaper()`, so the renderer could not roll
back for it even if it wanted to. What is tracked here is what the renderer can honestly know. The
ids then place every reply:

| Reply | Counts when | Because |
| --- | --- | --- |
| **success** | `request > acceptedRequest` — even while a newer save is in flight | that save really was accepted by the main process, and a later failure must fall back to it rather than past it. A success arriving *out of order*, after a newer one was accepted, is ignored so an older appearance can never displace a newer one. |
| **a counted success also moves the preview** | no *newer* save is still `pending` | the appearance the main process now holds is this one, so the preview should show it. If a newer save is still pending its preview is the one on screen and must be left alone — it settles on its own reply. |
| **failure** | `request === latest` | a stale failure — the user has already moved past it — must neither roll the preview back nor report itself. |

`pending` is what makes the second row expressible: `latest` keeps its old meaning (the highest id
ever issued, which never decreases), so it cannot answer "is a newer save still waiting?" once a
newer save has settled. A save is added to `pending` by `beginPaperSave()` and removed by the
reply that settles it. This is bookkeeping about replies, not a queue — the main process still owns
the write ordering.

**`FormatToolbar`** gained the last group in the bar:

```tsx
<div className="format-toolbar__group" role="group" aria-label="Paper appearance">
  <button
    type="button"
    className={`format-toolbar__button format-toolbar__button--paper${paperOpen ? ' is-active' : ''}`}
    aria-label="Paper appearance"
    aria-expanded={paperOpen}
    aria-haspopup="dialog"
    title="Paper appearance - material, edge and details"
    onPointerDown={(event) => event.stopPropagation()}
    onMouseDown={keepSelection}
    onClick={onTogglePaper}
  >
    &#10087;   {/* U+2767 */}
  </button>
</div>
```

- The glyph is U+2767 (`&#10087;`), asserted character-for-character by the harness.
- The class list reuses the bar's own `format-toolbar__button` rule, so it is the same 20×20
  button as Bold or Italic (the harness compares the two boxes).
- `keepSelection` is the bar's existing "don't lose the editor selection" helper, used by the
  other buttons. It sits on `onMouseDown`; the pointer-down is stopped so the panel's own outside
  handler never sees a press aimed at the button.

**`PaperAppearancePopover`** takes `{ appearance, error, onChange }` and holds **no state of its
own** — so it cannot drift from `NoteWindow`'s idea of the appearance. It is a
`role="dialog"` / `aria-label="Paper appearance"` region whose three sections are:

- **Material** — `role="radiogroup"` `aria-label="Paper material"` of four `role="radio"`
  buttons with `aria-checked`. Two-column grid; each option is a swatch plus its name.
- **Edge** — the same, labelled `Paper edge`.
- **Details** — `role="group"` `aria-label="Paper details"` of five `aria-pressed` buttons, each
  with a `✓` tick when on.

Every swatch is painted with the note's own classes — `paper-popover__swatch note__paper
paper-material--… paper-edge--…` — computed with `paperClasses()`, so a swatch in the panel and
the note itself can never drift apart. A material swatch is drawn with the *current* edge, and an
edge swatch with the *current* material, so the preview is honest. Names and ids come from
`PAPER_MATERIALS` / `PAPER_EDGES` / `PAPER_DETAILS` in `src/shared/paper.ts`; nothing is invented
and the shared vocabulary is untouched.

**One choice at a time, always complete.** The panel reports a whole appearance through
`onChange`, built by one of four pure helpers in `paperAppearance.ts`:

```ts
setMaterial(appearance, id)   // normalizePaper({ ...appearance, material: id })
setEdge(appearance, id)       // normalizePaper({ ...appearance, edge: id })
setDetail(appearance, id, on) // normalizePaper({ ...appearance, details: { ...appearance.details, [id]: on } })
toggleDetail(appearance, id)
```

This is the answer to `setPaper`'s full-replacement semantics: a payload that named only a
material would have `withPaper()` fill in `paperEdge: 'straight'` and switch all five details
off, so changing the material would silently clear the user's edge and details. Each helper
starts from the appearance on screen and copies every other axis through untouched — which is
also exactly what makes the five detail switches independent (there is no shared "reset" path
to get wrong).

`curled` (an edge) and `curl` (a detail) are offered as two separate settings throughout —
they are the two independent axes of the shared vocabulary and are never combined, in the UI or
in the helpers.

---

## 4. Popover positioning and interaction behaviour

### The problem the architecture report could not have seen

Phase 6C5A §6.3 recommended an inset overlay:

> `position:absolute; left:8px; right:8px; top:<under header>; bottom:8px; … z-index:4`

That is where this phase started, and the harness rejected it:

```
[FAIL] pressing the button a second time closes the panel
HARNESS ERROR: Error: a press on the paper-appearance button would not land on it
              (blocked by paper-popover__option)
```

An `inset: 8px` panel physically covers the formatting bar, and the paper button lives on that
bar. Measured on the default 320×240 note: the bar occupies y 57–137 of a 216px note and the
panel 21–219, with `elementFromPoint` at the button's centre returning `BUTTON.paper-popover__option`.

The prompt requires *"Clicking the toolbar button toggles the panel"* and the bar's own button
must therefore stay pressable **while the panel is open**. §6.3's geometry is not compatible with
that, so this phase uses a different geometry and records the deviation here.

### What is implemented

The panel opens **directly below the formatting bar** instead of covering it, using CSS anchor
positioning — no portal, no JavaScript measuring and no dependency:

```css
/* editor.css */
.format-toolbar { … anchor-name: --paper-toolbar; }

/* note.css */
.paper-popover {
  position: absolute;
  z-index: 4;
  top: anchor(--paper-toolbar bottom, 8px);   /* the bar's bottom edge */
  right: 8px;
  bottom: 8px;
  left: 8px;
  overflow-y: auto;
  overscroll-behavior: contain;
  …
}
```

Why this satisfies the layout requirements:

| Requirement | How |
| --- | --- |
| A child of `.note`, never of the toolbar or `.note__body` | Rendered by `NoteWindow` after `.note__body`. The bar's `overflow: clip` ancestor therefore never clips it. |
| Stay entirely within `.note` | `left`/`right`/`bottom` insets of 8px, and `top` derived from the bar — both inside the note's own box. |
| Not extend beyond the transparent window | Implied by the note's box, which is itself inside `.stage`'s 12px padding. |
| Not intercept interactions outside the panel | The panel is bounded; nothing is drawn elsewhere. |
| z-index without permanently covering the resize grips | `z-index: 4` against the grips' `3`; the 8px insets leave every grip band clear, and the panel exists only while open. |
| Internal scrolling | `top` + `bottom` give a definite height; the contents scroll inside it. |
| Usable at 180×140 | See the measurements below. |
| No portal or external positioning dependency | `anchor()` is plain CSS, supported by Electron 45's Chromium (checked at runtime: `CSS.supports('top', 'anchor(--x bottom)') === true`). |

`anchor()` is only valid in the **inset** properties, which is why the second edge is set with
`bottom: 8px` rather than a `max-height`. (A `max-height: calc(100% - anchor(…) - 8px)` was tried
first; the browser dropped it as invalid and the panel ran 364px past the bottom of a 140px
window — caught by the harness, not by inspection.)

`top` also tracks the bar, so the panel re-positions itself when the note is resized or when the
bar rewraps to a different number of rows. In an engine without anchor positioning the `8px`
fallback applies and the panel degrades to the Phase 6C5A overlay; the app ships against a pinned
Electron whose engine has anchors, verified at runtime by the harness's own host.

### Measured geometry (from `scripts/phase6c5-results.txt`)

| Note | `.note` box | bar bottom | panel box | notes |
| --- | --- | --- | --- | --- |
| 320×240 (default) | 296×216 | y 137 | y 137 → 219 (82px) | `elementFromPoint` at the button's centre → `BUTTON.format-toolbar__button` |
| 180×140 (minimum) | 156×116 | y 64.7 | y 64.7 → 119.3 (54.7px) | `scrollHeight 363` vs `clientHeight 53` → scrolls; all 8 grips report `topIsGrip: true` |

At 180×140 the formatting bar is itself only 7px tall — it is a designed scroll box
(`max-height: max(80px, calc(100% - 32px)); overflow-y: auto`) and the note is simply too small
for it. That is pre-existing behaviour, unaffected by this phase; the panel is bounded below
whatever the bar's current height is, and stays scrollable and inside the note.

### Closing behaviour

Three ways to close, all owned by `NoteWindow` in one effect that is registered **only while the
panel is open**:

```tsx
const close = () => setPaperOpen(false)
document.addEventListener('pointerdown', close)
document.addEventListener('keydown', onKeyDown)   // Escape
```

- **The button toggles.** The button's `onPointerDown` stops propagation, so the document handler
  never sees the press and the button's own `onClick` performs the toggle exactly once.
- **A press outside closes.** The panel stops its own `pointerdown` propagation, so a press that
  reaches the document is by definition outside the panel. Outside includes the rest of the
  toolbar: pressing Bold while the panel is open closes the panel *and* applies Bold.
- **Escape closes.** The handler does not `preventDefault`, so it cannot interfere with typing.
- **Closing never closes the note.** The effect only calls `setPaperOpen(false)`; `noteApi.close()`
  is not reachable from the panel. The harness asserts the note window survives both kinds of
  close.
- **A press inside never closes.** Asserted directly: pressing "Vellum" leaves the panel open and
  selects Vellum.

Editor interaction is untouched: the panel is `cursor: default` with ordinary `<button>`s, the
note drags only from `.note__header`, and the resize grips are clear of the panel.

### Deviations from the Phase 6C5A report, recorded

| Report | Implemented | Why |
| --- | --- | --- |
| §6.3 inset overlay `inset: 8px` | anchored below the bar | The overlay covers the panel's own toggle button, which the prompt requires to keep working. |
| §6.2 `aria-pressed={paperOpen}` | `aria-expanded` + `aria-haspopup="dialog"` | The button opens a dialog; `aria-expanded`/`aria-haspopup` is the standard pair for that and is asserted by the harness. |
| §6.6 mentions the five toggles use `keepSelection` | only the toolbar button uses it | The toggles are `<button>`s inside a panel with no editor selection to preserve; `keepSelection` belongs on the bar. |
| §7 lists `PHASE6C5_REPORT.md` | `PHASE6C5B_REPORT.md` | The phase is named 6C5B. |

---

## 5. Immediate-preview implementation

Nothing special is needed to make the preview immediate, because the preview **is** the normal
render: `NoteWindow` renders `.note__paper` with `paperClasses(paper)`, and `paper` is
`paperChoice ?? storedPaper`. `handlePaperChange` sets `paperChoice` **synchronously**, before it
touches IPC:

```tsx
const handlePaperChange = useCallback((next: PaperAppearance) => {
  const { state: started, request } = beginPaperSave(paperSaved.current)
  paperSaved.current = started
  setPaperChoice(next)
  setPaperError(null)
  void window.noteApi.setPaper(next).then(settle).catch(settle)
}, [])
```

So a material, edge or detail change repaints the note on the very next render — no closing and
re-opening, no waiting for a reply, no round trip through the main process. The panel reads
`appearance={paper}`, so it immediately shows the new selection state too.

The harness asserts this after every kind of change, at the class level rather than the pixel
level: the paper layer's class list must equal
`` `note__paper ${paperClasses({ material, edge, details })}` `` for the expected appearance.

---

## 6. Persistence and error handling

Every change is saved through the **existing** bridge:

```tsx
void window.noteApi.setPaper(next)   // next is always the COMPLETE { material, edge, details }
```

There is no renderer-side write queue: the main process's debounced autosave queue remains the
only one, exactly as the prompt requires.

**Complete payloads only.** Every `onChange` emits a `normalizePaper()` result, so all of
`material`, `edge` and the five `details` are always present. The harness asserts the stored
details carry **all five keys explicitly** after a change, and that a material change leaves the
edge and the other four details exactly as they were.

**Which replies still count, and what the preview should show.** Every change takes the next save
id from `paperSaved`, and the reply is folded back into it by `settlePaperSave()` — whose rules are
the table in §3. The bookkeeping lives in a ref, so it never causes a render:

```tsx
const settle = (failure: string | null): void => {
  const outcome = settlePaperSave(paperSaved.current, request, next, failure)
  paperSaved.current = outcome.state
  if (outcome.error !== null) setPaperError(outcome.error)   // a counted failure's reason
  if (outcome.preview !== null) setPaperChoice(outcome.preview) // a rollback, or a late catch-up
}
```

The state is read **at reply time**, not at request time: a newer save may have been started — or
already accepted — while this one was in flight, and where this reply fits among the others is
exactly what decides whether it still counts. `settlePaperSave` returns two independent things —
an `error` to report and a `preview` to show — either of which may be `null` meaning "leave this
alone". A counted failure sets both (roll back to `accepted`, say why); a counted success with
nothing newer pending sets only `preview` (bring the preview back to the newly accepted appearance);
a stale reply sets neither.

The harness presses three materials with no pause between them and asserts that both the preview
**and** the stored material are the *last* one (`aged-parchment`), and that the burst left the five
details undisturbed. The orderings a real, serialised main-process queue will not produce (a later
reply arriving before an earlier one, or a success landing after a newer failure has rolled the
preview back) are covered by unit tests — see §7, §11 and §12.

**A save the renderer can see fail is never treated as success.** `SetPaperResult` is
`{ ok: boolean; paper?: PaperAppearance; error?: string }`. A reply that is not `ok`, and a thrown
rejection, both reach the same `settle` as a failure message. On a failure that is still the newest
save:

1. the preview goes back to `outcome.preview` — the last appearance the main process
   **accepted**, which is *not* the appearance the note opened with once a save has been accepted
   (§11); and
2. the reason is shown in the panel in a `role="alert"` line, so it is both visible and announced.

So `paperChoice` is never left showing an appearance the main process is not holding, the accepted
appearance is never changed by a failed save, and — after §12 — a save accepted *after* a newer one
already failed brings the preview forward to the newly accepted appearance rather than leaving it on
the rollback target.

**What this can and cannot see.** Two different failures must not be confused:

- *Renderer-visible API/IPC failures.* A rejected `setPaper` invocation, or an explicit
  `{ ok: false }`, is a failure the renderer receives and handles: the alert above, and the rollback
  to `accepted`. This is the only kind the panel can act on.
- *Asynchronous disk-write failures.* `setNotePaper` in the main process updates the in-memory note
  and schedules the **existing** debounced write; the write queue handles its own asynchronous
  errors internally (`onError`) and never returns them through `setPaper()`. The renderer therefore
  cannot detect a disk-write failure through this API, and the report does **not** claim it rolls
  back for one. Those failures are recorded by the main process's own write queue
  (`noteRepository` reports them into its save-error list), not by the renderer.

The harness attempts to prove the *first* kind end-to-end by replacing `window.noteApi.setPaper`
with a failing stub, and reports honestly that it **cannot**: Electron's `contextBridge` freezes the
exposed object (`frozen: Cannot redefine property: setPaper`). The run prints a `[NOTE]` saying
so and does not count the check, rather than passing it vacuously. The behaviour is covered by
the `result.ok` inspection above, which the harness *does* reach for the success path. The *second*
kind is deliberately out of scope for this phase — the persistence API and its queue are unchanged —
and is instead exercised where it belongs: the harness's §7 persistence checks flush the existing
queue and read the file back from disk to confirm the write succeeded.

---

## 7. Tests

### New harness — `scripts/verify-phase6c5.mjs`: **81 checks, 0 failed, exit 0**

Drives the real built app (`npx electron .`) over CDP with isolated user data, real mouse presses
and real key input, in 12 groups:

| # | Group | Representative checks |
| --- | --- | --- |
| 1 | The toolbar button | glyph is U+2767; accessible name; tooltip; `aria-haspopup`/`aria-expanded`; same 20×20 box as Bold; every pre-existing control still present; **the paper group is appended last**; the bar still wraps and scrolls; the panel is not rendered until asked for |
| 2 | Open and close | button opens it; `role="dialog"` + label; a press inside does not close it *and* selects what it landed on; Escape closes; outside press closes; the note survives each close; **the button toggles it shut** |
| 3 | Material selector | four labels in order; four `role="radio"`; the stored one is marked selected; each swatch carries its own material class; keyboard focus + keyboard activation (Enter); the note repaints immediately |
| 4 | Edge selector | four labels in order; radios; selection; changing the edge keeps the material; **the curled edge does not switch the curled-corner detail on** |
| 5 | Five details | five labels in order; all start off; each toggles independently and adds exactly its own class; all five can be on at once; turning one off leaves the other four on; changing a detail never resets material or edge |
| 6 | Combined preview | choosing a material leaves edge and all five details untouched |
| 7 | Persistence | complete appearance stored (all five detail keys explicit); the file on disk agrees once the existing write queue has flushed; `schemaVersion === 1`; re-opening restores the appearance and the panel's selections |
| 8 | Rapid changes | preview and stored value are the last of a three-press burst; details undisturbed |
| 9 | A save the renderer can see fail | stubs `setPaper` to answer `{ ok: false, error: 'simulated setPaper API failure' }`; reported as not simulatable (contextBridge freeze) — recorded, not counted |
| 10 | No leakage | a second note opens on its own defaults; the first keeps its own appearance and its own panel selections |
| 11 | Minimum size | 180×140 reached; panel open; inside `.note`; inside the window; `overflow-y: auto` with `scrollHeight > clientHeight`; `z-index` above the grips; all 8 grips reachable; 13 controls present; closes cleanly |
| 12 | Regression | typing still works; Bold still responds; the heading still receives the drag pointer; the note is still attached to the desktop and interactive |

Harness hygiene worth noting: the runner had to learn that the formatting bar is a *designed
scroll box*, because on a default-size note the newly appended button renders below the bar's
fold. Presses are therefore made by a helper that scrolls the target into view, **hit-tests it**,
and throws if the press would land on something else — a press that cannot land can never be
mistaken for a pass. Two of group 1's checks exist as a direct result: the paper group is last
(so nothing moved) and the bar still wraps and scrolls rather than overflowing.

### New unit tests — `src/renderer/src/paperAppearance.test.mjs`: **20 tests**

**11 for the choice helpers.** Every helper returns a complete appearance; a bare partial is still
normalised (the reason the helpers exist); `setMaterial` / `setEdge` / `setDetail` each change only
their own axis; each of the five details toggles independently; all five can be on at once and any
combination keeps the others; `toggleDetail` flips exactly one switch; the curled edge and the
curled corner are two separate settings; a value outside the shared vocabulary falls back to the
default rather than through; no helper mutates the appearance it is handed.

**9 for the save bookkeeping** (§11, §12, §13). They drive `beginPaperSave` / `settlePaperSave`
through a tiny model that keeps the bookkeeping *and* the panel's visible appearance together —
`send` is a change being made (the preview moves at once, the alert is cleared), `reply` is the main
process answering and moving the preview exactly as `NoteWindow`'s `settle` would. A successful
`reply` means the main process **accepted** the appearance into its in-memory state — not that the
disk write that follows has happened — and a failure is one the renderer can actually receive (an
IPC rejection or `{ ok: false }`), so the shared `REJECTED = 'setPaper was rejected'` constant is
*not* a disk-write failure. That is what lets each ordering be stated by its **final accepted
appearance *and* its final preview**:

| Test | What it pins down |
| --- | --- |
| a rejected save falls back to the last appearance the main process accepted, not the one the note opened with | §11's scenario end to end: aged parchment → vellum accepted → weathered parchment rejected → the rollback is **vellum**, its edge intact and all five details present, with the reason attached. Asserts explicitly that it is *not* aged parchment, and that the preview shows vellum too. |
| the five-step reproduction: the preview catches up to a save that is accepted late | §12's scenario exactly: request 1 (vellum) and request 2 (weathered) in flight; request 2 is rejected first, rolling the preview back to aged parchment; request 1 is then accepted. Asserts final `accepted` is **vellum** *and* the final preview is **vellum**, explicitly not aged parchment. |
| the panel is told to show a failure, and told nothing when a save succeeds | A success carries no error (so no alert); a failure carries the reason the renderer received and rolls the preview back to the last accepted appearance. |
| an earlier success is the accepted fallback, and the preview follows it, when a newer save fails | Two overlapping saves: the earlier one accepted while the newer is in flight counts as accepted and does **not** disturb the newer preview; when the newer save then fails, both `accepted` and the preview are the earlier save. |
| an older success never displaces a newer accepted appearance | Replies applied out of order: the later-accepted newer appearance stands, and the older success changes neither `accepted` nor the preview. |
| a stale failure neither rolls the preview back nor displays a stale error | A failure that is no longer the newest save does nothing — the preview keeps the newer pending appearance, no error is raised, and nothing is accepted; still true after the newer save is accepted. |
| starting a save registers it pending and its reply takes it out again | `pending` gains the id on `beginPaperSave` and loses it on the reply, for one save and for two. |
| save ids only increase, and starting a save accepts nothing | The ids are 1, 2, 3 …; `beginPaperSave` touches `latest` and `pending` only. |
| no save helper mutates the state it is handed | The recorded state is unchanged by any of them. |

### All suites, run in this phase

| Command / harness | Result | Exit |
| --- | --- | --- |
| `npm test` (14 files) | 345 passed, 0 failed | 0 |
| `npm run typecheck` (also part of `npm run build`) | clean | 0 |
| `npm run build` | built | 0 |
| `scripts/verify-phase3.mjs` | 67 passed, 0 failed | 0 |
| `scripts/verify-phase4.mjs` | 77 passed, 0 failed | 0 |
| `scripts/verify-phase5.mjs` | 108 passed, 0 failed | 0 |
| `scripts/verify-phase6b2.mjs` | 68 passed, 0 failed | 0 |
| `scripts/verify-phase6b3.mjs` | 38 passed, 0 failed | 0 |
| `scripts/verify-phase6c3.mjs` | 22 passed, 0 failed | 0 |
| `scripts/verify-phase6c4.mjs` | 60 passed, 0 failed | 0 |
| `scripts/verify-phase6c5.mjs` (new) | 81 passed, 0 failed | 0 |

The Phase 3–6C4 rows are that phase's own runs (all green then, and untouched by a change confined
to the paper panel). After each correction the review's list was re-run — `npm test`,
`npm run typecheck`, `npm run build` and `scripts/verify-phase6c5.mjs`. After §11 that was 343 / 0
for `npm test`; after §12 it is the 345 / 0 above (the two new unit tests), with the other three
unchanged at their numbers. The 6C5 harness's 81/0 is its §12 re-run, and its transcript
`scripts/phase6c5-results.txt` was rewritten by it.

Each harness's exit code is its own. The Trae shell wrapper occasionally reports a non-zero
status for reasons of its own (`Post-command script safety inspection incomplete`) after an
Electron harness has already exited 0; that wrapper status is not the harness's result. The stray
`MODULE_TYPELESS_PACKAGE_JSON` warning for `src/shared/paper.ts` is emitted by plain Node running
a `.ts` file with type stripping and is harmless.

No existing test was weakened, skipped or deleted. The only edits to an existing test artefact
were the regenerated transcripts and screenshots listed in §2.

---

## 8. Compatibility

| Requirement | Status |
| --- | --- |
| Desktop attachment to Progman | Preserved — asserted by group 11/12 (`"attached":true`, `"interactive":true`). No change to `src/main/**`. |
| No `alwaysOnTop` | Untouched. |
| Note movement and resizing | Preserved — drag-over-heading asserted in group 12; resize used by group 11 to reach 180×140. |
| Existing note dimensions and resize grips | Unchanged; all 8 grips reachable with the panel open. |
| Rich-text editing and selection | Preserved — real text typed via `Input.insertText` in group 12. The panel never touches the editor. |
| Bold / italic / underline / strikethrough / lists | All still present in the bar, and Bold still responds (group 12). |
| Ink colour controls | Present and untouched (`noteInk`, `selectionInk` in group 1). |
| Illuminated initials | Present and untouched (`initial` in group 1). |
| Existing paper rendering | Unchanged: no existing CSS rule was modified; the default appearance is the Phase 5 recipe. |
| Existing autosave and atomic writes | Unchanged; the new calls use the same queue. |
| Dashboard and note lifecycle | No change. Both harness-created notes were created and deleted through the existing library API. |
| JSON structure and schema version 1 | Unchanged — `schemaVersion === 1` asserted; only `style.paperMaterial` / `paperEdge` / `paperDetails` (added in 6C3) are written. |
| Old notes with missing paper fields | Still render with the existing defaults, via `paperFromStyle()`. |
| Unknown stored values | Still fall back safely on render, via `paperFromStyle()` / `normalizePaper()`. |
| Unrelated style fields | Untouched — the harness's stored style shows `illuminatedInitials` intact alongside the paper fields. |

---

## 9. Verification commands

```
npm test                 # 345 pass / 0 fail
npm run typecheck        # exit 0
npm run build            # exit 0
node scripts/verify-phase3.mjs
node scripts/verify-phase4.mjs
node scripts/verify-phase5.mjs
node scripts/verify-phase6b2.mjs
node scripts/verify-phase6b3.mjs
node scripts/verify-phase6c3.mjs
node scripts/verify-phase6c4.mjs
node scripts/verify-phase6c5.mjs   # new: 81 checks, 0 fail

# the four the §12 correction was checked with:
npm test && npm run typecheck && npm run build
node scripts/verify-phase6c5.mjs   # 81 checks, 0 fail

# the §13 correction (terminology only) was checked with the full set:
npm test && npm run typecheck && npm run build
node scripts/verify-phase3.mjs && node scripts/verify-phase4.mjs && node scripts/verify-phase5.mjs
node scripts/verify-phase6b2.mjs && node scripts/verify-phase6b3.mjs
node scripts/verify-phase6c3.mjs && node scripts/verify-phase6c4.mjs
node scripts/verify-phase6c5.mjs   # 81 checks, 0 fail
```

---

## 10. Known limitations and notes

1. **The failure path is reasoned, not driven end-to-end.** Electron's `contextBridge` freezes
   the exposed `noteApi`, so the harness cannot swap in a failing `setPaper`. The harness prints
   a `[NOTE]` and does not count the check rather than passing it vacuously. The branches that
   produce the error line and the preview revert/catch-up are therefore covered at the unit level
   instead: the nine bookkeeping tests in §7 drive `settlePaperSave()` through every ordering and
   assert the resulting preview, and the component's use of it is one four-line `settle` (§6). What
   remains unverified end-to-end is only that React re-renders from `setPaperChoice` /
   `setPaperError`, which the success path exercises in the same place. Note that the failure being
   reasoned about is the one the renderer can receive — an IPC rejection or `{ ok: false }` — not an
   asynchronous disk-write failure, which the renderer never sees (see §6).
2. **Disk persistence is not the renderer's to report.** A successful `setPaper()` means the main
   process **accepted** the appearance; the disk write that follows is the existing main-process
   write queue's, and its own `onError` records any failure into the note repository's save-error
   list. The renderer neither waits for nor observes that write, so it cannot — and does not claim
   to — roll back for it. The harness verifies the successful side of that write the only honest
   way available: its §7 checks flush the queue and read the note file back from disk.
3. **The panel is deliberately a scrolling panel, not a large one.** It occupies everything from
   the bottom of the bar to 8px above the note's bottom edge — 82px on a default 320×240 note,
   54px at the 180×140 minimum. This is the cost of not covering the panel's own toggle button
   plus the formatting bar, which is roughly half the body on a default note. The prompt asks for
   internal scrolling in exactly these terms; the alternative (Phase 6C5A's inset overlay) is
   larger but makes the button unusable, which the prompt forbids.
4. **The `8px` fallback in `top: anchor(…, 8px)` is the old overlay.** On an engine without CSS
   anchor positioning the panel would cover the bar again. The app is pinned to Electron 45,
   whose Chromium supports anchors — the harness confirms support at runtime — so the fallback is
   a safety net, not a supported path.
5. **The formatting bar is degenerate at 180×140** (7px tall), so no toolbar control is reachable
   there until the note is enlarged. This is pre-existing and untouched. The harness opens the
   panel *before* shrinking the note, which is how the minimum-size checks are able to run at all.
6. **`pressing the button a second time closes the panel` was the check that rejected Phase
   6C5A's geometry.** It is kept exactly as written — the positioning was changed to satisfy it.
7. **Generated artifacts were refreshed.** Re-running the Phase 3–6C4 harnesses rewrote their
   transcripts and the Phase 5 screenshots, and the §11, §12 and §13 re-runs rewrote
   `phase6c5-results.txt`. They were not hand-edited, and they are listed in §2 so the diff is not
   misread.

---

## 11. Correction — where a failed save goes back to

### The bug a review found

`handlePaperChange` rolled a failed save back with `setPaperChoice(null)`, and `null` falls back to
`storedPaper` — the appearance read from `state.note.style`. But `setNotePaper` deliberately never
pushes a note state back, so `storedPaper` is frozen at the appearance the note **opened** with and
knows nothing about anything accepted since:

| Step | What happened | What the main process was holding |
| --- | --- | --- |
| 1 | the note opens on aged parchment | aged parchment |
| 2 | vellum is chosen and accepted | vellum |
| 3 | weathered parchment is chosen and the save is rejected | vellum |
| 4 | the rollback ran: `paperChoice = null` → `storedPaper` | …but the note showed **aged parchment** |

So the note showed aged parchment while the main process was holding vellum.

### The correction

A second value, distinct from `storedPaper`: the appearance the main process last **accepted**. It
is initialised from `paperFromStyle(state.note.style)` — the appearance the note opened with is the
first one the main process is known to be holding — and moves forward only when a save is accepted.
A rejected save rolls back to *that*:

```tsx
// seeded once, when the note state first arrives
paperSaved.current = paperSaveState(paperFromStyle(state.note.style))

// ...and moved forward only by a reply that says a save was accepted
paperSaved.current = settlePaperSave(paperSaved.current, request, next, failure).state
```

§3 has the model (the two ids and the two rules, extended by §12 into the `pending` set and a third
rule; renamed by §13 so no name implies a disk write), §6 has the component wiring, and §7 has the
nine tests. The rollback is always a *complete* appearance, taken straight from `accepted`, so what
it restores is exactly what `paperClasses()` painted when that save was accepted.

### Overlapping saves

Two ids are kept rather than one, because the two questions they answer are genuinely different
(§3's table). Against the four orderings the review asked about:

| Ordering | Result | Why |
| --- | --- | --- |
| an earlier save succeeds, a later one fails | fall back to the **earlier** save | a success counts even while a newer save is in flight (`request > acceptedRequest`) |
| an earlier save succeeds *after* a later one has already succeeded | the **later** save stands | the older success is out of order (not `> acceptedRequest`) and is ignored |
| a stale failure, with a newer save in flight | nothing happens | a failure only counts while it is the newest save (`request === latest`) |
| a stale failure, after a newer save has succeeded | nothing happens | same rule; the newer accepted appearance stands |

### What did not change

The complete `{ material, edge, details }` payload, `window.noteApi.setPaper()`, the main-process
write queue, the IPC surface, the schema, the panel component, the toolbar button, the placement,
the immediate preview, and every state value except the counter that was replaced. No renderer-side
queue was introduced: the two ids record which replies still count, nothing more — the main process
still owns the ordering.

### Verification after the correction

| Command / harness | Result | Exit |
| --- | --- | --- |
| `npm test` | 343 passed, 0 failed (was 336; +7) | 0 |
| `npm run typecheck` | clean | 0 |
| `npm run build` | built | 0 |
| `scripts/verify-phase6c5.mjs` | 81 passed, 0 failed | 0 |

No existing test was weakened, skipped or removed to accommodate the new ones. Not committed, as
instructed.

---

## 12. Correction — keeping the preview aligned after out-of-order replies

### The bug a second review found

The §11 model kept two ids but no record of what was still in flight, so it could say what had been
*accepted* but not what the panel should be *showing*. That is enough to roll a rejected save
back, but not enough to notice when a rollback it performed has since been overtaken:

| Step | What happened | `accepted` | the panel showed |
| --- | --- | --- | --- |
| 1 | the note opens on aged parchment | aged parchment | aged parchment |
| 2 | request 1 saves vellum (in flight) | aged parchment | **vellum** |
| 3 | request 2 saves weathered parchment (in flight) | aged parchment | **weathered parchment** |
| 4 | request 2 is rejected first | aged parchment | aged parchment (rolled back) |
| 5 | request 1 is accepted afterwards | **vellum** | aged parchment ← *wrong* |

At step 5 the earlier save really was accepted, so `accepted` moved forward to vellum — but
`settlePaperSave` returned "nothing to do", so `paperChoice` stayed on the aged parchment the
rejected newer save had rolled back to. The preview and the accepted appearance disagreed, which is
the very thing the bookkeeping exists to prevent.

### The correction

The state now also carries `pending` — the ids of the saves started but not yet answered — and a
settlement says what the **preview** should show, not only what to roll back to (§3):

- `beginPaperSave()` adds the new id to `pending`;
- every reply removes its own id from `pending`;
- on a counted success the preview catches up to the newly accepted appearance **unless** a newer
  id is still in `pending` — that save's preview is the one on screen, and it settles on its own
  reply;
- a failure still reports and rolls back only while it is the newest save (`request === latest`), so
  a stale failure neither moves the preview nor raises an alert;
- an out-of-order older success still changes nothing at all.

Why `pending` and not just `latest`: `latest` never decreases, so after request 2 has *failed* it
still reads 2 and cannot tell "request 2 is superseded and settled" from "request 2 is still
waiting". `pending` is the fact that distinguishes them — exactly what step 5 above turns on.

### The orderings, with their outcomes

| Ordering | `accepted` after | preview after |
| --- | --- | --- |
| the five-step reproduction (§12) | vellum (request 1) | **vellum** — the late acceptance catches the preview up |
| earlier succeeds, later fails (§11) | vellum (request 1) | **vellum** — the later rejection rolls back to what is accepted |
| earlier succeeds after a later success (§11) | the later appearance | unchanged — the older success is out of order |
| a stale failure with a newer save in flight | unchanged | the newer pending preview — no rollback, no alert |
| an out-of-order older success while a newer save is pending | that older appearance | unchanged — the newer pending preview stands |

### What did not change

The complete `{ material, edge, details }` payload, the immediate preview,
`window.noteApi.setPaper()`, the existing autosave queue, the IPC surface and the schema. No second
storage system and no autosave queue were introduced: `pending` is bookkeeping about *replies* —
which of them still count — and the main process still owns the write ordering. The §11 behaviour it
had to preserve holds: an earlier success is still the accepted fallback when a newer request
subsequently fails (§7's "an earlier success is the accepted fallback…" test asserts both
`accepted` and the preview).

### Verification after the correction

| Command / harness | Result | Exit |
| --- | --- | --- |
| `npm test` | 345 passed, 0 failed (was 343; +2) | 0 |
| `npm run typecheck` | clean | 0 |
| `npm run build` | built | 0 |
| `scripts/verify-phase6c5.mjs` | 81 passed, 0 failed | 0 |

No existing test was weakened, skipped or removed to accommodate the new ones. Not committed, as
instructed.

---

## 13. Correction — "accepted", not "written"

### What was wrong

The bookkeeping (§3, §11, §12) called the last known-good appearance `confirmed` and described a
successful `noteApi.setPaper()` as the appearance being "written to disk". That overstates what the
renderer can know. `setPaper` resolves once the main process has taken the appearance into its
in-memory state and scheduled the **existing** debounced write — it does **not** wait for the disk.
A disk write can still fail afterwards, and that failure is handled *inside the main process's write
queue* and never returned through `setPaper()`. So "confirmed written" was wrong on two counts, and
the report's §11/§12 prose ("reached the disk", "the note's file said", "what is on disk") inherited
the mistake.

### The correction

Terminology only — no behaviour change, and the ordering algorithm is untouched.

- `PaperSaveState.confirmed` → `accepted`; `confirmedRequest` → `acceptedRequest`. `latest` and
  `pending` keep their names and meaning.
- The module comment, the state doc-comments and the `NoteWindow` comments now state that a resolved
  `setPaper` means **accepted by the main process**, not durably written, and that a renderer-visible
  failure is an IPC rejection or `{ ok: false }` — *not* an asynchronous disk-write failure.
- The nine bookkeeping tests were renamed and reworded to match (`REJECTED = 'setPaper was rejected'`
  in place of the old disk-flavoured strings), and the harness's Test 9 now stubs the `setPaper` API
  with `simulated setPaper API failure` and describes its rollback assertion as "the last accepted
  appearance".
- The distinctions §6 draws — *renderer-visible API/IPC failures* (handled here) versus
  *asynchronous disk-write failures* (the existing queue's, recorded by the main process) versus the
  *harness's queue-flushing persistence checks* (§7, which verify the write really did land) — are
  now stated explicitly.

What did **not** change: the complete `{ material, edge, details }` payload, the IPC surface, the
main-process write queue and its `onError` behaviour, the schema, the immediate preview, the
rollback target (the last **accepted** appearance), and the four ordering rules. The renderer still
does not roll back for a disk-write failure — it never could, and the report no longer implies it
does.

### Verification after the correction

| Command / harness | Result | Exit |
| --- | --- | --- |
| `npm test` | 345 passed, 0 failed | 0 |
| `npm run typecheck` | clean | 0 |
| `npm run build` | built | 0 |
| `scripts/verify-phase6c5.mjs` | 81 passed, 0 failed | 0 |
| Phase 3 / 4 / 5 / 6B2 / 6B3 / 6C3 / 6C4 harnesses | 67 / 77 / 108 / 68 / 38 / 22 / 60 passed, 0 failed | 0 |

The §13 correction renamed names and prose only, so the test count is unchanged at 345 (and 81 for
the 6C5 harness). Not committed, as instructed.
