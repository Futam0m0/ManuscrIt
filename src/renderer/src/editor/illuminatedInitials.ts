/**
 * The illuminated initial, drawn with ProseMirror decorations.
 *
 * The decorated letter is **the character the user typed**. Nothing is inserted, replaced or
 * rewritten, so the document on disk is exactly what it would have been without the feature:
 * the letter stays in the document, still editable, still selectable, still copied.
 *
 * Two decorations are drawn for each initial, and neither changes the document:
 *
 *  - a **widget** holding an `<img>` with the approved artwork, floated left by the
 *    stylesheet so the paragraph wraps around it and then uses the full width below it, and
 *  - an **inline** decoration over the typed letter, which hides it (`font-size: 0`, from
 *    the stylesheet) because the artwork is what shows.
 *
 * The artwork is referenced **externally**, as an image URL - never as SVG markup pasted
 * into the document. Each file keeps its own gradient and group ids inside its own image
 * document, so two initials on the same note, or two notes open at once, can never clash.
 * The URL is supplied by the caller through `getArtwork`, which keeps this module free of any
 * asset import (so a plain Node test can load it) and lets the renderer own the mapping.
 *
 * The positions come from `collectInitialLetters` in the shared vocabulary, which is the one
 * place "which letter?" is decided - and which is unit-tested without a browser.
 */

import { Extension } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import {
  DEFAULT_INITIALS,
  collectInitialLetters,
  initialsClasses
  // Explicit `.ts` so Node's test runner - which does not guess extensions - can load this
  // module directly; `tsc` and Vite both accept the explicit form.
} from '../../../shared/illuminatedInitials.ts'
import type { IlluminatedInitialsStyle, InitialsTreatment, TipTapDoc } from '../../../shared/noteFile'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    illuminatedInitials: {
      /**
       * Redraw the decorations with the settings the plugin reads from its options.
       *
       * Needed because the settings live on the note, not in the document: changing them
       * produces no transaction of its own, and this command supplies one.
       */
      refreshIlluminatedInitials: () => ReturnType
    }
  }
}

/** Key of the plugin, and the meta flag used to force a redraw. */
export const illuminatedInitialsKey = new PluginKey<DecorationSet>('illuminatedInitials')

/** Resolve the bundled artwork URL for a letter and treatment, or `null` if there is none. */
export type InitialArtwork = (letter: string, treatment: InitialsTreatment) => string | null

export interface IlluminatedInitialsOptions {
  /** Read the note's current settings. Called on every redraw, so it may change freely. */
  getInitials: () => IlluminatedInitialsStyle
  /**
   * Resolve the artwork to draw. Kept as a callback so this module needs no asset import and
   * a head-less test can supply a stub. Returns `null` for a missing file, and nothing is
   * drawn for that initial.
   */
  getArtwork: InitialArtwork
}

/** The `<img>` that carries one initial's artwork, floated left by the stylesheet. */
function artworkElement(src: string, letter: string, className: string): HTMLElement {
  const img = document.createElement('img')
  img.className = className
  img.src = src
  // The letter itself is still in the document and read out by assistive technology, so the
  // image is decorative and must not be announced a second time.
  img.alt = ''
  img.setAttribute('aria-hidden', 'true')
  img.setAttribute('data-initial', letter)
  img.draggable = false
  return img
}

/**
 * Draw every letter that should be decorated. Purely a rendering: `doc` is not touched.
 *
 * The image is a widget at the letter's start (side -1, so it sits just before it), and the
 * letter itself gets an inline decoration that hides it. A letter with no artwork is skipped
 * rather than drawn as a broken image.
 */
function buildDecorations(
  doc: ProseMirrorNode,
  config: IlluminatedInitialsStyle,
  getArtwork: InitialArtwork
): DecorationSet {
  const letters = collectInitialLetters(doc.toJSON() as TipTapDoc, config.mode)
  if (letters.length === 0) return DecorationSet.empty

  const className = initialsClasses(config)
  const decorations: Decoration[] = []

  for (const letter of letters) {
    const src = getArtwork(letter.letter, config.treatment)
    if (!src) continue
    decorations.push(
      Decoration.widget(letter.from, () => artworkElement(src, letter.letter, className), {
        side: -1,
        // A stable identity per initial, so ProseMirror reuses the same image across redraws.
        key: `${letter.letter}-${letter.from}-${config.treatment}`
      })
    )
    decorations.push(
      Decoration.inline(letter.from, letter.to, {
        class: 'illuminated-initial__letter',
        'data-initial': letter.letter
      })
    )
  }

  if (decorations.length === 0) return DecorationSet.empty
  return DecorationSet.create(doc, decorations)
}

export const IlluminatedInitials = Extension.create<IlluminatedInitialsOptions>({
  name: 'illuminatedInitials',

  addOptions() {
    return { getInitials: () => DEFAULT_INITIALS, getArtwork: () => null }
  },

  addProseMirrorPlugins() {
    // Read once: the getters themselves are the stable part, the settings behind them are not.
    const readInitials = this.options.getInitials
    const readArtwork = this.options.getArtwork

    return [
      new Plugin<DecorationSet>({
        key: illuminatedInitialsKey,
        state: {
          init: (_config, state) => buildDecorations(state.doc, readInitials(), readArtwork),
          apply: (transaction, value, _oldState, newState) => {
            // Rebuild whenever the text changed (so the initial follows the first
            // character) or when the settings were changed from the toolbar.
            if (transaction.docChanged || transaction.getMeta(illuminatedInitialsKey)) {
              return buildDecorations(newState.doc, readInitials(), readArtwork)
            }
            return value.map(transaction.mapping, transaction.doc)
          }
        },
        props: {
          decorations: (state) => illuminatedInitialsKey.getState(state)
        }
      })
    ]
  },

  addCommands() {
    return {
      refreshIlluminatedInitials:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch) tr.setMeta(illuminatedInitialsKey, true)
          return true
        }
    }
  }
})
