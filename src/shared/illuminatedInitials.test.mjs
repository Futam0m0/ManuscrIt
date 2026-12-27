/**
 * Unit tests for the illuminated-initial vocabulary in `illuminatedInitials.ts`.
 *
 * Run with `npm test` (Node's built-in test runner, TypeScript type stripping).
 * `illuminatedInitials.ts` is import-free at runtime, so Node can load it directly.
 *
 * These cover the four things the rest of Phase 5 depends on:
 *  - the three modes, the four colour treatments and the size/face presets,
 *  - the defaults a new note starts with, and the way an older or malformed note falls
 *    back to them (the reserved Phase 3/4 field was a boolean, and must still be read),
 *  - `withInitials`, which may never disturb any other style field, and
 *  - **which character to decorate**, walked in real ProseMirror positions - the part that
 *    decides whether the decoration lands on the first letter or on the wrong one.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_INITIALS,
  INITIALS_FACES,
  INITIALS_LETTERS,
  INITIALS_MODES,
  INITIALS_SIZES,
  INITIALS_TREATMENTS,
  collectInitialLetters,
  initialArtworkName,
  initialsClasses,
  initialsFromStyle,
  normalizeInitials,
  withInitials
} from './illuminatedInitials.ts'
import { INK_COLOURS, NOTE_FONTS } from './richText.ts'
import { docFromText } from './noteFile.ts'

/* ------------------------------------------------------------------------ modes */

test('the three modes are none, the note and each paragraph, in that order', () => {
  assert.deepEqual(
    INITIALS_MODES.map((mode) => mode.id),
    ['off', 'note', 'paragraph']
  )
  for (const mode of INITIALS_MODES) {
    assert.ok(mode.label.length > 0, `${mode.id} has a label a person can read`)
  }
})

/* ------------------------------------------------------------------- treatments */

