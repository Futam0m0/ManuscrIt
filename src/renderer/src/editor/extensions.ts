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
import type { IlluminatedInitialsStyle } from '../../../shared/noteFile'
// The two relative imports carry an explicit `.ts` extension so that this module can also
// be loaded directly by Node's test runner, which resolves ES module specifiers literally
// and does no extension guessing. Nothing else in the app needs the extension, and Vite
// and `tsc` both resolve an explicit `.ts` specifier happily.
import { DEFAULT_INITIALS } from '../../../shared/illuminatedInitials.ts'
import { IlluminatedInitials, type InitialArtwork } from './illuminatedInitials.ts'

/** Everything a caller may vary per editor. All of it has a sensible default. */
export interface EditorExtensionOptions {
  /**
   * Read the note's illuminated-initial settings.
   *
   * A getter rather than a value: the settings live on the note, so they change without the
   * editor being rebuilt (which would throw the caret away mid-sentence).
   */
  getInitials?: () => IlluminatedInitialsStyle
  /**
   * Resolve the artwork URL to draw for a letter and treatment.
   *
   * Passed in rather than imported, so this module and the plugin stay free of any asset
   * import and a plain Node test can load them. The renderer supplies the real mapping
   * (`../illuminatedInitialAssets.ts`); the default draws nothing.
   */
  getArtwork?: InitialArtwork
}

/** Build a fresh extension list. A new one is needed per editor instance. */
export function createEditorExtensions(options: EditorExtensionOptions = {}): Extensions {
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
    FontFamily.configure({ types: ['textStyle'] }),
    // The decorative first letter: a decoration, not text, so it can never alter the
    // document that is written to disk.
    IlluminatedInitials.configure({
      getInitials: options.getInitials ?? (() => DEFAULT_INITIALS),
      getArtwork: options.getArtwork ?? (() => null)
    })
  ]
}
