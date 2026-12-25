/**
 * The choices a user makes in the paper-appearance popover (Phase 6C5B), and the bookkeeping
 * behind saving them.
 *
 * The popover changes one thing at a time - a material, an edge, or one of the five details -
 * and each helper below builds a **complete** appearance out of the appearance that is on
 * screen right now, which is what keeps one choice from disturbing the others: every axis but
 * one is copied through untouched. The complete appearance is what the note *previews* locally.
 *
 * Since Phase 7D3 the material is the only axis the note **persists**: `noteApi.setPaper()` is
 * handed a single material id and `setNotePaper()` writes only `style.paperMaterial`, leaving
 * the legacy `style.paperEdge` / `style.paperDetails` exactly as they were. The edge and the
 * details still preview on screen, but they are no longer written to the note.
 *
 * `normalizePaper()` is used rather than a spread alone, so a value that is not in the shared
 * vocabulary falls back to the approved default instead of reaching the preview (the popover only
 * ever offers real ids, but the helpers stay safe whatever they are given).
 *
 * The second half of the file is the other half of the same job: remembering which **material**
 * the main process last **accepted**. A save the renderer can see fail has to put the note back
 * to the last material the main process accepted, and the main process - which never echoes a
 * note state back - cannot tell the renderer what that is. That bookkeeping is pure too, so the
 * awkward orderings (two saves in flight, replies arriving out of order) can be tested without a
 * browser. It also has to keep the preview honest: a save whose reply arrives late can be the
 * newest thing the main process accepted, so the material on screen has to catch up to it -
 * unless a save that is still pending is newer, in which case that one's preview is the one to
 * leave alone.
 *
 * "Accepted" is deliberately narrower than "written" or "saved to disk". `noteApi.setPaper()`
 * resolves once the main process has taken the material into its in-memory state and scheduled
 * the existing debounced autosave write; it does not wait for the disk. A *disk* write can still
 * fail afterwards, and that failure is recorded inside the main process's own write queue - it is
 * never returned through `setPaper()`. So what is tracked here is what the renderer can honestly
 * know: the last material the main process accepted over IPC.
 *
 * The shared module is imported with an explicit `.ts` extension (the same convention the
 * editor modules follow) so a plain Node test can load this file with its types stripped;
 * `paper.ts` itself stays import-free at runtime.
 */

import {
  normalizePaper,
  type PaperAppearance,
  type PaperDetailId,
  type PaperEdgeId,
  type PaperMaterialId
} from '../../shared/paper.ts'

/** The appearance with a different material; the edge and all five details are untouched. */
export function setMaterial(appearance: PaperAppearance, material: PaperMaterialId): PaperAppearance {
  return normalizePaper({ ...appearance, material })
}

/** The appearance with a different edge; the material and all five details are untouched. */
export function setEdge(appearance: PaperAppearance, edge: PaperEdgeId): PaperAppearance {
  return normalizePaper({ ...appearance, edge })
}

/** The appearance with one detail set to `on`; the other four details are untouched. */
export function setDetail(
  appearance: PaperAppearance,
  detail: PaperDetailId,
  on: boolean
): PaperAppearance {
  return normalizePaper({ ...appearance, details: { ...appearance.details, [detail]: on } })
}

/** The appearance with one detail flipped, and every other setting left exactly as it was. */
export function toggleDetail(appearance: PaperAppearance, detail: PaperDetailId): PaperAppearance {
  return setDetail(appearance, detail, !appearance.details[detail])
}

/* ------------------------------------------------------------------ saving */

