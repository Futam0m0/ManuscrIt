/**
 * Editor tests: a **real** TipTap editor, driven head-lessly inside jsdom.
 *
 * These are not tests of a mock. The extension list under test is the one the note window
 * actually builds (`extensions.ts`), and the documents are checked through `getJSON()`,
 * which is exactly what is written to disk.
 *
 * jsdom keeps a timer alive after the editors are destroyed, so this file is run with
 * `--test-force-exit` (see the `test` script in `package.json`).
 *
 * Loaded by `node --test` with its TypeScript type stripping, which is why the two shared
 * modules it imports are import-free at runtime and the imports carry explicit `.ts`
 * extensions.
 */
import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { readFile } from 'node:fs/promises'
import { JSDOM } from 'jsdom'

// --- a browser, just enough of one -----------------------------------------
// The globals have to exist *before* TipTap is imported, hence the dynamic imports below.
const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true })

function expose(name, value) {
  Object.defineProperty(globalThis, name, { value, writable: true, configurable: true })
}

expose('window', dom.window)
expose('document', dom.window.document)
for (const name of [
  'Node',
  'Element',
  'HTMLElement',
  'HTMLDocument',
  'DocumentFragment',
  'Text',
  'Range',
  'Selection',
  'MutationObserver',
  'NodeFilter',
  'DOMParser',
  'XMLSerializer',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'Event',
  'CustomEvent',
  'KeyboardEvent',
  'MouseEvent',
  'InputEvent',
  'CompositionEvent',
  'DOMException',
  'FileReader'
]) {
  if (typeof dom.window[name] !== 'undefined') expose(name, dom.window[name])
}
if (!globalThis.navigator || !globalThis.navigator.userAgent) {
  expose('navigator', dom.window.navigator)
}

const { Editor } = await import('@tiptap/core')
const { createEditorExtensions } = await import('./extensions.ts')
const {
  DEFAULT_FONT_STACK,
  DEFAULT_INK_HEX,
  INK_COLOURS,
  NOTE_FONTS,
  fontById,
  inkById,
  readFormatting,
  withInk
} = await import('../../../shared/richText.ts')
const {
  applyNotePatch,
  createEmptyDoc,
  createNoteRecord,
  docFromText,
  normalizeDoc,
  textFromDoc
} = await import('../../../shared/noteFile.ts')
const {
  DEFAULT_INITIALS,
  INITIALS_FACES,
  INITIALS_SIZES,
  INITIALS_TREATMENTS,
  initialsClasses,
  initialsFromStyle
} = await import('../../../shared/illuminatedInitials.ts')

const EB_GARAMOND = fontById('eb-garamond').stack
const VERMILION = inkById('vermilion').hex

/** Every editor built by a test; all are destroyed once the file finishes. */
const editors = []

after(() => {
  for (const editor of editors) editor.destroy()
  dom.window.close()
})

/** A brand-new editor over `content`, torn down with the rest at the end of the run. */
function editorWith(content) {
  const editor = new Editor({
    extensions: createEditorExtensions(),
    content: content ?? createEmptyDoc()
  })
  editors.push(editor)
  return editor
}

/** The single text node of the first paragraph, for mark assertions. */
function firstTextNode(editor) {
  const paragraph = editor.getJSON().content[0]
  assert.equal(paragraph.type, 'paragraph', 'the first block should be a paragraph')
  assert.equal(paragraph.content.length, 1, 'the paragraph should hold one run of text')
  return paragraph.content[0]
}

function markTypes(node) {
  return (node.marks ?? []).map((mark) => mark.type).sort()
}

function textStyleAttrs(node) {
  const mark = (node.marks ?? []).find((entry) => entry.type === 'textStyle')
  return mark?.attrs ?? {}
}

/**
 * `value` as plain JSON data.
 *
 * TipTap builds a mark's `attrs` with `Object.create(null)`, so `deepEqual` would compare
 * the *prototype* as well and report a difference that does not exist in the file. What is
 * actually written to disk is JSON, so comparisons of stored documents are made on the
 * JSON form - the attributes themselves are still compared in full.
 */
function json(value) {
  return JSON.parse(JSON.stringify(value))
}

/**
 * The words of each item in a list node.
 *
 * `textFromDoc` joins a list's items with no separator (a list is not a paragraph), so it
 * cannot tell "oats"+"ale" from "oatsale". Reading the items keeps the two apart.
 */
function itemsOf(list) {
  return list.content.map((item) => item.content[0].content?.[0]?.text ?? '')
}

// --- typing ----------------------------------------------------------------

test('a new note opens as a single empty paragraph', () => {
  const editor = editorWith(createEmptyDoc())
  assert.deepEqual(editor.getJSON(), createEmptyDoc())
  assert.equal(textFromDoc(editor.getJSON()), '')
})

