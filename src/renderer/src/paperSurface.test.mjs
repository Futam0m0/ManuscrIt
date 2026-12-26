/**
 * Unit tests for the paper *rendering* layer.
 *
 * Two things are worth testing without a browser:
 *
 *  1. `paperSurface.ts` - the deterministic note-id -> stain-anchor derivation. The renderer
 *     no longer uses it (Phase 7D4 removed the ageing overlay), but the module and its contract
 *     stay on disk until it is retired, so the derivation is still pinned here.
 *  2. The stylesheet contract - since Phase 7D4 `note.css` paints the note from exactly one
 *     image: the selected material's bundled WebP, applied inline and covering the whole window
 *     (`cover` / `center` / `no-repeat`). The stylesheet therefore carries no per-material
 *     recipe, no edge silhouette and no detail overlay, so a legacy `paperEdge` / `paperDetails`
 *     a note still stores cannot change how it renders.
 *
 * Run with `npm test` (Node's built-in runner, TypeScript type stripping). `paperSurface.ts`
 * and `paper.ts` are import-free at runtime, so Node loads them directly.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  STAIN_COUNT,
  stainPositions,
  stainVars
} from './paperSurface.ts'
import {
  PAPER_MATERIALS,
  paperClasses,
  paperFromStyle
} from '../../shared/paper.ts'

const STYLESHEET = readFileSync(new URL('./styles/note.css', import.meta.url), 'utf8')

/** The stylesheet with its comments stripped, so a rule can be checked without prose. */
const CSS_RULES = STYLESHEET.replace(/\/\*[\s\S]*?\*\//g, '')

/* ------------------------------------------------------------------ stain anchors */

test('the stain anchors are deterministic for one note id', () => {
  const first = stainPositions('4a8f1c2e-0000-4000-8000-000000000001')
  const second = stainPositions('4a8f1c2e-0000-4000-8000-000000000001')
  assert.deepEqual(first, second)
  // Re-reading produces a fresh array, not a shared one.
  assert.notEqual(first, second)
})

test('one note always yields the same number of stain anchors', () => {
  assert.equal(stainPositions('note-a').length, STAIN_COUNT)
  assert.equal(stainVars('note-a')['--stain-3-y'] !== undefined, true)
})

test('different note ids can produce different stain arrangements', () => {
  const ids = Array.from({ length: 40 }, (_, index) => `note-${index}`)
  const seen = new Set(ids.map((id) => JSON.stringify(stainPositions(id))))
  // The point of the derivation: notes must not all look stamped from one sheet.
  assert.ok(seen.size > 1, 'at least two notes have different stain arrangements')
  assert.ok(seen.size >= ids.length / 2, `most ids differ (saw ${seen.size} of ${ids.length})`)
})

test('every anchor sits inside the safe middle band of the paper', () => {
  for (const id of ['a', 'b', 'c', 'note-with-a-much-longer-identifier', '', '42']) {
    for (const position of stainPositions(id)) {
      assert.ok(position.x >= 15 && position.x <= 85, `x ${position.x} is inside 15-85`)
      assert.ok(position.y >= 15 && position.y <= 85, `y ${position.y} is inside 15-85`)
      assert.equal(Number.isInteger(position.x), true)
      assert.equal(Number.isInteger(position.y), true)
    }
  }
})

test('an empty or missing id still produces a stable, safe arrangement', () => {
  assert.deepEqual(stainPositions(''), stainPositions(''))
  // A non-string is treated as an empty id rather than throwing.
  assert.deepEqual(stainPositions(undefined), stainPositions(''))
})

test('stainVars exposes the documented custom properties', () => {
  const vars = stainVars('4a8f1c2e-0000-4000-8000-000000000002')
  for (let index = 1; index <= STAIN_COUNT; index += 1) {
    assert.match(vars[`--stain-${index}-x`], /^\d{1,3}%$/)
    assert.match(vars[`--stain-${index}-y`], /^\d{1,3}%$/)
  }
  // Every value agrees with the pure positions.
  stainPositions('4a8f1c2e-0000-4000-8000-000000000002').forEach((position, index) => {
    assert.equal(vars[`--stain-${index + 1}-x`], `${position.x}%`)
    assert.equal(vars[`--stain-${index + 1}-y`], `${position.y}%`)
  })
})

test('stainVars returns a fresh, editable object each call', () => {
  const first = stainVars('note-a')
  const second = stainVars('note-a')
  assert.notEqual(first, second)
  first['--stain-1-x'] = '99%'
  assert.equal(second['--stain-1-x'], stainVars('note-a')['--stain-1-x'])
})

/* ------------------------------------------------------------- stylesheet contract */

test('the paper layer is one covering image, positioned by the stylesheet', () => {
  const rule = CSS_RULES.match(/\.note__paper\s*\{[^}]*\}/)?.[0] ?? ''
  assert.ok(rule, 'note.css styles .note__paper')
  assert.ok(/background-size:\s*cover/.test(rule), 'the sheet covers the whole window')
  assert.ok(/background-position:\s*center/.test(rule), 'the sheet is centred')
  assert.ok(/background-repeat:\s*no-repeat/.test(rule), 'the sheet is never tiled or mirrored')
})

test('the stylesheet carries no material, edge or detail recipe any more', () => {
  // Phase 7D4: the material is painted inline from its bundled image, and the edge and the
  // five details no longer draw anything - so no such selector may survive in the stylesheet.
  assert.equal(/paper-material--/.test(CSS_RULES), false, 'no material recipe remains')
  assert.equal(/paper-edge--/.test(CSS_RULES), false, 'no edge silhouette rule remains')
  assert.equal(/paper-detail--/.test(CSS_RULES), false, 'no detail overlay rule remains')
})

test('no mask, clip path or inline silhouette cuts the paper', () => {
  assert.equal(/mask-image/.test(CSS_RULES), false, 'no mask is applied')
  assert.equal(/--edge-mask/.test(CSS_RULES), false, 'no edge mask is defined')
  assert.equal(/clip-path/.test(CSS_RULES), false, 'no clip path is applied')
  assert.equal(/data:image\/svg/.test(CSS_RULES), false, 'no inline SVG silhouette remains')
})

test('the note and the stage leave no margin, border, radius or shadow around the paper', () => {
  const stage = CSS_RULES.match(/\.stage\s*\{[^}]*\}/)?.[0] ?? ''
  assert.ok(stage, 'note.css styles .stage')
  assert.equal(/padding/.test(stage), false, 'the stage reserves no padding around the paper')

  const note = CSS_RULES.match(/\.note\s*\{[^}]*\}/)?.[0] ?? ''
  assert.ok(note, 'note.css styles .note')
  assert.equal(/border[^-]/.test(note), false, 'the note draws no border')
  assert.equal(/border-radius/.test(note), false, 'the note has no rounded corners')
  assert.equal(/box-shadow/.test(note), false, 'the note casts no shadow')
  assert.equal(/margin/.test(note), false, 'the note has no margin')
})

test('a legacy note with no paper fields still reads as the default material tokens', () => {
  const classes = paperClasses(paperFromStyle(undefined))
  assert.equal(classes, 'paper-material--aged-parchment paper-edge--straight')
  // The default material is one of the four bundled sheets the renderer paints.
  assert.ok(PAPER_MATERIALS.some((material) => material.id === 'aged-parchment'))
})
