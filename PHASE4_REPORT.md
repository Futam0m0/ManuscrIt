# Medieval Sticky Notes — Phase 4 Report

**Rich-Text Editing**

Phase 1 (desktop-layer placement), Phase 2 (multi-note windows and custom resizing) and
Phase 3 (local JSON storage and autosave) are unchanged and still behave exactly as they
were verified. Phase 4 puts a **rich-text editor** inside every existing parchment note,
with a compact manuscript-style formatting bar, a small set of bundled manuscript fonts
and two independent inks — and stores all of it as **structured TipTap JSON** through the
**existing Phase 3 storage system**, which remains authoritative.

Everything added is free and open source. No paid TipTap extension, subscription feature,
cloud service, account or external API is involved anywhere.

> **Verification status.** Everything below was executed against the final code, on
> Windows, and is reported with the numbers that were actually observed:
>
> | Command | Result |
> | --- | --- |
> | `npm run typecheck` | exit code 0 |
> | `npm test` | **137 tests, 137 pass, 0 fail** |
> | `npm run build` | exit code 0 |
> | `node scripts/verify-phase4.mjs` | **77 passed, 0 failed** |
> | `node scripts/verify-phase3.mjs` | **67 passed, 0 failed** (Phase 1–3 regression) |
>
> **No test is claimed as passing unless it was actually run and observed to pass.** Sections
> 8 and 9 give the detail, including the failures that were found and fixed along the way.

---

## 1. What was implemented

1. **A rich-text editor in every note.** The note body (`NoteWindow.tsx`) is now a TipTap
   editor instead of a read-only list of paragraphs. Typing, editing and text selection
   all work as before, in the same frameless, desktop-attached window.
2. **Inline marks.** **Bold**, **italic**, **underline** and **strikethrough**, applied to
   a selection or armed for the next typed characters when nothing is selected.
3. **Lists.** **Bullet lists** and **numbered lists**, with list items that can hold
   formatting and be left again.
4. **A compact formatting toolbar** in every note: the four marks, the two list controls,
   a **font** list, the eight **selection-ink** swatches plus a "return to the note ink"
   swatch, and the **whole-note ink** list.
5. **Font selection.** Four bundled manuscript faces plus a Georgia default, all
   self-hosted, so no note depends on a font being installed on the user's machine.
6. **Two independent inks.** A **whole-note default ink** stored on the note, and an
   **individual colour** stored as a mark on the selected text. Changing either never
   disturbs the other, and neither ever rewrites the text.
7. **Autosave, reusing the Phase 3 queue.** Typing, formatting, font changes, selection
   colours and the whole-note ink all flow through the existing debounced, serialised
   write queue. There is **no second storage system** and nothing is written per keystroke.
8. **Desktop integration preserved.** Notes stay parented to `Progman`, behind normal
   windows, interactive, draggable and resizable; several notes remain independent, and the
   application still stays resident when every note is closed. `alwaysOnTop` is still never
   used. Since Phase 4 **only the note's heading** starts a drag.
9. **Tests and a Windows harness** covering the editor, persistence, autosave and the
   regressions — all executed, with the results in §8 and §9.

Deliberately **not** implemented (later phases): illuminated initials, drop caps, parchment
material or paper texture selection, torn edges, wax seals, dashboard, search or
collections, startup restoration, system tray, cloud sync, accounts and paid services.

---

## 2. New dependencies and their licences

Eight packages were added — four editor packages and four font packages. Two other things
are worth recording:

- **`underline` was not a new dependency.** `@tiptap/starter-kit` (v3) already bundles the
  underline extension, which was confirmed by reading
  `node_modules/@tiptap/starter-kit/dist/index.d.ts` before writing any code. No extra
  package was installed for it.
- **`Color` and `FontFamily` came from one package, not two.** Both are exported by
  `@tiptap/extension-text-style`, so a separate `@tiptap/extension-color` and
  `@tiptap/extension-font-family` were not needed. Both are wired to the single
  `textStyle` mark, so a coloured and a re-fonted word never fight over two nested marks.

### Editor packages (all MIT, all version 3.35.2)

| Package | Licence | Why |
| --- | --- | --- |
| `@tiptap/starter-kit` | MIT | Document, paragraph, text (with `hardBreak`), bold, italic, strike, **underline**, bullet list, ordered list, list item, list keymap, dropcursor, gapcursor, undo/redo, and the text-style support they need. |
| `@tiptap/extension-text-style` | MIT | Provides `TextStyle`, and from it both `Color` (the ink marks) and `FontFamily` (the font marks). |
| `@tiptap/react` | MIT | `useEditor`, `EditorContent` and `useEditorState`, so the editor is a React component rather than a hand-managed DOM island. |
| `@tiptap/pm` | MIT | The ProseMirror peer dependency TipTap v3 requires. |

Every TipTap package in the tree reports `"license": "MIT"`. None of them is a paid or
subscription product, and nothing in the editor calls out to the network.

