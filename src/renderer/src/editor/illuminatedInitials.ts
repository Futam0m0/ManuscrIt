/**
 * The illuminated initial, drawn with a ProseMirror decoration.
 *
 * This is the whole trick behind Phase 5: the decorated letter is **the character the user
 * typed**, wrapped in a `<span>` at render time only. Nothing is inserted, replaced or
 * rewritten, so the document on disk is byte-for-byte what it would have been without the
 * feature. Everything the user can do to that letter - place the caret before or after it,
 * select it, delete it, bold it, re-colour it - is ordinary editing, because from the
 * document's point of view it is ordinary text.
 *
 * Why a plugin and not `editorProps.attributes` or a character swap:
 *
 *  - an inline `Decoration` cannot change the document, so it cannot break the JSON, and
 *  - it is recomputed from the document on every change, so the initial follows the first
 *    character automatically as the user edits, retypes or re-paragraphs the note.
 *
 * The positions come from `collectInitialLetters` in the shared vocabulary, which is the
 * one place "which letter?" is decided - and which is unit-tested without a browser.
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
import type { IlluminatedInitialsStyle, TipTapDoc } from '../../../shared/noteFile'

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

export interface IlluminatedInitialsOptions {
  /** Read the note's current settings. Called on every redraw, so it may change freely. */
  getInitials: () => IlluminatedInitialsStyle
}

/** Wrap every letter that should be decorated. Purely a rendering: `doc` is not touched. */
function buildDecorations(doc: ProseMirrorNode, config: IlluminatedInitialsStyle): DecorationSet {
  const letters = collectInitialLetters(doc.toJSON() as TipTapDoc, config.mode)
  if (letters.length === 0) return DecorationSet.empty

  const className = initialsClasses(config)
  return DecorationSet.create(
    doc,
    letters.map((letter) =>
      Decoration.inline(letter.from, letter.to, {
        class: className,
        'data-initial': letter.letter
      })
    )
  )
}

export const IlluminatedInitials = Extension.create<IlluminatedInitialsOptions>({
  name: 'illuminatedInitials',

  addOptions() {
    return { getInitials: () => DEFAULT_INITIALS }
  },

  addProseMirrorPlugins() {
    // Read once: the getter itself is the stable part, the settings behind it are not.
    const readInitials = this.options.getInitials

    return [
      new Plugin<DecorationSet>({
        key: illuminatedInitialsKey,
        state: {
          init: (_config, state) => buildDecorations(state.doc, readInitials()),
          apply: (transaction, value, _oldState, newState) => {
            // Rebuild whenever the text changed (so the initial follows the first
            // character) or when the settings were changed from the toolbar.
            if (transaction.docChanged || transaction.getMeta(illuminatedInitialsKey)) {
              return buildDecorations(newState.doc, readInitials())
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
