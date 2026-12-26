import { useEditorState, type Editor } from '@tiptap/react'
import type { CSSProperties, MouseEvent, PointerEvent } from 'react'
import {
  INITIALS_FACES,
  INITIALS_MODES,
  INITIALS_SIZES,
  INITIALS_TREATMENTS
} from '../../../shared/illuminatedInitials'
import type { IlluminatedInitialsStyle } from '../../../shared/noteFile'
import { PAPER_MATERIALS, type PaperAppearance, type PaperMaterialId } from '../../../shared/paper'
import {
  DEFAULT_INK_HEX,
  INK_COLOURS,
  inkByHex,
  readFormatting,
  sameFormatting
} from '../../../shared/richText'
import { PAPER_TEXTURE_URLS } from '../paperTextures'
import { setMaterial } from '../paperAppearance'

/**
 * The quill dropdown: one compact, floating palette holding everything the basic formatting
 * bar does not (Phase 7D5).
 *
 * The note window renders it as a child of `.note` - never of the formatting bar, which sits
 * inside `.note__body` and clips its overflow - so the palette is bounded by the note's own
 * box, scrolls internally when a note is too small to show it whole, and can never reach past
 * the transparent window. It is anchored below the quill button in the heading and closes on
 * an outside press or Escape (both driven by `NoteWindow`).
 *
 * It has three sections, each a distinct job:
 *
 *  - **Ink** keeps the two inks strictly apart. The "Note" list sets the whole-note default
 *    (`style.inkColour`), which colours everything without a colour of its own; the swatches
 *    set the *selection's* own colour, stored as a `color` mark on the selected text. Applying
 *    one never disturbs the other.
 *  - **Illuminated initials** changes only how the first letter is *drawn*
 *    (`style.illuminatedInitials`); it never touches a character. The appearance lists are
 *    hidden while the mode is "None", because they would have nothing to act on.
 *  - **Paper material** offers the four bundled sheets. Selecting one updates the note at once
 *    and is persisted through the existing material-only `noteApi.setPaper()`.
 *
 * The palette is a presentation of whatever it is handed: the note window owns the state, the
 * preview and the save. It reports a choice; it decides nothing.
 *
 * It reuses the formatting bar's control classes (`format-toolbar__select`, `__swatch`,
 * `__label`, `__field`) so its controls look and behave exactly like the ones that stayed in
 * the bar.
 */

/** The initials lists reuse the bar's own select styling. */
const INITIALS_SELECT = 'format-toolbar__select format-toolbar__select--initial'
const INITIALS_MODE_SELECT = `${INITIALS_SELECT} format-toolbar__select--initial-mode`

/** A swatch's inline background: the material's bundled WebP, the very sheet the note paints. */
const swatchStyle = (material: PaperMaterialId): CSSProperties => ({
  backgroundImage: `url("${PAPER_TEXTURE_URLS[material]}")`
})

interface QuillPaletteProps {
  /** The editor, for the selection-ink controls. */
  editor: Editor
  /** The note's whole-note default ink (`#rrggbb`). */
  inkColour: string
  /** The note's illuminated-initial settings. */
  initials: IlluminatedInitialsStyle
  /** The paper appearance the note is showing right now. */
  appearance: PaperAppearance
  /** The problem the last paper save reported, if it failed; otherwise `null`. */
  error: string | null
  /** Change the note's whole-note default ink. */
  onInkChange: (ink: string) => void
  /** Change the note's illuminated-initial settings. */
  onInitialsChange: (initials: IlluminatedInitialsStyle) => void
  /** Preview and save a new paper appearance. */
  onPaperChange: (next: PaperAppearance) => void
}

/**
 * Keep the editor's selection (and its focus) when a control is pressed.
 *
 * The palette lives outside the editable area, so without this a press on a swatch would move
 * focus out of the editor and collapse the selection before the command ran. It is used on
 * every button but never on a `<select>`, because preventing the default there would stop the
 * list opening.
 */