test('the four colour treatments have unique ids, labels and colours', () => {
  assert.deepEqual(
    INITIALS_TREATMENTS.map((treatment) => treatment.id),
    ['red-gold', 'blue-gold', 'green-gold', 'gold']
  )
  assert.equal(new Set(INITIALS_TREATMENTS.map((treatment) => treatment.label)).size, 4)
  for (const treatment of INITIALS_TREATMENTS) {
    assert.match(treatment.colour, /^#[0-9a-f]{6}$/, `${treatment.id} has a usable colour`)
    assert.match(treatment.accent, /^#[0-9a-f]{6}$/, `${treatment.id} has a usable accent`)
    assert.notEqual(treatment.colour, treatment.accent, `${treatment.id} is not a flat block`)
    // Every treatment is drawn from the inks the application already ships, so an initial
    // can never introduce a colour the rest of the note does not have.
    assert.ok(
      INK_COLOURS.some((ink) => ink.hex === treatment.colour),
      `${treatment.id} uses a palette ink`
    )
  }
})

test('the three coloured treatments are gilded with the palette gold', () => {
  const coloured = INITIALS_TREATMENTS.filter((treatment) => treatment.id !== 'gold')
  const golds = new Set(coloured.map((treatment) => treatment.accent))
  assert.equal(golds.size, 1, 'every colour treatment is gilded with the same gold')
  assert.ok(INK_COLOURS.some((ink) => ink.hex === [...golds][0]), 'and it is a palette ink')

  // The gold treatment has no second colour to contrast with, so it uses a burnished
  // darker gold for its rule instead.
  const gold = INITIALS_TREATMENTS.find((treatment) => treatment.id === 'gold')
  assert.equal(gold.colour, [...golds][0])
  assert.notEqual(gold.accent, gold.colour)
})

/* --------------------------------------------------------------- the alphabet */

test('the alphabet names all 26 letters the artwork supplies, A to Z', () => {
  assert.equal(INITIALS_LETTERS.length, 26)
  assert.equal(new Set(INITIALS_LETTERS).size, 26)
  assert.equal(INITIALS_LETTERS.join(''), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ')
})

test('the artwork file is named after the upper-cased letter and the treatment', () => {
  assert.equal(initialArtworkName('a', 'red-gold'), 'A-red-gold.svg')
  assert.equal(initialArtworkName('Z', 'gold'), 'Z-gold.svg')
  // Every letter, in every treatment, and lower-case input resolving to the upper-case file.
  for (const letter of INITIALS_LETTERS) {
    for (const treatment of INITIALS_TREATMENTS) {
      assert.equal(
        initialArtworkName(letter.toLowerCase(), treatment.id),
        `${letter}-${treatment.id}.svg`
      )
      assert.equal(
        initialArtworkName(letter, treatment.id),
        `${letter}-${treatment.id}.svg`
      )
    }
  }
})

/* --------------------------------------------------------------- sizes and faces */

test('the size presets are three distinct, ordered steps', () => {
  assert.deepEqual(
    INITIALS_SIZES.map((size) => size.id),
    ['small', 'medium', 'large']
  )
  assert.equal(new Set(INITIALS_SIZES.map((size) => size.label)).size, 3)
})

test('every decorative face is a font the application already bundles', () => {
  assert.ok(INITIALS_FACES.length >= 2)
  for (const face of INITIALS_FACES) {
    const font = NOTE_FONTS.find((entry) => entry.id === face.id)
    assert.ok(font, `${face.id} is a bundled font`)
    assert.equal(face.label, font.label, `${face.id} carries that font's label`)
  }
  // The readable default is deliberately not offered as a decorative face.
  assert.equal(
    INITIALS_FACES.some((face) => face.id === NOTE_FONTS[0].id),
    false
  )
})

/* --------------------------------------------------------------------- defaults */

test('a note defaults to the first letter of the note, red and gold, medium, MedievalSharp', () => {
  assert.deepEqual(DEFAULT_INITIALS, {
    mode: 'note',
    treatment: 'red-gold',
    size: 'medium',
    face: 'medievalsharp'
  })
  assert.ok(INITIALS_MODES.some((mode) => mode.id === DEFAULT_INITIALS.mode))
  assert.ok(INITIALS_TREATMENTS.some((treatment) => treatment.id === DEFAULT_INITIALS.treatment))
  assert.ok(INITIALS_SIZES.some((size) => size.id === DEFAULT_INITIALS.size))
  assert.ok(INITIALS_FACES.some((face) => face.id === DEFAULT_INITIALS.face))
})

/* ------------------------------------------------------------------- validating */

test('a malformed value falls back to the defaults, field by field', () => {
  for (const value of [undefined, null, 'Hear ye', 7, [], { mode: 'sideways' }]) {
    assert.deepEqual(normalizeInitials(value), { ...DEFAULT_INITIALS })
  }
})

test('a partly valid value keeps the parts that are usable', () => {
  assert.deepEqual(normalizeInitials({ mode: 'paragraph' }), {
    ...DEFAULT_INITIALS,
    mode: 'paragraph'
  })
  assert.deepEqual(normalizeInitials({ mode: 'paragraph', treatment: 'blue-gold', size: 'nope' }), {
    ...DEFAULT_INITIALS,
    mode: 'paragraph',
    treatment: 'blue-gold'
  })
})

test('a bad field falls back to the note\'s own setting, not to the default', () => {
  const base = {
    mode: 'paragraph',
    treatment: 'gold',
    size: 'large',
    face: 'im-fell-english'
  }
  assert.deepEqual(normalizeInitials({ mode: 3, size: 'small' }, base), { ...base, size: 'small' })
  assert.deepEqual(normalizeInitials({}, base), { ...base })
})

test('every valid combination survives normalisation unchanged', () => {
  for (const mode of INITIALS_MODES) {
    for (const treatment of INITIALS_TREATMENTS) {
      for (const size of INITIALS_SIZES) {
        for (const face of INITIALS_FACES) {
          const value = { mode: mode.id, treatment: treatment.id, size: size.id, face: face.id }
          assert.deepEqual(normalizeInitials(value), value)
        }
      }
    }
  }
})

test('normalisation always returns a fresh object, so no settings can be shared', () => {
  const base = normalizeInitials(DEFAULT_INITIALS)
  assert.notEqual(base, DEFAULT_INITIALS)
  assert.notEqual(normalizeInitials(DEFAULT_INITIALS, base), base)
})

test('the reserved boolean field still means what it meant in Phase 3 and 4', () => {
  // `false` said "no illuminated initials"; it keeps that meaning.
  assert.equal(normalizeInitials(false).mode, 'off')
  assert.equal(initialsFromStyle({ illuminatedInitials: false }).mode, 'off')
  // `true` said "on", which reads as the default mode rather than as whatever the note
  // happened to be set to.
  assert.equal(normalizeInitials(true).mode, DEFAULT_INITIALS.mode)
  assert.equal(normalizeInitials(true, { ...DEFAULT_INITIALS, mode: 'off' }).mode, 'note')
  assert.equal(normalizeInitials(true, { ...DEFAULT_INITIALS, mode: 'paragraph' }).mode, 'paragraph')
})

test('a note written before this phase reads as the defaults', () => {
  assert.deepEqual(initialsFromStyle(undefined), { ...DEFAULT_INITIALS })
  assert.deepEqual(initialsFromStyle({}), { ...DEFAULT_INITIALS })
  assert.deepEqual(initialsFromStyle({ inkColour: '#23456b', paperMaterial: 'parchment' }), {
    ...DEFAULT_INITIALS
  })
  assert.deepEqual(initialsFromStyle({ illuminatedInitials: 'nonsense' }), { ...DEFAULT_INITIALS })
})

test('a stored configuration is read back exactly as it was written', () => {
  const stored = {
    mode: 'paragraph',
    treatment: 'blue-gold',
    size: 'large',
    face: 'cormorant-garamond'
  }
  assert.deepEqual(initialsFromStyle({ illuminatedInitials: stored }), stored)
})

/* ------------------------------------------------------------------ withInitials */

test('a new note is seeded with the default settings', () => {
  // Exactly what `createNote()` stores for a brand-new parchment.
  assert.deepEqual(withInitials(undefined, DEFAULT_INITIALS), {
    illuminatedInitials: { ...DEFAULT_INITIALS }
  })
})

test('changing the initial leaves every other style field alone', () => {
  const style = {
    paperMaterial: 'parchment',
    paperEdge: 'torn',
    fontFamily: "'EB Garamond', Georgia, serif",
    inkColour: '#23456b',
    illuminatedInitials: false,
    pinned: true
  }
  const next = withInitials(style, { mode: 'paragraph' })

  assert.equal(next.paperMaterial, 'parchment')
  assert.equal(next.paperEdge, 'torn')
  assert.equal(next.fontFamily, "'EB Garamond', Georgia, serif")
  assert.equal(next.inkColour, '#23456b')
  assert.equal(next.pinned, true)
  assert.equal(next.illuminatedInitials.mode, 'paragraph')
  // The other fields of the note's own configuration are kept, not reset.
  assert.equal(next.illuminatedInitials.treatment, DEFAULT_INITIALS.treatment)
  assert.equal(next.illuminatedInitials.size, DEFAULT_INITIALS.size)
  assert.equal(next.illuminatedInitials.face, DEFAULT_INITIALS.face)
})

test('changing the initial never mutates the style it was given', () => {
  const style = { inkColour: '#23456b', illuminatedInitials: { ...DEFAULT_INITIALS } }
  const before = JSON.stringify(style)
  const next = withInitials(style, { size: 'large' })

  assert.equal(JSON.stringify(style), before, 'the input object is untouched')
  assert.notEqual(next, style)
  assert.equal(next.illuminatedInitials.size, 'large')
  assert.equal(style.illuminatedInitials.size, 'medium', 'the old object still holds the old size')
})

test('an unusable value leaves the note with usable settings rather than an error', () => {
  const style = { inkColour: '#23456b' }
  assert.deepEqual(withInitials(style, { mode: 42, treatment: null }).illuminatedInitials, {
    ...DEFAULT_INITIALS
  })
  assert.equal(withInitials(style, undefined).inkColour, '#23456b')
})

/* ---------------------------------------------------------------- the decoration */

test('the classes name the treatment that selects the artwork', () => {
  assert.equal(
    initialsClasses({ mode: 'note', treatment: 'gold', size: 'small', face: 'im-fell-english' }),
    'illuminated-initial illuminated-initial--gold'
  )
})

test('every treatment has a class of its own, and no size or face class is drawn', () => {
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
        // The artwork carries the size and the lettering, so those two class names would have
        // nothing left to paint and must not be drawn any more.
        assert.equal(classes.includes(`illuminated-initial--${size.id}`), false)
        assert.equal(classes.includes(`illuminated-initial--${face.id}`), false)
      }
    }
  }
})

