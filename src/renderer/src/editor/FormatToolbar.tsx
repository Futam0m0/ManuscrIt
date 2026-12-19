import { useEditorState, type Editor } from '@tiptap/react'
import type { MouseEvent } from 'react'
import {
  DEFAULT_FONT_STACK,
  DEFAULT_INK_HEX,
  INK_COLOURS,
  NOTE_FONTS,
  fontById,
  fontIdForStack,
  inkByHex,
  readFormatting,
  sameFormatting
} from '../../../shared/richText'

/**
 * The compact formatting bar that sits above the editor in every note.
 *
 * It is deliberately small and addressed by keyboard and tooltip rather than by a ribbon:
 * a note can be as narrow as 180px, so the controls wrap rather than overflow.
 *
 * Two different inks live here and are never mixed up:
 *
 *  - the eight swatches set the **selection's own colour**, which is stored as a `color`
 *    mark on the text the user selected, and
 *  - the "Note ink" list sets the **whole-note default**, which is stored on the note
 *    itself (`style.inkColour`) and colours everything that has no colour mark.
 *
 * Applying one therefore never disturbs the other.
 */

interface FormatToolbarProps {
  editor: Editor
  /** The note's whole-note default ink (`#rrggbb`). */
  inkColour: string
  /** Change the note's whole-note default ink. */
  onInkChange: (ink: string) => void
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

export function FormatToolbar({ editor, inkColour, onInkChange }: FormatToolbarProps) {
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

  const noteInk = inkByHex(inkColour)?.hex ?? DEFAULT_INK_HEX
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

      <span className="format-toolbar__divider" aria-hidden="true" />

      <div className="format-toolbar__group" role="group" aria-label="Ink colour for the selection">
        <span className="format-toolbar__label">Ink</span>
        <button
          type="button"
          className={`format-toolbar__swatch format-toolbar__swatch--clear${
            formatting.colourHex === null ? ' is-active' : ''
          }`}
          aria-label="Selection ink: inherit the note ink"
          aria-pressed={formatting.colourHex === null}
          title="Remove the selection's own colour (it inherits the note ink)"
          onMouseDown={keepSelection}
          onClick={() => editor.chain().focus().unsetColor().run()}
        >
          &#215;
        </button>
        {INK_COLOURS.map((ink) => (
          <button
            key={ink.id}
            type="button"
            className={`format-toolbar__swatch${
              formatting.colourHex === ink.hex ? ' is-active' : ''
            }`}
            style={{ background: ink.hex }}
            aria-label={`Selection ink: ${ink.label}`}
            aria-pressed={formatting.colourHex === ink.hex}
            title={`${ink.label} (selection)`}
            onMouseDown={keepSelection}
            onClick={() => editor.chain().focus().setColor(ink.hex).run()}
          />
        ))}
      </div>

      <span className="format-toolbar__divider" aria-hidden="true" />

      <label className="format-toolbar__field">
        <span className="format-toolbar__label">Note ink</span>
        <select
          className="format-toolbar__select"
          aria-label="Whole-note ink colour"
          title="Whole-note ink, used by every passage without a colour of its own"
          value={noteInk}
          onChange={(event) => onInkChange(event.target.value)}
        >
          {INK_COLOURS.map((ink) => (
            <option key={ink.id} value={ink.hex}>
              {ink.label}
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}
