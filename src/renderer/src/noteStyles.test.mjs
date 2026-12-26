/**
 * Unit tests for the note stylesheet contract (Phase 7D5, relocated from the retired
 * `paperSurface.test.mjs` in Phase 7D6B).
 *
 * Since Phase 7D4 `note.css` paints the note from exactly one image: the selected material's
 * bundled WebP, applied inline and covering the whole window (`cover` / `center` /
 * `no-repeat`). The stylesheet therefore carries no per-material recipe, no edge silhouette
 * and no detail overlay, so a legacy `paperEdge` / `paperDetails` a note still stores cannot
 * change how it renders. These tests pin that contract without a browser.
 *
 * Run with `npm test` (Node's built-in runner, TypeScript type stripping). The shared paper
 * module is import-free at runtime, so Node loads it directly.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  PAPER_MATERIALS,
  paperClasses,
  paperFromStyle
} from '../../shared/paper.ts'

const STYLESHEET = readFileSync(new URL('./styles/note.css', import.meta.url), 'utf8')

/** The stylesheet with its comments stripped, so a rule can be checked without prose. */
const CSS_RULES = STYLESHEET.replace(/\/\*[\s\S]*?\*\//g, '')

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