test('typing text puts words in the document', () => {
  const editor = editorWith(createEmptyDoc())
  editor.commands.insertContent('Hear ye, hear ye')
  assert.equal(textFromDoc(editor.getJSON()), 'Hear ye, hear ye')
  assert.equal(editor.getJSON().content.length, 1, 'still one paragraph')
})

test('typing shows the editor as editable and not destroyed', () => {
  const editor = editorWith(createEmptyDoc())
  assert.equal(editor.isEditable, true)
  assert.equal(editor.isDestroyed, false)
})

test('splitting a block creates a second paragraph', () => {
  const editor = editorWith(createEmptyDoc())
  editor.commands.insertContent('first')
  editor.commands.splitBlock()
  editor.commands.insertContent('second')

  const doc = editor.getJSON()
  assert.equal(doc.content.length, 2)
  assert.equal(textFromDoc(doc), 'first\nsecond')
})

test('a multi-line plain document opens with every line kept', () => {
  const editor = editorWith(docFromText('one\ntwo\nthree'))
  assert.equal(textFromDoc(editor.getJSON()), 'one\ntwo\nthree')
})

// --- marks -----------------------------------------------------------------

for (const [name, command] of [
  ['bold', 'toggleBold'],
  ['italic', 'toggleItalic'],
  ['underline', 'toggleUnderline'],
  ['strike', 'toggleStrike']
]) {
  test(`${name} is available and marks the selection`, () => {
    const editor = editorWith(createEmptyDoc())
    assert.equal(
      typeof editor.commands[command],
      'function',
      `${command} should be supplied by the installed extensions`
    )

    editor.commands.insertContent('hear ye')
    editor.commands.selectAll()
    editor.commands[command]()

    const node = firstTextNode(editor)
    assert.deepEqual(markTypes(node), [name])
    assert.equal(editor.isActive(name), true)
    assert.equal(readFormatting(editor)[name], true)
  })

  test(`${name} toggles back off`, () => {
    const editor = editorWith(createEmptyDoc())
    editor.commands.insertContent('hear ye')
    editor.commands.selectAll()
    editor.commands[command]()
    editor.commands[command]()

    assert.deepEqual(markTypes(firstTextNode(editor)), [])
    assert.equal(readFormatting(editor)[name], false)
  })
}

test('underline comes from StarterKit, so no extra package is needed', () => {
  // If a future StarterKit dropped it, this would fail rather than the toolbar silently
  // losing a button.
  const editor = editorWith(createEmptyDoc())
  editor.commands.insertContent('x')
  editor.commands.selectAll()
  assert.equal(editor.chain().toggleUnderline().run(), true)
})

test('marks combine and all survive a save/reload', () => {
  const editor = editorWith(createEmptyDoc())
  editor.commands.insertContent('hear ye')
  editor.commands.selectAll()
  editor.commands.toggleBold()
  editor.commands.toggleItalic()
  editor.commands.toggleUnderline()
  editor.commands.toggleStrike()

  const node = firstTextNode(editor)
  assert.deepEqual(markTypes(node), ['bold', 'italic', 'strike', 'underline'])

  const reloaded = normalizeDoc(JSON.parse(JSON.stringify(editor.getJSON())))
  assert.deepEqual(reloaded, editor.getJSON())
})

test('a mark applies only to the selected words', () => {
  const editor = editorWith(createEmptyDoc())
  editor.commands.insertContent('abcdef')
  editor.commands.setTextSelection({ from: 1, to: 4 })
  editor.commands.toggleItalic()

  const paragraph = editor.getJSON().content[0]
  assert.deepEqual(markTypes(paragraph.content[0]), ['italic'])
  assert.equal(paragraph.content[0].text, 'abc')
  assert.deepEqual(markTypes(paragraph.content[1]), [])
  assert.equal(paragraph.content[1].text, 'def')
})

// --- lists -----------------------------------------------------------------

test('a bullet list is available and wraps the selection', () => {
  const editor = editorWith(createEmptyDoc())
  editor.commands.insertContent('oats')
  editor.commands.toggleBulletList()

  const doc = editor.getJSON()
  assert.equal(doc.content[0].type, 'bulletList')
  assert.equal(doc.content[0].content[0].type, 'listItem')
  // The list's own items are read rather than the flattened text: TipTap leaves a trailing
  // empty paragraph after a list so the caret can leave it, and that paragraph is not a word.
  assert.deepEqual(itemsOf(doc.content[0]), ['oats'])
  assert.equal(editor.isActive('bulletList'), true)
  assert.equal(readFormatting(editor).bulletList, true)
  assert.equal(readFormatting(editor).orderedList, false)
})

