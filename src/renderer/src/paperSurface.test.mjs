/**
 * Unit tests for the paper *rendering* layer of Phase 6C4.
 *
 * Two things are worth testing without a browser:
 *
 *  1. `paperSurface.ts` - the deterministic note-id -> stain-anchor derivation. The ageing
 *     stains must be stable for one note (reopening must not move them) yet differ between
 *     notes, and no coordinates may ever be persisted.
 *  2. The stylesheet contract - `note.css` must actually carry a rule for every class
 *     `paperClasses` can emit, and the default aged-parchment recipe must stay the Phase 5
 *     one, so an older note still renders exactly as it did.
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
  PAPER_DETAILS,
  PAPER_EDGES,
  PAPER_MATERIALS,
  paperClasses,
  paperFromStyle
} from '../../shared/paper.ts'

const STYLESHEET = readFileSync(new URL('./styles/note.css', import.meta.url), 'utf8')

/** The stylesheet with its comments stripped, so a rule can be checked without prose
 *  ("clip-path: path()" is named in a comment explaining why it is *not* used). */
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

test('stainVars exposes the exact custom properties the stylesheet reads', () => {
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

test('the stylesheet carries a rule for every material, edge and detail class', () => {
  for (const material of PAPER_MATERIALS) {
    assert.ok(
      STYLESHEET.includes(`.paper-material--${material.id}`),
      `note.css styles paper-material--${material.id}`
    )
  }
  // `straight` needs no silhouette rule (it is the original rectangle) and `curled` is a
  // vocabulary value whose *look* is the independent `curl` detail - so neither reshapes the
  // paper. Deckled and torn each carry a real mask rule.
  for (const edge of PAPER_EDGES) {
    if (edge.id === 'straight' || edge.id === 'curled') continue
    assert.ok(STYLESHEET.includes(`.paper-edge--${edge.id}`), `note.css styles paper-edge--${edge.id}`)
  }
  for (const detail of PAPER_DETAILS) {
    assert.ok(
      STYLESHEET.includes(`.paper-detail--${detail.id}`),
      `note.css styles paper-detail--${detail.id}`
    )
  }
})

test('the default aged-parchment recipe is the original Phase 5 one', () => {
  // The three gradients that painted `.note` before this phase must still be present.
  assert.ok(STYLESHEET.includes('#efe0b8'), 'the base parchment gradient stop is unchanged')
  assert.ok(STYLESHEET.includes('#e6d3a3'))
  assert.ok(STYLESHEET.includes('#dcc691'))
  assert.ok(STYLESHEET.includes('rgba(255, 250, 230, 0.85)'), 'the top-left highlight is unchanged')
  assert.ok(STYLESHEET.includes('rgba(150, 110, 60, 0.28)'), 'the bottom-right shade is unchanged')
  // The border, the outer shadow and the vignette are unchanged too.
  assert.ok(STYLESHEET.includes('rgba(122, 86, 45, 0.55)'), 'the 1px border colour is unchanged')
  assert.ok(STYLESHEET.includes('0 10px 22px rgba(0, 0, 0, 0.45)'), 'the main shadow is unchanged')
  assert.ok(STYLESHEET.includes('inset 0 0 34px rgba(120, 84, 40, 0.35)'), 'the inner shade is unchanged')
  assert.ok(
    STYLESHEET.includes('mix-blend-mode: multiply'),
    'the worn-edge vignette still uses one multiply blend'
  )
})

test('a legacy note with no paper fields renders as the default classes', () => {
  const classes = paperClasses(paperFromStyle(undefined))
  assert.equal(classes, 'paper-material--aged-parchment paper-edge--straight')
  // And every class it names is a real rule in the stylesheet.
  assert.ok(STYLESHEET.includes('.paper-material--aged-parchment'))
})

/* -------------------------------------------------------- deckled / torn mask scaling */

test('the deckled and torn silhouettes are stretched SVG masks, not fixed paths', () => {
  // A fixed `clip-path: path(...)` cannot scale with the window; the masks must instead be
  // a 0-100 viewBox stretched to the element.
  assert.ok(CSS_RULES.includes('preserveAspectRatio'), 'the masks preserve aspect ratio (stretch)')
  assert.ok(CSS_RULES.includes('viewBox'), 'the masks are drawn in a scalable viewBox')
  assert.ok(CSS_RULES.includes('mask-size: 100% 100%'), 'the mask is stretched to the paper box')
  assert.equal(
    /clip-path:\s*path\(/.test(CSS_RULES),
    false,
    'no fixed-size clip-path: path(...) shape is used'
  )
})
