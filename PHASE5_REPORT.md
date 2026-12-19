# Phase 5 Report — Illuminated Initials

**Medieval Sticky Notes · Phase 5**
Authentic medieval manuscript-style illuminated initials (the decorated enlarged first
letter of a manuscript), rendered inside the Phase 4 rich-text note without ever changing
the document's text.

Phases 1–4 are unchanged in behaviour and architecture. Phase 6 was **not** started.

---

## 1. Summary of implementation

A note can now open with a genuine illuminated initial.

- **Three modes**, configurable independently per note:
  - **None** — no decoration at all.
  - **First letter of note** — decorate only the first textual letter of the note. **This is
    the default for newly created notes.**
  - **First letter of each paragraph** — decorate the first textual letter of every
    paragraph (including a paragraph inside a list item).
- **Four manuscript colour treatments** — *Red and gold*, *Blue and gold*, *Green and gold*
  and *Gold*. Every letter colour is an ink the app already ships, and every accent is the
  palette gold or a burnished darker gold, so an initial can never drift away from the rest
  of the note's palette.
- **Appearance controls** — three size presets (*Small* / *Medium* / *Large*, i.e. 1.55em /
  1.95em / 2.4em of the body text) and three decorative faces drawn from the fonts the
  application already bundles (MedievalSharp, IM Fell English, Cormorant Garamond).
- **The appearance is manuscript-like, not a modern drop-cap.** The letter keeps the body's
  line, sits on a faint parchment ground with a fine burnished 1 px rule, and is enlarged
  only as far as a hand-worked capital would be. There is no image, no float and no
  oversized cap that would push the text out of place.
- **The decorated letter is the user's own character.** The initial is a **ProseMirror
  decoration** (an inline `Decoration.inline(from, to, { class, 'data-initial' })`), i.e. a
  `<span>` produced at render time. Nothing is inserted, duplicated, replaced or rewritten,
  and no HTML, special character or custom mark is ever stored in the document.
- **It follows the text by itself.** The decoration is rebuilt from the document on every
  change, so retyping the first character, adding a paragraph above it or converting the
  opening paragraph into a list moves the initial with the text.
- **Stored on the note, in the reserved field.** The configuration lives in
  `style.illuminatedInitials` of the same `Notes/<id>.note.json` file, written by the
  existing debounced autosave queue and atomic writer. No second storage system and **no
  schema-version change**.
- **A compact control in the existing formatting bar.** A mode select, a live preview of the
  decorated letter and (while a decorative mode is on) the treatment, size and face selects
  share one small group in the toolbar. The toolbar was not redesigned.

---

## 2. Files changed and their purpose

### Added

| File | Purpose |
| --- | --- |
| [`src/shared/illuminatedInitials.ts`](./src/shared/illuminatedInitials.ts) | The whole vocabulary in one import-free module: the three modes, the four treatments, the three sizes, the three faces, `DEFAULT_INITIALS`, `normalizeInitials()`, `initialsFromStyle()`, `withInitials()`, `initialsClasses()` and `collectInitialLetters()` (which letter, at which ProseMirror positions). Used by the renderer, the main process and plain Node tests alike. |
| [`src/renderer/src/editor/illuminatedInitials.ts`](./src/renderer/src/editor/illuminatedInitials.ts) | The TipTap extension: a `Plugin<DecorationSet>` that wraps each chosen letter in a classed `<span>` at render time, and the `refreshIlluminatedInitials` command used when a *setting* (not the text) changes. |
| [`src/shared/illuminatedInitials.test.mjs`](./src/shared/illuminatedInitials.test.mjs) | Unit tests for the vocabulary: modes, treatments, sizes, faces, defaults, fallbacks, position arithmetic, first-letter detection, empty paragraphs, paragraphs and list items. |
| [`scripts/verify-phase5.mjs`](./scripts/verify-phase5.mjs) | The 108-check Phase 5 Windows harness (real application, remote debugging, real mouse and keyboard input), which also captures the screenshots. |
| [`scripts/screenshots/phase5-*.png`](./scripts/screenshots) | The mode and colour-treatment screenshots used in §11. |

