import type { DeletedNote } from '../../../shared/notes'

interface DeletedNoteCardProps {
  item: DeletedNote
  busy: boolean
  onRestore: (item: DeletedNote) => void
  onPurge: (item: DeletedNote) => void
}

/** A readable form of an ISO timestamp. */
function when(value: string): string {
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime())
    ? value
    : parsed.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

/**
 * One note in the Deleted Notes area (Phase 10A).
 *
 * Like a library card, the whole thing is not a button: it holds two separate actions, each
 * of which names the note it acts on. Restore brings the note back into the library; Delete
 * permanently asks the main process to remove the file for good, and the main process puts up
 * the native confirmation itself - so there is deliberately no second prompt here.
 *
 * A file that could not be read as a note is still listed, so it can be seen and cleared away,
 * but it offers no Restore: there is nothing readable to bring back.
 */
export default function DeletedNoteCard({ item, busy, onRestore, onPurge }: DeletedNoteCardProps) {
  const title = item.title

  return (
    <li className="dash-card dash-card--deleted">
      <div className="dash-card__heading">
        <h3 className="dash-card__title" title={title}>
          {title}
        </h3>
        <span className="dash-card__state dash-card__state--deleted">Deleted</span>
      </div>

      {item.restorable ? (
        <p className="dash-card__excerpt dash-card__excerpt--empty">
          <em>Restore this parchment to bring it back into your library.</em>
        </p>
      ) : (
        <p className="dash-card__excerpt dash-card__excerpt--empty" title={item.error}>
          <em>This file could not be read as a note, so it cannot be restored. It can only be removed.</em>
        </p>
      )}

      <div className="dash-card__foot">
        <span className="dash-card__when">Deleted {when(item.deletedAt)}</span>
        <div className="dash-card__actions">
          {item.restorable ? (
            <button
              type="button"
              className="dash-button"
              disabled={busy}
              aria-label={`Restore "${title}"`}
              onClick={() => onRestore(item)}
            >
              Restore
            </button>
          ) : null}
          <button
            type="button"
            className="dash-button dash-button--danger"
            disabled={busy}
            aria-label={`Delete "${title}" permanently`}
            onClick={() => onPurge(item)}
          >
            Delete permanently
          </button>
        </div>
      </div>
    </li>
  )
}
