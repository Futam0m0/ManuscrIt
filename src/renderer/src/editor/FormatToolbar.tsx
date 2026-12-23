import { useEditorState, type Editor } from '@tiptap/react'
import type { MouseEvent } from 'react'
import {
  INITIALS_FACES,
  INITIALS_MODES,
  INITIALS_SIZES,
  INITIALS_TREATMENTS
} from '../../../shared/illuminatedInitials'
import type { IlluminatedInitialsStyle } from '../../../shared/noteFile'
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
 *
 * The "Initial" controls set the note's illuminated initial (`style.illuminatedInitials`).
 * They only ever change how the first letter is *drawn*; the appearance controls are hidden
 * while the mode is "None" because they would have nothing to act on.
 *
 * The last control is the "Paper appearance" button (Phase 6C5B), which toggles the appearance
 * panel. The panel is not a child of this bar - see `PaperAppearancePopover` - so this is the
 * whole of the toolbar's part in it.
 */

const INITIALS_SELECT = 'format-toolbar__select format-toolbar__select--initial'
const INITIALS_MODE_SELECT = `${INITIALS_SELECT} format-toolbar__select--initial-mode`

interface FormatToolbarProps {
  editor: Editor
  /** The note's whole-note default ink (`#rrggbb`). */
  inkColour: string
  /** The note's illuminated-initial settings. */
  initials: IlluminatedInitialsStyle
  /** True while the paper-appearance panel is open. */
  paperOpen: boolean
  /** Change the note's whole-note default ink. */
  onInkChange: (ink: string) => void
  /** Change the note's illuminated-initial settings. */
  onInitialsChange: (initials: IlluminatedInitialsStyle) => void
  /** Open or close the paper-appearance panel. */
  onTogglePaper: () => void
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

export function FormatToolbar({
  editor,
  inkColour,
  initials,
  paperOpen,
  onInkChange,
  onInitialsChange,
  onTogglePaper
}: FormatToolbarProps) {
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
  const treatment =
    INITIALS_TREATMENTS.find((option) => option.id === initials.treatment) ?? INITIALS_TREATMENTS[0]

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

      <span className="format-toolbar__divider" aria-hidden="true" />

      {/* The illuminated initial only ever changes how the first letter is *drawn*, so
          these controls never touch the document text. The appearance lists are hidden
          while the mode is "None", because they would have nothing to act on. */}
      <div
        className="format-toolbar__group format-toolbar__group--initial"
        role="group"
        aria-label="Illuminated initial"
      >
        <span
          className="format-toolbar__initial-preview"
          style={
            initials.mode === 'off'
              ? undefined
              : { color: treatment.colour, borderColor: treatment.accent }
          }
          aria-hidden="true"
        >
          {initials.mode === 'off' ? '\u2014' : 'A'}
        </span>
        <label className="format-toolbar__field">
          <span className="format-toolbar__label">Initial</span>
          <select
            className={INITIALS_MODE_SELECT}
            aria-label="Illuminated initial"
            title="Decorative first letter: none, the note's first letter, or each paragraph's"
            value={initials.mode}
            onChange={(event) =>
              onInitialsChange({ ...initials, mode: event.target.value as IlluminatedInitialsStyle['mode'] })
            }
          >
            {INITIALS_MODES.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </label>

        {initials.mode === 'off' ? null : (
          // The three appearance lists share their own row. They carry no visible caption -
          // each one names itself (its options are the values it sets) and carries a tooltip
          // and an accessible name - which is what keeps the whole group to two rows in a
          // narrow note instead of crowding the writing space.
          <span className="format-toolbar__appearance">
            <label className="format-toolbar__field">
              <select
                className={INITIALS_SELECT}
                aria-label="Initial colour treatment"
                title="Colour treatment for the illuminated initial"
                value={initials.treatment}
                onChange={(event) =>
                  onInitialsChange({
                    ...initials,
                    treatment: event.target.value as IlluminatedInitialsStyle['treatment']
                  })
                }
              >
                {INITIALS_TREATMENTS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="format-toolbar__field">
              <select
                className={INITIALS_SELECT}
                aria-label="Initial size"
                title="How large the illuminated initial is drawn"
                value={initials.size}
                onChange={(event) =>
                  onInitialsChange({ ...initials, size: event.target.value as IlluminatedInitialsStyle['size'] })
                }
              >
                {INITIALS_SIZES.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="format-toolbar__field">
              <select
                className={INITIALS_SELECT}
                aria-label="Initial lettering"
                title="Decorative face for the illuminated initial"
                value={initials.face}
                onChange={(event) =>
                  onInitialsChange({ ...initials, face: event.target.value as IlluminatedInitialsStyle['face'] })
                }
              >
                {INITIALS_FACES.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </span>
        )}
      </div>

      <span className="format-toolbar__divider" aria-hidden="true" />

      {/* The paper-appearance panel. This button only opens and closes it: the panel itself is
          rendered by the note window as a child of `.note`, because the formatting bar sits
          inside `.note__body`, which clips - a panel in the bar would be cut down to a row or
          two of a small note. The press is stopped here for the same reason it is stopped
          inside the panel: the panel closes on any press it can see, so without this the press
          would close it and the click would open it again and the button would do nothing. */}
      <div className="format-toolbar__group" role="group" aria-label="Paper appearance">
        <button
          type="button"
          className={`format-toolbar__button format-toolbar__button--paper${
            paperOpen ? ' is-active' : ''
          }`}
          aria-label="Paper appearance"
          aria-expanded={paperOpen}
          aria-haspopup="dialog"
          title="Paper appearance - material, edge and details"
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={keepSelection}
          onClick={onTogglePaper}
        >
          &#10087;
        </button>
      </div>
    </div>
  )
}