/* ------------------------------------------------------------ which letter, where */

/** One paragraph holding one run of text. */
const paragraph = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const doc = (...content) => ({ type: 'doc', content })
const listItem = (text) => ({ type: 'listItem', content: [paragraph(text)] })
const bulletList = (...items) => ({ type: 'bulletList', content: items.map(listItem) })

test('the first letter of a note is the first letter of its first paragraph', () => {
  const found = collectInitialLetters(doc(paragraph('Hear ye')), 'note')
  // Documents start at position 0; a paragraph's content starts at 1.
  assert.deepEqual(found, [{ from: 1, to: 2, letter: 'H' }])
})

test('mode "off" decorates nothing at all', () => {
  assert.deepEqual(collectInitialLetters(doc(paragraph('Hear ye')), 'off'), [])
})

test('mode "note" decorates exactly one letter, however long the note is', () => {
  const found = collectInitialLetters(
    doc(paragraph('Hear ye'), paragraph('Another line'), paragraph('And another')),
    'note'
  )
  assert.deepEqual(found, [{ from: 1, to: 2, letter: 'H' }])
})

test('mode "paragraph" decorates the first letter of every paragraph', () => {
  const found = collectInitialLetters(
    doc(paragraph('Hear ye'), paragraph('Another line'), paragraph('And another')),
    'paragraph'
  )
  // "Hear ye" (7 characters) starts at 0 and its content at 1; the next paragraph starts
  // at 9 and so on, which is the arithmetic that decides where each span lands.
  assert.deepEqual(found, [
    { from: 1, to: 2, letter: 'H' },
    { from: 10, to: 11, letter: 'A' },
    { from: 24, to: 25, letter: 'A' }
  ])
})

