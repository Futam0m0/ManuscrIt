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
