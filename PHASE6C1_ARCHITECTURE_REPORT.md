# Phase 6C1 — Paper Appearance: Architecture Inspection

**Medieval Sticky Notes · Phase 6C1**
Inspection and planning only. **No source file, CSS, test, script, dependency or schema was
modified, and no Phase 6C2 work was begun.**

Phase 6B3 is complete, approved and committed. Phase 6C1 answers one question: *how can each
note eventually carry its own independently combinable medieval paper appearance — a
material, an edge style and a set of paper details — without disturbing any Phase 1–6B
behaviour?*

The three eventual settings, all per note and independently combinable (never fixed presets):

| Category | Options |
| --- | --- |
| **Paper material** | Aged parchment · Vellum · Weathered parchment · Handmade paper |
| **Edge style** | Straight · Deckled · Torn · Curled |
| **Paper details** | Surface texture · Visible fibres · Ageing and stains · Natural shadows and depth · Curled corners |

The **Curled** edge-style option is realised as the independent `curl` paper detail (approved
decision D4, §9.1): it can be switched on alongside any edge silhouette.

Every conclusion below names the source file it rests on and explains the reasoning.

---

## 1. Existing rendering architecture

### 1.1 Which component renders the desktop note

One renderer bundle hosts three windows, chosen by a query parameter, not by a second build
target — [`App.tsx`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/App.tsx#L13-L18):

```tsx
export default function App() {
  const requested = new URLSearchParams(window.location.search)
  if (requested.has('panel')) return <DevPanel />
  if (requested.has('dashboard')) return <Dashboard />
  return <NoteWindow />   // <- the desktop note
}
```

The note itself is rendered by
[`NoteWindow.tsx`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L206-L305).
Its container hierarchy is exactly two levels deep before content:

```
<div className="stage">            // full-window flex box, 12px padding
  <div className="note">           // the parchment (background, border, shadow, radius)
    <div className="note__header"> // drag surface, title field, + / × buttons
    <div className="note__body">   // holds <NoteEditor/> (toolbar + editable area)
    <div className="note__footer"> // status line
    <div className="note__handle …"/> × 8   // resize grips
```

### 1.2 The outermost container and its CSS

Both levels are defined in
[`note.css`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css):

| Rule | Lines | What it does | Why it matters for Phase 6C |
| --- | --- | --- | --- |
| `.stage` | [L27–L32](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L27-L32) | `height/width:100%`, `padding:12px`, `display:flex` | The 12px padding is the **only** room the drop shadow has. Anything painted outside `.note` is clipped at the window edge. A thicker shadow or an edge that extends outward is lost unless this padding grows. |
| `.note` | [L34–L54](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L34-L54) | `position:relative`, `flex:1`, `min-width/height:0`, column flex, `border-radius:4px`, the layered `background`, a 1px `border`, a 4-part `box-shadow` | This single element currently carries **all** the paper look. `flex:1` means its size is dictated by the window (see §1.6), so an irregular silhouette must be produced *inside* that box. |
| `.note::after` | [L57–L65](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L57-L65) | `inset:0`, `pointer-events:none`, `mix-blend-mode:multiply`, a radial-gradient vignette | **The existing precedent for a decoration layer.** It paints across the whole note, above the background, and steals nothing. |
| `.note__body` | [L137–L147](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L137-L147) | `overflow:clip`, column flex, padding | The editor's frame. `clip` (not `hidden`) is deliberate — see the comment — so no decoration may rely on this element scrolling. |
| `.note__handle` | [L183–L265](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L183-L265) | `position:absolute`, `z-index:3`, offset `−2px`/`−3px` **outside** the note edge | The resize grips deliberately sit *outside* the note box. Any new decoration must not cover them (they are the highest z-index in the note). |

### 1.3 How paper background, borders, shadows and clipping are drawn today

The paper is **pure CSS, with no SVG, no raster image and no canvas** anywhere in the note:

- **Background** — three stacked layers on `.note`
  ([L44–L47](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L44-L47)):
  two `radial-gradient`s (a warm highlight top-left, a warm shade bottom-right) over a
  `linear-gradient(135deg, #efe0b8 → #e6d3a3 → #dcc691)`.
- **Border** — `1px solid rgba(122,86,45,.55)`
  ([L48](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L48)).
- **Shadow** — a four-part `box-shadow`: two outer (`0 10px 22px`, `0 2px 6px`) and two inset
  (`inset 0 0 34px`, `inset 0 0 4px`)
  ([L49–L53](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L49-L53)).
- **Worn edges** — `.note::after` a multiply-blended radial vignette
  ([L57–L65](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L57-L65)).
- **Clipping** — only `.note__body { overflow: clip }`
  ([L140](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L140)).
  `.note` itself has no `overflow` rule, so its `border-radius:4px` **rounds the painted
  background but does not clip descendants**. (A `clip-path` *would* clip descendants, which
  matters in §5.2.)

The surrounding window is frameless and fully transparent
([`noteManager.ts`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L186-L209):
`frame:false`, `transparent:true`, `backgroundColor:'#00000000'`, `hasShadow:false`). So
**everything the user sees is painted by this CSS** — there is no native chrome or native
shadow to work around.

Bundled fonts are the only non-code assets the note depends on, imported once in
[`main.tsx`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/main.tsx#L4-L16)
(`@fontsource/{eb-garamond,cormorant-garamond,im-fell-english,medievalsharp}`, latin subset
only). **No image asset exists in the project.**

### 1.4 Whether decorations can layer behind the editor without stealing input

**Yes — and there is already a working precedent.** `.note::after`
([L57–L65](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L57-L65))
lays a full-coverage decorative overlay across the note and takes no input, because it is
`position:absolute; inset:0; pointer-events:none`. The resize grips even say so in a comment:
*"They sit above the worn-edge overlay (`.note::after`)."*

The requirements for any new layer, derived from that precedent and from
[`editor.css`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/editor.css#L28-L52):

1. `position:absolute; inset:0; pointer-events:none;` — otherwise it swallows caret clicks,
   text selection and toolbar presses (the editable area relies on `cursor:text` and
   `user-select:text`, [editor.css L33–L44](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/editor.css#L33-L44)).
2. Marked decorative (`aria-hidden`/`role="presentation"`) so it is invisible to assistive
   tech, exactly as the grips already are
   ([`NoteWindow.tsx` L296](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L292-L302)).
3. Attached to `.note` (a pseudo-element or an absolutely-positioned child), **not** inside
   `.note-editor__scroll` — a layer inside the scroller would move with the text, be clipped
   by `overflow:clip`, and put decoration between the pointer and the text.
4. Layered **below** `.note__body`'s content (a `::before` at `z-index:0`, with the body
   lifted above), or above it but with `pointer-events:none` like `.note::after`.

### 1.5 Whether the transparent window imposes visual limitations

Yes, four concrete ones, all traceable to
[`note.css`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css) and
[`noteManager.ts`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L186-L209):

- **The 12px stage budget.** The drop shadow, any curl, and any edge that overhangs the note
  box must fit inside 12px or be clipped at the window edge. Thicker depth needs the padding
  raised (which shrinks the usable paper).
- **Note dimensions are the window's.** `.note` is `flex:1`, so its size is `window − 24px`,
  bounded by `NOTE_LIMITS = {180,140,900,700}`
  ([`notes.ts`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/notes.ts)). A silhouette
  must be reproducible across roughly 156×116 up to 876×676 CSS px.
- **Transparent pixels still take input.** The window is rectangular. A silhouette that is
  smaller than the window leaves transparent-but-present pixels; a large transparent margin
  would intercept mouse messages meant for the desktop/icons behind it. Any irregular edge
  must stay close to the window rectangle.
- **`hasShadow:false` + frameless.** There is no native shadow or border to hide an
  irregular edge against, so the silhouette is the whole visual identity — a transparent
  halo is visible as desktop, not as dropped shadow.

### 1.6 CSS support for irregular paper edges

The current layout is **rectangular**: `.note` is a flex container with a 1px border and a
4px radius. Irregular edges require `clip-path` or `mask-image`/`-webkit-mask` on the paper
layer. Two consequences:

- Neither property affects **layout**, so the header/body/footer flex box and the
  absolutely-positioned grips keep their geometry. That is why an irregular edge cannot
  "break" resizing (see §3).
- A `border` and a rectangular `box-shadow` do **not** follow a `clip-path` polygon — they
  follow the box. So this is the central design decision for Phase 6C: the paper's fill and
  border must move to a **dedicated painting layer** (e.g. `.note::before`, or a child
  `.note__paper`) that carries the background and the silhouette, while `.note` stays the
  layout container. This must be done without renaming the classes the harnesses assert on
  (§8).

---

## 2. Existing style and persistence architecture

### 2.1 The persisted schema and the `style` object

Defined in
[`noteFile.ts`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/noteFile.ts):

- `NOTE_SCHEMA_VERSION = 1`
  ([L13](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/noteFile.ts#L13)).
- `NoteStyle` ([L71–L78](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/noteFile.ts#L71-L78))
  **already reserves two paper fields as plain optional strings**:

```ts
export interface NoteStyle {
  paperMaterial?: string   // <- reserved for exactly this work
  paperEdge?: string       // <- reserved for exactly this work
  fontFamily?: string
  inkColour?: string
  illuminatedInitials?: IlluminatedInitialsStyle | boolean
  pinned?: boolean
}
```

- `PersistedNote.style?: NoteStyle`
  ([L104](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/noteFile.ts#L104)).
- The comment at
  [L61–L70](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/noteFile.ts#L61-L70) states
  the intent directly: these fields *"are persisted so that files written today stay readable
  once the paper / ink / font pickers exist."*

### 2.2 How ink and illuminated initials are represented

| Setting | Stored as | Read by | Written by |
| --- | --- | --- | --- |
| Whole-note ink | `style.inkColour` — a `#rrggbb` string | `inkFromStyle(style)` ([richText.ts L132–L134](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/richText.ts#L132-L134)) | `withInk(style, ink)` ([richText.ts L140–L142](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/richText.ts#L140-L142)) |
| Illuminated initial | `style.illuminatedInitials` — `{mode,treatment,size,face}` **or a legacy boolean** | `initialsFromStyle(style)` ([illuminatedInitials.ts L184](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/illuminatedInitials.ts#L184)) | `withInitials(style, value)` ([illuminatedInitials.ts L195](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/illuminatedInitials.ts#L195)) |

Both `withInk` and `withInitials` are **spread-preserving**: they return
`{ ...(style ?? {}), <field>: <normalised value> }`, so changing one field never drops the
others. Their doc-comments say so explicitly and name paper material / edge as the fields being
preserved ([richText.ts L136–L139](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/richText.ts#L136-L139),
[illuminatedInitials.ts L190](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/illuminatedInitials.ts#L190)).
**This is the exact pattern new paper fields should follow.**

### 2.3 How style settings flow main → preload → renderer

**Write path** (a user picks a setting):

```
FormatToolbar (renderer)  editor.tsx / NoteWindow.tsx
  └─ window.noteApi.setInk(hex) / setInitials(obj)          preload/index.ts
       └─ ipcRenderer.send('note:set-ink' | 'note:set-initials', {…})
            └─ ipcMain.on(…) in src/main/index.ts            (validates + normalises)
                 └─ noteManager.setNoteInk / setNoteInitials (withInk / withInitials)
                      └─ repo.update(id, { style })           noteRepository.ts
                           └─ applyNotePatch (stamps updatedAt)
                                └─ writeQueue.schedule(id)     (400ms debounce)
                                     └─ noteStore.save → writeFileAtomic
```

- IPC handlers: [`index.ts` L163–L176](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L163-L176).
  `normalizeInk` / `normalizeInitials` run **before** the manager sees the payload, so an
  unusable value can never overwrite the rest of the note's style.
- Manager: [`noteManager.ts` L391–L412](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L391-L412).
- Preload surface: `noteApi.setInk` / `setInitials`
  ([`preload/index.ts`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/preload/index.ts)).

**Read path** (the note window opens):

```
noteApi.getState() → note:get-state → getState(id) → { note, attachment }
  └─ NoteWindow reads note.style via inkFromStyle(style) / initialsFromStyle(style)
```

- [`NoteWindow.tsx` L259–L272](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L259-L272).

**Important behavioural detail:** the main process does **not** echo `note:state` after a
style edit — only moves/resizes/renames push state. The renderer therefore keeps a local
`inkChoice` / `initialsChoice` and prefers it over the stored value
([`NoteWindow.tsx` L33–L38, L185–L197](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L33-L38)).
New paper settings must follow the same pattern (`paperChoice` local state), or they will not
appear to change until the note is reopened.

### 2.4 How changes save through the autosave/write queue

- `repo.update(id, patch)` → `applyNotePatch` → `queue.schedule(id)`
  ([`noteRepository.ts`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteRepository.ts)).
- The queue is the shared, import-free
  [`writeQueue.ts`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/writeQueue.ts#L45-L128):
  400 ms debounce, **serialised per key**, reads state at write time.
- The store writes one JSON file per note **atomically** — temp file → fsync → rename
  ([`noteStore.ts` L222](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteStore.ts#L222)).
- Nothing about this path is paper-specific; new style fields inherit it for free.

### 2.5 Whether new settings require a schema migration

**No — provided the new fields are optional and absent means "default".** The evidence:

- `parseStoredNote` validates `style` **only as "is a record"**, and then casts it through
  unchanged:
  [noteStore.ts L190](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteStore.ts#L190)
  *"`if (style !== undefined && !isRecord(style)) return null`"* and
  [L208](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteStore.ts#L208)
  *"`if (style !== undefined) note.style = style as NoteStyle`"*. There is **no deep
  validation** of style fields, so unknown or new fields survive a load/save round-trip.
- The store is **version-agnostic**: it rejects a non-positive-integer `schemaVersion`
  ([noteStore.test.mjs L129–L130](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteStore.test.mjs#L129-L130))
  but happily preserves a *future* `schemaVersion: 2`
  ([L285–L299](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteStore.test.mjs#L285-L299)).
  So a version bump is neither required nor automatically enforced.
- Existing notes have **no** `paperMaterial`/`paperEdge` value; every reader
  (`inkFromStyle`, `initialsFromStyle`) treats *absent* as *default*, so old notes must keep
  their exact current look. `NOTE_SCHEMA_VERSION` may therefore stay **1**.

The one thing that **is** a real decision (not a migration) is the **shape** used to hold the
five "paper details" toggles — see §6 and §9, D1.

---

## 3. Note editor and window integration

### 3.1 How the editor layers over the background

```
.note (paper painting today)
 └─ .note__body            flex column, overflow:clip
     └─ .note-editor       carries inherited whole-note colour; column flex
         ├─ .format-toolbar      wraps; capped height; sits in the body, above the scroller
         └─ .note-editor__scroll overflow-y:auto
             └─ .note-editor__content   user-select:text; cursor:text
```
Sources: [`editor.css` L15–L52](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/editor.css#L15-L52),
[`NoteEditor.tsx`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/NoteEditor.tsx#L97-L112),
[`note.css` L137–L147](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L137-L147).
The editor is a **normal flow child**, not absolutely positioned, so a paper layer placed as a
`::before`/absolute sibling *under* the body is trivially safe.

### 3.2 Whether decorations could intercept mouse or keyboard input

They can, and the failure mode is specific — see §1.4. Concretely:

- A decoration **without** `pointer-events:none` covering the body would block caret placement
  and text selection in `.note-editor__content`.
- A decoration over the header would block the **only** drag surface — the heading owns
  `pointerdown` ([`NoteWindow.tsx` L209–L216](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L209-L216)),
  and the body deliberately does **not** drag (comment at
  [note.css L127–L136](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L127-L136)).
- A decoration over the toolbar would block its buttons (which rely on `onMouseDown`
  `preventDefault` to keep the selection —
  [`FormatToolbar.tsx` L64-L66](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/FormatToolbar.tsx)).
- Keyboard input is unaffected by any layer (focus is on the contenteditable), **provided**
  no layer is given `tabindex` and the toolbar stays inside the header.

### 3.3 Whether edge effects could interfere with resizing

There is **no native resizing** — the window is `resizable:false`
([noteManager.ts L195](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L195))
and resizing is done by eight gripped `<div>`s over IPC
([`NoteWindow.tsx` L292–L302](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L292-L302)).
So the risk is not "native resize", it is the grips:

- The grips are at `z-index:3`, offset `−2px`/`−3px` outside `.note`
  ([note.css L183–L265](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L183-L265)).
  A new **named** layer must stay below `z-index:3` and, if it reaches the edge, still let the
  grips win.
- Because `clip-path`/`mask` do not change layout (§1.6), applying a silhouette to the paper
  layer leaves grip geometry intact.
- The edge work must **not** rely on `-webkit-app-region` — the window is re-parented into
  `Progman` and dragged natively by the main process
  ([`desktopIntegration.ts`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts),
  [`NoteWindow.tsx` L8-L22](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L8-L22)).

### 3.4 Desktop attachment / transparent frameless window restrictions

- The note is `SetParent`ed into `Progman` as a `WS_CHILD` with `WS_EX_LAYERED`
  ([desktopIntegration.ts L336–L391](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/desktopIntegration.ts#L336-L391)).
  Per-pixel alpha already composites correctly, so a non-rectangular paper is feasible —
  but the whole note must **never** paint an opaque background (the `body` is
  `background: transparent`, [note.css L16–L24](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L16-L24)).
- `WS_EX_NOACTIVATE` means the note never takes focus, but it **does** receive mouse
  messages — see §1.5, transparent-but-present pixels take input.
- Nothing in `desktopIntegration.ts`, the window options, `attachToDesktop`, `showInactive`
  or `reAnchor` needs to change for paper work.

### 3.5 Whether the CSS layout supports irregular edges

Not in its current form (rectangular border + box-shadow, §1.6), but the layout is friendly to
the change: the paper painting is confined to **one element** and the content is a normal
flow child, so moving the paint to a dedicated layer is a localised edit confined to
[`note.css`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css).

---

## 4. Dashboard integration

**The dashboard shows text excerpts only — it has no appearance preview at all.**
[`NoteCard.tsx`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteCard.tsx)
renders title, open/closed state, excerpt and actions; the card's parchment look is a **fixed
gradient** in
[`dashboard.css` `.dash-card`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/dashboard.css#L230-L240),
identical for every note.

The reason it *cannot* preview appearance today is structural: the dashboard's data is
[`LibraryNote`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/library.ts#L43-L46),
which is `{ meta: NoteMeta; excerpt: string }`, and
[`NoteMeta`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/noteFile.ts#L108-L120)
carries **no `style`** — only id, title, geometry, timestamps and `open`. The projection is made
in [`noteLibrary.ts` `toLibraryNote`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/library/noteLibrary.ts#L45-L52).

**What a later appearance preview would require (reported, not implemented):**

1. Derive a small summary from `note.style` in the main process (e.g.
   `{ material, edge, details: string[] }`) inside
   [`noteManager.metaFor`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L110-L123)
   or the library projection — reading is free, the repository already holds the whole note.
2. **Add it to `LibraryNote`, not to `NoteMeta`.** Phase 6A decision **D2** chose to *wrap*
   `NoteMeta` so `dev:list-notes` output stays byte-identical; extending `NoteMeta` would risk
   shifting a Phase 3 harness assertion
   ([`PHASE6A_ARCHITECTURE_REPORT.md` §7, §10](file:///c:/Users/Thricey%20Leow/ManuscrIt/PHASE6A_ARCHITECTURE_REPORT.md)).
3. Render a small swatch/`data-*`-driven preview in `NoteCard` **without renaming** the
   `.dash-card__title`, `__state`, `__excerpt` classes asserted by
   [`dashboard-render-check.mjs`](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/dashboard-render-check.mjs#L206-L236)
   and [`verify-phase6b3.mjs`](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/verify-phase6b3.mjs#L468-L490).
4. Reuse the same `note.css` paper vocabulary so the card and the note stay consistent — but
   the card cannot reuse `.note`'s fixed pixel dimensions or its resize grips.

---

## 5. Recommended implementation approach per category

Design constraint that drives everything: **three orthogonal axes on one element**, so any
material combines with any edge and any detail set — never fixed presets. Recommended carrier:
CSS custom properties + `data-*` attributes on `.note` (or the paper layer), set inline from
the stored `style`. `style-src 'unsafe-inline'` is already allowed
([`index.html` L7](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/index.html#L5-L8)), so
an inline `style` for the custom properties is CSP-safe.

```html
<div class="note" data-paper="vellum" data-edge="torn"
     style="--paper-tint:#f4ead2; --stain-x:32%; --stain-y:71%">
```

- **Material** → controls **fill** (`background`, tint, base gradient).
- **Edge** → controls **silhouette** (`clip-path` / `mask` on the paper layer).
- **Details** → controls **overlay layers** (`::before`/`::after` + tiled background images).

Because each axis writes to a different property, they compose independently by construction.

### 5.1 Paper material

Pure CSS gradients + a **single shared, tiny tiled SVG data-URI** for grain — one asset used
by every note, so cost does not grow with note count. Suggested per-material recipes:

| Material | Technique | Notes |
| --- | --- | --- |
| **Aged parchment** | Current recipe, kept as the default: warm 135° linear-gradient + two radial highlights/shades + the existing multiply vignette | No change to existing look; safe default |
| **Vellum** | Paler, **lower-contrast** gradient (near-white warm tones) with a soft diagonal sheen; **no grain texture** | Distinguishes "smooth prepared skin" from parchment |
| **Weathered parchment** | Higher-contrast, desaturated gradient + **2–3 extra radial "blotches"** at deterministic positions | Blotch positions can be varied per note from a hash of the note id, so no per-note data is stored |
| **Handmade paper** | Cooler/uneven tint + a low-opacity **fibre-fleck** tile (§5.3) baked into the base | Reads as rough handmade stock |

### 5.2 Edge style

This is the only category that needs a change to **how the paper is painted** (§1.6). Recommended
split: introduce a dedicated paper layer (`::before` on `.note`, or a `.note__paper` child) that
carries the background + border + silhouette; leave `.note` as the (transparent) layout box.

| Edge | Technique | Reasoning |
| --- | --- | --- |
| **Straight** | `border-radius:4px` only, as today | Keeps the current pixel-identical look |
| **Deckled** | Gentle irregular silhouette via `mask-image: url("data:image/svg+xml,…")` (an edge mask tile, 9-slice or stretched) | A **mask** removes the rectangular `border`/`box-shadow` problem; an SVG mask tile is scalable and free |
| **Torn** | Stronger-amplitude mask tile + a soft **inner** shadow line along the torn edge | Amplitude differentiates torn from deckled with the same mechanism |
| **Curled** | A **detail**, not a silhouette change — realised by the independent persisted `curl` toggle: a corner pseudo-element with a diagonal highlight + a small `drop-shadow`, reserved to a corner region | Cheapest to draw; does not require masking, so it composes with **any** edge, not just Straight |

**Caution:** `clip-path: path(...)` is **fixed-size** and does not scale with the note, so it is
unsuitable for a resizable window. `mask-image` with a tile, or `border-image`-style 9-slice, is
the scalable choice. Whichever is used, the silhouette must stay within the window rectangle
(§1.5) so it does not create a large click-blocking transparent halo.

### 5.3 Paper details

| Detail | Technique | Reasoning |
| --- | --- | --- |
| **Surface texture** | One small (~64–128px) tiled SVG data-URI at low opacity on a `::before` layer | One tile, shared by every note and every material → near-zero marginal cost |
| **Visible fibres** | A second small tiled SVG of sparse short strokes at low opacity | Same shared-tile economy; orthogonal to texture (can be on/off independently) |
| **Ageing and stains** | 2–4 `radial-gradient`s positioned via `--stain-x/--stain-y` custom properties; optionally seeded from the note id | No stored data needed; per-note variety for free |
| **Natural shadows and depth** | The existing four-part `box-shadow`, plus an inner top highlight and inner bottom shade; keep within the 12px stage budget | Reuses the working recipe; depth is already tuned |
| **Curled corners** | The independent persisted `curl` toggle: a corner pseudo-element with a diagonal highlight + a small `drop-shadow`, reserved to a corner region (technique in §5.2) | Composes with **any** edge silhouette; does not require masking |

Each detail is its own layer/toggle, so all five persisted toggles — `texture`, `fibres`,
`ageing`, `depth` and `curl` — combine independently with any material and any edge.

### 5.4 Free / open-source and dependency constraints

- **CSS gradients and pseudo-elements** cover material, stains, depth and light/sheen.
- **SVG** (inline `<svg>` in JSX, or a `data:image/svg+xml,…` tile in CSS) covers irregular
  edges and the fibre/texture tiles. The CSP already permits this:
  `img-src 'self' data:`, `style-src 'self' 'unsafe-inline'`
  ([`index.html` L5–L8](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/index.html#L5-L8))
  — **no external origin is reachable at runtime**.
- **Locally bundled assets** should be unnecessary; if a raster texture is ever truly wanted,
  a single small tile bundled into the repo would be the only justified asset. **No paid API,
  subscription or runtime service is required or available.**
- **No new dependency is needed** (the current list is fonts + TipTap + koffi + React,
  [`package.json` L20–L45](file:///c:/Users/Thricey%20Leow/ManuscrIt/package.json#L20-L45)).

### 5.5 Performance with several notes open at once

Each note is **its own transparent, composited window** (one `WS_EX_LAYERED` child of
`Progman`), so painting cost multiplies by the number of open notes. Guidance:

- Avoid **live SVG filters** (`feTurbulence`/`feDisplacementMap` via `filter: url(#…)`) — they
  re-render per window and are the single biggest risk. Prefer **pre-baked tiled textures**.
- Avoid large `filter: blur()` / `backdrop-filter`, which force full-surface GPU passes per
  note; the existing `.note::after` already uses one `mix-blend-mode: multiply` — **keep that
  at one per note**, do not stack more blend modes.
- Prefer **one shared tile** referenced by every note over per-note bitmaps (shared decode,
  shared GPU texture).
- Static `clip-path`/`mask` is fine; **animated** textures or edges are not (repaint storm).
- Keep the paint statically sized to the note; do not introduce per-frame style recalculation
  on resize (the window already reflows on every resize step).

---

## 6. Whether schema changes are needed, and the safest way to introduce them

**Material and edge need no schema change** — `paperMaterial?: string` and `paperEdge?: string`
already exist and are already persisted
([noteFile.ts L72–L73](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/noteFile.ts#L72-L73)).

**The paper details have no home today** and are the only genuinely new data.
**Approved (§9 D1):** `paperMaterial` and `paperEdge` stay the authoritative material and edge
values, and a separate optional `style.paperDetails` object carries the five optional booleans:

```ts
interface PaperDetails {
  texture?: boolean   // surface texture
  fibres?: boolean    // visible fibres
  ageing?: boolean    // ageing and stains
  depth?: boolean     // natural shadows and depth
  curl?: boolean      // curled corner (independent detail; combines with any edge)
}
```

Material and edge are **not** duplicated inside `paperDetails`. Every field is optional and
**absent = default**. The reader/writer helpers follow the existing convention:

- Provide **`paperFromStyle(style)`** and **`withPaper(style, value)`**, mirroring
  `inkFromStyle`/`withInk` and `initialsFromStyle`/`withInitials`
  ([richText.ts L132–L142](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/richText.ts#L132-L142),
  [illuminatedInitials.ts L184–L200](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/illuminatedInitials.ts#L184-L200)).
- **Do not bump `NOTE_SCHEMA_VERSION`** (stay at 1). Reasoning: `parseStoredNote` casts `style`
  through unchanged
  ([noteStore.ts L190, L208](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteStore.ts#L190-L208)),
  the store preserves unknown fields and does not force a version
  ([noteStore.test.mjs L285–L299](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteStore.test.mjs#L285-L299)),
  and a bump would neither be required nor enforced — it would only add a migration path with
  no benefit. (If a bump were ever wanted it would *not* break an equality assertion — the
  harness only checks `Number.isInteger(schemaVersion)`,
  [verify-phase3.mjs L338](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/verify-phase3.mjs#L338) —
  but it is unnecessary.)
- **Normalise at the boundary**, never at the reader: a `normalizePaper` in the main IPC
  handler, exactly as `normalizeInk`/`normalizeInitials` run before the manager
  ([index.ts L163–L176](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L163-L176)),
  so an unknown/garbage value can never clobber the rest of the style.

**Net:** the storage layer, the write queue, the atomic store, the repository and the IPC
plumbing need **no structural change** — only one new IPC channel, one manager setter, one
preload method, one renderer state field, and one shared vocabulary module.

---

## 7. Suggested implementation breakdown for Phases 6C2–6C5

Ordered so each step is independently verifiable and **no step can break Phases 1–6B**.
(These are proposals; **none was begun in 6C1**.)

**Phase 6C2 — Shared paper vocabulary (pure, no Electron, no rendering).**
- New `src/shared/paper.ts`: the id/label lists for the 4 materials, 4 edges and 5 details;
  `normalizePaper`, `paperFromStyle`, `withPaper`; a class-name mapper
  (`paperClasses(appearance)`), mirroring `initialsClasses`.
- New `src/shared/paper.test.mjs`. Run `npm test`, `npm run typecheck`. **No visible change.**

**Phase 6C3 — Persistence and IPC plumbing (no visual change).**
- `note:set-paper` channel in [`index.ts`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts)
  (validate + `normalizePaper`), `noteManager.setNotePaper` using `withPaper`, `noteApi.setPaper`
  in the preload, local `paperChoice` in `NoteWindow`. Round-trips through the existing
  debounced queue. Verify a stored value survives reopen. **No visible change yet.**

**Phase 6C4 — Note-window rendering.**
- Introduce the paper painting layer and the four materials, four edges and five detail
  layers in [`note.css`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css),
  driven by `data-*` + custom properties. Explicitly re-verify: text selection, caret, heading
  drag, toolbar presses and all eight resize grips still work; decoration stays inside the
  12px stage; `.note-editor`'s inherited colour is unchanged (§8).
- Expect a visual check against the live desktop layer before styling is finalised.

**Phase 6C5 — Controls, harness, docs (and optionally dashboard previews).**
- Paper/Edge/Details selects in
  [`FormatToolbar.tsx`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/FormatToolbar.tsx)
  (hidden appropriately, following how the initial-appearance lists hide when mode is "off").
- A new `scripts/verify-phase6c.mjs` in the established CDP style, **plus a re-run of every
  existing harness and `npm test`** (§8).
- README + a Phase 6C report. Dashboard appearance previews (§4) remain optional and, if
  wanted, belong here — never before the note window renders correctly.

---

## 8. Existing tests and regression harnesses that must continue passing

### 8.1 Unit tests — `npm test`

Eleven files, listed explicitly in
[`package.json` L16](file:///c:/Users/Thricey%20Leow/ManuscrIt/package.json#L16). Those most
relevant to paper:

| Test | What it pins down |
| --- | --- |
| [`noteFile.test.mjs`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/noteFile.test.mjs#L59-L69) | `createNoteRecord`/`applyNotePatch` preserve `style` verbatim (`{paperMaterial:'parchment'}`), and `schemaVersion` is `NOTE_SCHEMA_VERSION` |
| [`richText.test.mjs`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/richText.test.mjs#L131-L142) | `inkFromStyle` tolerates a style with only `paperMaterial`; `withInk` preserves `paperMaterial`/`paperEdge`/`pinned` |
| [`illuminatedInitials.test.mjs`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/illuminatedInitials.test.mjs#L205-L218) | `withInitials` preserves `paperMaterial` **and** `paperEdge`; the legacy boolean still works |
| [`noteStore.test.mjs`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteStore.test.mjs#L129-L150) | a style with `paperMaterial` round-trips; `schemaVersion` must be a positive integer but future versions are preserved |
| [`editor.test.mjs`](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/editor.test.mjs#L875) | a stored style (`{inkColour, paperMaterial}`) is left intact by editing |
| `resize.test.mjs`, `library.test.mjs`, `noteLibrary.test.mjs`, `writeQueue.test.mjs`, `autosave.test.mjs`, `dashboardModel.test.mjs` | Geometry, library projection/search, queue and model behaviour that paper work must not touch |

### 8.2 Windows / jsdom harnesses

| Harness | Note-relevant assertions that constrain Phase 6C |
| --- | --- |
| [`verify-phase2.ps1`](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/verify-phase2.ps1) | Window/desktop basics |
| [`verify-phase3.mjs`](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/verify-phase3.mjs) | `Number.isInteger(schemaVersion)`; writes a deliberately corrupt file |
| [`verify-phase4.mjs`](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/verify-phase4.mjs#L366-L403) | `.note__header` is the drag surface; `.note-editor` computed **colour**; `.note-editor__content` present and editable; toolbar not in the body |
| [`verify-phase5.mjs`](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/verify-phase5.mjs#L328-L391) | `.illuminated-initial` computed colour/border; `.note-editor` colour; `.note__header .format-toolbar`; writes a note JSON then reloads it |
| [`verify-phase6b2.mjs`](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/verify-phase6b2.mjs) | Library IPC |
| [`verify-phase6b3.mjs`](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/verify-phase6b3.mjs#L468-L531) | Dashboard DOM: `.dash-card__title/__state/__excerpt`, `.dash-empty__heading`, `.dash-notice__text`, `.dashboard__title`, `.dash-search__input`, `.dashboard__toolbar .dash-button--primary` |
| [`dashboard-render-check.mjs`](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/dashboard-render-check.mjs#L206-L236) (jsdom) | Same `.dash-card__*` / `.dash-empty` / `.dashboard__status--muted` / `.dash-notice--error` selectors |

### 8.3 Invariants Phase 6C must not break

1. **Do not rename** `.note`, `.note__body`, `.note__header`, `.note__footer`,
   `.note-editor`, `.note-editor__scroll`, `.note-editor__content`, `.illuminated-initial*`,
   `.format-toolbar`, or `.note__handle`.
2. **Do not change the inherited colour on `.note-editor`** — phase 4 and 5 harnesses read its
   computed `color` and expect exactly the stored ink.
3. **Keep the formatting toolbar in the header** (`.note__header .format-toolbar` is asserted).
4. **Do not move the resize grips** off `z-index:3` or change their offsets.
5. **Do not rename the dashboard card classes** if previews are added later.
6. **Do not alter `schemaVersion` semantics** (stay at 1; unknown fields preserved).
7. **Do not weaken or remove any existing test or harness** to make new work pass.

---

## 9. Approved design decisions and compatibility rules

These are the **approved outcomes** of the Phase 6C1 review. They supersede the draft
recommendations previously listed in this section and are the binding brief for Phases 6C2–6C5.

### 9.1 Approved decisions (D1–D9)

| # | Decision | **Approved outcome** |
| --- | --- | --- |
| **D1** | Storage shape for the paper *details* | **Keep `style.paperMaterial` and `style.paperEdge` as the authoritative material and edge values.** Add a separate **optional `style.paperDetails`** object containing the optional booleans `texture`, `fibres`, `ageing`, `depth` and `curl`. **Do not duplicate material or edge inside `paperDetails`.** |
| **D2** | Value model for materials/edges | **Closed ID vocabularies**, with values **normalised at the write boundary** (the existing `normalizeInk`/`normalizeFontStack` precedent). |
| **D3** | Edge rendering technique | **Scalable SVG masks** for irregular edges. **Validate the technique at the minimum and maximum note sizes before finalising it**; keep the fill, border and shadow on **separate layers if necessary**. |
| **D4** | Curled corners | An **independently enabled detail**, persisted as the **`curl` boolean in `style.paperDetails`**, that can be **enabled alongside any selected paper edge**. It is not a silhouette of its own, so `curl` composes with Straight, Deckled or Torn. |
| **D5** | Can an edge extend outside `.note`? | **No** — keep **all** paper effects inside the existing note/window bounds. |
| **D6** | Where the appearance controls live | The **note's own formatting toolbar**. |
| **D7** | Dashboard appearance previews | **Deferred** (not part of Phase 6C). |
| **D8** | Texture/fibre delivery | **Small reusable SVG texture/fibre patterns.** **Do not assume decoded textures are shared between separate Electron renderer processes.** |
| **D9** | Performance budget | **Prefer static effects; avoid expensive live filters or animation.** |

### 9.2 Approved defaults and compatibility rules

1. **Default appearance is unchanged.** Existing and newly created notes retain the current
   appearance by default, **pixel-identical to the current rendering**.
2. **Old files render as before.** Missing appearance fields in older note files render with the
   existing appearance.
3. **Unknown values: preserve on disk, default on screen, normalise on write.** Unknown stored
   values are **preserved in JSON but fall back to safe defaults when rendered**; values are
   **normalised when a user writes a new setting**.
4. **Stains are deterministic.** Derive stain placement **deterministically from the note ID**;
   **do not store random stain coordinates**.
5. **Baseline effects stay.** Keep the **existing vignette and basic shadow as part of the
   baseline** appearance. The new detail settings (`ageing`, `depth`, `curl`, and the rest)
   control **additional** effects rather than removing the baseline.

### 9.3 Previously open questions — now resolved

| Question | Resolution |
| --- | --- |
| Should the default appearance change? | **No.** Approved rule 1 — today's rendering is the pixel-identical default for both existing and new notes. |
| Should unknown stored values be corrected or preserved? | **Both, in the right places.** Approved rule 3 — preserve in JSON, fall back to defaults when rendered, normalise on write. |
| Per-note stain variety: derived or stored seed? | **Derived.** Approved rule 4 — deterministic from the note ID; no stored coordinates. |

No design decision from §9.1–§9.3 remains open. The only outstanding *work* items are the
D3 size-validation of the SVG mask technique and the concrete ID/label lists for each closed
vocabulary — both are Phase 6C2 implementation tasks, not open questions.

---

## Inspection complete

The existing architecture is **unusually well prepared** for this work:

- Material and edge already have **reserved, persisted** fields
  ([noteFile.ts L72–L73](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/noteFile.ts#L72-L73)).
- The store **preserves unknown style fields** and does not force a schema version
  ([noteStore.ts L190, L208](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/noteStore.ts#L190-L208)),
  so **no migration is required**.
- The write path already has the exact **spread-preserving, normalise-at-the-boundary** pattern
  to copy (`withInk`/`withInitials`,
  [richText.ts L140–L142](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/richText.ts#L140-L142)).
- A **decoration layer that steals no input already exists** (`.note::after`,
  [note.css L57–L65](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L57-L65)),
  proving the technique.
- The CSP already allows inline styles and `data:` images, so **no dependency and no asset
  download is needed** ([index.html L5–L8](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/index.html#L5-L8)).

The genuine new work is confined to: **one shared vocabulary module**, **the paper painting
layer in `note.css`**, and **toolbar controls** — plus the approved decision list (§9, D1–D9).
The panel's, dashboard's (`?dashboard=1`) and every existing harness's assertions must remain
green throughout.

**No source file, CSS, test, script, dependency or schema was modified during this
inspection.** The Phase 6C1 decisions are approved (§9); Phase 6C2 may proceed against them
once this report is confirmed.
