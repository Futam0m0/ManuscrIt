/**
 * Rich-text vocabulary shared by the editor, the formatting toolbar and the main process:
 * the ink palette, the font list, the validators for both, the whole-note ink helpers and
 * the reading of the formatting that currently applies at the selection.
 *
 * This module is deliberately **import-free at runtime** (only an erased type-only
 * import), so it can be used from the renderer, from the main process and from plain Node
 * tests without any resolution setup - the same rule `noteFile.ts` follows.
 *
 * Two kinds of ink live here and they are stored independently:
 *
 *  - the **whole-note default ink** (`style.inkColour`), which colours text that carries no
 *    explicit colour mark, and
 *  - an **individual colour mark** (`color` on a `textStyle` mark inside the document),
 *    which colours only the selected text.
 *
 * Changing one therefore never disturbs the other.
 */

import type { NoteStyle } from './noteFile'

/** An ink in the manuscript palette. */
export interface InkColour {
  /** Stable id, safe to store. */
  id: string
  /** Human-readable name, used as a tooltip / option label. */
  label: string
  /** `#rrggbb`. */
  hex: string
}

/**
 * The ink palette. Every colour is dark enough to stay readable on parchment; "gold" is
 * intentionally the darkest usable gold rather than a bright yellow.
 */
export const INK_COLOURS: readonly InkColour[] = [
  { id: 'iron-gall', label: 'Iron-gall black', hex: '#2b1d0e' },
  { id: 'dark-brown', label: 'Dark brown', hex: '#4a2c12' },
  { id: 'vermilion', label: 'Vermilion red', hex: '#9c2b1b' },
  { id: 'manuscript-blue', label: 'Manuscript blue', hex: '#23456b' },
  { id: 'malachite', label: 'Malachite green', hex: '#2f5d3a' },
  { id: 'gold', label: 'Gold', hex: '#8a6a1f' },
  { id: 'purple', label: 'Purple', hex: '#5a2f63' },
  { id: 'faded-grey', label: 'Faded grey', hex: '#6b6156' }
]

/** The default ink: dark iron-gall brown, readable on every parchment background. */
export const DEFAULT_INK_ID = 'iron-gall'
export const DEFAULT_INK_HEX = '#2b1d0e'

/** A selectable font. `stack` is the exact CSS value stored in the document. */
export interface NoteFont {
  id: string
  label: string
  /** CSS `font-family` value. Also the value written into the `fontFamily` mark. */
  stack: string
}

/** The readable default. Decorative faces are opt-in per selection. */
export const DEFAULT_FONT_STACK = "Georgia, 'Times New Roman', serif"

/**
 * Fonts offered in the toolbar. All four decorative faces are bundled with the app (see
 * `main.tsx`), so none of them depends on the user having the font installed; Georgia is
 * the always-present fallback and the default.
 */
export const NOTE_FONTS: readonly NoteFont[] = [
  { id: 'georgia', label: 'Georgia (default)', stack: DEFAULT_FONT_STACK },
  { id: 'eb-garamond', label: 'EB Garamond', stack: "'EB Garamond', Georgia, serif" },
  {
    id: 'cormorant-garamond',
    label: 'Cormorant Garamond',
    stack: "'Cormorant Garamond', Georgia, serif"
  },
  { id: 'im-fell-english', label: 'IM Fell English', stack: "'IM Fell English', Georgia, serif" },
  { id: 'medievalsharp', label: 'MedievalSharp', stack: "'MedievalSharp', Georgia, serif" }
]

/** `#rrggbb` only: enough for every palette colour and nothing that could inject CSS. */
const INK_PATTERN = /^#[0-9a-fA-F]{6}$/

export function isInkHex(value: unknown): value is string {
  return typeof value === 'string' && INK_PATTERN.test(value)
}

/** Return `value` when it is a usable ink, otherwise the default ink. */
export function normalizeInk(value: unknown): string {
  return isInkHex(value) ? value.toLowerCase() : DEFAULT_INK_HEX
}

/** The palette entry for a hex value, or undefined. */
export function inkByHex(hex: string): InkColour | undefined {
  const wanted = hex.toLowerCase()
  return INK_COLOURS.find((ink) => ink.hex === wanted)
}