test('a numbered list is available and wraps the selection', () => {
  const editor = editorWith(createEmptyDoc())
  editor.commands.insertContent('ale')
  editor.commands.toggleOrderedList()

  const doc = editor.getJSON()
  assert.equal(doc.content[0].type, 'orderedList')
  assert.equal(doc.content[0].content[0].type, 'listItem')
  assert.equal(editor.isActive('orderedList'), true)
  assert.equal(readFormatting(editor).orderedList, true)
})

test('a list keeps several items', () => {
  const editor = editorWith(createEmptyDoc())
  editor.commands.insertContent('oats')
  editor.commands.toggleBulletList()
  // What pressing Enter inside a list item does, without needing a real key event.
  editor.commands.splitListItem('listItem')
  editor.commands.insertContent('ale')

  const list = editor.getJSON().content[0]
  assert.equal(list.type, 'bulletList')
  assert.equal(list.content.length, 2, 'splitting the item makes a second one')
  assert.deepEqual(itemsOf(list), ['oats', 'ale'])
})

test('leaving a list restores a plain paragraph', () => {
  const editor = editorWith(createEmptyDoc())
  editor.commands.insertContent('oats')
  editor.commands.toggleBulletList()
  editor.commands.toggleBulletList()

  assert.equal(editor.getJSON().content[0].type, 'paragraph')
})

// --- fonts -----------------------------------------------------------------

test('every offered font is a real, known stack', () => {
  assert.ok(NOTE_FONTS.length >= 4)
  for (const font of NOTE_FONTS) assert.equal(fontById(font.id).stack, font.stack)
})

test('changing the font of a selection stores a fontFamily mark', () => {
  const editor = editorWith(createEmptyDoc())
  editor.commands.insertContent('hear ye')
  editor.commands.selectAll()
  editor.commands.setFontFamily(EB_GARAMOND)

  assert.equal(textStyleAttrs(firstTextNode(editor)).fontFamily, EB_GARAMOND)
  assert.equal(readFormatting(editor).fontStack, EB_GARAMOND)
})

test('returning to the default font removes the mark instead of storing Georgia', () => {
  const editor = editorWith(createEmptyDoc())
  editor.commands.insertContent('hear ye')
  editor.commands.selectAll()
  editor.commands.setFontFamily(EB_GARAMOND)
  editor.commands.unsetFontFamily()

  assert.equal(textStyleAttrs(firstTextNode(editor)).fontFamily, undefined)
  assert.equal(readFormatting(editor).fontStack, DEFAULT_FONT_STACK)
})

test('a font and a colour share one textStyle mark', () => {
  const editor = editorWith(createEmptyDoc())
  editor.commands.insertContent('hear ye')
  editor.commands.selectAll()
  editor.commands.setFontFamily(EB_GARAMOND)
  editor.commands.setColor(VERMILION)

  const node = firstTextNode(editor)
  const textStyles = (node.marks ?? []).filter((mark) => mark.type === 'textStyle')
  assert.equal(textStyles.length, 1, 'one mark carries both, so neither can erase the other')
  assert.deepEqual(json(textStyles[0].attrs), { fontFamily: EB_GARAMOND, color: VERMILION })
})

test('a font change survives a save/reload', () => {
  const editor = editorWith(createEmptyDoc())
  editor.commands.insertContent('hear ye')
  editor.commands.selectAll()
  editor.commands.setFontFamily(EB_GARAMOND)

  const reloaded = normalizeDoc(JSON.parse(JSON.stringify(editor.getJSON())))
  const reopened = editorWith(reloaded)

  assert.equal(textStyleAttrs(firstTextNode(reopened)).fontFamily, EB_GARAMOND)
  assert.equal(readFormatting(reopened).fontStack, EB_GARAMOND)
})

// --- ink -------------------------------------------------------------------

test('the palette holds the eight named manuscript inks', () => {
  assert.equal(INK_COLOURS.length, 8)
  assert.deepEqual(
    INK_COLOURS.map((ink) => ink.id),
    [
      'iron-gall',
      'dark-brown',
      'vermilion',
      'manuscript-blue',
      'malachite',
      'gold',
      'purple',
      'faded-grey'
    ]
  )
})

test('plain text carries no colour mark, so it inherits the note ink', () => {
  const editor = editorWith(createEmptyDoc())
  editor.commands.insertContent('hear ye')

  assert.equal(textStyleAttrs(firstTextNode(editor)).color, undefined)
  assert.equal(readFormatting(editor).colourHex, null)
})

test('a note written by an earlier phase has no colour mark either', () => {
  const editor = editorWith(normalizeDoc(docFromText('an older note')))
  assert.equal(readFormatting(editor).colourHex, null)
  assert.equal(textFromDoc(editor.getJSON()), 'an older note')
})

