# Phase 7B — Paper Rendering Simplification Report

**Status:** documentation update only. No application code, CSS, tests, assets, dependencies,
package scripts or note data were modified. Nothing was created or downloaded. Nothing was
committed.

**Revision note.** This report was **updated on 24 December 2026** to record the agreed final
design. **Section 1 is authoritative.** Sections 2–4 keep the *verified* findings from the
previous revision (the "before" state) and are retained for context; where an earlier
recommendation in this report conflicts with Section 1, Section 1 wins and the conflict is
called out inline (and summarised in Appendix C).

**Second update — Final Review Clarifications (§1A).** Three clarifications were agreed at final
review and are recorded in **§1A**. Item **§1A.1** specifies a **material-only** write that
preserves legacy `paperEdge`/`paperDetails`; **§1A.2** resolves the earlier IPC/type
contradiction by stating one consistent approach (the IPC is **adapted**, not unchanged); and
**§1A.3** strengthens the Phase 7D verification to test **real Electron window geometry**. The
resulting changes to **§7–§9** are marked inline with **“Changed by §1A”**.

**How to read this report — three labels are used throughout:**

- **[VERIFIED]** — describes the current code, confirmed by inspecting the repository.
- **[AGREED]** — the agreed final design (Section 1).
- **[PROPOSED — needs testing]** — an implementation suggestion not yet validated.

---

## 1. Final Design Decisions — 24 December 2026  [AGREED]

This section supersedes all earlier recommendations in this report where they differ.

### 1.1 The note window *is* the parchment  [AGREED]

- The **entire rectangular note window is the parchment**. There is no separate inset
  surface, no margin, no surrounding background and **no visible frame**.
- The paper texture **fills the whole window edge to edge**.
- There are **four selectable materials**: **aged parchment**, **vellum**,
  **weathered parchment** and **handmade paper**.
- Each material uses **one seamless repeating paper texture image**. The material image
  *is* the paper's character — nothing else is composited on top of it.
- The texture **must resize correctly without revealing transparent wallpaper gaps**: when a
  note grows or shrinks, the paper must still cover the whole window with no transparent
  strip and no visible seam.

*Consequences for the renderer (deferred to Phase 7D, listed here for clarity):* the current
`.stage` 12px shadow padding, the inset `::before` surface, the 1px border and the 4px corner
radius are all part of the old "sheet sitting on a surface" model and are **retired**. The
paper becomes a plain rectangle filling the window.

### 1.2 Physical-paper effects are removed  [AGREED]

The final design has **no simulated physical edges and no simulated depth**. The following are
removed from the future implementation:

- Deckled and torn edges.
- Curled corners.
- Drop shadows and inner shadows.
- SVG edge masks.
- Decorative borders and ornaments.
- The separate **texture**, **fibres**, **ageing** and **depth** toggles.

> **Conflict with the previous revision.** The previous revision kept *three selectable edges*
> (Straight / Deckled / Torn), kept an always-on drop shadow, and kept the edge-mask technique.
> **All of that is obsolete** — there is now **one selectable axis (Material)** and no edge or
> shadow rendering. See Appendix C.

### 1.3 A compact dropdown writing-tools palette  [AGREED]

The permanently visible formatting bar and the separate paper-appearance popover are replaced
by **one compact dropdown writing-tools palette**.

Interaction:

1. A clean parchment note is displayed (no permanently visible toolbar).
2. A small, subtle **quill / writing-tools button** sits in the **top-right corner** of the note.
3. Clicking it opens a **floating palette over the parchment, below the button**.
4. Clicking outside or pressing **Escape** closes it.
5. The note **remains editable when the palette is closed**.
6. The palette is **part of the existing Electron note window**, not a separate native window.

The palette **consolidates these existing controls** (see §2.5 for the verified current
toolbar):

- Bold, italic, underline and strikethrough.
- Bulleted and numbered lists.
- Font selection.
- Whole-note default ink colour.
- Selected-text ink colour.
- Illuminated initial settings.
- **Paper material selection.**

Constraints:

- **Preserve existing TipTap behaviour, text selection, persistence and autosave.**
- **Do not create duplicate editor state or persistence systems** — the palette reuses the
  existing `editor.chain()…` commands, the existing `noteApi.setInk` / `setInitials` IPC, the
  **adapted material-only `setPaper`** (§1A.2), and the existing autosave queue.
- The **Edge** and **Details** sections of the old popover are dropped (edges are retired;
  details are retired).
- The existing close-on-outside-press / Escape behaviour (already implemented for the paper
  popover, see §2.5) is the model to keep — extended so the whole palette behaves the same way.

### 1.4 Backward compatibility  [AGREED]

- Keep existing note files **readable**.
- **Preserve existing material IDs** where practical.
- **Continue accepting legacy edge values**, including `curled`.
- **Ignore retired edge and detail settings during rendering.**
- **Do not rewrite old notes merely because they contain retired settings.**
- **Preserve unrelated note settings and content.**
- **Avoid unnecessary schema changes.**

### 1.5 Implementation sequence  [AGREED]

The implementation is split into five phases (replacing the previous stage list, see §7):

| Phase | Goal |
| --- | --- |
| **7C — Asset sourcing** | Source or prepare **four properly licensed seamless paper textures**. |
| **7D — Full-window paper renderer** | Replace the current CSS/SVG paper renderer with the four material images. Remove edge and shadow rendering. |
| **7E — Dropdown writing-tools palette** | Consolidate the permanent formatting toolbar and the paper-appearance popover into one floating palette. |
| **7F — Integration** | Verify material changes, text formatting, text selection, illuminated initials, persistence and backward compatibility. |
| **7G — Final verification** | Run automated tests and Windows desktop integration checks. |

No concrete technical reason was found in the current architecture to reorder these phases.

---

## 1A. Final Review Clarifications — 24 December 2026  [AGREED]

Three clarifications were agreed at final review. They refine Section 1. Items **§1A.1** and
**§1A.2** correct assumptions in the earlier revision; **§1A.3** strengthens the Phase 7D
verification. The knock-on edits to **§7–§9** are marked **“Changed by §1A”**.

### 1A.1 A material change must preserve legacy edge and detail fields  [AGREED]

