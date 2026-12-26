import type { CSSProperties, PointerEvent } from 'react'
import {
  PAPER_DETAILS,
  PAPER_EDGE_OPTIONS,
  PAPER_MATERIALS,
  paperClasses,
  paperEdgeSelection,
  type PaperAppearance,
  type PaperMaterialId
} from '../../../shared/paper'
import { PAPER_TEXTURE_URLS } from '../paperTextures'
import { setMaterial, setEdge, toggleDetail } from '../paperAppearance'

/**
 * A swatch's inline background: the material's bundled WebP, exactly the sheet the note
 * paints. Vite fingerprints the asset URL, so it cannot live in the stylesheet - the swatch
 * carries the same `note__paper` class (for `cover` / `center` / `no-repeat`) and this inline
 * image, so a swatch and the note can never drift apart.
 */
const swatchStyle = (material: PaperMaterialId): CSSProperties => ({
  backgroundImage: `url("${PAPER_TEXTURE_URLS[material]}")`
})

/**
 * The paper-appearance panel: a material, an edge and five independent details.
 *
 * It is rendered by the note window as a child of `.note`, **not** of the formatting bar. The
 * bar lives inside `.note__body`, which clips its overflow (`overflow: clip` - deliberate, so
 * that focusing the editor can never scroll the bar out from under a press), so a panel placed
 * in there would be clipped to the body and could never show more than a row or two on a small
 * note. As a child of `.note` the panel is bounded by the note's own box instead: it can never
 * leave the note, never reach past the transparent window, and never intercept anything outside
 * itself. It scrolls internally when a note is too small to show it whole.
 *
 * Every swatch is a miniature of the note's own paper layer: it carries the shared
 * `paperClasses()` tokens and the material's bundled WebP applied inline, so a swatch and the
 * note can never drift apart. Only the material changes what a swatch looks like - the edge and
 * detail classes carry no rules any more (Phase 7D4), so those rows differ only by their label.
 *
 * The panel decides nothing: it is handed the appearance currently on screen and reports the
 * complete appearance a press should produce. The note window owns the state, the preview and
 * the save.
 *
 * The edge selector offers exactly three choices - Straight, Deckled and Torn - because those
 * are the edges that paint their own silhouette. The corner peel is the *independent* `curl`
 * detail (`Curled Corners`), which can sit on any edge and is toggled separately. A note whose
 * stored edge is the legacy `curled` value has no silhouette of its own, so the selector shows
 * Straight as the effective selection (`paperEdgeSelection`) **without** rewriting what the note
 * actually stores: the stored `curled` survives until the user picks a real edge.
 */

interface PaperAppearancePopoverProps {
  /** The appearance the note is showing right now. */
  appearance: PaperAppearance
  /** The problem the last save reported, if it failed; otherwise `null`. */
  error: string | null
  /** A new, complete appearance, to be previewed and saved. */
  onChange: (next: PaperAppearance) => void
}

export function PaperAppearancePopover({
  appearance,
  error,
  onChange
}: PaperAppearancePopoverProps) {
  /**
   * Keep every press that lands in the panel to itself.
   *
   * The note window closes the panel on any pointer press it sees (see `NoteWindow`), and it
   * sees a press because it listens on the document. Stopping the press here means a press on
   * a control in the panel never reaches that listener, so choosing a material can never close
   * the panel under the pointer. Nothing else in the panel needs this: its controls are
   * ordinary buttons.
   */
  const keepPanelOpen = (event: PointerEvent<HTMLDivElement>): void => {
    event.stopPropagation()
  }

  return (
    <div
      className="paper-popover"
      role="dialog"
      aria-label="Paper appearance"
      onPointerDown={keepPanelOpen}
    >
      <p className="paper-popover__title">Paper appearance</p>

      {/* A save that failed is shown, never swallowed: the note keeps its previous appearance
          (see `NoteWindow`) while this is on screen, so the preview and the note on disk say
          the same thing. `role="alert"` has it read out as soon as it appears. */}
      {error ? (
        <p className="paper-popover__error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="paper-popover__section">
        <span className="paper-popover__heading">Material</span>
        <div className="paper-popover__grid" role="radiogroup" aria-label="Paper material">
          {PAPER_MATERIALS.map((option) => {
            const selected = appearance.material === option.id
            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={selected}
                className={`paper-popover__option${selected ? ' is-selected' : ''}`}
                title={`${option.label} paper`}
                onClick={() => onChange(setMaterial(appearance, option.id))}
              >
                <span
                  className={`paper-popover__swatch note__paper ${paperClasses({
                    material: option.id,
                    edge: appearance.edge,
                    details: {}
                  })}`}
                  style={swatchStyle(option.id)}
                  aria-hidden="true"
                />
                <span className="paper-popover__option-name">{option.label}</span>
              </button>
            )
          })}
        </div>
      </div>

      <div className="paper-popover__section">
        <span className="paper-popover__heading">Edge</span>
        <div className="paper-popover__grid" role="radiogroup" aria-label="Paper edge">
          {PAPER_EDGE_OPTIONS.map((option) => {
            // The *effective* selection: a legacy `curled` edge reads as Straight here, because
            // it paints no silhouette. This only decides which radio looks chosen - pressing a
            // radio still reports the real edge the note should store (`setEdge`).
            const selected = paperEdgeSelection(appearance.edge) === option.id
            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={selected}
                className={`paper-popover__option${selected ? ' is-selected' : ''}`}
                title={`${option.label} edge`}
                onClick={() => onChange(setEdge(appearance, option.id))}
              >
                <span
                  className={`paper-popover__swatch note__paper ${paperClasses({
                    material: appearance.material,
                    edge: option.id,
                    details: {}
                  })}`}
                  style={swatchStyle(appearance.material)}
                  aria-hidden="true"
                />
                <span className="paper-popover__option-name">{option.label}</span>
              </button>
            )
          })}
        </div>
      </div>

      <div className="paper-popover__section">
        <span className="paper-popover__heading">Details</span>
        <div className="paper-popover__toggles" role="group" aria-label="Paper details">
          {PAPER_DETAILS.map((detail) => {
            const on = appearance.details[detail.id]
            return (
              <button
                key={detail.id}
                type="button"
                aria-pressed={on}
                className={`paper-popover__toggle${on ? ' is-on' : ''}`}
                title={`${detail.label}: ${on ? 'on' : 'off'}`}
                onClick={() => onChange(toggleDetail(appearance, detail.id))}
              >
                <span className="paper-popover__tick" aria-hidden="true">
                  {on ? '\u2713' : ''}
                </span>
                <span className="paper-popover__option-name">{detail.label}</span>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