test('colouring a selection stores an individual colour mark', () => {
  const editor = editorWith(createEmptyDoc())
  editor.commands.insertContent('abcdef')
  editor.commands.setTextSelection({ from: 1, to: 4 })
  editor.commands.setColor(VERMILION)

  const paragraph = editor.getJSON().content[0]
  assert.equal(textStyleAttrs(paragraph.content[0]).color, VERMILION)
  assert.equal(paragraph.content[0].text, 'abc')
  assert.equal(textStyleAttrs(paragraph.content[1]).color, undefined)
  assert.equal(paragraph.content[1].text, 'def', 'the rest of the note is untouched')
})

test('a selection can be returned to the note ink', () => {
  const editor = editorWith(createEmptyDoc())
  editor.commands.insertContent('hear ye')
  editor.commands.selectAll()
  editor.commands.setColor(VERMILION)
  editor.commands.unsetColor()

  assert.equal(textStyleAttrs(firstTextNode(editor)).color, undefined)
  assert.equal(readFormatting(editor).colourHex, null)
})

test('an individual colour survives a save/reload', () => {
  const editor = editorWith(createEmptyDoc())
  editor.commands.insertContent('hear ye')
  editor.commands.selectAll()
  editor.commands.setColor(VERMILION)

  const reopened = editorWith(normalizeDoc(JSON.parse(JSON.stringify(editor.getJSON()))))
  assert.equal(textStyleAttrs(firstTextNode(reopened)).color, VERMILION)
  assert.equal(readFormatting(reopened).colourHex, VERMILION)
})

test('the note ink and an individual colour are stored independently', () => {
  const editor = editorWith(createEmptyDoc())
  editor.commands.insertContent('abcdef')
  editor.commands.setTextSelection({ from: 1, to: 4 })
  editor.commands.setColor(VERMILION)

  const coloured = json(editor.getJSON())
  const blue = inkById('manuscript-blue').hex

  // Changing the whole-note ink must not touch the document at all. `withInk` takes the hex
  // the note-ink list actually supplies, which is what the toolbar passes it.
  const restyled = applyNotePatch(
    createNoteRecord({ id: 'note-ink', content: editor.getJSON() }),
    { style: withInk(undefined, blue) }
  )
  assert.equal(restyled.style.inkColour, blue)
  assert.deepEqual(json(restyled.content), coloured, 'the individual colour is still there')

  // And going back again leaves the selection colour alone too.
  const reinked = applyNotePatch(restyled, { style: withInk(restyled.style, DEFAULT_INK_HEX) })
  assert.deepEqual(json(reinked.content), coloured)
})

test('changing the text leaves the whole-note ink alone', () => {
  const note = createNoteRecord({ id: 'note-ink', content: createEmptyDoc() })
  const green = inkById('malachite').hex
  const inked = applyNotePatch(note, { style: withInk(undefined, green) })
  const retyped = applyNotePatch(inked, { content: docFromText('new words') })

  assert.equal(retyped.style.inkColour, green)
  assert.equal(textFromDoc(retyped.content), 'new words')
})

// --- predictably formatting what is typed next ------------------------------

test('with nothing selected, a mark applies to the next typed words', () => {
  const editor = editorWith(createEmptyDoc())
  editor.commands.insertContent('plain ')
  editor.commands.toggleBold() // a collapsed cursor: no selection at all
  editor.commands.insertContent('bold')

  const paragraph = editor.getJSON().content[0]
  assert.deepEqual(markTypes(paragraph.content[0]), [])
  assert.equal(paragraph.content[0].text, 'plain ')
  assert.deepEqual(markTypes(paragraph.content[1]), ['bold'])
  assert.equal(paragraph.content[1].text, 'bold')
})

test('with nothing selected, the toolbar reports the marks that will apply', () => {
  const editor = editorWith(createEmptyDoc())
  editor.commands.insertContent('plain ')
  editor.commands.toggleItalic()

  assert.equal(readFormatting(editor).italic, true, 'the next word will be italic')
  editor.commands.insertContent('slanted')
  assert.equal(readFormatting(editor).italic, true)
})

test('with nothing selected, a colour applies to the next typed words', () => {
  const editor = editorWith(createEmptyDoc())
  editor.commands.insertContent('plain ')
  editor.commands.setColor(VERMILION)
  editor.commands.insertContent('red')

  const paragraph = editor.getJSON().content[0]
  assert.equal(textStyleAttrs(paragraph.content[1]).color, VERMILION)
})

test('with nothing selected, a font applies to the next typed words', () => {
  const editor = editorWith(createEmptyDoc())
  editor.commands.insertContent('plain ')
  editor.commands.setFontFamily(EB_GARAMOND)
  editor.commands.insertContent('elegant')

  const paragraph = editor.getJSON().content[0]
  assert.equal(textStyleAttrs(paragraph.content[1]).fontFamily, EB_GARAMOND)
})

test('a list started with nothing selected becomes the next typed block', () => {
  const editor = editorWith(createEmptyDoc())
  editor.commands.toggleBulletList()
  editor.commands.insertContent('oats')

  const list = editor.getJSON().content[0]
  assert.equal(list.type, 'bulletList')
  assert.deepEqual(itemsOf(list), ['oats'])
})

