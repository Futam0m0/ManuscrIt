/**
 * Illuminated initials: the vocabulary shared by the editor, the formatting toolbar and
 * the main process.
 *
 * An *illuminated initial* is the decorated first letter of a medieval manuscript. Here it
 * is a **rendering**, never a stored character: the editor wraps the existing letter in a
 * ProseMirror decoration (see `src/renderer/src/editor/illuminatedInitials.ts`), so the
 * document itself keeps exactly the text the user typed. Everything in this module is
 * therefore about *which* character to decorate and *how* it should look - never about
 * changing text.
 *
 * This module is deliberately **import-free at runtime** (only erased type-only imports),
 * so it can be used from the renderer, from the main process and from plain Node tests
 * without any resolution setup - the same rule `noteFile.ts` and `richText.ts` follow.
 *
 * Three kinds of setting live here, and they are stored apart:
 *
 *  - the **mode**, which chooses whether one letter is decorated, one per paragraph, or
 *    none at all,
 *  - the **colour treatment**, which selects one of the four approved artwork variants
 *    (red-gold, blue-gold, green-gold and gold), and
 *  - the **appearance** - a size preset and one of the bundled decorative faces. These were
 *    the pre-artwork way of drawing the initial. They no longer affect the rendering (the
 *    artwork fixes both the letterform and the height), but a saved note still carries them,
 *    so they are kept, validated and written back untouched rather than dropped.
 */

import type {
  IlluminatedInitialsStyle,
  InitialsFace,
  InitialsMode,
  InitialsSize,
  InitialsTreatment,
  NoteStyle,
  TipTapDoc,
  TipTapNode
} from './noteFile'

/* ------------------------------------------------------------------------ modes */

export interface InitialsModeOption {
  id: InitialsMode
  label: string
}

/** The three modes, in the order the toolbar offers them. */
export const INITIALS_MODES: readonly InitialsModeOption[] = [
  { id: 'off', label: 'None' },
  { id: 'note', label: 'First letter of note' },
  { id: 'paragraph', label: 'First letter of each paragraph' }
]

/* ------------------------------------------------------------------- treatments */

export interface InitialsTreatmentOption {
  id: InitialsTreatment
  label: string
  /** The letter itself, `#rrggbb`. */
  colour: string
  /** The gold (or burnished) rule around it, `#rrggbb`. */
  accent: string
}

/**
 * The four manuscript colour treatments.
 *
 * Every letter colour is one of the inks the app already ships, and the accent is either
 * the palette gold or a burnished darker gold, so an initial can never drift away from the
 * rest of the note's palette. The colours are duplicated in `styles/editor.css` (which is
 * where they are actually painted); the tests keep the two in step.
 */
export const INITIALS_TREATMENTS: readonly InitialsTreatmentOption[] = [
  { id: 'red-gold', label: 'Red and gold', colour: '#9c2b1b', accent: '#8a6a1f' },
  { id: 'blue-gold', label: 'Blue and gold', colour: '#23456b', accent: '#8a6a1f' },
  { id: 'green-gold', label: 'Green and gold', colour: '#2f5d3a', accent: '#8a6a1f' },
  { id: 'gold', label: 'Gold', colour: '#8a6a1f', accent: '#6b4f13' }
]

/* ---------------------------------------------------------------- the alphabet */

/**
 * The letters the approved artwork supplies, in order.
 *
 * Every letter here is drawn in each of the four treatments, so the collection is 26 x 4 =
 * 104 files. A note's first meaningful character is illuminated only when it is one of
 * these letters (see {@link collectInitialLetters}).
 */
export const INITIALS_LETTERS: readonly string[] = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')

/**
 * The file name of the approved artwork for one letter and treatment, e.g.
 * `A-red-gold.svg`.
 *
 * The letter is upper-cased first, so a note that opens with a lowercase `a` resolves to the
 * same `A` artwork. This is only the *name*; mapping it to a bundled URL is the renderer's
 * job (see `src/renderer/src/illuminatedInitialAssets.ts`), which keeps this module free of
 * any asset import.
 */
export function initialArtworkName(letter: string, treatment: InitialsTreatment): string {
  return `${letter.toUpperCase()}-${treatment}.svg`
}

/* ---------------------------------------------------------------- sizes and faces */

export interface InitialsSizeOption {
  id: InitialsSize
  label: string
}

/**
 * Size presets, left over from the pre-artwork rendering.
 *
 * The approved artwork is drawn at one fixed height (60 CSS pixels), so the size no longer
 * changes what is painted. The list survives only so a saved note's `size` is still
 * recognised and written back unchanged - dropping it would silently rewrite existing notes.
 */