/** The palette entry for an id, or undefined. */
export function inkById(id: string): InkColour | undefined {
  return INK_COLOURS.find((ink) => ink.id === id)
}

/**
 * True when `value` is one of the fonts the app can actually render. Storing the CSS stack
 * (rather than the id) keeps the document self-describing, but only known stacks are
 * accepted, so a hostile payload cannot inject arbitrary `font-family` CSS.
 */
export function isNoteFontStack(value: unknown): value is string {
  return typeof value === 'string' && NOTE_FONTS.some((font) => font.stack === value)
}

/** Return `value` when it is a known font stack, otherwise the readable default. */
export function normalizeFontStack(value: unknown): string {
  return isNoteFontStack(value) ? value : DEFAULT_FONT_STACK
}

/** The font entry for an id, falling back to the default font. */
export function fontById(id: string): NoteFont {
  return NOTE_FONTS.find((font) => font.id === id) ?? NOTE_FONTS[0]
}

/** The id of the font whose stack is `stack`, or `null` when it is not a known font. */
export function fontIdForStack(stack: string): string | null {
  return NOTE_FONTS.find((font) => font.stack === stack)?.id ?? null
}

/**
 * The whole-note default ink of a note.
 *
 * A note written before this phase has no `style.inkColour`, and such a note must keep
 * looking exactly as it did, so the default ink is returned rather than an error.
 */
export function inkFromStyle(style: NoteStyle | undefined): string {
  return normalizeInk(style?.inkColour)
}

/**
 * A copy of `style` with a new whole-note ink, leaving every other reserved field (paper
 * material, edge style, font family, pinning, ...) untouched.
 */
export function withInk(style: NoteStyle | undefined, ink: unknown): NoteStyle {
  return { ...(style ?? {}), inkColour: normalizeInk(ink) }
}

/* ------------------------------------------------------------------ formatting */

/**
 * The formatting that applies at the current selection, as the toolbar needs it.
 *
 * `colourHex` is `null` when the selection carries no colour mark of its own, i.e. when it
 * simply inherits the note's default ink. The two are kept apart on purpose: the note ink
 * and an individual colour are stored in different places and never overwrite each other.
 */
export interface FormattingState {
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  bulletList: boolean
  orderedList: boolean
  /** The font stack in effect; the readable default when the selection carries no font. */
  fontStack: string
  /** The selection's own ink, or `null` when it inherits the note's default ink. */
  colourHex: string | null
}

/** A stable "nothing is formatted" value, used before the editor exists. */
export const EMPTY_FORMATTING: FormattingState = {
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  bulletList: false,
  orderedList: false,
  fontStack: DEFAULT_FONT_STACK,
  colourHex: null
}

/**
 * The slice of the editor API that reading the toolbar state needs.
 *
 * Declared structurally rather than importing TipTap's `Editor`, so this module keeps no
 * dependency on the editor package at all. A real TipTap editor satisfies it as it is.
 */
export interface FormattingQuery {
  isActive(name: string): boolean
  getAttributes(name: string): Record<string, unknown>
}

/**
 * Read the formatting at the selection.
 *
 * An empty selection is handled by the editor itself: `isActive` and `getAttributes` then
 * report the *stored* marks, which is exactly what the next typed character will receive.
 * That is what makes the toolbar behave predictably when nothing is selected.
 */
export function readFormatting(editor: FormattingQuery): FormattingState {
  const textStyle = editor.getAttributes('textStyle')
  const family: unknown = textStyle['fontFamily']
  const colour: unknown = textStyle['color']

  return {
    bold: editor.isActive('bold'),
    italic: editor.isActive('italic'),
    underline: editor.isActive('underline'),
    strike: editor.isActive('strike'),
    bulletList: editor.isActive('bulletList'),
    orderedList: editor.isActive('orderedList'),
    fontStack: normalizeFontStack(family),
    colourHex: isInkHex(colour) ? colour.toLowerCase() : null
  }
}

/** True when two formatting readings are the same, so the toolbar need not re-render. */
export function sameFormatting(a: FormattingState, b: FormattingState): boolean {
  return (
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.underline === b.underline &&
    a.strike === b.strike &&
    a.bulletList === b.bulletList &&
    a.orderedList === b.orderedList &&
    a.fontStack === b.fontStack &&
    a.colourHex === b.colourHex
  )
}