// --- the whole round trip ---------------------------------------------------

/** A document using every feature Phase 4 offers. */
function richlyFormattedDoc() {
  const editor = editorWith(createEmptyDoc())
  editor.commands.insertContent('Hear ye')
  editor.commands.selectAll()
  editor.commands.toggleBold()
  editor.commands.setColor(VERMILION)
  editor.commands.setFontFamily(EB_GARAMOND)

  // Move to the end of the paragraph and start a second block for the list.
  editor.commands.setTextSelection(editor.state.doc.content.size - 1)
  editor.commands.splitBlock()
  editor.commands.insertContent('oats')
  editor.commands.toggleBulletList()
  editor.commands.splitListItem('listItem')
  editor.commands.insertContent('ale')

  return editor
}

test('saving and reloading the whole round trip keeps typing, marks, lists and colours', () => {
  const original = richlyFormattedDoc()
  const saved = original.getJSON()

  // Exactly what the Phase 3 storage does: JSON in a note record, then read back.
  const onDisk = JSON.stringify(createNoteRecord({ id: 'note-round-trip', content: saved }))
  const reloaded = normalizeDoc(JSON.parse(onDisk).content)
  assert.deepEqual(json(reloaded), json(saved), 'the stored document is unchanged by the round trip')

  const reopened = editorWith(reloaded)
  assert.deepEqual(json(reopened.getJSON()), json(saved), 'the editor reopens it exactly as it was')

  const paragraph = reopened.getJSON().content[0]
  assert.equal(paragraph.content[0].text, 'Hear ye')
  assert.deepEqual(markTypes(paragraph.content[0]), ['bold', 'textStyle'])
  assert.deepEqual(json(textStyleAttrs(paragraph.content[0])), {
    fontFamily: EB_GARAMOND,
    color: VERMILION
  })

  const list = reopened.getJSON().content[1]
  assert.equal(list.type, 'bulletList')
  assert.equal(list.content.length, 2)
  assert.deepEqual(itemsOf(list), ['oats', 'ale'])
})

test('reopening a rich note leaves the formatting controls in step', () => {
  const reopened = editorWith(normalizeDoc(richlyFormattedDoc().getJSON()))
  reopened.commands.setTextSelection({ from: 1, to: 5 })

  const formatting = readFormatting(reopened)
  assert.equal(formatting.bold, true)
  assert.equal(formatting.fontStack, EB_GARAMOND)
  assert.equal(formatting.colourHex, VERMILION)
})

test('an empty note stays valid and still accepts typing', () => {
  // `docFromText('')` produces one empty paragraph, which is what an earlier phase wrote
  // for a blank note; `normalizeDoc` must not turn that into an error.
  const empty = normalizeDoc(docFromText(''))
  assert.notEqual(empty, null)
  assert.equal(textFromDoc(empty), '')

  const editor = editorWith(empty)
  assert.equal(textFromDoc(editor.getJSON()), '')
  editor.commands.insertContent('now it has words')
  assert.equal(textFromDoc(editor.getJSON()), 'now it has words')
})

test('a document with no content at all is repaired into a usable empty paragraph', () => {
  const repaired = normalizeDoc({ type: 'doc' })
  assert.deepEqual(repaired, createEmptyDoc())
  assert.equal(textFromDoc(editorWith(repaired).getJSON()), '')
})

/* --- illuminated initials --------------------------------------------------- */
/*
 * The initial is a ProseMirror *decoration*: at render time it floats the approved artwork
 * beside the paragraph as an `<img>` and hides - font-size 0 - the very character the user
 * typed, which stays in the document. Nothing about it is ever written to the JSON. The
 * tests below therefore always check two things at once: what the view draws, and that the
 * JSON is untouched.
 *
 * The plugin never imports the artwork itself; it is handed a `getArtwork` lookup, which is
 * what the renderer fills with Vite-resolved asset URLs. Here the tests inject their own
 * deterministic lookup, so they can assert that the right file was asked for without needing
 * Vite's asset pipeline (which plain Node cannot run). The real asset names are covered,
 * straight from disk, in `illuminatedInitialAssets.test.mjs`.
 */

/** The artwork lookup the tests inject: a stable, predictable URL per letter and treatment. */
function testArtwork(letter, treatment) {
  return `/bundled-initials/${letter.toUpperCase()}-${treatment}.svg`
}

/** An editor whose initial settings can be changed while it is alive. */
function editorWithInitials(content, initials = DEFAULT_INITIALS) {
  const settings = { current: initials }
  const editor = new Editor({
    extensions: createEditorExtensions({
      getInitials: () => settings.current,
      getArtwork: testArtwork
    }),
    content: content ?? createEmptyDoc()
  })
  editors.push(editor)
  return { editor, settings }
}

