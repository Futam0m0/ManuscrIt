interface SearchFieldProps {
  value: string
  busy: boolean
  onChange: (value: string) => void
}

/**
 * The library's search box.
 *
 * A plain `type="search"` input, so the browser's own clear button works and emptying the
 * box restores the whole library without any extra affordance. The debounce lives in the
 * dashboard, not here: this component only reports what was typed.
 */
export default function SearchField({ value, busy, onChange }: SearchFieldProps) {
  return (
    <label className="dash-search">
      <span className="dash-search__label">Search the archive</span>
      <input
        className="dash-search__input"
        type="search"
        value={value}
        aria-label="Search notes by title or content"
        placeholder="A word from a title, or from anywhere in a note"
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          // The dashboard is a window, not a form: Enter should not reload anything.
          if (event.key === 'Enter') event.preventDefault()
        }}
      />
      <span className="dash-search__hint" aria-live="polite">
        {busy ? 'Working…' : 'Searches titles and the whole text of every note.'}
      </span>
    </label>
  )
}
