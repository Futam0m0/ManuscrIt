/**
 * The TipTap extension list for a note.
 *
 * Kept in its own module so the editor's capabilities are declared in exactly one place,
 * and so the list can be loaded by a plain Node test (it needs no DOM until an `Editor`
 * is actually constructed).
 *
 * Only free, open-source extensions are used, and only four packages are installed:
 * `@tiptap/starter-kit` (which already bundles bold, italic, strike, **underline**, the
 * bullet and ordered lists, paragraphs and undo/redo), `@tiptap/extension-text-style`
 * (which provides `TextStyle` and, from it, both `Color` and `FontFamily`) and
 * `@tiptap/core` / `@tiptap/react` themselves. There is no paid or subscription feature
 * anywhere in the editor.
 *
 * The parts of StarterKit that do not belong on a manuscript - code, code blocks, links,
 * horizontal rules, headings and block quotes - are switched off rather than left to
 * appear by accident through a keyboard shortcut.
 */

import type { Extensions } from '@tiptap/core'
import { Color, FontFamily, TextStyle } from '@tiptap/extension-text-style'
import StarterKit from '@tiptap/starter-kit'

/** Build a fresh extension list. A new one is needed per editor instance. */
export function createEditorExtensions(): Extensions {
  return [
    StarterKit.configure({
      heading: false,
      blockquote: false,
      code: false,
      codeBlock: false,
      horizontalRule: false,
      link: false
    }),
    // `Color` and `FontFamily` both store their value on a `textStyle` mark, so that a
    // coloured word and a re-fonted word never fight over two separate nested marks.
    TextStyle,
    Color.configure({ types: ['textStyle'] }),
    FontFamily.configure({ types: ['textStyle'] })
  ]
}