test('leading whitespace is skipped, not decorated', () => {
  assert.deepEqual(collectInitialLetters(doc(paragraph('   Hear ye')), 'note'), [
    { from: 4, to: 5, letter: 'H' }
  ])
  // A space at the end of one text run and the letter at the start of the next (which is
  // what a mark boundary looks like) is still handled.
  const split = doc({
    type: 'paragraph',
    content: [{ type: 'text', text: ' ' }, { type: 'text', text: 'Hear ye', marks: [{ type: 'bold' }] }]
  })
  assert.deepEqual(collectInitialLetters(split, 'note'), [{ from: 2, to: 3, letter: 'H' }])
})

test('an empty paragraph produces no decoration, and the note\'s initial moves on', () => {
  // A note whose first paragraph is empty: the initial belongs to the first paragraph that
  // actually has a letter in it.
  assert.deepEqual(collectInitialLetters(doc(paragraph(''), paragraph('Hear ye')), 'note'), [
    { from: 3, to: 4, letter: 'H' }
  ])

  // And an empty paragraph in the middle is simply passed over.
  assert.deepEqual(
    collectInitialLetters(doc(paragraph('Hear ye'), paragraph(''), paragraph('Another')), 'paragraph'),
    [
      { from: 1, to: 2, letter: 'H' },
      { from: 12, to: 13, letter: 'A' }
    ]
  )
})

