/**
 * Unit tests for the rich-text vocabulary in `richText.ts`.
 *
 * Run with `npm test` (Node's built-in test runner, TypeScript type stripping).
 * `richText.ts` is import-free at runtime, so Node can load it directly.
 *
 * These cover the four things the rest of Phase 4 depends on:
 *  - the ink palette and its validators (the ink colour is stored, never trusted),
 *  - the font list and its validator (only known stacks are accepted),
 *  - the whole-note ink, which must never disturb any other style field, and
 *  - reading the formatting at the selection, which drives the toolbar.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_FONT_STACK,
  DEFAULT_INK_HEX,
  DEFAULT_INK_ID,
  EMPTY_FORMATTING,
  INK_COLOURS,
  NOTE_FONTS,
  fontById,
  fontIdForStack,
  inkByHex,
  inkById,
  inkFromStyle,
  isInkHex,
  isNoteFontStack,
  normalizeFontStack,
  normalizeInk,
  readFormatting,
  sameFormatting,
  withInk
} from './richText.ts'

/* ------------------------------------------------------------------- the palette */

test('the palette holds the eight manuscript inks with unique ids and hex values', () => {
  assert.equal(INK_COLOURS.length, 8)
  assert.equal(new Set(INK_COLOURS.map((ink) => ink.id)).size, 8)
  assert.equal(new Set(INK_COLOURS.map((ink) => ink.hex)).size, 8)
  for (const ink of INK_COLOURS) {
    assert.ok(isInkHex(ink.hex), `${ink.id} has a usable hex value`)
    assert.ok(ink.label.length > 0, `${ink.id} has a label`)
  }
})

test('the default ink is in the palette and is dark enough to read', () => {
  const ink = inkById(DEFAULT_INK_ID)
  assert.ok(ink)
  assert.equal(ink.hex, DEFAULT_INK_HEX)
  // A dark, readable iron-gall ink: each channel is well below the mid point.
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(DEFAULT_INK_HEX.slice(i, i + 2), 16))
  assert.ok(r < 96 && g < 96 && b < 96, 'the default ink is dark')
})

test('isInkHex accepts only a full #rrggbb value', () => {
  assert.equal(isInkHex('#2b1d0e'), true)
  assert.equal(isInkHex('#ABCDEF'), true)
  assert.equal(isInkHex('red'), false)
  assert.equal(isInkHex('#fff'), false)
  assert.equal(isInkHex('#12345g'), false)
  assert.equal(isInkHex('#1234567'), false)
  assert.equal(isInkHex(null), false)
  assert.equal(isInkHex(42), false)
  assert.equal(isInkHex({ hex: '#2b1d0e' }), false)
})

test('normalizeInk falls back to the default for anything unusable', () => {
  assert.equal(normalizeInk('#9C2B1B'), '#9c2b1b', 'a usable ink is lowercased')
  assert.equal(normalizeInk('red'), DEFAULT_INK_HEX)
  assert.equal(normalizeInk(undefined), DEFAULT_INK_HEX)
  assert.equal(normalizeInk(null), DEFAULT_INK_HEX)
})

test('the palette is addressable by hex and by id', () => {
  assert.equal(inkHex('vermilion'), '#9c2b1b')
  assert.equal(inkByHex('#9C2B1B')?.id, 'vermilion', 'lookup is case-insensitive')
  assert.equal(inkByHex('#000000'), undefined)
  assert.equal(inkById('nonesuch'), undefined)
})

function inkHex(id) {
  const ink = inkById(id)
  assert.ok(ink, `${id} is in the palette`)
  return ink.hex
}

/* --------------------------------------------------------------------- the fonts */

test('the font list offers the readable default plus the four bundled faces', () => {
  assert.equal(NOTE_FONTS[0].stack, DEFAULT_FONT_STACK, 'Georgia stays the default')
  const ids = NOTE_FONTS.map((font) => font.id)
  assert.deepEqual(ids, [
    'georgia',
    'eb-garamond',
    'cormorant-garamond',
    'im-fell-english',
    'medievalsharp'
  ])
  assert.equal(new Set(NOTE_FONTS.map((font) => font.stack)).size, NOTE_FONTS.length)
})

test('isNoteFontStack rejects arbitrary CSS', () => {
  assert.equal(isNoteFontStack(DEFAULT_FONT_STACK), true)
  assert.equal(isNoteFontStack("'EB Garamond', Georgia, serif"), true)
  assert.equal(isNoteFontStack('Comic Sans MS'), false)
  assert.equal(isNoteFontStack("'; background: url(x)"), false)
  assert.equal(isNoteFontStack(undefined), false)
  assert.equal(isNoteFontStack(7), false)
})

test('normalizeFontStack falls back to the readable default', () => {
  assert.equal(normalizeFontStack("'IM Fell English', Georgia, serif"), "'IM Fell English', Georgia, serif")
  assert.equal(normalizeFontStack('Comic Sans MS'), DEFAULT_FONT_STACK)
  assert.equal(normalizeFontStack(undefined), DEFAULT_FONT_STACK)
})