/** Every illuminated initial the view is drawing, in document order. */
function initialsIn(editor) {
  return [...editor.view.dom.querySelectorAll('img.illuminated-initial')].map((img) => ({
    letter: img.getAttribute('data-initial'),
    // ProseMirror tags its own widget wrapper; only *our* classes are under test here.
    classes: [...img.classList].filter((name) => !name.startsWith('ProseMirror')).join(' '),
    src: img.getAttribute('src')
  }))
}

/** The letters the view keeps in the document, hidden behind their artwork. */
function hiddenLetters(editor) {
  return [...editor.view.dom.querySelectorAll('.illuminated-initial__letter')].map((span) => ({
    letter: span.getAttribute('data-initial'),
    text: span.textContent
  }))
}

/** The plain text of the rendered note, decorations and all. */
function renderedText(editor) {
  return editor.view.dom.textContent
}

test('the first letter of the note is drawn as an illuminated initial', () => {
  const { editor } = editorWithInitials(docFromText('Hear ye, hear ye'))
  const initials = initialsIn(editor)

  assert.equal(initials.length, 1)
  assert.equal(initials[0].letter, 'H')
  assert.equal(initials[0].src, '/bundled-initials/H-red-gold.svg', 'the red-gold H artwork')
  assert.equal(initials[0].classes, 'illuminated-initial illuminated-initial--red-gold')
  // The letter itself stays in the document, hidden, so the text is still editable/copyable.
  assert.deepEqual(hiddenLetters(editor), [{ letter: 'H', text: 'H' }])
})

test('the initial is a rendering: the stored document is exactly what was typed', () => {
  const typed = docFromText('Hear ye, hear ye')
  const { editor } = editorWithInitials(typed)

  assert.deepEqual(json(editor.getJSON()), json(typed), 'the JSON carries no decoration')
  assert.equal(textFromDoc(editor.getJSON()), 'Hear ye, hear ye')
  const paragraph = editor.getJSON().content[0]
  assert.equal(paragraph.content.length, 1, 'no extra text node was inserted')
  assert.equal(paragraph.content[0].marks, undefined, 'no formatting mark was inserted')
  assert.equal(renderedText(editor), 'Hear ye, hear ye', 'the rendered text reads as typed')
})

test('mode "off" draws no initial at all', () => {
  const { editor } = editorWithInitials(docFromText('Hear ye'), { ...DEFAULT_INITIALS, mode: 'off' })
  assert.deepEqual(initialsIn(editor), [])
  assert.equal(textFromDoc(editor.getJSON()), 'Hear ye')
})

test('mode "paragraph" draws one initial per paragraph', () => {
  const { editor } = editorWithInitials(docFromText('Hear ye\nAnother line'), {
    ...DEFAULT_INITIALS,
    mode: 'paragraph'
  })
  assert.deepEqual(
    initialsIn(editor).map((initial) => initial.letter),
    ['H', 'A']
  )
})

test('an empty first paragraph draws nothing, and the initial lands in the first real one', () => {
  const { editor } = editorWithInitials(docFromText('\nHear ye'))
  const initials = initialsIn(editor)

  assert.equal(initials.length, 1)
  assert.equal(initials[0].letter, 'H')
  assert.equal(textFromDoc(editor.getJSON()), '\nHear ye')
})

test('a note of blank paragraphs draws nothing and does not break', () => {
  const { editor } = editorWithInitials({
    type: 'doc',
    content: [
      { type: 'paragraph' },
      { type: 'paragraph', content: [{ type: 'text', text: '   ' }] },
      { type: 'paragraph' }
    ]
  })
  assert.deepEqual(initialsIn(editor), [])
})

test('a note beginning with a list gets its initial inside the first list item', () => {
  const { editor } = editorWithInitials(createEmptyDoc())
  editor.commands.toggleBulletList()
  editor.commands.insertContent('oats')
  editor.commands.splitListItem('listItem')
  editor.commands.insertContent('ale')

  const initials = initialsIn(editor)
  assert.deepEqual(
    initials.map((initial) => initial.letter),
    ['o'],
    'the first letter of the note is the first letter of the list'
  )
  assert.ok(initials[0].classes.includes('illuminated-initial'))

  // The list is still valid TipTap JSON, and it still reads as the user typed it.
  const list = editor.getJSON().content[0]
  assert.equal(list.type, 'bulletList')
  assert.deepEqual(itemsOf(list), ['oats', 'ale'])
  assert.equal(editor.view.dom.textContent, 'oatsale')
})