function keepSelection(event: MouseEvent<HTMLButtonElement>): void {
  event.preventDefault()
}

export function QuillPalette({
  editor,
  inkColour,
  initials,
  appearance,
  error,
  onInkChange,
  onInitialsChange,
  onPaperChange
}: QuillPaletteProps) {
  // Only the palette subscribes to the selection, so typing does not re-render the note
  // window; `sameFormatting` keeps it from re-rendering when nothing relevant changed.
  const formatting = useEditorState({
    editor,
    selector: ({ editor: instance }) => readFormatting(instance),
    equalityFn: (before, after) => after !== null && sameFormatting(before, after)
  })

  const noteInk = inkByHex(inkColour)?.hex ?? DEFAULT_INK_HEX
  const treatment =
    INITIALS_TREATMENTS.find((option) => option.id === initials.treatment) ?? INITIALS_TREATMENTS[0]

  /**
   * Keep every press that lands in the palette to itself.
   *
   * The note window closes the palette on any pointer press it sees (see `NoteWindow`), and it
   * sees a press because it listens on the document. Stopping the press here means a press on a
   * control never reaches that listener, so choosing a setting can never close the palette under
   * the pointer. Nothing else in the palette needs this: its controls are ordinary buttons.
   */
  const keepPaletteOpen = (event: PointerEvent<HTMLDivElement>): void => {
    event.stopPropagation()
  }

  return (
    <div
      className="quill-palette"
      role="dialog"
      aria-label="Writing settings"
      onPointerDown={keepPaletteOpen}
    >
      {/* A paper save that failed is shown, never swallowed: the note keeps its previous
          material (see `NoteWindow`) while this is on screen, so the preview and the note on
          disk say the same thing. `role="alert"` has it read out as soon as it appears. */}
      {error ? (
        <p className="quill-palette__error" role="alert">
          {error}
        </p>
      ) : null}

      {/* --- A. ink ------------------------------------------------------------ */}
      <div className="quill-palette__section">
        <p className="quill-palette__heading">Ink</p>

        <label className="format-toolbar__field">
          <span className="format-toolbar__label">Note</span>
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

        <div
          className="format-toolbar__group"
          role="group"
          aria-label="Ink colour for the selection"
        >
          <span className="format-toolbar__label">Selection</span>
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
      </div>

      {/* --- B. illuminated initials ------------------------------------------- */}
      {/* The illuminated initial only ever changes how the first letter is *drawn*, so these
          controls never touch the document text. The appearance lists are hidden while the
          mode is "None", because they would have nothing to act on. */}
      <div className="quill-palette__section">
        <p className="quill-palette__heading">Illuminated initials</p>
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
                onInitialsChange({
                  ...initials,
                  mode: event.target.value as IlluminatedInitialsStyle['mode']
                })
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
                    onInitialsChange({
                      ...initials,
                      size: event.target.value as IlluminatedInitialsStyle['size']
                    })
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
                    onInitialsChange({
                      ...initials,
                      face: event.target.value as IlluminatedInitialsStyle['face']
                    })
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
      </div>

      {/* --- C. paper material ------------------------------------------------- */}
      {/* Only the four bundled sheets, each previewed with its own image. The edge and the
          five paper details are gone from the interface (Phase 7D5): the paper is a clean
          rectangle painted by the material alone. */}
      <div className="quill-palette__section">
        <p className="quill-palette__heading">Paper material</p>
        <div className="quill-palette__grid" role="radiogroup" aria-label="Paper material">
          {PAPER_MATERIALS.map((option) => {
            const selected = appearance.material === option.id
            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={selected}
                className={`quill-palette__option${selected ? ' is-selected' : ''}`}
                title={`${option.label} paper`}
                onClick={() => onPaperChange(setMaterial(appearance, option.id))}
              >
                <span
                  className="quill-palette__swatch"
                  style={swatchStyle(option.id)}
                  aria-hidden="true"
                />
                <span className="quill-palette__option-name">{option.label}</span>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