test('a font can be looked up by id and back from its stack', () => {
  assert.equal(fontById('im-fell-english').stack, "'IM Fell English', Georgia, serif")
  assert.equal(fontById('nonesuch').id, 'georgia', 'an unknown id falls back to the default font')
  assert.equal(fontIdForStack("'MedievalSharp', Georgia, serif"), 'medievalsharp')
  assert.equal(fontIdForStack('Comic Sans MS'), null)
})

/* ---------------------------------------------------------------- the whole-note ink */

test('a note with no ink of its own reads as the default ink', () => {
  assert.equal(inkFromStyle(undefined), DEFAULT_INK_HEX)
  assert.equal(inkFromStyle({}), DEFAULT_INK_HEX)
  assert.equal(inkFromStyle({ paperMaterial: 'parchment' }), DEFAULT_INK_HEX, 'Phase 3 notes do not error')
  assert.equal(inkFromStyle({ inkColour: 'not-a-colour' }), DEFAULT_INK_HEX)
})

test('a note with its own ink reads it back', () => {
  assert.equal(inkFromStyle({ inkColour: '#9c2b1b' }), '#9c2b1b')
})

test('changing the whole-note ink leaves every other style field alone', () => {
  const style = { paperMaterial: 'parchment', paperEdge: 'torn', pinned: true, illuminatedInitials: false }
  const next = withInk(style, '#23456b')

  assert.deepEqual(next, { ...style, inkColour: '#23456b' })
  assert.equal(style.inkColour, undefined, 'the original style is not mutated')
})

test('withInk normalizes the value it is given', () => {
  assert.equal(withInk(undefined, 'red').inkColour, DEFAULT_INK_HEX)
  assert.equal(withInk(undefined, '#9C2B1B').inkColour, '#9c2b1b')
  assert.deepEqual(withInk(undefined, '#23456b'), { inkColour: '#23456b' })
})

/* --------------------------------------------------------- reading the toolbar state */

/** A stand-in for a TipTap editor: the only two methods `readFormatting` uses. */
function fakeEditor({ active = [], attrs = {} } = {}) {
  const activeNames = new Set(active)
  return {
    isActive: (name) => activeNames.has(name),
    getAttributes: (name) => attrs[name] ?? {}
  }
}

test('with nothing formatted the reading is the empty value', () => {
  assert.deepEqual(readFormatting(fakeEditor()), EMPTY_FORMATTING)
})

test('the active inline marks and lists are read', () => {
  const state = readFormatting(
    fakeEditor({ active: ['bold', 'underline', 'orderedList'] })
  )
  assert.equal(state.bold, true)
  assert.equal(state.underline, true)
  assert.equal(state.italic, false)
  assert.equal(state.strike, false)
  assert.equal(state.bulletList, false)
  assert.equal(state.orderedList, true)
})

test('the font and the selection colour are read from the textStyle mark', () => {
  const state = readFormatting(
    fakeEditor({
      attrs: {
        textStyle: { color: '#9C2B1B', fontFamily: "'EB Garamond', Georgia, serif" }
      }
    })
  )
  assert.equal(state.colourHex, '#9c2b1b', 'the selection colour is lowercased')
  assert.equal(state.fontStack, "'EB Garamond', Georgia, serif")
})

test('a selection with no colour mark reports no colour, not the default ink', () => {
  // The two inks are stored apart; inheriting the note ink is *not* carrying a colour.
  const state = readFormatting(fakeEditor({ attrs: { textStyle: { fontFamily: DEFAULT_FONT_STACK } } }))
  assert.equal(state.colourHex, null)
  assert.equal(state.fontStack, DEFAULT_FONT_STACK)
})

test('an unusable colour or font in the mark cannot reach the toolbar', () => {
  const state = readFormatting(
    fakeEditor({ attrs: { textStyle: { color: 'red', fontFamily: 'Comic Sans MS' } } })
  )
  assert.equal(state.colourHex, null)
  assert.equal(state.fontStack, DEFAULT_FONT_STACK)
})

test('sameFormatting compares every field', () => {
  const base = readFormatting(fakeEditor({ active: ['bold'], attrs: { textStyle: { color: '#2b1d0e' } } }))
  const same = readFormatting(fakeEditor({ active: ['bold'], attrs: { textStyle: { color: '#2b1d0e' } } }))
  assert.equal(sameFormatting(base, same), true)

  assert.equal(sameFormatting(base, { ...base, italic: true }), false)
  assert.equal(sameFormatting(base, { ...base, colourHex: null }), false)
  assert.equal(sameFormatting(base, { ...base, fontStack: "'MedievalSharp', Georgia, serif" }), false)
  assert.equal(sameFormatting(base, { ...base, orderedList: true }), false)
})