test('a note of nothing but empty or blank paragraphs decorates nothing', () => {
  assert.deepEqual(collectInitialLetters(doc(paragraph(''), paragraph('   '), paragraph('')), 'note'), [])
  assert.deepEqual(
    collectInitialLetters(doc(paragraph(''), paragraph('   '), paragraph('')), 'paragraph'),
    []
  )
  assert.deepEqual(collectInitialLetters(doc(), 'note'), [])
  assert.deepEqual(collectInitialLetters(doc(), 'paragraph'), [])
})

test('a blank paragraph written by an earlier phase has no content array at all', () => {
  // `docFromText` stores a blank line as a bare `{ type: 'paragraph' }`, with no `content`
  // key, and that is the shape a Phase 3 or Phase 4 note really has on disk. It is still
  // two positions wide, so an initial after it must not slide back by one.
  assert.deepEqual(collectInitialLetters(docFromText('\nHear ye'), 'note'), [
    { from: 3, to: 4, letter: 'H' }
  ])
  assert.deepEqual(
    collectInitialLetters(docFromText('\n\n  \nHear ye\nBye'), 'paragraph'),
    [
      { from: 9, to: 10, letter: 'H' },
      { from: 18, to: 19, letter: 'B' }
    ]
  )
})

test('a note that begins with a list gets its initial inside that list', () => {
  const found = collectInitialLetters(doc(bulletList('oats', 'ale')), 'note')
  // bulletList starts at 0, its item at 1, the item's paragraph at 2, its text at 3.
  assert.deepEqual(found, [{ from: 3, to: 4, letter: 'o' }])
})

test('every list item counts as a paragraph for the per-paragraph mode', () => {
  const found = collectInitialLetters(
    doc(paragraph('Hear ye'), bulletList('oats', 'ale')),
    'paragraph'
  )
  // "Hear ye" occupies 0..9, so the list starts at 9, its first item at 10 and that item's
  // text at 12; each item is 8 positions wide.
  assert.deepEqual(found, [
    { from: 1, to: 2, letter: 'H' },
    { from: 12, to: 13, letter: 'o' },
    { from: 20, to: 21, letter: 'a' }
  ])
})

test('an ordered list is walked the same way', () => {
  const ordered = doc({ type: 'orderedList', content: [listItem('first')] })
  assert.deepEqual(collectInitialLetters(ordered, 'note'), [{ from: 3, to: 4, letter: 'f' }])
})

test('a list inside a list is still read in position order', () => {
  const nested = doc({
    type: 'bulletList',
    content: [
      { type: 'listItem', content: [paragraph('oats'), bulletList('ale')] },
      listItem('cheese')
    ]
  })
  const found = collectInitialLetters(nested, 'paragraph')
  assert.deepEqual(found.map((letter) => letter.letter), ['o', 'a', 'c'])
  const positions = found.map((letter) => letter.from)
  assert.deepEqual([...positions].sort((a, b) => a - b), positions)
  assert.deepEqual(collectInitialLetters(nested, 'note'), [{ from: 3, to: 4, letter: 'o' }])
})

test('a hardBreak is stepped over rather than decorated', () => {
  const leading = doc({
    type: 'paragraph',
    content: [{ type: 'hardBreak' }, { type: 'text', text: 'Hear ye' }]
  })
  assert.deepEqual(collectInitialLetters(leading, 'note'), [{ from: 2, to: 3, letter: 'H' }])

  const trailing = doc({
    type: 'paragraph',
    content: [{ type: 'text', text: 'Hear ye' }, { type: 'hardBreak' }, { type: 'text', text: 'again' }]
  })
  assert.deepEqual(collectInitialLetters(trailing, 'note'), [{ from: 1, to: 2, letter: 'H' }])
})

test('a hardBreak-only paragraph produces no decoration', () => {
  const found = collectInitialLetters(
    doc({ type: 'paragraph', content: [{ type: 'hardBreak' }, { type: 'hardBreak' }] }, paragraph('Hear ye')),
    'note'
  )
  // The first paragraph is two hard breaks (2) plus its own brackets (2), so the second
  // paragraph starts at 4 and its first letter sits one position further in.
  assert.deepEqual(found, [{ from: 5, to: 6, letter: 'H' }])
})