**The problem, verified.** The current writer replaces the **whole** appearance.
`withPaper(style, appearance)` runs `normalizePaper(appearance)` and then writes **all three**
fields — `paperMaterial`, `paperEdge` **and** `paperDetails`
([paper.ts L298-306](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/paper.ts#L298-L306)).
`normalizePaper` fills any missing axis with the **default**
([paper.ts L252-267](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/paper.ts#L252-L267)),
so a material-only change that omits the other axes silently **resets** them: the edge becomes
`straight` and every detail becomes `false`. That violates the backward-compatibility rule
(§1.4, §6) — an old note's `paperEdge: "curled"` and its `paperDetails` must survive a material
change **untouched**.

**Agreed implementation — a material-only write.**

1. **A material-only style writer**, added to the same shared module
   (`src/shared/paper.ts`), with no new dependency:

   ```ts
   // Write ONLY the material. Every other field is carried across verbatim.
   export function withPaperMaterial(style: NoteStyle | undefined, material: unknown): StyleWithPaper {
     const next = isPaperMaterial(material) ? material : DEFAULT_PAPER_MATERIAL
     return { ...(style ?? {}), paperMaterial: next }
   }
   ```

   Spreading `style` carries `paperEdge`, `paperDetails`, the ink, the font, the illuminated
   initials, the pinning and any future field across **verbatim** — including a legacy `curled`
   edge and any detail shape — because nothing but `paperMaterial` is read or written. Edge and
   details are **not** normalised here, so they cannot be rewritten as a side effect. (The
   existing `withPaper` may be kept for other callers or removed; it is no longer used by the
   material path.)

2. **A material-only manager function**, `setNotePaperMaterial(noteId, material)`, mirroring
   `setNotePaper` but using `withPaperMaterial`
   (compare [noteManager.ts L436-447](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L436-L447)).
   It calls the **same** `repo.update(noteId, { style: … })`, so it travels the **same debounced
   autosave queue** — **no second persistence or autosave system** is introduced.

3. **Opening or rendering never writes** (already true today, and preserved). Rendering reads
   through `paperFromStyle`, which is a pure read
   ([paper.ts L278-285](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/paper.ts#L278-L285));
   the only writer is the manager function, invoked solely from the IPC handler. A legacy note
   is therefore displayed exactly as stored and left on disk untouched **until the user actually
   changes the material** — satisfying “do not rewrite old notes merely because they are opened
   or rendered”.

### 1A.2 One consistent IPC and type transition  [AGREED]

**The contradiction being resolved.** The previous revision claimed the IPC “does not need to
change” while also proposing a single-axis vocabulary and a smaller payload. Both cannot be
true: if the payload or the method signature changes, the IPC **has** changed. This subsection
states one consistent approach.

**Verified current surface.** `noteApi.setPaper(paper: PaperAppearance): Promise<SetPaperResult>`
sends `note:set-paper` with `{ paper }`
([preload/index.ts L81-82](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/preload/index.ts#L81-L82));
the main handler forwards `payload.paper` to `setNotePaper`
([main/index.ts L184-189](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L184-L189));
the manager returns `{ ok: true, paper: paperFromStyle(next.style) }`. `PaperAppearance` is
`{ material, edge, details }` ([paper.ts L179-183](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/paper.ts#L179-L183))
and `SetPaperResult.paper` is that type ([notes.ts L84-90](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/notes.ts#L84-L90)).

**Agreed transition — adapt the existing method; do not add a new channel or persistence.**

- **Keep** the channel `note:set-paper` and the method name `noteApi.setPaper`. No new channel,
  no new persistence path, and no change to how the note is resolved (`noteIdForEvent`) or how
  the write is stored (`repo.update` → the existing autosave queue).
- **Narrow the payload type** `PaperAppearance` to the single axis — `{ material: PaperMaterialId }`
  (rename to `PaperMaterial` for clarity). `SetPaperResult.paper` becomes the same shape.
- **Swap the main-process writer** from `withPaper` to `withPaperMaterial` (§1A.1), so the write
  touches only `paperMaterial`.
- The renderer sends `noteApi.setPaper({ material })` through the existing
  `handlePaperChange` / `PaperSaveState` bookkeeping
  ([NoteWindow.tsx L271-303](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L271-L303),
  [paperAppearance.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/paperAppearance.ts)).

**Therefore the IPC is *adapted*, not unchanged.** The channel and the method survive
unchanged; the **payload type, the `SetPaperResult.paper` type, and the main-process writer all
change**. The earlier statement that “the IPC surface does **not** need to change” is
**withdrawn**. This is a small, additive-compatible change that reuses the entire existing
IPC/autosave architecture — it is **not** a second persistence system.

*Alternative considered and rejected:* a brand-new `noteApi.setMaterial` on a new
`note:set-material` channel. It would also work, but adds a channel for no benefit, so adapting
`setPaper` is preferred.

### 1A.3 Full-window verification must test real window geometry  [AGREED]

Phase 7D removes the 12px `.stage` shadow padding, so the paper is expected to reach the actual
window edges (§1.1). **CSS element bounds alone cannot prove that.** The verification must check
the **real Electron window geometry** against the **rendered paper**, using the native bounds
already exposed by `desktopIntegration` (`getBoundsNative`) together with the CDP target list —
the same technique `smoke.mjs` already uses. The required checks are specified in **§9.1** and
belong to Phase 7D (build) and 7G (final proof).

---

## 2. Verified current implementation — how paper is drawn today  [VERIFIED]

> This section is the "before" state and is retained from the previous revision. It is the
> basis for Phase 7D. It does not describe the final design.

### 2.1 Where the paint lives

Every visible part of the paper is drawn on **one decorative layer**, `.note__paper`, which is
absolutely positioned behind the text and never takes input
([note.css L72-113](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L72-L113)).
It is split into three painted surfaces:

| Surface | Paints | Reference |
| --- | --- | --- |
| `.note__paper` | Outer drop shadow; for irregular edges, a `drop-shadow` that follows the silhouette | [note.css L72-90](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L72-L90) |
| `.note__paper::before` | The material fill, the optional detail layers, the 1px border, the inner shadows, and the edge silhouette (as a mask) | [note.css L92-113](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L92-L113) |
| `.note__paper::after` | The independent "curled corner" | [note.css L229-247](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L229-L247) |
| `.note::after` | A worn, darkened-edge vignette (`mix-blend-mode: multiply`) over the whole note | [note.css L250-258](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L250-L258) |

The window itself is a transparent, frameless Electron window; `.stage` keeps a 12px band of
transparent padding around the note so the drop shadow stays inside the window
([note.css L27-32](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L27-L32)).

### 2.2 Everything that is painted, in one place

**Four materials** — each is a stack of CSS gradients (and, for one, an inline SVG tile):

| Material | Recipe | Reference |
| --- | --- | --- |
| `aged-parchment` (default) | 2 radial gradients + 1 linear gradient | [note.css L117-122](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L117-L122) |
| `vellum` | 1 linear sheen + 1 radial highlight + 1 linear | [note.css L125-130](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L125-L130) |
| `weathered-parchment` | 3 per-note stain radials + 1 radial + 1 linear | [note.css L133-140](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L133-L140) |
| `handmade-paper` | 1 inline data-URI SVG fleck tile + 1 radial + 1 linear | [note.css L143-148](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L143-L148) |

Each material writes a single custom property `--paper-material`. The layers are composed in a
**static `background-image` list** whose entries are `none` unless the matching class is present
([note.css L108-113](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L108-L113)):

```css
background-image:
  var(--paper-ageing, none),
  var(--paper-fibres, none),
  var(--paper-texture, none),
  var(--paper-material, none);
```

**Two irregular edges** — `deckled` and `torn` — each reshape the `::before` silhouette with a
stretched inline SVG mask (`mask-image: var(--edge-mask)`, `mask-size: 100% 100%`,
`preserveAspectRatio="none"`), hand-authored in a 0–100 viewBox
([note.css L165-196](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L165-L196)).
Masking clips `box-shadow`, so the shadow is swapped for a wrapper `drop-shadow`.

**Five details** — independent on/off switches:

| Detail | Technique | Reference |
| --- | --- | --- |
| `texture` | inline data-URI SVG speckle tile | [note.css L200-202](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L200-L202) |
| `fibres` | inline data-URI SVG stroke tile | [note.css L205-207](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L205-L207) |
| `ageing` | 3 radial stains at per-note anchors | [note.css L211-216](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L211-L216) |
| `depth` | replaces the `::before` `box-shadow` with a 4-part shadow | [note.css L220-226](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L220-L226) |
| `curl` | a `::after` corner gradient + `drop-shadow` | [note.css L230-247](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L230-L247) |

### 2.3 The custom properties, pseudo-elements, filters and blends  [VERIFIED]

- **Custom properties:** `--paper-material`, `--paper-texture`, `--paper-fibres`,
  `--paper-ageing`, `--edge-mask`, and the six deterministic stain anchors
  `--stain-1-x/-y`, `--stain-2-…`, `--stain-3-…`
  ([note.css L81-89](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L81-L89),
  [note.css L104](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css#L104)).
- **Pseudo-elements:** `.note__paper::before`, `.note__paper::after`, `.note::after`, and
  (unrelated to paper) `.illuminated-initial::after`.
- **Filters:** `filter: drop-shadow(...)` on the masked wrapper (edge) and on the curled corner.
- **Blends:** `mix-blend-mode: multiply` on the worn-edge vignette.
- **Data-URI images:** five inline SVGs — the handmade fleck tile, the texture speckles, the
  fibres strokes, and the deckled and torn masks.
- **Shadows:** the outer note shadow (2 layers), the inner parchment shadow (2 layers), the
  `depth` override (4 layers), and the popover/panel shadows.

### 2.4 The CSS class contract  [VERIFIED]

`paperClasses()` in [paper.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/paper.ts#L323-L332)
emits exactly this shape, which the stylesheet keys off:

```
paper-material--<material-id>  paper-edge--<edge-id>  paper-detail--<detail-id> (only when on)
```

`paperSurface.test.mjs` asserts that **every** class this function can emit has a matching rule
in `note.css` (including every `paper-detail--*`), and it pins the exact Phase-5 gradient hex
values and the deckled/torn path shape
([paperSurface.test.mjs L101-138](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/paperSurface.test.mjs#L101-L138)).
That test is a rewrite target for Phase 7D.

### 2.5 The two control surfaces being consolidated  [VERIFIED]

The final design replaces **both** of these with one palette:

1. **The permanently visible formatting bar** — `FormatToolbar`, rendered above the editor in
   every note ([FormatToolbar.tsx L136-396](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/FormatToolbar.tsx#L136-L396)).
   It contains: bold/italic/underline/strikethrough; bullet and numbered lists; a **Font**
   `<select>`; eight **selection-ink** swatches plus a "clear" swatch; a **Note ink**
   `<select>` (the whole-note default); the **Initial** controls (mode + colour treatment +
   size + lettering face); and a **Paper appearance** button that toggles the popover.
2. **The paper-appearance popover** — `PaperAppearancePopover`, a dialog that is a child of
   `.note` (not of the toolbar, because the toolbar's parent clips overflow)
   ([PaperAppearancePopover.tsx L66-171](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/PaperAppearancePopover.tsx#L66-L171)).
   It contains the **Material** grid (4), the **Edge** grid (3) and the **Details** toggles (5).

Two behaviours already exist and should be carried into the palette:

- The toolbar keeps the editor selection alive on button press via `keepSelection`
  (`event.preventDefault()` in `onMouseDown`), used on every button but **never** on a
  `<select>` ([FormatToolbar.tsx L72-74](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/FormatToolbar.tsx#L72-L74)).
- The popover closes on an outside press or Escape via a `document` listener, and the popover
  stops its own pointer-downs from reaching that listener
  ([NoteWindow.tsx L123-135](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L123-L135)).

The note window's header already places controls in a top-right action row
(`note__header-actions`), currently holding the `+` (create note, a temporary development
control) and `×` (close) buttons
([NoteWindow.tsx L353-374](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L353-L374)).
The quill button described in §1.3 belongs at that top-right corner.

---

## 3. Verified current implementation — appearance and persistence flow  [VERIFIED]

> **Retained, not replaced.** The final design (Section 1) does **not** change the IPC,
> persistence or restore paths described below — only the *shape* of the payload shrinks
> (no edge, no details) and the UI that drives it is consolidated.

### 3.1 The shape of the stored appearance

Three axes are stored on the note's `style` object, independently
([paper.ts L10-29](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/paper.ts#L10-L29)):

- `style.paperMaterial` — one of `aged-parchment` | `vellum` | `weathered-parchment` | `handmade-paper`
- `style.paperEdge` — one of `straight` | `deckled` | `torn` | `curled` (`curled` is a legacy
  vocabulary value, never offered)
- `style.paperDetails` — five optional booleans: `texture`, `fibres`, `ageing`, `depth`, `curl`

`PaperAppearance` in the renderer is `{ material, edge, details }`, always fully normalised
([paper.ts L179-183](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/paper.ts#L179-L183)).

### 3.2 How a selection travels

1. **UI.** The popover's Material grid, Edge grid and Details toggles call `onChange` with a
   **complete** appearance built from the current one
   ([PaperAppearancePopover.tsx L84-169](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/PaperAppearancePopover.tsx#L84-L169)).
   The helpers `setMaterial` / `setEdge` / `setDetail` / `toggleDetail` guarantee only the
   chosen axis changes ([paperAppearance.ts L46-67](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/paperAppearance.ts#L46-L67)).
2. **Preview + save.** `handlePaperChange` previews immediately (a local `paperChoice`) and
   sends the whole appearance through `noteApi.setPaper`
   ([NoteWindow.tsx L271-303](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx#L271-L303)).
   Save replies are folded into `PaperSaveState` bookkeeping so a failure rolls back to the
   last *accepted* appearance and out-of-order replies are handled
   ([paperAppearance.ts L108-175](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/paperAppearance.ts#L108-L175)).
3. **IPC.** Preload exposes `noteApi.setPaper(paper)`
   ([preload/index.ts L81-82](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/preload/index.ts#L81-L82));
   the main process handles `note:set-paper`, resolving the note from the **sender window**
   (never from renderer input)
   ([main/index.ts L184-189](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts#L184-L189)).
4. **Persistence.** `setNotePaper` normalises the payload and writes **only** `paperMaterial`,
   `paperEdge`, `paperDetails` via `withPaper`, preserving ink, font, initials, pinning and any
   future field
   ([noteManager.ts L436-447](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts#L436-L447),
   [paper.ts L298-306](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/paper.ts#L298-L306)).
   The write goes through the existing debounced autosave queue; **nothing is echoed back**.
   **→ Changed by §1A.1:** this whole-appearance write is **superseded for material changes**.
   A material-only write uses `withPaperMaterial`, which writes **only** `paperMaterial` and
   leaves `paperEdge`/`paperDetails` — including legacy values such as `curled` — untouched.
5. **Restore on reopen.** `paperFromStyle(style)` reads the three fields back, filling any
   missing or unknown value with the default (`aged-parchment` / `straight` / all-off)
   ([paper.ts L252-285](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/paper.ts#L252-L285)).
   The stain anchors are re-derived from the note id (`stainVars`) so they are stable across
   reopenings ([paperSurface.ts L89-96](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/paperSurface.ts#L89-L96)).

### 3.3 The persisted schema

`NoteStyle` is an open, extensible object; the paper fields are already optional strings/object
([noteFile.ts L71-78](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/noteFile.ts#L71-L78)).
`schemaVersion` is `1`, and there is a `normalizeDoc` migration path for the *body*, but the
paper fields themselves need no version bump to be tolerated going forward.

### 3.4 What the tests and harnesses currently pin  [VERIFIED]

- `src/shared/paper.test.mjs` — vocabularies, defaults, normalisation, `withPaper`,
  `paperClasses`, immutability.
- `src/renderer/src/paperAppearance.test.mjs` — the per-axis helpers plus the save bookkeeping.
- `src/renderer/src/paperSurface.test.mjs` — stain derivation **and** the stylesheet contract
  (every class has a rule; the exact Phase-5 gradients; the deckled/torn shapes).
- `src/main/storage/autosave.test.mjs` — a `setPaper` reproduction and the on-disk shape,
  including `paperDetails`.
- `scripts/verify/paper.mjs` — end-to-end: §1 IPC/persistence, §2 rendering (materials, edges,
  the five details, deterministic stains, layer bounds), §3 the popover.

---

## 4. Sources of unnecessary complexity  [VERIFIED / analysis]

1. **Everything is composited from primitives.** Four materials + two masks + five details are
   drawn from ~20 gradients, 5 inline data-URI SVGs, 3 pseudo-elements, 6 shadow declarations,
   a `filter`, and a `mix-blend-mode`. Nothing is a real asset.
2. **A static four-layer `background-image` list** whose "empty" entries are `none`, combined
   with `background-size`/`background-repeat` that must stay meaningful for both the tiling SVGs
   *and* the gradients. The single most fragile construct in the file.
3. **Five independent detail toggles** that are individually tested, styled, persisted and
   offered — but texture/fibres/ageing really *are* the material, and depth really *is* the
   baseline shadow.
4. **Per-note stain derivation** (`paperSurface.ts`: FNV-1a hash + mulberry32 PRNG + 6 custom
   properties) exists **only** so the ageing/weathered stains differ per note — a consequence of
   drawing stains in CSS instead of using a material image.
5. **The `curled` edge is a vocabulary value that paints nothing**, kept only for backward
   compatibility, while the *look* is a separate `curl` detail — two concepts, one word.
6. **Two redundant `drop-shadow`s and a shadow-swap dance** exist because `mask-image` clips
   `box-shadow`; the straight case and the irregular case use different techniques.
7. **The stylesheet-contract test** couples the suite to exact gradient hex values and
   hand-written path data, so any visual change forces a test rewrite.

The final design (Section 1) removes the root cause of items 1–6: there is now **one axis**
(Material) rendered from **one image**, with **no masks, no shadows and no detail toggles**.

---

## 5. Recommended architecture and asset specifications

> **Phase 7C is the sourcing phase.** No assets are created or imported in this report.

### 5.1 The simplified renderer  [AGREED]

```
.note                 -> the parchment rectangle, filling the whole window
.note__paper (or the note background itself)
                      -> ONE seamless texture image per material, edge to edge
```

- **Material** → `background-image: url(<material>.webp)` with `background-repeat: repeat` and a
  **fixed `background-size` in CSS pixels** (plus a `background-color` fallback).
- **No edge mask, no drop shadow, no inner shadow, no border, no corner radius** (§1.2).
- Because the material is a **repeating texture at a fixed size**, it fills any note size
  **without being stretched**, so the fibre pattern is never distorted and there is never a
  transparent gap (`repeat` covers the whole box). This directly satisfies the §1.1 requirement
  that the texture "resize correctly without revealing transparent wallpaper gaps".

> **Obsolete from the previous revision.** The earlier recommendation to keep *three edges as
> SVG masks* and *an always-on depth shadow* is **retired** (Appendix C). There is now a single
> axis, and no mask/shadow layer.

### 5.2 Material textures — 4 files  [AGREED for sourcing · PROPOSED — needs testing]

| Requirement | Recommendation |
| --- | --- |
| Type | **Seamless / tileable** square texture (edges must join without a visible seam) |
| Count | **4** — `aged-parchment`, `vellum`, `weathered-parchment`, `handmade-paper` |
| Intrinsic size | Author at **1024×1024 px**, displayed at `background-size: 512px 512px` (2× for HiDPI) |
| Format | **WebP**, sRGB. Lossy ≈ 80 is fine for grain; lossless if the file is small and flat |
| Transparency | **None** — fully opaque (a `background-color` sits behind as a fallback) |
| Look | Light-valued (L ≳ 0.75), low local contrast, **flat and evenly lit** — no baked drop shadows, vignettes, stains or lighting falloff (those would tile visibly) |
| Distinctness | The four must read as *clearly different* at 180×140: aged parchment = warm tan; vellum = pale, near-white; weathered = desaturated, mottled; handmade = cool, slightly speckled/fibrous |
| Filenames | `src/renderer/src/assets/paper/materials/aged-parchment.webp` (etc.) |
| Fallback per material | Keep one base hex each (e.g. `#e6d3a3`, `#f6efdd`, `#d3c49c`, `#e4dac1`) as `background-color` |
| Budget | ≤ ~150–300 KB each; the whole set under ~1 MB |

**Why seamless tiles, not complete sheets** *(this recommendation is unchanged and still
holds):* stretching a single photograph of a sheet (`background-size: 100% 100%` or `cover`)
visibly elongates the grain and is worst at the size extremes (180×140 and 900×700), and it
needs a multi-megapixel image per material that **every** note window must decode. A seamless
tile repeats at 1:1, so nothing smears and memory stays low. The only cost is that a very large
note shows the pattern repeat — for subtle paper grain this is far less noticeable than
stretching.

### 5.3 How the texture scales at the extremes  [PROPOSED — needs testing]

- **Never scaled.** A 180 px note shows a crop of one tile; a 900 px note shows ~1.8 tiles
  across. Pick a tile size (~512 CSS px) that reads well at 180 px *and* does not repeat
  distractingly at 900 px.
- **HiDPI.** The 2× rule (§5.2) keeps the tile crisp on high-density displays.
- Because the note has **no mask and no shadow**, the texture must reach the window edges
  exactly (no inset), so a transparent strip can never appear.

### 5.4 Sourcing checklist (hand to the owner)  [AGREED]

- [ ] **4 seamless square material textures**, ~1024×1024 px, WebP, opaque, flat lighting, light
      + low-contrast, visually distinct, **seam-verified** (tile 2×2 and check the join).
- [ ] Confirm **licensing / attribution** for every texture (must ship under the project's
      MIT-compatible terms).
- [ ] Confirm **no baked shadows / vignettes** in the textures (they break tiling).
- [ ] Confirm the four materials are **distinguishable at 180×140** and at 900×700.

*(No edge assets are required — edges are retired. Appendix B lists the four files.)*

---

## 6. Backward-compatibility strategy  [AGREED]

Nothing in this phase touches the schema or any stored file. The following is the
recommendation for the implementation phases; it is deliberately conservative and follows the
rule: **tolerate, don't rewrite.**

| Stored value | What it is | Handling |
| --- | --- | --- |
| `paperMaterial`: `aged-parchment` / `vellum` / `weathered-parchment` / `handmade-paper` | The 4 material ids | **Keep unchanged.** Same ids, now mapping to images. No migration. |
| `paperMaterial`: missing / unknown | Older note, or hand-edited | Falls back to `aged-parchment`. **Keep.** |
| `paperEdge`: `straight` / `deckled` / `torn` / `curled` | Edge values (the whole edge axis is retired) | **Keep accepting all of them; ignore them during rendering.** Never offer edges. **Do not rewrite** a note merely because it stores an edge — `curled` included. |
| `paperEdge`: missing / unknown | Older note | Falls back to `straight`; ignored anyway. **Keep.** |
| `paperDetails`: `{ texture, fibres, ageing, depth, curl }` | The retired toggles | **Ignore them** — read past them, do not apply them, do not offer them. Leave the field in existing files untouched. A later phase may drop it on the next genuine write, or leave it inert. |
| A note with **no** paper fields at all | Pre-Phase-6C note | Reads as the default. **Keep.** |

**Concrete compatibility requirements for the implementation phases:**

1. `paperFromStyle()` must still return a usable material for a note carrying any of
   `paperEdge: 'curled'`, `paperDetails: {...}`, or unknown/missing values.
2. `withPaperMaterial()` (the material-only writer, §1A.1) must not throw on, or write through,
   an untrusted value — the "validate then write" rule stays — and must **leave `paperEdge` and
   `paperDetails` exactly as they were**, including legacy values.
3. A note stored by an earlier phase must open and render (with the new material rendering)
   without any migration step — verified by an integration test that seeds a legacy `style` and
   opens the note.
4. **Changing a material must not rewrite the retired fields.** After a material change on a note
   that stores `paperEdge: 'curled'` and a `paperDetails` object, those two fields must still be
   present and unchanged on disk (see §1A.1 and the §9 risk table).

`schemaVersion` does **not** need to change, because `style` is an open object and the paper
fields are optional. If a later phase decides to physically remove `paperEdge`/`paperDetails`,
that change should bump the schema version and ship with a test that proves old files still open.

---

## 7. Implementation phases  [AGREED]

> **Changed by §1A:** the phase contents below incorporate the final-review clarifications.
> 7D gains the material-only write and the full-window geometry verification; 7E sends
> material-only payloads through the adapted `setPaper`; 7G runs the §9.1 geometry checks.

Replaces the previous stage list (Appendix C). Each phase is independently verifiable and
leaves the app working.

**7C — Asset sourcing.** Source or prepare the four properly licensed seamless paper textures
(§5.2, §5.4). No code changes. Deliverable: four WebP files under
`src/renderer/src/assets/paper/materials/`.

**7D — Full-window paper renderer.** Replace the current CSS/SVG paper renderer with the four
material images (§5.1). **Remove edge and shadow rendering**: the deckled/torn masks, the curl
`::after`, the `drop-shadow`s, the inner shadow, the border, the corner radius and the vignette.
Retire the five detail toggles from the rendering. Make the paper fill the whole window with no
inset. Simplify the shared vocabulary to the single Material axis (tolerating legacy values,
§6). **Changed by §1A:** add the **material-only writer** `withPaperMaterial` + the
`setNotePaperMaterial` manager path (§1A.1), swap the main handler to it, and **verify real
window geometry** (§1A.3 / §9.1) — paper to all four edges, native bounds agreement, and no
wallpaper at 180×140 and 900×700.

**7E — Dropdown writing-tools palette.** Consolidate the permanent formatting toolbar and the
paper-appearance popover into one floating palette opened from the top-right quill button
(§1.3). Reuse the existing TipTap commands, IPC and autosave — **no duplicate editor state or
persistence**. Drop the Edge and Details controls. **Changed by §1A:** the Material control
sends a **material-only payload** through the adapted `noteApi.setPaper({ material })` (§1A.2).

**7F — Integration.** Verify material changes, text formatting, text selection, illuminated
initials, persistence and backward compatibility (§6, including the §1A.1 legacy-field
preservation requirement). Update the affected unit tests and the `paper.mjs` harness.

**7G — Final verification.** Run the automated test suite (`npm test`, `npm run typecheck`,
`npm run build`, `npm run verify`) and the Windows desktop integration checks (`smoke.mjs`,
`desktop.mjs`). **Changed by §1A:** also run the **full-window geometry checks (§9.1)**,
including the drag/resize behaviour after the 12px stage padding is removed.

---

## 8. Files likely to change in each phase  [PROPOSED — needs testing]

> **Changed by §1A:** the IPC files (`preload/index.ts`, `main/index.ts`) and the shared
> result/type (`shared/notes.ts`) are **moved out of "unchanged"** — the payload type and the
> writer change (§1A.2). `shared/paper.ts` additionally gains `withPaperMaterial`.

| Phase | Files |
| --- | --- |
| **7C** | **new** `src/renderer/src/assets/paper/materials/*.webp` (×4) |
| **7D** | [note.css](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/note.css) (paper section: image rules, delete masks/details/shadows/frame) · [paper.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/paper.ts) (single-axis vocabulary + **`withPaperMaterial`**, keep legacy tolerance, §1A.1) · [noteManager.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/windows/noteManager.ts) (**`setNotePaperMaterial`**) · [main/index.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/index.ts) (handler → material-only writer) · [preload/index.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/preload/index.ts) (narrowed `setPaper` payload/type) · [notes.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/notes.ts) (narrowed `PaperAppearance`/`SetPaperResult`) · **delete** [paperSurface.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/paperSurface.ts) |
| **7E** | [FormatToolbar.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/FormatToolbar.tsx) · [NoteEditor.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/editor/NoteEditor.tsx) · [PaperAppearancePopover.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/PaperAppearancePopover.tsx) (becomes the palette, or is replaced) · [NoteWindow.tsx](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/components/NoteWindow.tsx) (quill button, open/close wiring, material-only send) · [paperAppearance.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/paperAppearance.ts) |
| **7F** | [paper.test.mjs](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/paper.test.mjs) · [paperAppearance.test.mjs](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/paperAppearance.test.mjs) · [paperSurface.test.mjs](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/paperSurface.test.mjs) (rewrite/rename) · [autosave.test.mjs](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/main/storage/autosave.test.mjs) · [scripts/verify/paper.mjs](file:///c:/Users/Thricey%20Leow/ManuscrIt/scripts/verify/paper.mjs) (add §9.1 geometry checks) |
| **7F (docs)** | [README.md](file:///c:/Users/Thricey%20Leow/ManuscrIt/README.md) (Paper appearance + Testing + Known limitations) |
| unchanged | [noteFile.ts](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/shared/noteFile.ts), `desktopIntegration.ts`, `dashboard.ts`, `editor.css` |

*Note (corrected by §1A):* the IPC **is** changed. The channel `note:set-paper` and the method
name `noteApi.setPaper` are kept, but the **payload type** (`PaperAppearance` →
material-only), the **result type** (`SetPaperResult.paper`) and the **main-process writer**
(`withPaper` → `withPaperMaterial`) all change (§1A.2). The earlier claim that the IPC
"does **not** need to change" is withdrawn. The change reuses the whole existing
IPC/autosave architecture — it is not a second persistence system.

---

## 9. Risks and regression tests  [PROPOSED — needs testing]

> **Changed by §1A:** two new risk rows (legacy-field preservation, renderer/main payload
> mismatch) and a new **§9.1** specifying the full-window geometry verification are added.

| Risk | Why it matters | Mitigation | Regression test |
| --- | --- | --- | --- |
| Texture stretching / distortion | A core requirement | Fixed-size seamless tiling (§5.1) | Visual check at 180×140 and 900×700; harness assertion that `background-size` is a fixed px, not `100%`/`cover` |
| Transparent gaps leaking the wallpaper | The texture must fill edge to edge | `repeat` covers the box; opaque tile; `background-color` fallback; no inset/transparent padding | **§9.1** geometry checks: paper reaches all four window edges; no wallpaper at 180×140 / 900×700 |
| Legacy notes render wrong / throw | Existing user files must keep working | Tolerate-and-ignore (§6) | Unit tests for `paperFromStyle` with `curled` + `paperDetails`; an integration test that opens a seeded legacy note |
| **Material change resets legacy `paperEdge`/`paperDetails`** | The whole-appearance writer would silently overwrite them (§1A.1) | Material-only writer `withPaperMaterial` + `setNotePaperMaterial` (§1A.1) | Unit test: `withPaperMaterial` on a style with `paperEdge:'curled'` + a `paperDetails` object leaves **both** byte-identical. Integration: change material, re-read the file, assert both fields survived |
| **Renderer/main payload & type mismatch** | A narrowed payload must match on both sides or saving breaks | One agreed payload/shape (§1A.2) | `paper.mjs` §1 (IPC/persistence) + `autosave.test.mjs`; assert the file after a material change |
| Readability regression | Dark text over a busy texture | Source light, low-contrast textures | Manual check with real text and the open palette |
| Missing asset (404) looks broken | A missing file must degrade gracefully | Always pair the image with a `background-color` | Harness: force a material and assert the surface is still opaque |
| Performance with many notes | One decode per renderer process | Cap tile size; one image per note | Manual: open ~8 notes, watch memory/CPU |
| CSP blocks the assets | `background-image` is CSP-governed | Keep assets under `self` (policy already allows `img-src 'self'`) | Harness: assert the material image actually loaded |
| Palette loses the text selection | Formatting must apply to the selection | Reuse `keepSelection` (`onMouseDown` `preventDefault`) on buttons, never on `<select>` (§2.5) | Integration: select text, open the palette, press Bold, assert the mark lands on the selection |
| Palette duplicates editor/persistence state | Explicitly forbidden (§1.3) | Reuse existing TipTap commands + IPC + autosave | Code review + the existing autosave/IPC tests stay green |
| Palette focus / Escape / outside-click | Required interactions (§1.3) | Carry over the existing document-listener pattern (§2.5) | Integration: open, press Escape / click outside, assert closed and note still editable |
| Tests pinning old behaviour | `paperSurface.test.mjs` hard-codes gradients and path data | Rewrite deliberately in 7F | Red/green confirms the rewrite is intentional |
| `curled` / detail removal breaks round-trips | Old files still carry them | Never offer, never bulk-migrate | `paper.test.mjs` legacy cases retained |

### 9.1 Full-window verification — required Phase 7D checks  [AGREED — added by §1A]

CSS element bounds **cannot** prove that the paper reaches the real window edges. These checks
extend `scripts/verify/paper.mjs` and reuse the existing `harness.mjs` + CDP plus
`desktopIntegration.getBoundsNative` (the same technique `smoke.mjs` already uses). **Run each
at both 180×140 (minimum) and 900×700 (maximum).**

1. **Paper coverage reaches all four edges.** For each of `top`, `right`, `bottom`, `left`, the
   rendered paper rectangle (the element carrying the material image) must coincide with the
   window's content-box edge — no gap, no inset, no transparent strip.
2. **Native bounds agree with rendered paper.** `getBoundsNative(hwnd)`, converted from physical
   to CSS pixels by the active scale factor, must equal the rendered paper's bounding rect
   within a small tolerance (≤ 1 CSS px).
3. **No exposed wallpaper.** Screenshot / pixel-sample the thin band (≥ 1 px) just inside each of
   the four window edges and assert every sample is opaque paper, not the desktop. Repeat at
   180×140 and 900×700.
4. **Dragging and resizing still work after the 12px padding is removed.** A pointer-drag on the
   heading moves the window (the native rect changes), and a pointer-drag on each of the eight
   handles resizes it (the native rect changes and the min-clamp holds). The resize handles must
   still reach the window edges — they are positioned against `.note`, which now fills the
   window.

**Regression tests that must stay green throughout:** `scripts/verify/desktop.mjs`,
`editor.mjs`, `dashboard.mjs`, `smoke.mjs`, and `npm test` — none of which should be affected,
because the change is confined to the paper paint, its vocabulary and the editor chrome.
`paper.mjs` and the three paper unit tests are the ones that legitimately change.

---

## 10. Features to retain, simplify, or retire  [AGREED]

### Retain (explicitly protected)

- **Four paper materials** — Aged Parchment, Vellum, Weathered Parchment, Handmade Paper
  (same ids, now images filling the whole window).
- **Rich-text editing** and readable text over the parchment.
- **Illuminated initials** (unaffected — drawn as a ProseMirror decoration,
  [editor.css L287-357](file:///c:/Users/Thricey%20Leow/ManuscrIt/src/renderer/src/styles/editor.css#L287-L357)).
- **Individual note movement and resizing** (clamped 180×140 … 900×700).
- **Per-note appearance persistence** and restore-on-reopen.
- **Existing desktop attachment and dashboard behaviour.**
- **The existing IPC and autosave architecture** — the palette reuses it; the paper method is
  **adapted**, not replaced (§1A.2). Legacy `paperEdge`/`paperDetails` fields are preserved by a
  material-only write (§1A.1).
- **The rectangular note shape**, now meaning: the texture covers the whole window with no
  transparent margin.

### Simplify

- **Material rendering** → one image per material, one CSS rule each, **filling the whole
  window** with no inset.
- **The appearance vocabulary** → **one axis** (`material`) instead of three.
- **The chrome** → the permanent toolbar and the separate popover become **one palette**.

### Retire

- **Edges** (Straight / Deckled / Torn) — the whole axis is removed; **legacy edge values are
  accepted but ignored** (§6).
- **Deckled and torn SVG masks.**
- **Curled corners.**
- **Drop shadows and inner shadows.**
- **The 1px border, the 4px corner radius and the worn-edge vignette** (they are the "visible
  frame" the final design removes).
- **The five detail toggles** (texture, fibres, ageing, depth, curl) — the material image
  provides the character.
- **`paperSurface.ts`** and the six stain custom properties.
- **The permanently visible formatting toolbar** and **the separate paper-appearance
  popover** (merged into the palette).

**Not to be added:** ornaments, flourishes, borders, or extra manuscript artwork.

---

## Appendix A — Contents of the writing-tools palette

| Control | Source today | In the palette |
| --- | --- | --- |
| Bold / Italic / Underline / Strikethrough | `FormatToolbar` buttons | ✔ consolidated |
| Bullet / numbered lists | `FormatToolbar` buttons | ✔ consolidated |
| Font selection | `FormatToolbar` **Font** `<select>` | ✔ consolidated |
| Whole-note default ink | `FormatToolbar` **Note ink** `<select>` | ✔ consolidated |
| Selected-text ink | `FormatToolbar` eight swatches + clear | ✔ consolidated |
| Illuminated initial settings | `FormatToolbar` **Initial** controls | ✔ consolidated |
| Paper material | `PaperAppearancePopover` **Material** grid | ✔ consolidated (4 materials) |
| ~~Paper edge~~ | `PaperAppearancePopover` **Edge** grid | ✖ retired |
| ~~Details toggles~~ | `PaperAppearancePopover` **Details** | ✖ retired |

## Appendix B — The four planned assets

| # | File | Purpose |
| --- | --- | --- |
| 1 | `assets/paper/materials/aged-parchment.webp` | warm tan default paper |
| 2 | `assets/paper/materials/vellum.webp` | pale, near-white paper |
| 3 | `assets/paper/materials/weathered-parchment.webp` | desaturated, mottled paper |
| 4 | `assets/paper/materials/handmade-paper.webp` | cool, faintly speckled paper |

*(No edge assets. No asset per material–edge combination — there are no edges.)*

## Appendix C — Obsolete recommendations from the previous revision

These were present in the earlier version of this report and are **superseded** by Section 1:

- **"Three selectable edges (Straight / Deckled / Torn), independent of material"** → **obsolete**;
  the edge axis is retired.
- **"Keep edges as SVG masks, authored as `.svg` asset files"** → **obsolete**; no masks.
- **"Depth → one always-on drop shadow"** → **obsolete**; no shadows.
- **"Keep the existing soft inner shade / inner parchment shadow"** → **obsolete**; no inner
  shadow.
- **"Keep the `.stage` 12px padding so the shadow stays inside the window"** → **obsolete**; the
  paper fills the window with no shadow inset.
- **"Six assets: 4 materials + 2 edges"** → **obsolete**; **four assets** (materials only).
- **The old staged plan (Stage 0–7)** → **replaced** by Phases **7C–7G** (§7).

Unchanged and still valid: the **seamless-tile** material recommendation, the **single-axis**
simplification, the **tolerate-don't-rewrite** backward-compatibility strategy, and the
**dropdown palette** consolidation of editor + paper controls.

---

## Report changes (this update, 24 December 2026)

1. Added the authoritative **Section 1 — Final Design Decisions — 24 December 2026**: the
   note window *is* the parchment (full-window, edge-to-edge, no inset/frame); physical-paper
   effects removed; the dropdown writing-tools palette; the backward-compatibility stance; and
   the **7C–7G** phase sequence.
2. Relabelled the retained inspection material as **[VERIFIED]** "before" state (§2–§4) and
   added explicit **[AGREED] / [PROPOSED — needs testing]** labels throughout.
3. **Marked edge-related content obsolete**: removed the edge axis from the recommended
   architecture (§5.1) and asset list (§5.2), and dropped the mask/edge/`--edge-mask`
   recommendations.
4. **Marked shadow/depth content obsolete** (no drop shadow, no inner shadow, no border/radius/
   vignette) in §1.2, §5.1, §10 and Appendix C.
5. Rewrote **§5** so the only assets are the **four material textures** (edge assets removed),
   with the full-window (no-inset) coverage requirement and the "no transparent gaps" rule.
6. Rewrote **§6** backward compatibility to **accept-and-ignore** *all* legacy edge values
   (not just `curled`) and all retired details, with no note rewriting.
7. Replaced the old **Stage 0–7** plan with the agreed **7C–7G** phases (§7) and updated the
   per-phase file list (§8).
8. Updated **§9** risks/tests: removed edge-mask risks; added **palette** risks (selection
   preservation, Escape/outside-click, no duplicate state) and the full-window coverage test.
9. Updated **§10** retain/simplify/retire: edges, shadows, frame and the toolbar/popover are now
   **retired/merged**.
10. Added **§2.5** describing the two verified control surfaces being consolidated, and
    **Appendix A** (palette contents), **Appendix B** (four assets) and **Appendix C** (obsolete
    recommendations).

---

## Report changes — Final Review update (24 December 2026, second update)

11. Added **§1A — Final Review Clarifications**, with three agreed items: **§1A.1** a
    material-only write (`withPaperMaterial` + `setNotePaperMaterial`) that preserves legacy
    `paperEdge`/`paperDetails`; **§1A.2** one consistent IPC/type transition that **adapts**
    `noteApi.setPaper` (payload, result type and writer change) and **withdraws** the earlier
    "the IPC does not need to change" claim; **§1A.3** real-window-geometry verification.
12. **§1.3** — the palette reuses the adapted material-only `setPaper`.
13. **§3.2** — marked the whole-appearance persistence write as superseded for material changes.
14. **§6** — added the material-only preservation requirement (retired fields must survive a
    material change).
15. **§7 — Changed by §1A:** 7D gains the material-only write and geometry verification; 7E sends
    a material-only payload; 7G runs the §9.1 checks.
16. **§8 — Changed by §1A:** moved `preload/index.ts`, `main/index.ts` and `shared/notes.ts` out
    of "unchanged"; added `withPaperMaterial`/`setNotePaperMaterial`; corrected the IPC note.
17. **§9 — Changed by §1A:** added two risk rows (legacy-field preservation; payload/type
    mismatch) and new **§9.1** specifying the four full-window geometry checks at 180×140 and
    900×700 (edge coverage, native-vs-rendered bounds, no wallpaper, drag/resize after padding
    removal).
18. **§10** — clarified that the IPC is adapted and legacy paper fields are preserved.

**Confirmation:** no application files were modified by either update. Both updates changed
**only** `PHASE7B_PAPER_SIMPLIFICATION_REPORT.md`; no source code, CSS, tests, verification
harnesses, assets, dependencies, package scripts or note data were touched, nothing was created
or downloaded, and nothing was committed.
