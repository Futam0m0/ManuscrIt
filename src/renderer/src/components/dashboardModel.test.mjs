/**
 * Dashboard-logic tests: the three decisions the library window makes.
 *
 * These are not tests of a mock. `dashboardModel.ts` is the module `Dashboard.tsx` actually
 * calls, and it is import-free at runtime (its two imports are type-only and erased), so
 * Node's type stripping loads it directly - no jsdom, no React, no Electron.
 *
 * The markup, and everything that needs a real window, is covered by
 * `scripts/verify/dashboard.mjs`, which drives the built application.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { SEARCH_DEBOUNCE_MS, deleteOutcome, libraryView } from './dashboardModel.ts'

/** A `LibraryNote` as the main process sends it. */
function note(id, updatedAt = '2026-01-01T00:00:00.000Z') {
  return {
    meta: {
      id,
      title: `note ${id}`,
      x: 0,
      y: 0,
      width: 320,
      height: 240,
      displayOnStartup: false,
      createdAt: updatedAt,
      updatedAt,
      open: false
    },
    excerpt: `excerpt ${id}`
  }
}

test('the library is loading until the first listing arrives', () => {
  assert.deepEqual(libraryView(null, ''), { kind: 'loading' })
  // Even a query cannot turn "no answer yet" into "nothing matched".
  assert.deepEqual(libraryView(null, 'dragon'), { kind: 'loading' })
})

test('an answered, empty library is the empty state, not a pending one', () => {
  assert.deepEqual(libraryView([], ''), { kind: 'empty-library' })
  // A query of nothing but spaces is no query at all.
  assert.deepEqual(libraryView([], '   '), { kind: 'empty-library' })
})

test('no matches is a different state from an empty library, and names the query', () => {
  assert.deepEqual(libraryView([], 'dragon'), { kind: 'no-results', query: 'dragon' })
  assert.deepEqual(libraryView([], '  dragon  '), { kind: 'no-results', query: 'dragon' })
})

test('notes are shown as they were received, filtering and sorting untouched', () => {
  const notes = [note('b'), note('a')]
  const view = libraryView(notes, '')
  assert.equal(view.kind, 'notes')
  // Newest-first ordering is the main process's job; the dashboard must not re-sort.
  assert.deepEqual(view.notes, notes)
  assert.equal(libraryView(notes, 'dragon').kind, 'notes')
})

test('a failed refresh cannot look like an empty library', () => {
  // `null` is the only "we do not know yet" value, so the states stay distinguishable.
  assert.notDeepEqual(libraryView(null, ''), libraryView([], ''))
})

test('a confirmed deletion is the only thing reported as deleted', () => {
  assert.deepEqual(deleteOutcome({ deleted: true }), { kind: 'deleted' })
  // `deleted` wins even if an error string came along with it.
  assert.deepEqual(deleteOutcome({ deleted: true, error: 'noise' }), { kind: 'deleted' })
})

test('cancelling is a decision, not a failure', () => {
  assert.deepEqual(deleteOutcome({ deleted: false, cancelled: true }), { kind: 'cancelled' })
  assert.deepEqual(deleteOutcome({ deleted: false, cancelled: true, error: 'noise' }), {
    kind: 'cancelled'
  })
})

test('a failed deletion carries the reason, with a fallback when there is none', () => {
  assert.deepEqual(deleteOutcome({ deleted: false, error: 'the file is locked' }), {
    kind: 'failed',
    message: 'the file is locked'
  })
  assert.deepEqual(deleteOutcome({ deleted: false }), {
    kind: 'failed',
    message: 'the note could not be deleted'
  })
  assert.deepEqual(deleteOutcome(undefined), {
    kind: 'failed',
    message: 'the note could not be deleted'
  })
})

test('the search settles before it asks the main process', () => {
  assert.equal(typeof SEARCH_DEBOUNCE_MS, 'number')
  // A debounce of zero would be a request per keystroke, which Phase 6B3 forbids.
  assert.ok(SEARCH_DEBOUNCE_MS > 0, `SEARCH_DEBOUNCE_MS=${SEARCH_DEBOUNCE_MS}`)
  assert.ok(SEARCH_DEBOUNCE_MS <= 400, `SEARCH_DEBOUNCE_MS=${SEARCH_DEBOUNCE_MS}`)
})

test('the dashboard stylesheet ships with the bundle it styles', async () => {
  const css = await readFile(new URL('../styles/dashboard.css', import.meta.url), 'utf8')
  assert.match(css, /\.dashboard\s*\{/)
  assert.match(css, /\.dash-card\s*\{/)
  assert.match(css, /\.dash-empty\s*\{/)
  assert.match(css, /\.dash-search__input/)
  // Scoped to the dashboard: it must not restyle the note window or the development panel.
  assert.doesNotMatch(css, /\.dev__/)
  assert.doesNotMatch(css, /\.note__/)
})