test('marks do not move the initial', () => {
  const marked = doc({
    type: 'paragraph',
    content: [
      {
        type: 'text',
        text: 'Hear ye',
        marks: [{ type: 'bold' }, { type: 'textStyle', attrs: { color: '#9c2b1b' } }]
      }
    ]
  })
  assert.deepEqual(collectInitialLetters(marked, 'note'), [{ from: 1, to: 2, letter: 'H' }])
})

test('a lower-case opening letter is illuminated, and points at the character typed', () => {
  const found = collectInitialLetters(doc(paragraph('manuscript')), 'note')
  // The decoration wraps the lower-case letter the user typed; only the *artwork* is the
  // upper-case `M`, which the renderer resolves from this same character.
  assert.deepEqual(found, [{ from: 1, to: 2, letter: 'm' }])
})

test('leading punctuation and quotation marks are stepped over, not decorated', () => {
  // The mark stays in the document; the first letter after it is the one illuminated.
  assert.deepEqual(collectInitialLetters(doc(paragraph('"Once upon a time"')), 'note'), [
    { from: 2, to: 3, letter: 'O' }
  ])
  assert.deepEqual(collectInitialLetters(doc(paragraph('\u2014Once upon a time')), 'note'), [
    { from: 2, to: 3, letter: 'O' }
  ])
  assert.deepEqual(collectInitialLetters(doc(paragraph('(Once upon a time)')), 'note'), [
    { from: 2, to: 3, letter: 'O' }
  ])
  // Several marks in a row are all stepped over.
  assert.deepEqual(collectInitialLetters(doc(paragraph('\u201c\u2014 (Once')), 'note'), [
    { from: 5, to: 6, letter: 'O' }
  ])
})

test('a digit, symbol or emoji opening the note blocks any later letter', () => {
  // An initial belongs to the *first* meaningful character; if that character is not a
  // letter, the note is simply not illuminated - a later word is never promoted instead.
  for (const text of ['123 ABC', '\u2605 Welcome', '\u{1F600} Hello', '42 oats', '\u20ac 5 each']) {
    assert.deepEqual(collectInitialLetters(doc(paragraph(text)), 'note'), [], text)
    assert.deepEqual(collectInitialLetters(doc(paragraph(text)), 'paragraph'), [], text)
  }
})

test('a letter outside ASCII does not block, but is not illuminated either', () => {
  // A non-ASCII letter is still "meaningful", so it decides the question - and the answer is
  // "not illuminable", so nothing is decorated and no later letter is picked up.
  assert.deepEqual(collectInitialLetters(doc(paragraph('\u00c9tude')), 'note'), [])
  assert.deepEqual(collectInitialLetters(doc(paragraph('\u4e00 hears')), 'note'), [])
})

test('an astral character is classified as one whole character, not split', () => {
  // The two halves of the emoji must never be read apart, or the second half could be
  // mistaken for a surrogate "letter"; either way the paragraph decorates nothing.
  assert.deepEqual(collectInitialLetters(doc(paragraph('\u{1F642} Hear ye')), 'note'), [])
})

test('the letters are returned in document order', () => {
  const found = collectInitialLetters(
    doc(paragraph('one'), bulletList('two'), paragraph('three')),
    'paragraph'
  )
  assert.deepEqual(found.map((letter) => letter.letter), ['o', 't', 't'])
  const positions = found.map((letter) => letter.from)
  assert.deepEqual([...positions].sort((a, b) => a - b), positions)
})

test('every letter points at the character it names', () => {
  const document = doc(paragraph('Hear ye'), bulletList('oats'), paragraph('And ale'))
  for (const mode of ['note', 'paragraph']) {
    for (const letter of collectInitialLetters(document, mode)) {
      assert.equal(letter.to - letter.from, letter.letter.length)
    }
  }
})