export const INITIALS_SIZES: readonly InitialsSizeOption[] = [
  { id: 'small', label: 'Small' },
  { id: 'medium', label: 'Medium' },
  { id: 'large', label: 'Large' }
]

export interface InitialsFaceOption {
  id: InitialsFace
  label: string
}

/**
 * Decorative faces, left over from the pre-artwork rendering.
 *
 * The artwork carries its own lettering, so the face no longer changes what is painted. Like
 * {@link INITIALS_SIZES} it survives only so a saved note's `face` round-trips untouched.
 */
export const INITIALS_FACES: readonly InitialsFaceOption[] = [
  { id: 'medievalsharp', label: 'MedievalSharp' },
  { id: 'im-fell-english', label: 'IM Fell English' },
  { id: 'cormorant-garamond', label: 'Cormorant Garamond' }
]

/* --------------------------------------------------------------------- defaults */

/**
 * The defaults, and the settings a note written before this phase falls back to.
 *
 * "First letter of note" is the default because it is the classic illuminated manuscript
 * look: one decorated initial opening the text. A note that was explicitly switched *off*
 * (the reserved Phase 3/4 field was a boolean `false`) stays off - see
 * {@link normalizeInitials}.
 */
export const DEFAULT_INITIALS: IlluminatedInitialsStyle = {
  mode: 'note',
  treatment: 'red-gold',
  size: 'medium',
  face: 'medievalsharp'
}

/* ------------------------------------------------------------------- validating */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isMode(value: unknown): value is InitialsMode {
  return typeof value === 'string' && INITIALS_MODES.some((option) => option.id === value)
}

function isTreatment(value: unknown): value is InitialsTreatment {
  return typeof value === 'string' && INITIALS_TREATMENTS.some((option) => option.id === value)
}

function isSize(value: unknown): value is InitialsSize {
  return typeof value === 'string' && INITIALS_SIZES.some((option) => option.id === value)
}

function isFace(value: unknown): value is InitialsFace {
  return typeof value === 'string' && INITIALS_FACES.some((option) => option.id === value)
}

/**
 * Coerce an untrusted value into usable illuminated-initial settings.
 *
 * Anything missing or unusable falls back to `base` (the note's current settings, or the
 * defaults), field by field, so one bad value can never lose the rest of a note's choices.
 *
 * The reserved Phase 3/4 field was a boolean: `false` meant "no illuminated initials", and
 * such a note keeps that meaning here. `true` meant "on", which reads as the default mode.
 */
export function normalizeInitials(
  value: unknown,
  base: IlluminatedInitialsStyle = DEFAULT_INITIALS
): IlluminatedInitialsStyle {
  if (value === false) return { ...base, mode: 'off' }
  if (value === true) return { ...base, mode: base.mode === 'off' ? DEFAULT_INITIALS.mode : base.mode }
  if (!isRecord(value)) return { ...base }

  return {
    mode: isMode(value['mode']) ? value['mode'] : base.mode,
    treatment: isTreatment(value['treatment']) ? value['treatment'] : base.treatment,
    size: isSize(value['size']) ? value['size'] : base.size,
    face: isFace(value['face']) ? value['face'] : base.face
  }
}

/**
 * The illuminated-initial settings of a note.
 *
 * A note with no settings at all - every note written by Phase 3 or Phase 4 - reads as the
 * defaults instead of erroring, so an older parchment still opens.
 */
export function initialsFromStyle(style: NoteStyle | undefined): IlluminatedInitialsStyle {
  return normalizeInitials(style?.illuminatedInitials)
}

/**
 * A copy of `style` with new illuminated-initial settings, leaving every other reserved
 * field (paper material, edge style, font family, ink, pinning, ...) untouched.
 *
 * A partial value only changes the fields it names: the rest are taken from the note's own
 * current settings, so a call that only moves the mode cannot silently reset the colours.
 */
export function withInitials(style: NoteStyle | undefined, value: unknown): NoteStyle {
  return { ...(style ?? {}), illuminatedInitials: normalizeInitials(value, initialsFromStyle(style)) }
}

/* ---------------------------------------------------------------- the decoration */

/**
 * The CSS classes that paint one set of settings. Mirrors `styles/editor.css`.
 *
 * Only the treatment survives as a class: the artwork itself carries the size, the lettering
 * and the colours, so a size or face class would have nothing to paint.
 */
export function initialsClasses(config: IlluminatedInitialsStyle): string {
  return `illuminated-initial illuminated-initial--${config.treatment}`
}