test('every list item gets its own initial in the per-paragraph mode', () => {
  const { editor } = editorWithInitials(docFromText('Hear ye'), {
    ...DEFAULT_INITIALS,
    mode: 'paragraph'
  })
  editor.commands.setTextSelection(editor.state.doc.content.size - 1)
  editor.commands.splitBlock()
  editor.commands.insertContent('oats')
  editor.commands.toggleBulletList()
  editor.commands.splitListItem('listItem')
  editor.commands.insertContent('ale')

  assert.deepEqual(
    initialsIn(editor).map((initial) => initial.letter),
    ['H', 'o', 'a']
  )
  const list = editor.getJSON().content[1]
  assert.equal(list.type, 'bulletList')
  assert.deepEqual(itemsOf(list), ['oats', 'ale'])
})

test('the caret can be placed after the initial, and typing there is ordinary typing', () => {
  const { editor } = editorWithInitials(docFromText('Hear ye'))
  editor.commands.setTextSelection(2) // immediately after the decorated "H"
  editor.commands.insertContent('i')

  assert.equal(textFromDoc(editor.getJSON()), 'Hiear ye')
  assert.deepEqual(
    initialsIn(editor).map((initial) => initial.letter),
    ['H'],
    'the initial is still the first letter'
  )
})

test('the caret can be placed before the initial, and typing there is ordinary typing', () => {
  const { editor } = editorWithInitials(docFromText('Hear ye'))
  editor.commands.setTextSelection(1) // immediately before the decorated "H"
  editor.commands.insertContent('O')

  assert.equal(textFromDoc(editor.getJSON()), 'OHear ye')
  assert.equal(initialsIn(editor)[0].letter, 'O', 'the initial follows the new first letter')
})

test('editing the first character moves the initial to the new one', () => {
  const { editor } = editorWithInitials(docFromText('Hear ye'))
  editor.commands.setTextSelection({ from: 1, to: 2 })
  editor.commands.insertContent('W')

  assert.equal(textFromDoc(editor.getJSON()), 'Wear ye')
  assert.equal(initialsIn(editor)[0].letter, 'W')
})

test('deleting the first character moves the initial to the next one', () => {
  const { editor } = editorWithInitials(docFromText('Hear ye'))
  editor.commands.deleteRange({ from: 1, to: 2 })

  assert.equal(textFromDoc(editor.getJSON()), 'ear ye')
  assert.equal(initialsIn(editor)[0].letter, 'e')
})

test('deleting the whole note leaves no decoration behind', () => {
  const { editor } = editorWithInitials(docFromText('H'))
  editor.commands.deleteRange({ from: 1, to: 2 })

  assert.equal(textFromDoc(editor.getJSON()), '')
  assert.deepEqual(initialsIn(editor), [])
})

test('changing the treatment redraws a different artwork without touching the text', () => {
  const typed = docFromText('Hear ye, hear ye')
  const { editor, settings } = editorWithInitials(typed)

  settings.current = {
    mode: 'note',
    treatment: 'blue-gold',
    size: 'large',
    face: 'im-fell-english'
  }
  editor.commands.refreshIlluminatedInitials()

  const initials = initialsIn(editor)
  assert.equal(initials.length, 1)
  assert.equal(initials[0].classes, 'illuminated-initial illuminated-initial--blue-gold')
  assert.equal(initials[0].src, '/bundled-initials/H-blue-gold.svg', 'the blue-gold H artwork')
  assert.deepEqual(json(editor.getJSON()), json(typed), 'the document did not move')
})

test('changing the mode only changes what is drawn', () => {
  const typed = docFromText('Hear ye\nAnother line')
  const { editor, settings } = editorWithInitials(typed)

  settings.current = { ...DEFAULT_INITIALS, mode: 'paragraph' }
  editor.commands.refreshIlluminatedInitials()
  assert.equal(initialsIn(editor).length, 2)

  settings.current = { ...DEFAULT_INITIALS, mode: 'off' }
  editor.commands.refreshIlluminatedInitials()
  assert.deepEqual(initialsIn(editor), [])

  settings.current = DEFAULT_INITIALS
  editor.commands.refreshIlluminatedInitials()
  assert.deepEqual(
    initialsIn(editor).map((initial) => initial.letter),
    ['H']
  )

  assert.deepEqual(json(editor.getJSON()), json(typed), 'the text never changed')
})

test('bold, italic and a colour can still be applied to the initial', () => {
  const { editor } = editorWithInitials(docFromText('Hear ye'))
  editor.commands.setTextSelection({ from: 1, to: 2 })
  editor.commands.toggleBold()
  editor.commands.toggleItalic()
  editor.commands.setColor(VERMILION)

  // Formatting the first letter is ordinary formatting: the paragraph's text is split into
  // a marked first run and an unmarked remainder, exactly as it would be without Phase 5.
  const runs = editor.getJSON().content[0].content
  assert.equal(runs.length, 2)
  assert.equal(runs[0].text, 'H')
  assert.deepEqual(markTypes(runs[0]), ['bold', 'italic', 'textStyle'])
  assert.equal(textStyleAttrs(runs[0]).color, VERMILION)
  assert.equal(runs[1].text, 'ear ye')
  assert.equal(runs[1].marks, undefined)
  assert.equal(renderedText(editor), 'Hear ye', 'the text itself never moved')
  assert.equal(initialsIn(editor)[0].letter, 'H', 'and the initial is still drawn')
})

