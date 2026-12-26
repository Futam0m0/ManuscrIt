/**
 * The dashboard's decisions, kept out of the components.
 *
 * Three small decisions decide what the library window shows, and all three are worth
 * testing without a browser: which of the four states the library area is in, whether a
 * deletion actually happened, and how long typing is allowed to settle before the library is
 * re-read. Keeping them here means `dashboardModel.test.mjs` can drive them directly with
 * plain objects, and the components stay concerned only with markup.
 *
 * Like `shared/library.ts` this module is **import-free at runtime** - the two imports below
 * are type-only and erased - so Node's test runner can load it with type stripping and no
 * Electron, React or DOM in sight.
 */

import type { LibraryNote } from '../../../shared/library'
import type { DeleteNoteResult, PurgeNoteResult, RestoreNoteResult } from '../../../shared/notes'

/**
 * How long typing settles before the library is searched.
 *
 * Long enough that a burst of keystrokes costs one request instead of one per letter, short
 * enough that the list still feels like it is keeping up. The search itself is cheap and
 * local (the main process holds every note in memory), so this is about not flooding the IPC
 * channel, not about saving work.
 */
export const SEARCH_DEBOUNCE_MS = 150

/**
 * What the library area is showing.
 *
 * The four cases are deliberately distinct. "Nothing here yet" and "nothing matched" are
 * different situations with different ways out - create a note, or clear the search - and
 * conflating them would leave a user with an empty-looking archive and no hint why.
 */
export type LibraryView =
  /** The first request has not answered yet. */
  | { kind: 'loading' }
  /** The library really has no notes. */
  | { kind: 'empty-library' }
  /** There are notes, but none matches the query. */
  | { kind: 'no-results'; query: string }
  /** Notes to draw, already filtered and newest-first by the main process. */
  | { kind: 'notes'; notes: LibraryNote[] }

/**
 * Decide what the library area shows.
 *
 * `notes` is `null` until the first listing arrives, which is what distinguishes "loading"
 * from "nothing here" - an empty array means the main process answered and there is nothing
 * in the library, so an empty box must never be mistaken for a pending request.
 */
export function libraryView(notes: LibraryNote[] | null, query: string): LibraryView {
  if (notes === null) return { kind: 'loading' }
  if (notes.length > 0) return { kind: 'notes', notes }
  const trimmed = typeof query === 'string' ? query.trim() : ''
  return trimmed.length > 0 ? { kind: 'no-results', query: trimmed } : { kind: 'empty-library' }
}

/** What a deletion attempt actually did, once the native dialog has been answered. */
export type DeleteOutcome =
  /** The note and its file are gone. */
  | { kind: 'deleted' }
  /** The user chose to keep the note; nothing changed and there is nothing to report. */
  | { kind: 'cancelled' }
  /** The note is still there and the user has to be told why. */
  | { kind: 'failed'; message: string }

/**
 * Turn a `notes:delete` result into the one thing the dashboard should do about it.
 *
 * Only a confirmed, successful deletion is reported as one. A cancelled deletion is a
 * decision rather than a failure - the note and its file are untouched - so it produces
 * neither an error nor a success message. Everything else is an error with something to show
 * the user, falling back to a plain description if the main process supplied none.
 */
export function deleteOutcome(result: DeleteNoteResult | null | undefined): DeleteOutcome {
  if (result?.deleted) return { kind: 'deleted' }
  if (result?.cancelled) return { kind: 'cancelled' }
  return { kind: 'failed', message: result?.error ?? 'the note could not be deleted' }
}

/** What a restore attempt actually did (Phase 10A). */
export type RestoreOutcome =
  /** The note is back in the library. */
  | { kind: 'restored' }
  /** The note is still in Deleted Notes and the user has to be told why. */
  | { kind: 'failed'; message: string }

/**
 * Turn a `notes:restore-deleted` result into the one thing the dashboard should do about it.
 *
 * Restoring has no cancel step - it is confirmed by the click itself - so a non-restored result
 * is always a failure with something to show, falling back to a plain description.
 */
export function restoreOutcome(result: RestoreNoteResult | null | undefined): RestoreOutcome {
  if (result?.restored) return { kind: 'restored' }
  return { kind: 'failed', message: result?.error ?? 'the note could not be restored' }
}

/** What a permanent-removal attempt actually did, once the native dialog has been answered. */
export type PurgeOutcome =
  /** The deleted note and its file are gone for good. */
  | { kind: 'purged' }
  /** The user chose to keep it; nothing changed and there is nothing to report. */
  | { kind: 'cancelled' }
  /** The item is still in Deleted Notes and the user has to be told why. */
  | { kind: 'failed'; message: string }

/**
 * Turn a `notes:purge-deleted` result into the one thing the dashboard should do about it.
 *
 * Mirrors {@link deleteOutcome}: a cancelled confirmation is a decision rather than a failure,
 * so it produces neither an error nor a success message.
 */
export function purgeOutcome(result: PurgeNoteResult | null | undefined): PurgeOutcome {
  if (result?.purged) return { kind: 'purged' }
  if (result?.cancelled) return { kind: 'cancelled' }
  return { kind: 'failed', message: result?.error ?? 'the note could not be removed' }
}