/**
 * What the popover knows the main process has accepted, and which saves are still in flight.
 *
 * `noteApi.setPaper()` resolves as soon as the main process has taken the material into its
 * in-memory state and scheduled the existing debounced write; it does not wait for the disk, and a
 * disk-write failure later is recorded by the main process's own write queue rather than returned
 * to the renderer. So a resolved `{ ok: true }` means **accepted**, not durably written. `accepted`
 * therefore names the last material the main process took over IPC - the most the renderer can
 * honestly claim, and exactly what a failure it *does* receive should roll back to.
 *
 * The main process never echoes a note state back (see `setNotePaper`), so nothing in the renderer
 * can ask it what it now holds: the only record is the one kept here. `accepted` starts as the
 * material the note was opened with and moves forward only when a save's reply arrives - which is
 * what makes a failed save fall back to the last material that was accepted rather than to the
 * one the note happened to open with.
 *
 * Three numbers describe where each reply sits among the others:
 *
 *  - `latest` is the id of the newest save started,
 *  - `acceptedRequest` is the id of the save that produced `accepted`, and
 *  - `pending` is the ids of the saves that have been started but not yet answered.
 *
 * They answer three different questions the moment a user changes settings quickly:
 *
 *  - **a success** advances `accepted` when it is newer than the save already recorded, *even
 *    while a newer save is in flight*: the earlier material really was accepted, and a later
 *    failure has to fall back to it rather than past it. A success that arrives after a newer one
 *    was accepted is ignored, so an older material can never displace a newer one.
 *  - **a success that advances `accepted` also moves the visible preview**, because the main
 *    process now holds that material - *unless* a newer save is still pending, in which case its
 *    preview is the one on screen and must not be disturbed (it settles on its own reply).
 *  - **a failure the renderer actually receives** only concerns the panel while it is still the
 *    newest save. A stale failure must neither roll the preview back nor report itself, so a change
 *    the user has already moved past cannot reappear as either.
 *
 * This is bookkeeping about replies, not a queue: the main process still owns the write queue.
 */
export interface PaperSaveState {
  accepted: PaperMaterialId
  latest: number
  acceptedRequest: number
  pending: number[]
}

/** The starting bookkeeping for a note that opens with `accepted` already in the main process. */
export function paperSaveState(accepted: PaperMaterialId): PaperSaveState {
  return { accepted, latest: 0, acceptedRequest: 0, pending: [] }
}

/** Note that a save is being started, and give it the id its reply will carry. */
export function beginPaperSave(state: PaperSaveState): { state: PaperSaveState; request: number } {
  const latest = state.latest + 1
  return { state: { ...state, latest, pending: [...state.pending, latest] }, request: latest }
}

/** What the panel should do about one reply. */
export interface PaperSaveSettlement {
  /** The bookkeeping after this reply. */
  state: PaperSaveState
  /**
   * The material the preview should now show, or `null` to leave the material exactly as it is.
   * The edge and the details are never touched by a reply: only the material is persisted, so
   * only the material is ever rolled forward or back.
   */
  preview: PaperMaterialId | null
  /** The failure to show in the panel's alert, or `null` when this reply reports nothing. */
  error: string | null
}

/**
 * Fold a reply from the main process into the bookkeeping.
 *
 * `material` is the material that save was sending and `failure` is the message it came back with,
 * or `null` when it succeeded - meaning the main process *accepted* the material (nothing here
 * claims the disk write that follows has happened). The state is read at reply time rather than at
 * request time, because a newer save may have been started - or accepted - while this one was in
 * flight; neither the state nor `material` is mutated.
 */
export function settlePaperSave(
  state: PaperSaveState,
  request: number,
  material: PaperMaterialId,
  failure: string | null
): PaperSaveSettlement {
  // Whichever way this reply went, the save it answers is no longer in flight.
  const pending = state.pending.filter((id) => id !== request)

  if (failure === null) {
    // An out-of-order success: a newer save has already been accepted, so this older material
    // can neither replace it nor be shown in its place.
    if (request <= state.acceptedRequest) {
      return { state: { ...state, pending }, preview: null, error: null }
    }

    // This save is now the newest material the main process has accepted.
    const accepted = { ...state, pending, accepted: material, acceptedRequest: request }
    // A newer save that is still pending owns the preview - the user is looking at it, not at this
    // older material - so only catch the preview up when nothing newer is waiting.
    const newerPending = pending.some((id) => id > request)
    return { state: accepted, preview: newerPending ? null : material, error: null }
  }

  // A failure only concerns the panel while it is still the newest save; the user has moved past
  // any older one, so a stale failure has nothing to undo and nothing to say.
  if (request !== state.latest) return { state: { ...state, pending }, preview: null, error: null }

  // The change did not reach the main process, so put the note back to the last material it did.
  return { state: { ...state, pending }, preview: state.accepted, error: failure }
}