### Modified

| File | Change |
| --- | --- |
| [`src/shared/noteFile.ts`](./src/shared/noteFile.ts) | `NoteStyle.illuminatedInitials` widened from the reserved `boolean` to `IlluminatedInitialsStyle \| boolean`; the `IlluminatedInitialsStyle`, `InitialsMode`, `InitialsTreatment`, `InitialsSize` and `InitialsFace` types added. **`NOTE_SCHEMA_VERSION` stays at 1.** |
| [`src/renderer/src/editor/extensions.ts`](./src/renderer/src/editor/extensions.ts) | The initial extension added to the single extension list; `createEditorExtensions()` now takes the `getInitials` getter. |
| [`src/renderer/src/editor/NoteEditor.tsx`](./src/renderer/src/editor/NoteEditor.tsx) | Passes the note's current settings into the editor via a ref, and issues `refreshIlluminatedInitials` when the settings change (compared by value, so an unrelated re-render is a no-op). |
| [`src/renderer/src/editor/FormatToolbar.tsx`](./src/renderer/src/editor/FormatToolbar.tsx) | The illuminated-initial group: mode select, the letter preview, and the treatment/size/face selects, each with an accessible label and a tooltip; `onMouseDown` keeps the editor selection and never starts a drag. |
| [`src/renderer/src/styles/editor.css`](./src/renderer/src/styles/editor.css) | The `.illuminated-initial` styling (the four treatments, three sizes, three faces) and the new toolbar group's styling, plus a height ceiling on `.format-toolbar` (see §9). |
| [`src/renderer/src/styles/note.css`](./src/renderer/src/styles/note.css) | `.note__body` clips instead of hiding its overflow (`overflow: clip`), so focusing the editor can no longer scroll the body (see §9). |
| [`src/renderer/src/components/NoteWindow.tsx`](./src/renderer/src/components/NoteWindow.tsx) | Reads `style.illuminatedInitials` from the note state and sends changes over the existing bridge. |
| [`src/renderer/src/types/global.d.ts`](./src/renderer/src/types/global.d.ts) | `setInitials` declared on the `noteApi` surface. |
| [`src/preload/index.ts`](./src/preload/index.ts) | `noteApi.setInitials(initials)` → `note:set-initials`. |
| [`src/main/index.ts`](./src/main/index.ts) | The `note:set-initials` handler: resolves the note from the sender, validates the payload with `normalizeInitials()` and stores it. |
| [`src/main/windows/noteManager.ts`](./src/main/windows/noteManager.ts) | The manager's `setInitials`, which writes only `style.illuminatedInitials` through the repository. |
| [`src/main/storage/noteRepository.ts`](./src/main/storage/noteRepository.ts) | `setInitials()` added beside `setInk()`, using `withInitials()` and the existing autosave queue. |
| [`src/main/storage/autosave.test.mjs`](./src/main/storage/autosave.test.mjs) | Regression coverage for the new field: defaults on a new note, a choice surviving reopen, two notes independent, a partial update not resetting the rest, the reserved `false` still meaning "off", damaged values falling back, and no other style field being invented. |
| [`src/renderer/src/editor/editor.test.mjs`](./src/renderer/src/editor/editor.test.mjs) | Editor-level regression coverage: the document is unchanged by the decoration, bold/italic/underline/strikethrough and both lists still work, the initial follows an edited first character, and empty paragraphs and lists behave. |
| [`tsconfig.web.json`](./tsconfig.web.json) | `allowImportingTsExtensions` so the renderer may import the shared module with an explicit `.ts` (required by Node's test runner, accepted by `tsc` and Vite). |
| [`README.md`](./README.md) | Status, a "What Phase 5 adds" section, the Phase 5 verification instructions, the project layout and the known limitations. |

No existing test was weakened, skipped or removed.

---

## 3. Illuminated-initial settings and defaults

Settings are stored per note, in `style.illuminatedInitials`:

```json
{
  "mode": "note",
  "treatment": "red-gold",
  "size": "medium",
  "face": "medievalsharp"
}
```

| Field | Values | Default |
| --- | --- | --- |
| `mode` | `off` · `note` · `paragraph` | `note` (first letter of the note) |
| `treatment` | `red-gold` · `blue-gold` · `green-gold` · `gold` | `red-gold` |
| `size` | `small` · `medium` · `large` | `medium` |
| `face` | `medievalsharp` · `im-fell-english` · `cormorant-garamond` | `medievalsharp` |

Treatments, with the letter colour and the burnished accent used for the rule:

| Treatment | Letter | Accent |
| --- | --- | --- |
| Red and gold | `#9c2b1b` | `#8a6a1f` |
| Blue and gold | `#23456b` | `#8a6a1f` |
| Green and gold | `#2f5d3a` | `#8a6a1f` |
| Gold | `#8a6a1f` | `#6b4f13` |

Sizes are `font-size` multipliers of the body text: 1.55em (small), 1.95em (medium), 2.4em
(large) — deliberately short steps, from "a little larger than the text" to "clearly an
initial".

**A newly created note** gets `DEFAULT_INITIALS` written by the same creation path that
seeds its title and body, so a brand-new note is immediately illuminated and the setting is
already on disk.

---

## 4. How the initial is rendered without modifying document text

The decoration is a ProseMirror plugin, added by
[`illuminatedInitials.ts`](./src/renderer/src/editor/illuminatedInitials.ts):

```ts
DecorationSet.create(
  doc,
  letters.map((letter) =>
    Decoration.inline(letter.from, letter.to, {
      class: initialsClasses(config),
      'data-initial': letter.letter
    })
  )
)
```

Why this is non-destructive:

- `Decoration.inline` is a **view-layer** concept. It has no representation in the document,
  so it cannot appear in the JSON that is saved, and it cannot break the document's
  structure.
- The decoration is **recomputed on every change** (`transaction.docChanged`), and the
  plugin falls back to `value.map(transaction.mapping, transaction.doc)` when only the
  mapping changed, so the initial tracks the first character as the user types, deletes or
  re-paragraphs.
- Because the settings live on the note rather than in the document, changing them produces
  no document transaction; the `refreshIlluminatedInitials` command therefore issues one
  with `tr.setMeta(illuminatedInitialsKey, true)`, which is what triggers a redraw.

**Which letter is decorated** is decided in one place,
`collectInitialLetters(doc, mode)` in
[`src/shared/illuminatedInitials.ts`](./src/shared/illuminatedInitials.ts):

- The walk is **depth-first**, so "the first letter of the note" is the first letter of the
  first *text block wherever it is*. A note that begins with a bullet list gets its initial
  inside the list's first item, not on an assumed opening paragraph.
- Positions follow ProseMirror's own arithmetic: a text node is as long as its text, an
  inline leaf such as a `hardBreak` is one position, and a container is two brackets plus
  its children. An **empty paragraph written by an earlier phase** is `{ "type":
  "paragraph" }` with no `content` array and is still **two** positions wide; it is therefore
  treated as a text block, never as an inline leaf (mistaking it for one would shift every
  later initial by one position).
- Leading whitespace is skipped, and a paragraph with **no visible character at all** yields
  `null`, so an empty paragraph (or one made only of spaces) produces **no decoration**
  rather than a broken one.
- A character is read as a whole **code point**, so both halves of an astral character (an
  emoji, say) cannot be decorated separately.

Consequences for editing, all of which the harness exercises:

- The caret can be placed before and after the initial, and it can be selected, deleted,
  retyped, bolded, italicised, underlined, struck through, re-coloured or given a font of
  its own — all ordinary editing, because from the document's point of view the letter is
  ordinary text.
- Lists and paragraphs stay valid TipTap JSON (`doc → bulletList → listItem → paragraph →
  text`), because nothing structural is inserted.
- Moving and resizing the note do not touch the document at all, so the initial is unaffected.
- Empty paragraphs cannot produce a mark.

---

## 5. Persistence and backwards compatibility

- **Where it is stored.** In the note's own file,
  `Documents/Medieval Sticky Notes/Notes/<id>.note.json`, as `style.illuminatedInitials`
  beside `style.inkColour` and the other reserved fields.
- **How it is written.** Over the existing `note:set-initials` IPC channel, validated in the
  main process with `normalizeInitials()` and stored through the existing repository method,
  so it flows through the Phase 3 **debounced, serialised autosave queue** and the **atomic**
  write (temporary file → flush → rename). There is no second persistence mechanism, and
  nothing is written per keystroke.
- **Survives closing and reopening a note.** The renderer reads `style.illuminatedInitials`
  from the note state each time a note window opens.
- **Survives restarting the application.** The setting is part of the note file that the
  repository loads at startup.
- **Each note keeps its own configuration.** The harness verifies two notes opened together
  retain different treatments.
- **Phase 3 and Phase 4 notes still load.** A note with no `illuminatedInitials` at all reads
  as the defaults through `initialsFromStyle()`, which never throws.
- **The reserved boolean is still honoured.** `illuminatedInitials: false` (the Phase 3/4
  reserved meaning, "no initial") reads as `mode: 'off'`; `true` reads as the default mode.
  This is why the stored type is `IlluminatedInitialsStyle | boolean` rather than a
  replacement.
- **Missing or malformed settings fall back safely, field by field.** `normalizeInitials()`
  validates each field independently, so one unusable value cannot lose the rest of a note's
  choices; an unknown `mode`, a non-string `treatment`, a numeric `size`, an object `face` —
  or a whole style that is a string — all fall back without error.
- **Everything else is preserved.** Only `style.illuminatedInitials` is written. Note ids,
  documents, positions, dimensions, ink colours and font settings are untouched; the harness
  reads the note back and confirms the other fields are as they were.
- **No schema change.** `NOTE_SCHEMA_VERSION` remains **1**. The new value fits inside the
  field Phase 3 deliberately reserved for it, so no migration is required: an older file is
  read by the new code without a transformation step, and no existing file needs rewriting.

---

## 6. Dependencies added or removed, including licences

**None added, none removed.**

Phase 5 is built entirely from what the project already ships:

| Dependency | Licence | Phase 5 use |
| --- | --- | --- |
| `@tiptap/core`, `@tiptap/pm`, `@tiptap/react` | MIT | The extension, the ProseMirror `Plugin`, `Decoration` and `DecorationSet` — the mechanism the brief asked for. |
| `@tiptap/starter-kit`, `@tiptap/extension-text-style` | MIT | The Phase 4 editor and marks, unchanged. |
| `@fontsource/medievalsharp` | OFL-1.1 | The default decorative face. |
| `@fontsource/im-fell-english` | OFL-1.1 | A decorative face. |
| `@fontsource/cormorant-garamond` | OFL-1.1 | A decorative face. |
| `@fontsource/eb-garamond` | OFL-1.1 | The Phase 4 body font, unchanged. |
| `koffi`, `react`, `react-dom` | Apache-2.0 / MIT | Unchanged. |

No paid API, subscription, cloud service, account or synchronisation is involved, and the
desktop attachment implementation is untouched.

---

## 7. Automated test results

`npm test` (Node's built-in test runner over `src/**/*.test.mjs`):

```
ℹ tests 204
ℹ suites 0
ℹ pass 204
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 3636.412
```

**204 passed, 0 failed** (exit 0). This includes
[`src/shared/illuminatedInitials.test.mjs`](./src/shared/illuminatedInitials.test.mjs) and
the new cases in [`autosave.test.mjs`](./src/main/storage/autosave.test.mjs) and
[`editor.test.mjs`](./src/renderer/src/editor/editor.test.mjs). No test was weakened or
removed.

Coverage against the brief's list:

| Required coverage | Where |
| --- | --- |
| All three modes | `illuminatedInitials.test.mjs` (`collectInitialLetters` for `off`/`note`/`paragraph`) and `verify-phase5.mjs` Test 3 |
| All four colour treatments | `illuminatedInitials.test.mjs` (ids, colours, accents, classes) and `verify-phase5.mjs` Test 4 |
| Size and decorative-style settings | `illuminatedInitials.test.mjs` and `verify-phase5.mjs` Test 5 (three sizes, three faces) |
| Default settings for newly created notes | `autosave.test.mjs` and `verify-phase5.mjs` Test 1 |
| Existing notes without settings | `illuminatedInitials.test.mjs` (`initialsFromStyle(undefined)`) and `verify-phase5.mjs` Test 8 |
| Invalid settings and fallback | `illuminatedInitials.test.mjs`, `autosave.test.mjs` (including "nothing else was invented") and `verify-phase5.mjs` Tests 13–15 |
| First textual character detection | `illuminatedInitials.test.mjs` (`collectInitialLetters`) and `verify-phase5.mjs` Tests 11–12 |
| Empty paragraphs | `illuminatedInitials.test.mjs` (empty and whitespace-only paragraphs, and the position arithmetic for a content-less paragraph) and `verify-phase5.mjs` Test 11 |
| Paragraphs and list items | `illuminatedInitials.test.mjs` and `verify-phase5.mjs` Tests 11–12 (paragraph mode over a paragraph / empty paragraph / bullet list / paragraph fixture) |
| Updating the initial after editing the first character | `verify-phase5.mjs` Test 6, and Document 2 (Controller) of `editor.test.mjs` |
| Text unchanged by decoration | `verify-phase5.mjs` Test 6 (the stored JSON is compared with the typed text) and `editor.test.mjs` |
| Multiple notes retaining independent settings | `autosave.test.mjs` and `verify-phase5.mjs` Test 16 |
| Persistence after closing and reopening | `autosave.test.mjs` and `verify-phase5.mjs` Tests 7 and 10 (including a full application restart) |
| Regression coverage for existing rich-text features | `editor.test.mjs`, `richText.test.mjs`, `noteFile.test.mjs`, plus the Phase 3 and Phase 4 harnesses re-run in full |

---

## 8. Build and typecheck results

`npm run typecheck`:

```
> npm run typecheck:node && npm run typecheck:web
(no diagnostics)
exit code 0
```

`npm run build` (which runs both typechecks before building):

```
out/main/index.js                 64.95 kB
out/preload/index.js               3.75 kB
out/renderer/index.html
out/renderer/assets/index-*.css   21.37 kB
out/renderer/assets/index-*.js  1,520.22 kB
86 modules transformed
plus all fourteen bundled font files
exit code 0
```

Both exit **0**. The CSS bundle grew from 20.02 kB to 21.37 kB, which is the initial's
treatments, sizes and faces plus the toolbar group.

---

## 9. Phase 3 and Phase 4 regression results

Both harnesses were re-run against the final tree, each from a clean application profile
(the previous Electron processes stopped and its own `.electron-userdata-phaseN` directory
removed first):

| Harness | Result | Transcript |
| --- | --- | --- |
| `node scripts/verify-phase3.mjs` | **67 passed, 0 failed** (exit 0) | `scripts/phase3-results.txt` |
| `node scripts/verify-phase4.mjs` | **77 passed, 0 failed** (exit 0) | `scripts/phase4-results.txt` |
| `node scripts/verify-phase5.mjs` | **108 passed, 0 failed** (exit 0) | `scripts/phase5-results.txt` |

### The one regression found, and its fix

The first Phase 5 toolbar was **144 px tall inside a 122 px note body** at the default
320×240 window. Because the body is a fixed-height flex box, an over-tall bar squeezed the
writing area and pushed the editable content past the body's clip. The Phase 4 harness
focuses the editor before pressing a toolbar button; that focus scrolled the body — an
`overflow: hidden` box is still *programmatically* scrollable — which carried the toolbar's
top row above the body's own top edge, so the computed click landed on the note's header
instead of the button. Phase 4 consequently reported `61 passed, 16 failed` (all four mark
presses storing no mark, and both list conversions doing nothing).

Rather than weaken either harness, the layout was made robust in two complementary ways:

1. [`editor.css`](./src/renderer/src/styles/editor.css) — `.format-toolbar` now has
   `flex: 0 1 auto; max-height: max(80px, calc(100% - 32px)); overflow-y: auto;`. The bar
   **yields first**: it keeps at least a couple of lines for the writing, and a control that
   no longer fits is reached by scrolling the bar rather than by moving the note.
2. [`note.css`](./src/renderer/src/styles/note.css) — `.note__body` uses `overflow: clip`
   instead of `overflow: hidden`. Clipping removes the scroll container entirely, so only the
   editor's own scroll area can ever move.

After the fix, the same build passes Phase 4 (`77 passed, 0 failed`) and Phase 5
(`108 passed, 0 failed`). **No test was modified, weakened or removed** to reach that.

Regression highlights actually observed in the Phase 4 re-run: `pressed=["Bold","Italic",
"Underline","Strikethrough"]`; `types=["doc","bulletList","listItem","paragraph","text"]`
→ `["doc","orderedList",…]`; after closing, restarting and reopening the note,
`strong=1 em=1 u=1 s=1 ol=1 li=2`; move `x 341→401, y 182→222`; resize `320→390, 240→290`;
stored style `{"illuminatedInitials":{"mode":"note","treatment":"red-gold","size":"medium",
"face":"medievalsharp"},"inkColour":"#23456b"}`; `load errors: []`, `save errors: []`;
`files=3 (started at 3)`.

---

## 10. Windows integration test results

`node scripts/verify-phase5.mjs` drives the **real built application** (`npx electron .`)
through Chromium's remote debugging protocol, using genuine mouse presses on the initial
controls and genuine text input in the editor, and checks every claim **twice**: once in the
note window (is the initial drawn, with the settings that were chosen?) and once against the
JSON file on disk (was the text left completely alone?).

```
=== SUMMARY: 108 passed, 0 failed ===
```

What the 17 tests establish:

1. **A brand-new note starts with the default illuminated initial** — the stored style is
   exactly `{"mode":"note","treatment":"red-gold","size":"medium","face":"medievalsharp"}`,
   and the drawn letter carries `illuminated-initial illuminated-initial--medievalsharp
   illuminated-initial--medium illuminated-initial--red-gold`.
2. **The initial controls never start a window drag** — the note's own interaction counter
   does not move when the selects are pressed.
3. **All three modes through the real toolbar** — `modes=["off","note","paragraph"]`; with
   no mode selected the decoration is absent and the text is unchanged.
4. **All four colour treatments** —
   `treatments=["red-gold","blue-gold","green-gold","gold"]`, each drawn in its own letter
   colour and accent, verified as computed RGB against the hex values in the shared module.
5. **Size presets and decorative faces** — `sizes=["small","medium","large"]` measured at
   20.93 / 26.33 / 32.4 px of rendered font size, and
   `faces=["medievalsharp","im-fell-english","cormorant-garamond"]` each applying the
   matching family.
6. **The initial follows the text, and the decoration never changes it** — after retyping
   the first character the drawn letter changes with it, while the document read back from
   the file is byte-for-byte the typed text.
7. **A chosen appearance survives closing and reopening the note.**
8. **Fixtures for notes written before and around this phase** load.
9. **The application restarts** and reloads.
10. **The live note reopens with its chosen initial.**
11. **Paragraph mode over a mixed fixture** (paragraph "Hear ye" / empty paragraph / a bullet
    list / paragraph "Bye now") produces first-letter-of-note `["H"]` and paragraph mode
    `["H","o","a","B"]`, with the document still
    `[…,"bulletList","listItem"]` — the empty paragraph contributes nothing and no broken
    decoration.
12. **A note that begins with a list** yields `["o"]` in note mode (from inside the first
    list item) and `["o","a","F"]` in paragraph mode.
13. **Unusable settings fall back rather than breaking a note**, and unrelated fields are
    preserved (the note keeps `inkColour: "#8a6a1f"`).
14. **The reserved `true`/`false` initial of an older note is still read** — `false` → the
    note opens with `mode: "off"`.
15. **An unreadable style value is ignored, not fatal** — a stray string falls back to the
    defaults (`mode: "note"`, and the initial is drawn on `M`).
16. **Two notes keep independent initials** — one `red-gold`, one `green-gold`, both drawn
    at once.
17. **Nothing was reported as a storage failure** — `load errors: []`, `save errors: []`,
    and the notes folder returns to the three files it started with.

Desktop integration is preserved throughout: the attachment report for every note window is
`{ attached: true, mode: 'progman-interactive', host: 'Progman', interactive: true }`, and
moving, resizing and closing behave exactly as in Phases 1–4.

---

## 11. Screenshots demonstrating each mode and colour treatment

Captured by `scripts/verify-phase5.mjs` from the real note window, in the default 320×240
note:

| Screenshot | Shows |
| --- | --- |
| [phase5-mode-off.png](./scripts/screenshots/phase5-mode-off.png) | **None** — the opening "H" in ordinary text, the toolbar showing mode *None* and the preview blank. |
| [phase5-mode-note.png](./scripts/screenshots/phase5-mode-note.png) | **First letter of note** — only the opening "H" decorated (red and gold, medium, MedievalSharp). |
| [phase5-mode-paragraph.png](./scripts/screenshots/phase5-mode-paragraph.png) | **First letter of each paragraph** — the opening "H" and each later paragraph's first letter decorated, including the first letter inside the list item. |
| [phase5-treatment-red-gold.png](./scripts/screenshots/phase5-treatment-red-gold.png) | **Red and gold** — vermilion letter, gold rule. |
| [phase5-treatment-blue-gold.png](./scripts/screenshots/phase5-treatment-blue-gold.png) | **Blue and gold** — manuscript blue letter, gold rule. |
| [phase5-treatment-green-gold.png](./scripts/screenshots/phase5-treatment-green-gold.png) | **Green and gold** — green letter, gold rule. |
| [phase5-treatment-gold.png](./scripts/screenshots/phase5-treatment-gold.png) | **Gold** — gold letter with a burnished darker-gold rule. |
| [phase5-chosen-appearance.png](./scripts/screenshots/phase5-chosen-appearance.png) | A chosen combination (treatment, size and face changed through the toolbar) with the controls showing the current selection. |

Each screenshot includes the note's formatting bar, so the selected mode and appearance are
visible alongside the result.

---

## 12. Known limitations

- **The initial is a rendering, not a character.** It is drawn over the letter the user
  typed, so it is not part of the text — copying the note out as plain text loses the
  decoration, and it is not visible in an external editor that reads the JSON. This is the
  deliberate consequence of the brief's requirement that the letter remain ordinary editable
  text.
- **A letter, not a picture.** There is no per-note hand-drawn historiated capital, no
  ornamental page border and no image upload; those belong to the later artwork phase. The
  four treatments are the colour combinations the manuscript palette can express, and the
  three faces are the fonts the application already bundles, so the look is restrained by
  design rather than freely drawable.
- **One initial per paragraph at most.** A paragraph gets its first letter decorated or
  nothing; there is no way to decorate a chosen later letter, and the mode applies to the
  whole note rather than to a selection.
- **A paragraph with no visible character gets no initial.** An empty paragraph, or one made
  only of spaces, is skipped rather than decorated.
- **The default note is small.** At the minimum note size (180×140) the formatting bar wraps
  onto several rows and scrolls within its own height ceiling; the writing area keeps a
  couple of lines, and a control that does not fit is reached by scrolling the bar. This is
  the layout rule described in §9, and it is what keeps the bar from squeezing the text in a
  short note.
- **Phase 6 was not started.** The dashboard, search, collections, paper textures, paper
  edges, startup restoration and the system tray remain unimplemented, as the brief requires.