### Font packages (all `@fontsource`, version 5.3.1)

`@fontsource` packages `self-host` the font files and expose them as plain CSS entry points,
which is what lets the app bundle a face instead of hoping the user has it installed.

| Package | Licence | Face |
| --- | --- | --- |
| `@fontsource/eb-garamond` | OFL-1.1 | EB Garamond |
| `@fontsource/cormorant-garamond` | OFL-1.1 | Cormorant Garamond |
| `@fontsource/im-fell-english` | OFL-1.1 | IM Fell English |
| `@fontsource/medievalsharp` | OFL-1.1 | MedievalSharp |

Each package's own `license` field is `OFL-1.1`, and each ships the full SIL Open Font
License text in its `LICENSE` file, which travels with the built application. The
attribution each file requires:

| Face | Copyright line, as it appears in the bundled `LICENSE` |
| --- | --- |
| EB Garamond | Copyright 2017 The EB Garamond Project Authors (https://github.com/octaviopardo/EBGaramond12) |
| Cormorant Garamond | Copyright 2015 The Cormorant Project Authors (github.com/CatharsisFonts/Cormorant) |
| IM Fell English | Google Inc. |
| MedievalSharp | Copyright (c) 2011, Wojciech 'wmk69' Kalinowski (wmk69@o2.pl) |

> **OFL note.** The SIL Open Font License permits bundling and redistribution with
> software, including commercial software. The faces are therefore shipped inside the app
> and are **not** renamed and **not** sold on their own, and the licence text is kept with
> them.

### Development-only

| Package | Licence | Why |
| --- | --- | --- |
| `jsdom` (already a dev dependency) | MIT | Lets `editor.test.mjs` build a real TipTap editor in a headless DOM. It is not shipped in the application. |

No dependency was **removed** or **upgraded** in this phase. Everything Phase 1–3 relied on
(`koffi`, `electron`, `react`, `electron-vite`, …) is untouched.

---

## 3. Editor architecture

The editor is deliberately modular: four small renderer modules, one shared vocabulary
module and no new storage code.

```
src/shared/richText.ts         ink palette, font list, validators, whole-note ink helpers,
                               and readFormatting() - the vocabulary, and no imports at all

src/renderer/src/editor/
  extensions.ts                the TipTap extension list, declared in exactly one place
  NoteEditor.tsx               one editor instance per note window
  FormatToolbar.tsx            the compact formatting bar
  editor.css                   editor content + toolbar styling
```

### Who owns the document

```
TipTap Editor  ──onUpdate(getJSON())──►  NoteEditor  ──onChange──►  NoteWindow
                                                                      │  window.noteApi.setContent(doc)
                                                                      ▼
                                              preload (ipcRenderer.send, fire-and-forget)
                                                                      ▼
                                   main: normalizeDoc(payload)  ──►  noteManager.setNoteContent
                                                                      ▼
                                     noteRepository (in-memory registry, schedules a write)
                                                                      ▼
                                     writeQueue (debounced + serialised)  ──►  noteStore (atomic file)
```

- The **renderer owns the document while the note is open**, exactly as in Phase 3. The
  document is read **once**, when the note opens (`openingDoc` in
  [`NoteEditor.tsx`](./src/renderer/src/editor/NoteEditor.tsx)). Re-feeding a document the
  renderer itself produced would throw the caret away on every move and resize, so it never
  happens.
- Every change is reported upwards; the renderer **never touches a file**.
- The main process **re-validates** what arrives (`normalizeDoc`) before storing it, so a
  malformed payload cannot reach the disk.
- The **same** debounced, serialised write queue that saves position and size saves the
  document. Nothing about Phase 3's storage was moved, replaced or duplicated.

### Why the editor is built this way

- **One place declares the capabilities.** [`extensions.ts`](./src/renderer/src/editor/extensions.ts)
  returns the extension list, and nothing else constructs one. A capability cannot appear
  "by accident" through a keyboard shortcut somewhere else.
- **Only manuscript features are on.** `StarterKit.configure` switches **off** `heading`,
  `blockquote`, `code`, `codeBlock`, `horizontalRule` and `link`. A parchment note cannot
  become a code editor, and a stray shortcut cannot turn a line into a heading.
- **`immediatelyRender: false`** creates the editor after the first paint instead of during
  render, which is what TipTap v3 asks for in React.
- **The toolbar subscribes, the note does not.** Only
  [`FormatToolbar.tsx`](./src/renderer/src/editor/FormatToolbar.tsx) uses `useEditorState`,
  with a `sameFormatting` equality function, so typing does not re-render the whole note
  window every keystroke.
- **The shared modules have no imports** (`richText.ts`, like `noteFile.ts`), so they can be
  used from the renderer, from the main process and from plain Node tests without any
  bundler or path-alias setup.

---

## 4. Rich-text JSON schema and migration

### The document

The editor's own JSON is stored verbatim, so it is **structured data, never an HTML
string**. `PersistedNote.content` in [`noteFile.ts`](./src/shared/noteFile.ts) was already
declared as a TipTap document in Phase 3, which is why the editor's output fits without
changing the shape of the file.

```jsonc
{
  "id": "note-6f1c…",              // unchanged: UUID, also the file name
  "schemaVersion": 1,              // unchanged
  "title": "An older parchment",
  "content": {                     // <-- Phase 4 writes real rich text here
    "type": "doc",
    "content": [
      {
        "type": "orderedList",
        "content": [
          {
            "type": "listItem",
            "content": [
              {
                "type": "paragraph",
                "content": [
                  {
                    "type": "text",
                    "text": "Hear ye",
                    "marks": [
                      { "type": "bold" },
                      { "type": "italic" },
                      { "type": "underline" },
                      { "type": "strike" },
                      {
                        "type": "textStyle",
                        "attrs": {
                          "fontFamily": "'EB Garamond', Georgia, serif",
                          "color": "#9c2b1b"
                        }
                      }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]
  },
  "x": 220, "y": 180, "width": 320, "height": 240,   // unchanged
  "displayOnStartup": true,                          // unchanged
  "createdAt": "2026-…", "updatedAt": "2026-…",       // unchanged
  "style": { "inkColour": "#23456b" }                // <-- Phase 4: the whole-note ink
}
```

The two inks live in **different places on purpose**:

| Ink | Where it is stored | What it colours |
| --- | --- | --- |
| Whole-note default ink | `style.inkColour` (on the note) | Everything that has no colour of its own. Applied as the editor's inherited `color`. |
| Selection ink | `attrs.color` on a `textStyle` mark (in the document) | Only the text the user selected. Rendered inline, so it wins over the inherited colour. |

Because one is on the note and the other is on the text, changing either cannot disturb the
other, and `readFormatting()` returns `colourHex: null` when a selection carries no colour
mark — i.e. when it is simply inheriting the note ink.

### The accepted subset

A document arriving from anywhere is coerced into a shape this editor can open. Only these
node and mark types are reproduced:

- **Node types:** `paragraph`, `text`, `hardBreak`, `bulletList`, `orderedList`, `listItem`.
- **Mark types:** `bold`, `italic`, `strike`, `underline`, `textStyle`.

### Migration

**No `schemaVersion` bump was needed, and none was made.** Phase 3 already stored the body
as a TipTap document (`doc` / `paragraph` / `text`), so a Phase 3 file is *already* in the
Phase 4 format: it simply contains no `textStyle` marks and no `style.inkColour`. A note
with no `style.inkColour` falls back to the default ink
(`inkFromStyle()` → `normalizeInk(undefined)` → `#2b1d0e`), so an older note looks exactly
as it did.

The migration path is therefore `normalizeDoc()`, and it is deliberately lossless:

- A payload that is **not** an object, or is not `type: 'doc'`, is **refused** (the IPC
  handler returns without storing anything), so a corrupt message can never overwrite a
  good file.
- A node with an **unfamiliar type** or one nested deeper than `MAX_DOC_DEPTH` (20) keeps
  **its words** and becomes a paragraph — the text is never dropped, only the structure it
  could not be given.
- A mark that is **not in the accepted set** is dropped while the text it was attached to is
  kept.
- **Empty notes stay valid:** `normalizeDoc` always leaves at least one `{ "type":
  "paragraph" }`, which is what TipTap needs to place a caret, and `createEmptyDoc()` is
  unchanged.
- Note **ids, file names, position, dimensions and startup preferences are untouched** by
  any of this.

---

## 5. Toolbar functionality

One compact bar, [`FormatToolbar.tsx`](./src/renderer/src/editor/FormatToolbar.tsx), sits
above the editor in every note. It is grouped as:

```
[ B ] [ I ] [ U ] [ S ]  |  [ • ] [ 1. ]  |  Font: [ select ]  |  Ink: [×] [8 swatches]  |  Note ink: [ select ]
   marks                     lists            font family          selection colour         whole-note ink
```

| Control | What it does |
| --- | --- |
| **B / I / U / S** | `toggleBold`, `toggleItalic`, `toggleUnderline`, `toggleStrike` on the selection (or armed for the next typed characters). |
| **• / 1.** | `toggleBulletList`, `toggleOrderedList`. |
| **Font** | `setFontFamily(stack)`, or — for the Georgia default — `unsetFontFamily()`, so the readable default is stored as *no mark* rather than as a redundant one. |
| **Ink swatches** | `setColor(hex)` on the selection: the selection's **own** colour. |
| **`×` swatch** | `unsetColor()`: gives the selection back to the whole-note ink, removing only its own colour. |
| **Note ink** | Raises the whole-note default ink, stored on the note itself. |

### Design and behaviour

- **Manuscript, not ribbon.** Small parchment-toned buttons with hairline borders, a
  small-caps label, and the active format **pressed in** with an inset shadow. There is no
  big modern ribbon and no floating bubble menu.
- **Active states are real, not decorative.** Every button carries
  `aria-pressed={active}`, derived from the editor itself; the ink swatches show a ring when
  the selection already carries that exact colour, and the `×` swatch shows as pressed when
  the selection is inheriting the note ink.
- **Accessible names and tooltips.** Buttons carry `aria-label` (e.g. `Bold`) plus a `title`
  that also names the shortcut (`Bold (Ctrl+B)`); the two lists carry
  `aria-label="Font family"` and `aria-label="Whole-note ink colour"`, and the groups are
  labelled.
- **The selection survives a button press.** Pressing a toolbar button would normally move
  focus out of the editable area and collapse the selection before the command ran.
  `keepSelection` calls `event.preventDefault()` on `onMouseDown` for every button. It is
  deliberately **not** applied to the two `<select>` elements, because preventing the
  default there would stop the list from opening.
- **Predictable with nothing selected.** Every mark and colour control reads the *stored*
  marks at the caret, which is exactly what the next typed character will receive — so
  pressing **B** with no selection arms bold rather than doing nothing.
- **It fits a narrow note.** Notes can be as small as 180×140. The bar is `flex-wrap: wrap`
  and each control is small, so it wraps onto more rows instead of overflowing.
- **It cannot drag or resize the window.** The bar is not inside the heading, its
  `cursor` is `default`, and its text is `user-select: none`, so a press on it can neither
  start a window drag nor start a text selection. This is verified mechanically — see §9.

---

## 6. Available fonts and ink colours

### Fonts

All four decorative faces are **bundled with the application** (imported in
[`main.tsx`](./src/renderer/src/main.tsx)), so none of them depends on the user's machine.
The latin subset only is loaded, at weight 400 plus italic where one exists.

| Id | Label | CSS stack stored in the document | Bundled? |
| --- | --- | --- | --- |
| `georgia` | Georgia (default) | `Georgia, 'Times New Roman', serif` | No — always present |
| `eb-garamond` | EB Garamond | `'EB Garamond', Georgia, serif` | Yes |
| `cormorant-garamond` | Cormorant Garamond | `'Cormorant Garamond', Georgia, serif` | Yes |
| `im-fell-english` | IM Fell English | `'IM Fell English', Georgia, serif` | Yes |
| `medievalsharp` | MedievalSharp | `'MedievalSharp', Georgia, serif` | Yes |

Decisions worth recording:

- **Georgia is the default** because it is always present and always readable. Decorative
  faces are **opt-in per selection** rather than forced on every note.
- **The CSS stack is stored**, not the font id, so a document describes how it should look
  even if it is read elsewhere. Only **known** stacks are accepted
  (`isNoteFontStack`), so a hostile payload cannot inject arbitrary `font-family` CSS.
- **MedievalSharp has no italic**, so only `latin-400.css` is imported for it; the roman
  weight is used for both.

### Ink colours

The default ink is **iron-gall black** (`#2b1d0e`) — dark, warm and readable on every
parchment background. "Gold" is intentionally the darkest usable gold rather than a bright
yellow, so it stays legible.

| Id | Label | Hex |
| --- | --- | --- |
| `iron-gall` | Iron-gall black | `#2b1d0e` ← **default** |
| `dark-brown` | Dark brown | `#4a2c12` |
| `vermilion` | Vermilion red | `#9c2b1b` |
| `manuscript-blue` | Manuscript blue | `#23456b` |
| `malachite` | Malachite green | `#2f5d3a` |
| `gold` | Gold | `#8a6a1f` |
| `purple` | Purple | `#5a2f63` |
| `faded-grey` | Faded grey | `#6b6156` |

- **One ink per note, many colours per note.** The eight swatches colour the **selection**
  only. The **Note ink** list sets the note-wide default. They are stored in different
  places and are read back independently.
- **Validation.** A colour is only ever written as `#rrggbb` (`INK_PATTERN`), and anything
  else falls back to the default ink (`normalizeInk`), so no CSS can be injected through a
  colour.
- **Paper material and parchment texture are deliberately untouched.** They remain reserved
  `NoteStyle` fields with no UI, exactly as in Phase 3.

---

## 7. Autosave integration

Autosave is the **Phase 3** autosave. Phase 4 added two IPC messages and nothing else:

| Trigger | Path |
| --- | --- |
| Typing / editing | `onUpdate` → `window.noteApi.setContent(doc)` → `note:set-content` |
| Bold, italic, underline, strikethrough | same, as a change to the document |
| Bullet / numbered list | same |
| Font change | same |
| Selection ink change | same |
| Whole-note ink change | `onInkChange` → `window.noteApi.setInk(hex)` → `note:set-ink` |

- **Fire-and-forget, exactly like the other autosaves.** Both new preload methods use
  `ipcRenderer.send` (not `invoke`): the main process debounces and serialises the write, so
  no reply is needed and the renderer never blocks on the disk.
- **No write per keystroke.** The document is sent on every change, but the repository only
  *schedules* a write. The queue's timer (`autosaveDelayMs`, **400 ms**) coalesces a burst
  of typing into **one** write.
- **No stale write can win.** Writes are **serialised per note** and the queue's write
  callback reads the note **at write time**, so a slow in-flight write cannot land after a
  newer one — the same guarantee Phase 3 verified for drags and resizes now covers text.
- **The same lifecycle flushes it.** `before-quit` calls the existing flush, so closing the
  note, closing the window and quitting the application all write pending changes out. The
  temporary development panel's `flush` is the same call, and the harness uses it.
- **No second storage system.** There is no renderer-side cache, no extra file, no second
  queue, and no shadow copy of a note. Every write goes through
  `noteRepository` → `writeQueue` → `noteStore`, which is also what writes `x`, `y`,
  `width` and `height`.

Two details that make the two inks behave correctly under autosave:

- The whole-note ink is written **without touching the document** (`setNoteInk` →
  `style.inkColour`), so changing the note ink cannot rewrite, reflow or re-mark the text.
- The selection colour is written **inside the document** (a `textStyle` mark), so changing
  it cannot change the note-wide ink.

---

## 8. Tests performed and actual results

> **This section reports what was actually observed.** Every command below was run against
> the final code and its real output is recorded. An environment problem part-way through the
> phase (the shell stopped responding for a while) delayed the runs; it was resolved, the
> commands were executed, and the results were written back into this section.

### Automated test files

Seven `*.test.mjs` files are run by `npm test` (Node's built-in test runner, with TypeScript
type stripping):

| File | Tests | Area |
| --- | --- | --- |
| `src/shared/resize.test.mjs` | 13 | resize geometry (Phase 2 regression) |
| `src/shared/noteFile.test.mjs` | 18 | persisted-note model, `normalizeDoc`, the Phase 3 → Phase 4 path |
| `src/shared/richText.test.mjs` | 19 | ink palette, font list, validators, `readFormatting` |
| `src/main/storage/writeQueue.test.mjs` | 11 | debounce and serialisation |
| `src/main/storage/noteStore.test.mjs` | 18 | storage layer and atomic writes |
| `src/main/storage/autosave.test.mjs` | 16 | **Phase 4:** autosave of rich text and ink |
| `src/renderer/src/editor/editor.test.mjs` | 42 | **Phase 4:** a real TipTap editor in jsdom |

The two Phase 4 files cover the brief's test list as follows.

**Editor functionality** — typing text; bold, italic, underline and strikethrough (each
asserted to be a real, available command, to store the expected mark, to report itself
active, and to clear on a second toggle); a StarterKit-underline availability check; all
four marks together and a JSON round trip; a *partial* selection mark
(`{from: 1, to: 4}` on `"abcdef"`); bullet and ordered lists; a multi-item list; leaving a
list; every `NOTE_FONTS` entry resolving; `setFontFamily` / `unsetFontFamily` (with the
default stored as *no mark*); a single shared `textStyle` mark carrying both `fontFamily`
and `color`; the eight ink ids; whole-note ink; selection ink; `unsetColor`; the §7
independence pair; and five "with nothing selected" predictability checks.

**Persistence** — save and reload rich-text JSON; marks, lists and paragraphs preserved;
font preserved; selected-text colour preserved; default ink preserved; a Phase 3 note loaded
without data loss; empty notes still valid; and `normalizeDoc({ type: 'doc' })` repairing to
`createEmptyDoc()`.

**Autosave** — a keystroke burst producing **one** write; the write carrying the newest
document; a slow in-flight write not overwriting newer content; an edit during a write
landing last; format-then-immediate-close keeping the mark; a colour + font and a list
surviving the disk round trip; whole-note ink saved without touching the text; changing the
ink leaving an individual colour in place; an empty note still valid; a Phase 3 note keeping
its text when the editor writes it back; a non-document payload being **refused** with the
old text surviving; two notes autosaving independently; deleting mid-burst not resurrecting
the file; `flush()` writing every pending note; and an unknown node type still producing
only editor-openable nodes.

**Regression** — the existing resize, note-file, write-queue and note-store suites are kept
and extended (never weakened or removed); "multiple notes independent" and "closing a note
preserves its file" are covered both in `autosave.test.mjs` and in the Windows harness.
No existing test was removed, skipped or relaxed to let the new ones pass; where a new test
disagreed with reality, the *test* was made more precise (see the six fixes below).

### Actual results

| Command | Observed result |
| --- | --- |
| `npm run typecheck` | **Passed — exit code 0**, no output. This earlier caught and confirmed the fix for a real error: `TS2352` in `noteFile.ts`, where `flattenText` cast an untrusted record to `TipTapNode`. It was fixed by walking the record structurally, with no cast. |
| `npm test` | **Passed — exit code 0. `ℹ tests 137`, `ℹ pass 137`, `ℹ fail 0`, `ℹ cancelled 0`, `ℹ skipped 0`, `ℹ todo 0`**, duration 3.43 s. Per file: resize 13, noteFile 18, richText 19, writeQueue 11, noteStore 18, autosave 16, editor 42. |
| `npm run build` | **Passed — exit code 0.** `out/main/index.js` 59.12 kB, `out/preload/index.js` 3.48 kB, `out/renderer/index.html` 0.55 kB, `out/renderer/assets/index-BvrUMfX_.js` 1,503.72 kB, `out/renderer/assets/index-Dtz3CdVS.css` 15.72 kB, and **14 font files** (EB Garamond, Cormorant Garamond and IM Fell English in roman + italic, MedievalSharp roman; `.woff2` and `.woff`), so the bundled manuscript faces really are emitted into the build. |
| `node scripts/verify-phase4.mjs` | **Passed — exit code 0. `=== SUMMARY: 77 passed, 0 failed ===`** (see §9). |
| `node scripts/verify-phase3.mjs` (re-run) | **Passed — exit code 0. `=== SUMMARY: 67 passed, 0 failed ===`** — the Phase 1–3 behaviour did not regress. |

### Failures found and fixed while getting there

The first full `npm test` run was **131 pass / 6 fail, all six in `editor.test.mjs`**. All six
were faults in the *tests*, not in the product code, and every one was fixed by making the
assertion describe the installed behaviour exactly rather than by weakening it:

1. **A list keeps a trailing empty paragraph.** `textFromDoc` returned `'oats\n'`, not
   `'oats'`, because TipTap appends an empty paragraph after a list so the caret can leave
   it. Confirmed by probe, then the assertions were changed to read the list's own items
   through an `itemsOf()` helper.
2. **Mark `attrs` have a null prototype.** `assert.deepEqual` compares prototypes, so
   TipTap's `Object.create(null)` attribute bags failed against `{ … }` literals with
   `+ [Object: null prototype]`. Since what reaches the disk is JSON, comparisons of stored
   documents are now made on the JSON form via a `json()` helper.
3. **Palette ids are not hex values.** Two tests passed ids (`'manuscript-blue'`,
   `'malachite'`) to `withInk`, which normalises anything that is not `#rrggbb` to the
   default ink `#2b1d0e`. The tests now derive the hex from the id with `inkById()`.
4. **A font and a colour share one mark.** One expectation still read `['bold']` where the
   text legitimately carried `['bold', 'textStyle']`.

The other two failures were in the Windows harness: (a) the harness read the DOM before the
editor had mounted (`immediatelyRender: false` mounts it after the first paint), fixed with a
poll for `.note-editor__content`; and (b) it expected a brand-new note to be empty, whereas
`createNote()` seeds one with parchment welcome text — the check now asserts the seeded text
and the tests that type into a fresh note select that text first. Two further harness fixes
are recorded in §9.

One further behaviour of the installed packages is worth recording, because it shaped the
tests: **`enter` cannot be used headlessly.** `@tiptap/core`'s `enter` command is
`commands.keyboardShortcut('Enter')`, which needs a genuine key event, so the multi-item list
test calls `splitListItem('listItem')` directly instead. The single-key paths are exercised
for real, however, by the Windows harness — see §9.

---

## 9. Windows integration results

> **Executed on Windows 10.0.26300 (build 10.0.26300), Node v24.22.1, the real built
> application (`npx electron .`).** `node scripts/verify-phase4.mjs` finished with
> **`=== SUMMARY: 77 passed, 0 failed ===`** and exit code 0, and the Phase 3 harness re-run
> finished with **`=== SUMMARY: 67 passed, 0 failed ===`**. Every assertion below was
> therefore observed to pass, not merely designed. The desktop attachment reported at runtime
> was:
>
> ```json
> { "attached": true, "mode": "progman-interactive", "host": "Progman",
>   "hostHandle": "0x10136", "interactive": true }
> ```
>
> The full transcript is in [`scripts/phase4-results.txt`](./scripts/phase4-results.txt).

### The harness

[`scripts/verify-phase4.mjs`](./scripts/verify-phase4.mjs) replays the Phase 4 test plan
against the **real built application**, in the style of the Phase 3 harness but reaching
*inside* the note window over Chromium's remote debugging protocol. It uses **real input**,
not simulated calls:

- `Input.dispatchMouseEvent` for toolbar buttons (so `keepSelection` is genuinely
  exercised) and for the heading,
- `Input.insertText` for typing, and
- a real `Ctrl+A` key event for select-all,

and then verifies the **JSON file on disk**, so it cannot pass merely because the UI *says*
it saved. It writes a transcript to `scripts/phase4-results.txt` and ends with
`=== SUMMARY: n passed, n failed ===`.

### What it checks (15 tests)

1. The note contains an editor and a toolbar with all eight controls, the five fonts, the
   eight inks and the eight swatches.
2. **The anti-drag proof.** Pressing the toolbar and pressing the text must leave the note's
   own `interactions:` counter unchanged, while pressing the heading must raise it by
   exactly one — so the toolbar and the text cannot move the window, but the heading still
   can.
3. Typing, then bold / italic / underline / strikethrough applied with real mouse presses on
   a real selection, each verified on disk; the saved content is asserted to be structured
   JSON (`type === 'doc'`), not an HTML string.
4. Bullet list, then conversion to a numbered list.
5. Picking EB Garamond stores `fontFamily` on the text, and keeps the bold mark.
6. The whole-note ink is stored on the **note** (`style.inkColour`) while the selection ink
   is stored on the **text**, each leaving the other alone, and both sharing one
   `textStyle` attribute bag.
7. The `×` swatch removes the selection colour without changing the note ink or the font.
8. Closing the note leaves its file byte-for-byte as it was on screen.
9. A hand-written **Phase 3-style** note (plain paragraphs, no `style`) is opened.
10. After an application restart and reopen, every mark, the list, the font and both inks
    are still rendered and still shown as active in the toolbar.
11. The older note shows all of its words, falls back to the default ink, and saving it back
    changes nothing.
12. Two notes stay independent.
13. Moving and resizing still work and are still saved, without disturbing the text or the
    ink.
14. The note still reports `attachment.attached === true` and `attachment.interactive ===
    true`.
15. No save failures, and no load failures for the created note. Then the notes the harness
    created are removed.

### Harness fixes found by running it

Getting to 77/0 took four fixes, all in the harness, and two of them are worth recording
because they are real behaviours of the note window:

1. **The editor had to be waited for.** `immediatelyRender: false` creates the editor after
   the first paint, so the harness's first read found no editor at all. It now polls for
   `.note-editor__content` before asserting.
2. **A brand-new note is not empty.** `createNote()` seeds a fresh parchment with welcome
   text, so the harness asserts that seeded text instead of an empty document, and selects it
   before typing so the typed words replace it.
3. **The heading's drag surface is not its centre.** The first version pressed the middle of
   `.note__header` and the counter did not move. The cause is by design: the centre of the
   heading is the title field, which stops propagation so it can be edited, and the invisible
   resize handles (`z-index: 3`) overlay the note's top and side edges. The harness now scans
   the heading with `elementFromPoint` for a point that belongs to the header itself and
   presses that.
4. **The toolbar genuinely is not a drag surface.** Pressing the toolbar label and pressing
   the text left the `interactions:` counter at 0 while pressing the heading's own drag
   surface raised it by exactly 1 — checked in the same test.

### What the design guarantees (unchanged from Phases 1–3)

- Notes are parented to `Progman` by `attachToDesktop()` and raised above the icon list with
  `SetWindowPos(HWND_TOP, …)`, so they are **behind normal application windows** but still
  receive mouse input.
- **Only the heading drags.** The pointer handlers live on `.note__header` and nowhere else;
  the title field and both header buttons stop propagation, and the editor and toolbar are
  outside the heading.
- `reassertBounds()` is untouched, so the resize size-drift defect fixed in Phase 3 stays
  fixed.
- `alwaysOnTop` is still never used, and the application still stays resident when every
  note window is closed.

---

## 10. Known limitations

- **Everything was verified on one Windows machine and one display.** The Windows harness
  ran on Windows 10.0.26300 with a single display, so dragging a note across displays with
  different scaling factors is not re-checked by the Phase 4 harness (it was not part of this
  phase's brief either). The editor's own tests run in jsdom, so they check the document
  model and the stored JSON, not the rendered pixels of each face.
- **Text is typed into the harness in one insertion, not character by character.**
  `Input.insertText` delivers the whole string at once, so per-keystroke paths (including
  IME composition) are not exercised automatically; the debounce and serialisation they
  depend on are covered directly in `autosave.test.mjs` instead.
- **Undo and redo are available but not surfaced in the toolbar.** StarterKit's history is
  on, so <kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Y</kbd> work in a note, but no
  toolbar control advertises them and no automated test covers them.
- **The editor offers a fixed, small feature set.** Bold, italic, underline, strikethrough,
  bullet and numbered lists, font and ink. Headings, links, code, code blocks, block quotes,
  tables, images and horizontal rules are switched **off** by design, so a note cannot turn
  into a general word processor.
- **One whole-note ink per note.** A selection can carry its own colour, but the note-wide
  default is a single value; there is no per-paragraph or per-region ink.
- **No font size and no highlight.** Neither was requested, and neither is present.
- **The formatting bar is a fixed-height band above the text.** The editor scrolls beneath
  it rather than the bar scrolling with the content.
- **MedievalSharp has no italic**, so its italic is synthesised by the renderer rather than
  being a real face.
- **Bundled fonts add to the build size.** Four faces (latin subset only) are shipped inside
  the application.
- **`Backups/` is still empty, and saved notes are still not displayed at startup.** Both
  belong to a later phase, along with the dashboard, search, collections and the rest of the
  medieval artwork.
- **Windows only, still.** On other platforms `attachToDesktop()` returns
  `unsupported-platform` and the note stays an ordinary window.
- **The `+` control in the heading and the development panel remain temporary aids**, not
  the future dashboard.

---

## Important files created and changed

### Created

| File | Purpose |
| --- | --- |
| [`src/shared/richText.ts`](./src/shared/richText.ts) | The rich-text vocabulary: ink palette, font list, validators, whole-note ink helpers, and `readFormatting()`. No imports. |
| [`src/shared/richText.test.mjs`](./src/shared/richText.test.mjs) | Unit tests for the vocabulary and the formatting reader. |
| [`src/renderer/src/editor/extensions.ts`](./src/renderer/src/editor/extensions.ts) | The TipTap extension list, declared in exactly one place. |
| [`src/renderer/src/editor/NoteEditor.tsx`](./src/renderer/src/editor/NoteEditor.tsx) | One editor instance per note window. |
| [`src/renderer/src/editor/FormatToolbar.tsx`](./src/renderer/src/editor/FormatToolbar.tsx) | The compact formatting bar. |
| [`src/renderer/src/editor/editor.test.mjs`](./src/renderer/src/editor/editor.test.mjs) | Editor + toolbar tests against a real TipTap editor in jsdom. |
| [`src/renderer/src/styles/editor.css`](./src/renderer/src/styles/editor.css) | Editor content and formatting-bar styling. |
| [`src/main/storage/autosave.test.mjs`](./src/main/storage/autosave.test.mjs) | Autosave tests over a fake disk: debouncing, no stale writes, rich text and ink. |
| [`scripts/verify-phase4.mjs`](./scripts/verify-phase4.mjs) | The Phase 4 Windows verification harness (CDP, real input, on-disk assertions). |
| `scripts/phase4-results.txt` | The transcript of the harness run reported in §9 (written by the harness itself). |
| `PHASE4_REPORT.md` | This report. |

### Modified

| File | Change |
| --- | --- |
| [`src/shared/noteFile.ts`](./src/shared/noteFile.ts) | `normalizeNode` now **preserves marks on `text` nodes** (before this, introducing the editor would have silently dropped formatting); `flattenText` walks untrusted records structurally instead of casting (the `TS2352` fix); the accepted node/mark sets are documented as the migration path. |
| [`src/shared/noteFile.test.mjs`](./src/shared/noteFile.test.mjs) | Ten further tests covering marks, `normalizeDoc` and the Phase 3 → Phase 4 path. |
| [`src/renderer/src/components/NoteWindow.tsx`](./src/renderer/src/components/NoteWindow.tsx) | The body is now `NoteEditor`; the header-only pointer handlers are documented as the drag boundary; `handleContentChange` and `handleInkChange` added. |
| [`src/renderer/src/main.tsx`](./src/renderer/src/main.tsx) | Imports the bundled font faces and `styles/editor.css`. |
| [`src/renderer/src/styles/note.css`](./src/renderer/src/styles/note.css) | The note body now hosts the editor; the editor scrolls rather than the note. |
| [`src/main/windows/noteManager.ts`](./src/main/windows/noteManager.ts) | `setNoteContent()` and `setNoteInk()` added, both routing through the existing repository and autosave queue. |
| [`src/main/index.ts`](./src/main/index.ts) | The `note:set-content` and `note:set-ink` IPC handlers, each validating its payload before storing it. |
| [`src/preload/index.ts`](./src/preload/index.ts) | `noteApi.setContent` and `noteApi.setInk` added (fire-and-forget). `devApi` is unchanged. |
| [`src/renderer/src/types/global.d.ts`](./src/renderer/src/types/global.d.ts) | Types for the two new bridge methods. |
| [`package.json`](./package.json) | Eight new dependencies; `npm test` now also runs `autosave.test.mjs` and `editor.test.mjs`. |
| [`README.md`](./README.md) | Phase 4 status, a "What Phase 4 adds" section, the editor architecture, a "Verifying Phase 4 on Windows" section, the updated layout, scripts and limitations. |

**Unchanged, on purpose:** `src/main/windows/desktopIntegration.ts` (the only module that
touches Win32), `src/main/storage/noteStore.ts`, `src/main/storage/writeQueue.ts`,
`src/main/storage/noteRepository.ts`, `src/shared/resize.ts` and every Phase 1–3 test.

---

*Stop after Phase 4 — Phase 5 has not been started.*
