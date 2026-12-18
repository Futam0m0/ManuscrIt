/**
 * Pure geometry for custom note resizing.
 *
 * Kept free of Electron / Win32 / DOM so it can be unit tested with plain Node
 * (`npm test`) and shared by both the main process (which applies it through
 * `SetWindowPos`) and the renderer (which reports the pointer deltas).
 */

import type { ResizeDirection } from './notes'

export interface Bounds {
  left: number
  top: number
  right: number
  bottom: number
}

export interface ResizeLimits {
  minWidth: number
  minHeight: number
  maxWidth: number
  maxHeight: number
}

/**
 * Compute the new window rectangle for a resize drag.
 *
 * `origin` is the rectangle captured when the drag started and `dx` / `dy` are the
 * total pointer movement since then (both in the same unit, e.g. physical pixels).
 *
 * Working from the original rectangle instead of accumulating per-event deltas keeps
 * the result exact and makes the min/max clamping behave predictably: the edge being
 * dragged stops at the limit and the opposite edge stays fixed.
 */
export function computeResizedBounds(
  origin: Bounds,
  direction: ResizeDirection,
  dx: number,
  dy: number,
  limits: ResizeLimits
): Bounds {
  let { left, top, right, bottom } = origin

  const east = direction.includes('e')
  const west = direction.includes('w')
  const north = direction.includes('n')
  const south = direction.includes('s')

  if (east) right += dx
  if (west) left += dx
  if (south) bottom += dy
  if (north) top += dy

  const width = right - left
  if (width < limits.minWidth) {
    if (west) left = right - limits.minWidth
    else right = left + limits.minWidth
  } else if (width > limits.maxWidth) {
    if (west) left = right - limits.maxWidth
    else right = left + limits.maxWidth
  }

  const height = bottom - top
  if (height < limits.minHeight) {
    if (north) top = bottom - limits.minHeight
    else bottom = top + limits.minHeight
  } else if (height > limits.maxHeight) {
    if (north) top = bottom - limits.maxHeight
    else bottom = top + limits.maxHeight
  }

  return { left, top, right, bottom }
}
