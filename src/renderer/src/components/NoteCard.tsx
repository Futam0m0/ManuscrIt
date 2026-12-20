import type { LibraryNote } from '../../../shared/library'
import { EMPTY_EXCERPT } from '../../../shared/library'

interface NoteCardProps {
  note: LibraryNote
  busy: boolean
  onOpen: (id: string) => void
  onClose: (id: string) => void
  onDelete: (note: LibraryNote) => void
}

/** A readable form of an ISO timestamp. */
function when(value: string): string {
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime())
    ? value
    : parsed.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

/**
 * One note in the library.
 *
 * The whole card is *not* a button: it holds three separate actions, and a card that was
 * itself clickable would swallow them. Each action names the note it acts on, so the buttons
 * stay distinguishable both to a screen reader and to the verification harness.
 *
 * Whether a note is open on the desktop is written out in words, not merely coloured. Colour
 * is decoration here; the word is the fact.
 */
export default function NoteCard({ note, busy, onOpen, onClose, onDelete }: NoteCardProps) {
  const { meta, excerpt } = note
  const title = meta.title
  const blank = excerpt === EMPTY_EXCERPT

  return (
    <li className="dash-card">
      <div className="dash-card__heading">
        <h2 className="dash-card__title" title={title}>
          {title}
        </h2>
        <span className={meta.open ? 'dash-card__state dash-card__state--open' : 'dash-card__state'}>
          {meta.open ? 'Open on the desktop' : 'Closed'}
        </span>
      </div>

      <p className={blank ? 'dash-card__excerpt dash-card__excerpt--empty' : 'dash-card__excerpt'}>
        {blank ? <em>{EMPTY_EXCERPT}</em> : excerpt}
      </p>

      <div className="dash-card__foot">
        <span className="dash-card__when">Edited {when(meta.updatedAt)}</span>
        <div className="dash-card__actions">
          <button
            type="button"
            className="dash-button"
            disabled={busy}
            aria-label={meta.open ? `Bring "${title}" to the front` : `Open "${title}"`}
            onClick={() => onOpen(meta.id)}
          >
            {meta.open ? 'Bring forward' : 'Open'}
          </button>
          {meta.open ? (
            <button
              type="button"
              className="dash-button"
              disabled={busy}
              aria-label={`Close "${title}"`}
              onClick={() => onClose(meta.id)}
            >
              Close
            </button>
          ) : null}
          <button
            type="button"
            className="dash-button dash-button--danger"
            disabled={busy}
            aria-label={`Delete "${title}"`}
            onClick={() => onDelete(note)}
          >
            Delete
          </button>
        </div>
      </div>
    </li>
  )
}