/** One letter to decorate, addressed by its ProseMirror positions. */
export interface InitialLetter {
  /** Position immediately before the letter. */
  from: number
  /** Position immediately after the letter. */
  to: number
  /** The character itself, for the `data-initial` attribute. */
  letter: string
}

/**
 * How many positions a node occupies.
 *
 * This is ProseMirror's own rule, restated for plain JSON: a text node is as long as its
 * text, an inline leaf (a `hardBreak`) takes one position, and a container takes two
 * brackets plus everything inside it. Getting this wrong would put the decoration on the
 * wrong character, which is why it is spelled out here and covered by tests.
 */
function nodeSize(node: TipTapNode): number {
  if (node.type === 'text') return (node.text ?? '').length
  // Anything that can hold children takes two brackets of its own, even when it holds
  // nothing. An empty paragraph stored by an earlier phase has no `content` array at all
  // (`docFromText` writes a blank line as `{ type: 'paragraph' }`), so it must not be
  // mistaken for an inline leaf: that would shift every later initial by one position.
  if (isTextBlock(node) || Array.isArray(node.content)) {
    let size = 2
    for (const child of node.content ?? []) size += nodeSize(child)
    return size
  }
  return 1 // an inline leaf, such as a hardBreak
}

/** A paragraph is the only text block this schema has; lists simply contain them. */
function isTextBlock(node: TipTapNode): boolean {
  return node.type === 'paragraph'
}

/** The only characters that may be illuminated: an ASCII letter, upper or lower case. */
const ILLUMINABLE_LETTER = /^[A-Za-z]$/

/**
 * The first *illuminable* character of a paragraph, with its positions.
 *
 * The rule is: skip leading whitespace and leading punctuation (quotation marks, brackets,
 * dashes and the like), then look at what is left. If that first meaningful character is an
 * ASCII letter, it is the one to illuminate - the punctuation that preceded it stays in the
 * document, untouched. If it is anything else - a digit, a symbol, an emoji, or a letter
 * outside ASCII - nothing is illuminated, and no *later* letter is picked up either: an
 * initial only ever belongs to the true first meaningful character.
 *
 * So `"Once` decorates the `O`, while `123 ABC` and `★ Welcome` decorate nothing.
 *
 * A paragraph with no meaningful character at all - an empty one, or one of only spaces and
 * punctuation - yields `null`, so it can never produce a broken decoration. A `hardBreak` is
 * stepped over rather than decorated.
 *
 * A character is read as a whole *code point*, not as one UTF-16 unit, so the two halves of
 * an astral character (an emoji, say) are never split apart while it is being classified.
 */
function firstLetterIn(block: TipTapNode, contentStart: number): InitialLetter | null {
  let position = contentStart
  for (const child of block.content ?? []) {
    if (child.type !== 'text') {
      position += nodeSize(child)
      continue
    }
    const text = child.text ?? ''
    let index = 0
    while (index < text.length) {
      const character = String.fromCodePoint(text.codePointAt(index) as number)
      const width = character.length
      // Whitespace and punctuation are stepped over without deciding anything: they stay in
      // the text, and the first character that is neither is the one that counts.
      if (!/\s/u.test(character) && !/\p{P}/u.test(character)) {
        return ILLUMINABLE_LETTER.test(character)
          ? { from: position + index, to: position + index + width, letter: character }
          : null
      }
      index += width
    }
    position += text.length
  }
  return null
}

/**
 * Every letter that should be decorated, in document order.
 *
 * The walk is depth-first, so "the first letter of the note" is the first letter of the
 * first text block *wherever it is* - a note that begins with a list has its first
 * initial inside the list's first item, not on an assumed opening paragraph.
 */
export function collectInitialLetters(doc: TipTapDoc, mode: InitialsMode): InitialLetter[] {
  const found: InitialLetter[] = []
  if (mode === 'off') return found

  let finished = false

  const visit = (node: TipTapNode, position: number): void => {
    if (finished) return
    if (isTextBlock(node)) {
      const letter = firstLetterIn(node, position + 1)
      if (letter) {
        found.push(letter)
        if (mode === 'note') finished = true
      }
      return
    }
    let childPosition = position + 1
    for (const child of node.content ?? []) {
      if (finished) return
      visit(child, childPosition)
      childPosition += nodeSize(child)
    }
  }

  let childPosition = 0
  for (const child of doc.content ?? []) {
    visit(child, childPosition)
    childPosition += nodeSize(child)
  }
  return found
}
