interface EmptyStateProps {
  busy: boolean
  onCreate: () => void
}

/**
 * The library when there is nothing in it.
 *
 * Shown only when the archive really is empty - a search that matched nothing gets its own,
 * different message - so this is the first thing a new user sees. It explains briefly what
 * this window is and gives the one action that helps.
 */
export default function EmptyState({ busy, onCreate }: EmptyStateProps) {
  return (
    <div className="dash-empty">
      <span className="dash-empty__rule" aria-hidden="true" />
      <h2 className="dash-empty__heading">The archive is empty</h2>
      <p className="dash-empty__text">
        This is your library of notes. Each one lives on the Windows desktop as a parchment you
        can write on, and every note - open or closed - is listed here.
      </p>
      <p className="dash-empty__text">
        Begin with a blank parchment, and it will open on the desktop straight away.
      </p>
      <button
        type="button"
        className="dash-button dash-button--primary dash-button--large"
        disabled={busy}
        onClick={onCreate}
      >
        Create your first note
      </button>
    </div>
  )
}