test('formatting elsewhere in the note leaves the initial in place', () => {
  const { editor } = editorWithInitials(docFromText('Hear ye'))
  editor.commands.setTextSelection({ from: 6, to: 8 }) // "ye"
  editor.commands.toggleBold()

  const paragraph = editor.getJSON().content[0]
  assert.equal(paragraph.content.length, 2, 'the run of text was split by the mark')
  assert.deepEqual(markTypes(paragraph.content[1]), ['bold'])
  assert.deepEqual(
    initialsIn(editor).map((initial) => initial.letter),
    ['H']
  )
  assert.equal(renderedText(editor), 'Hear ye')
})

test('a rich note with every Phase 4 feature still saves and reopens unchanged', () => {
  // The Phase 4 round-trip document, opened with the initial switched on.
  const saved = richlyFormattedDoc().getJSON()
  const { editor } = editorWithInitials(saved, { ...DEFAULT_INITIALS, mode: 'paragraph' })

  assert.equal(initialsIn(editor).length, 3, 'the paragraph, and the two list items')
  assert.deepEqual(json(editor.getJSON()), json(saved), 'the saved document is identical')
  assert.equal(renderedText(editor), 'Hear yeoatsale')
})

test('a note written before Phase 5 opens with the default initial', () => {
  const stored = { inkColour: '#23456b', paperMaterial: 'parchment' }
  const { editor } = editorWithInitials(docFromText('Hear ye'), initialsFromStyle(stored))

  assert.deepEqual(
    initialsIn(editor).map((initial) => initial.letter),
    ['H']
  )
  assert.equal(initialsIn(editor)[0].classes.includes('illuminated-initial--red-gold'), true)
})

test('two editors keep their own initial settings, independently', () => {
  const first = editorWithInitials(docFromText('Hear ye'), {
    ...DEFAULT_INITIALS,
    treatment: 'green-gold',
    size: 'small'
  })
  const second = editorWithInitials(docFromText('Hear ye'), {
    ...DEFAULT_INITIALS,
    mode: 'off'
  })

  assert.equal(
    initialsIn(first.editor)[0].classes,
    'illuminated-initial illuminated-initial--green-gold'
  )
  assert.equal(initialsIn(first.editor)[0].src, '/bundled-initials/H-green-gold.svg')
  assert.deepEqual(initialsIn(second.editor), [])
  assert.equal(renderedText(first.editor), 'Hear ye', 'both keep their own text, untouched')
  assert.equal(renderedText(second.editor), 'Hear ye')
})

test('the classes the editor draws are the ones the stylesheet paints', async () => {
  const css = await readFile(new URL('../styles/editor.css', import.meta.url), 'utf8')

  // The artwork `<img>` is floated and fixed-height: this is the drop-cap contract, and it
  // is the only rule the shared class name depends on. The treatment class it also carries
  // is a marker, not a paint: the colours live in the artwork now, not the stylesheet.
  assert.ok(css.includes('.illuminated-initial {'), 'the base rule exists')
  const base = css.slice(css.indexOf('.illuminated-initial {'))
  assert.match(base, /float:\s*left/, 'the initial floats so the text wraps around it')
  assert.match(base, /height:\s*60px/, 'the initial is drawn at a fixed 60px height')
  assert.match(base, /width:\s*auto/, 'its width follows the artwork, so it is never stretched')

  // The typed letter stays in the document but is drawn invisibly behind the artwork.
  assert.ok(css.includes('.illuminated-initial__letter {'), 'the hidden letter rule exists')
  const letter = css.slice(css.indexOf('.illuminated-initial__letter {'))
  assert.match(letter, /font-size:\s*0/, 'the typed letter is hidden, not removed')

  // And what the vocabulary tells the editor to draw really is what the stylesheet names:
  // the base class is painted, and the treatment class is the marker the editor adds.
  for (const treatment of INITIALS_TREATMENTS) {
    for (const size of INITIALS_SIZES) {
      for (const face of INITIALS_FACES) {
        const classes = initialsClasses({
          mode: 'note',
          treatment: treatment.id,
          size: size.id,
          face: face.id
        })
        assert.equal(classes, `illuminated-initial illuminated-initial--${treatment.id}`)
        assert.ok(css.includes('.illuminated-initial '), 'the base class is painted')
        // No size or face class is drawn any more, so none may linger in the stylesheet.
        assert.equal(css.includes(`.illuminated-initial--${size.id}`), false)
        assert.equal(css.includes(`.illuminated-initial--${face.id}`), false)
      }
    }
  }
})
