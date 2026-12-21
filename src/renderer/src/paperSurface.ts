/**
 * Deterministic per-note paper surface anchors.
 *
 * The ageing stains (and the weathered-parchment blotches) are radial gradients painted at
 * a few positions on the paper layer. Those positions must vary from note to note - two
 * notes should not look stamped from the same sheet - yet never change while a note is
 * open or when it is reopened later. The positions are therefore *derived* from the note
 * id instead of being randomised or persisted: no coordinates are ever stored on disk, and
 * the same id always yields the same arrangement.
 *
 * This is the same idea as `dashboardModel.ts`: a small, pure module with **no runtime
 * imports** (the import below is type-only and erased) so Node's test runner can load it
 * with type stripping and no Electron, React or DOM.
 */

/** How many stain anchors the stylesheet expects (`--stain-1-…` … `--stain-3-…`). */
export const STAIN_COUNT = 3

/** A stain position, as a percentage of the paper box (0-100). */
export interface StainPosition {
  x: number
  y: number
}

/**
 * The custom properties the renderer spreads onto the paper layer.
 *
 * Keys are the exact CSS custom-property names the stylesheet reads (`--stain-1-x`, …) so
 * the renderer can pass the object straight to React's inline style without mapping.
 */
export type StainVars = Record<string, string>

/**
 * FNV-1a, 32-bit. A tiny, well-known string hash - it needs only to spread real note ids
 * apart, not to resist attack, and it must be identical on every run so the stains never
 * move. `>>> 0` keeps the result an unsigned 32-bit integer.
 */
function hashNoteId(noteId: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < noteId.length; index += 1) {
    hash ^= noteId.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/**
 * A small seeded PRNG (mulberry32). Given the same seed it produces the same sequence, so
 * the derived positions are stable across runs, processes and machines.
 */
function makeRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * The deterministic stain positions for one note.
 *
 * Positions stay inside the middle band of the paper (15-85%) so a stain is never pinned
 * to an edge where an irregular silhouette could slice it oddly. Any value - including an
 * empty or missing id - produces a stable result rather than throwing.
 */
export function stainPositions(noteId: string): StainPosition[] {
  const id = typeof noteId === 'string' ? noteId : ''
  const random = makeRandom(hashNoteId(id))
  const positions: StainPosition[] = []
  for (let index = 0; index < STAIN_COUNT; index += 1) {
    // 15 + r * 70 keeps every anchor between 15% and 85%.
    positions.push({
      x: Math.round(15 + random() * 70),
      y: Math.round(15 + random() * 70)
    })
  }
  return positions
}

/**
 * The stain anchors as CSS custom properties, ready for the paper layer's inline style.
 *
 * Returned keyed `--stain-1-x`/`--stain-1-y`, … matching the stylesheet, and always a fresh
 * object so a caller may mutate its own copy freely.
 */
export function stainVars(noteId: string): StainVars {
  const vars: StainVars = {}
  stainPositions(noteId).forEach((position, index) => {
    vars[`--stain-${index + 1}-x`] = `${position.x}%`
    vars[`--stain-${index + 1}-y`] = `${position.y}%`
  })
  return vars
}
