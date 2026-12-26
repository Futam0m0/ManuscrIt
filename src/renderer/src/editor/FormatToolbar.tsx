import { useEditorState, type Editor } from '@tiptap/react'
import type { MouseEvent } from 'react'
import {
  DEFAULT_FONT_STACK,
  NOTE_FONTS,
  fontById,
  fontIdForStack,
  readFormatting,
  sameFormatting
} from '../../../shared/richText'

/**
 * The minimal formatting bar that sits above the editor in every note.
 *
 * Since Phase 7D5 it carries only the basic text-formatting controls - bold, italic,
 * underline, strikethrough, the two list toggles and the font list - and is always visible.
 * Everything secondary (the inks, the illuminated initial and the paper material) has moved
 * into the quill dropdown (`QuillPalette`), which the note window renders as a child of
 * `.note` rather than of this bar.
 *
 * It is deliberately small and addressed by keyboard and tooltip rather than by a ribbon:
 * a note can be as narrow as 180px, so the controls wrap rather than overflow.
 *
 * Every button keeps the editor's selection (and its focus) when it is pressed
 * (`keepSelection`); that is what lets a command run against the text the user selected.
 */

interface FormatToolbarProps {
  editor: Editor
}

/**
 * Keep the editor's selection (and its focus) when a control is pressed.
 *
 * Without this, pressing a toolbar button would move focus out of the editable area and
 * the selection would collapse before the command ran. It is used on every button but
 * never on a `<select>`, because preventing the default there would stop the list opening.
 */
function keepSelection(event: MouseEvent<HTMLButtonElement>): void {
  event.preventDefault()
}

interface ToolButtonProps {
  /** Accessible name. */
  label: string
  /** Tooltip, which also names the keyboard shortcut. */
  hint: string
  glyph: string
  active: boolean
  modifier?: string
  onClick: () => void
}

function ToolButton({ label, hint, glyph, active, modifier, onClick }: ToolButtonProps) {
  const className = `format-toolbar__button${modifier ? ` format-toolbar__button--${modifier}` : ''}${
    active ? ' is-active' : ''
  }`

  return (
    <button
      type="button"
      className={className}
      aria-label={label}
      aria-pressed={active}
      title={hint}
      onMouseDown={keepSelection}
      onClick={onClick}
    >
      {glyph}
    </button>
  )
}

export function FormatToolbar({ editor }: FormatToolbarProps) {
  // Only the toolbar subscribes to the selection, so typing does not re-render the note
  // window; `sameFormatting` keeps it from re-rendering when nothing relevant changed.
  const formatting = useEditorState({
    editor,
    selector: ({ editor: instance }) => readFormatting(instance),
    equalityFn: (before, after) => after !== null && sameFormatting(before, after)
  })

  /** A font is stored as its CSS stack; the readable default is stored as "no mark". */
  const applyFont = (id: string): void => {
    const font = fontById(id)
    if (font.stack === DEFAULT_FONT_STACK) editor.chain().focus().unsetFontFamily().run()
    else editor.chain().focus().setFontFamily(font.stack).run()
  }

  const currentFontId = fontIdForStack(formatting.fontStack) ?? NOTE_FONTS[0].id

  return (
    <div className="format-toolbar" role="toolbar" aria-label="Formatting">
      <div className="format-toolbar__group" role="group" aria-label="Text style">
        <ToolButton
          glyph="B"
          modifier="bold"
          label="Bold"
          hint="Bold (Ctrl+B)"
          active={formatting.bold}
          onClick={() => editor.chain().focus().toggleBold().run()}
        />
        <ToolButton
          glyph="I"
          modifier="italic"
          label="Italic"
          hint="Italic (Ctrl+I)"
          active={formatting.italic}
          onClick={() => editor.chain().focus().toggleItalic().run()}
        />
        <ToolButton
          glyph="U"
          modifier="underline"
          label="Underline"
          hint="Underline (Ctrl+U)"
          active={formatting.underline}
          onClick={() => editor.chain().focus().toggleUnderline().run()}
        />
        <ToolButton
          glyph="S"
          modifier="strike"
          label="Strikethrough"
          hint="Strikethrough"
          active={formatting.strike}
          onClick={() => editor.chain().focus().toggleStrike().run()}
        />
      </div>

      <span className="format-toolbar__divider" aria-hidden="true" />

      <div className="format-toolbar__group" role="group" aria-label="List">
        <ToolButton
          glyph="&#8226;"
          label="Bullet list"
          hint="Bullet list"
          active={formatting.bulletList}
          onClick={() => editor.chain().focus().toggleBulletList().run()}
        />
        <ToolButton
          glyph="1."
          label="Numbered list"
          hint="Numbered list"
          active={formatting.orderedList}
          onClick={() => editor.chain().focus().toggleOrderedList().run()}
        />
      </div>

      <span className="format-toolbar__divider" aria-hidden="true" />

      <label className="format-toolbar__field">
        <span className="format-toolbar__label">Font</span>
        <select
          className="format-toolbar__select"
          aria-label="Font family"
          title="Font for the selection"
          value={currentFontId}
          onChange={(event) => applyFont(event.target.value)}
        >
          {NOTE_FONTS.map((font) => (
            <option key={font.id} value={font.id}>
              {font.label}
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}
