/**
 * Unit tests for the pure resize geometry in `resize.ts`.
 *
 * Run with `npm test` (Node's built-in test runner). These cover the clamping that is
 * hard to exercise by hand on Windows, and are independent of Electron / Win32.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { computeResizedBounds } from './resize.ts'

const limits = { minWidth: 180, minHeight: 140, maxWidth: 900, maxHeight: 700 }

// A 320 x 240 note, matching DEFAULT_NOTE_SIZE.
const origin = { left: 100, top: 100, right: 420, bottom: 340 }

const size = (b) => ({ width: b.right - b.left, height: b.bottom - b.top })

test('south-east grows width and height, top-left stays fixed', () => {
  const b = computeResizedBounds(origin, 'se', 50, 20, limits)
  assert.deepEqual(b, { left: 100, top: 100, right: 470, bottom: 360 })
  assert.deepEqual(size(b), { width: 370, height: 260 })
})

test('north-west moves the top-left, bottom-right stays fixed', () => {
  const b = computeResizedBounds(origin, 'nw', 30, 40, limits)
  assert.deepEqual(b, { left: 130, top: 140, right: 420, bottom: 340 })
})

test('east resizes horizontally only', () => {
  const b = computeResizedBounds(origin, 'e', 100, 999, limits)
  assert.deepEqual(b, { left: 100, top: 100, right: 520, bottom: 340 })
  assert.equal(size(b).height, 240)
})

test('west resizes horizontally, right edge fixed', () => {
  const b = computeResizedBounds(origin, 'w', -50, 0, limits)
  assert.deepEqual(b, { left: 50, top: 100, right: 420, bottom: 340 })
})

test('south resizes vertically only', () => {
  const b = computeResizedBounds(origin, 's', 999, 60, limits)
  assert.deepEqual(b, { left: 100, top: 100, right: 420, bottom: 400 })
  assert.equal(size(b).width, 320)
})

test('north resizes vertically, bottom edge fixed', () => {
  const b = computeResizedBounds(origin, 'n', 0, -40, limits)
  assert.deepEqual(b, { left: 100, top: 60, right: 420, bottom: 340 })
  assert.equal(size(b).width, 320)
})

test('east clamps to the minimum width', () => {
  const b = computeResizedBounds(origin, 'e', -1000, 0, limits)
  assert.equal(size(b).width, limits.minWidth)
  assert.equal(b.left, 100) // left edge unchanged
})

test('west clamps to the minimum width, right edge fixed', () => {
  const b = computeResizedBounds(origin, 'w', 1000, 0, limits)
  assert.equal(size(b).width, limits.minWidth)
  assert.equal(b.right, 420)
  assert.equal(b.left, 420 - limits.minWidth)
})

test('south clamps to the minimum height', () => {
  const b = computeResizedBounds(origin, 's', 0, -1000, limits)
  assert.equal(size(b).height, limits.minHeight)
  assert.equal(b.top, 100)
})

test('north clamps to the minimum height, bottom edge fixed', () => {
  const b = computeResizedBounds(origin, 'n', 0, 1000, limits)
  assert.equal(size(b).height, limits.minHeight)
  assert.equal(b.bottom, 340)
})

test('east clamps to the maximum width', () => {
  const b = computeResizedBounds(origin, 'e', 100000, 0, limits)
  assert.equal(size(b).width, limits.maxWidth)
})

test('south-east clamps both axes to the maximum', () => {
  const b = computeResizedBounds(origin, 'se', 100000, 100000, limits)
  assert.deepEqual(size(b), { width: limits.maxWidth, height: limits.maxHeight })
})

test('scales with physical-pixel inputs and limits', () => {
  // 150% display: everything (origin, deltas, limits) is in physical pixels.
  const scale = 1.5
  const physicalOrigin = origin
  const physicalLimits = {
    minWidth: Math.round(limits.minWidth * scale),
    minHeight: Math.round(limits.minHeight * scale),
    maxWidth: Math.round(limits.maxWidth * scale),
    maxHeight: Math.round(limits.maxHeight * scale)
  }
  const b = computeResizedBounds(physicalOrigin, 'se', Math.round(75 * scale), 0, physicalLimits)
  assert.equal(b.right, 420 + Math.round(75 * scale))
})
