/**
 * Asset tests for the illuminated-initial alphabet (Phase 12 - Illuminated Initials).
 *
 * Run with `npm test` (Node's built-in test runner). These tests read the artwork straight
 * from disk rather than importing `illuminatedInitialAssets.ts`, because that module uses
 * `import.meta.glob`, which is a Vite-only transform and cannot be evaluated by plain Node.
 * The file names are still derived from the *shared* vocabulary (`initialArtworkName`), so a
 * test and the renderer can never disagree about what a letter's artwork is called.
 *
 * They lock down the properties the rendering depends on:
 *  - the collection is exactly 26 letters x 4 treatments = 104 files, no more, no fewer;
 *  - every name is the one the renderer will look up, so every letter resolves in every
 *    treatment (the "resolvable" half of "present and resolvable");
 *  - every file is a self-contained SVG with the one approved viewBox, so all 104 draw at
 *    the same scale and none reaches out to the network;
 *  - every internal id is namespaced with its own file name, so two initials or two notes
 *    rendered at once can never collide even if a future engine inlines the artwork.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import {
  INITIALS_LETTERS,
  INITIALS_TREATMENTS,
  initialArtworkName
} from '../../shared/illuminatedInitials.ts'

const assetDir = join(dirname(fileURLToPath(import.meta.url)), 'assets', 'illuminated-initials')

/** The approved viewBox every letter shares, so they all draw at the same scale. */
const APPROVED_VIEWBOX = 'viewBox="-4 -4 208 228"'

/** Every file name the collection must contain: 26 letters, each in all four treatments. */
function expectedFileNames() {
  const names = []
  for (const letter of INITIALS_LETTERS) {
    for (const treatment of INITIALS_TREATMENTS) {
      names.push(initialArtworkName(letter, treatment.id))
    }
  }
  return names.sort()
}

test('the collection holds exactly the 104 files the alphabet names', async () => {
  const present = (await readdir(assetDir)).filter((name) => name.endsWith('.svg')).sort()
  assert.deepEqual(present, expectedFileNames())
  assert.equal(present.length, INITIALS_LETTERS.length * INITIALS_TREATMENTS.length)
  assert.equal(present.length, 104)
})

test('every letter resolves in every treatment, upper case or lower', async () => {
  const present = new Set(await readdir(assetDir))
  for (const letter of INITIALS_LETTERS) {
    for (const treatment of INITIALS_TREATMENTS) {
      // A note may open on an upper- or a lower-case letter; both must reach the same file.
      assert.ok(
        present.has(initialArtworkName(letter, treatment.id)),
        `${letter}/${treatment.id} exists (upper)`
      )
      assert.ok(
        present.has(initialArtworkName(letter.toLowerCase(), treatment.id)),
        `${letter}/${treatment.id} exists (lower)`
      )
    }
  }
  // No treatment is missing a letter, and no letter is missing a treatment.
  assert.equal(new Set(expectedFileNames()).size, 104)
})

test('every file is one self-contained SVG with the shared viewBox', async () => {
  for (const name of expectedFileNames()) {
    const svg = await readFile(join(assetDir, name), 'utf8')
    assert.ok(svg.startsWith('<svg'), `${name} opens with <svg`)
    assert.ok(
      svg.includes('xmlns="http://www.w3.org/2000/svg"'),
      `${name} declares the SVG namespace`
    )
    assert.ok(svg.includes(APPROVED_VIEWBOX), `${name} uses the approved viewBox`)
    // No external reference of any kind: no linked image, no <use href>, no remote url().
    assert.equal(/\shref=/.test(svg), false, `${name} links nothing external`)
    assert.equal(/url\(\s*['"]?https?:/i.test(svg), false, `${name} fetches nothing remote`)
  }
})

test('every internal id is namespaced with its own file name, so ids never collide', async () => {
  for (const name of expectedFileNames()) {
    const base = name.replace(/\.svg$/, '')
    const svg = await readFile(join(assetDir, name), 'utf8')
    const ids = [...svg.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1])
    assert.ok(ids.length > 0, `${name} names at least one id`)
    for (const id of ids) {
      assert.ok(id.startsWith(`${base}-`), `${name}: id "${id}" is namespaced with the file name`)
    }
    // And each id is unique inside the file, so a gradient cannot shadow another.
    assert.equal(new Set(ids).size, ids.length, `${name}: ids are unique within the file`)
  }
})
