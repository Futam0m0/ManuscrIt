/**
 * Packaging-configuration tests (Phase 10A).
 *
 * The production allow-list lives in `package.json` under `build.files`. These tests check the
 * parts of it that can be verified *without* running `electron-builder`: that the allow-list is
 * explicit, that it covers every file the built application loads at runtime, that the Windows
 * NSIS target and the application identity are preserved, and that no development-only path is
 * packaged. They are a source-level guard, not a substitute for Phase 12's installer test -
 * nothing here claims the packaged application runs.
 *
 * Run with `npm test`. Only `node:*` built-ins are used, so Node loads this file directly.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

async function readText(relative) {
  return readFile(join(repoRoot, relative), 'utf8')
}

async function readJson(relative) {
  return JSON.parse(await readText(relative))
}

test('the production allow-list is explicit and covers every runtime entry point', async () => {
  const pkg = await readJson('package.json')
  const files = pkg.build?.files

  assert.ok(Array.isArray(files), 'build.files must be an explicit array, not omitted')
  assert.deepEqual(files, ['out/**/*'])

  // The compiled entry point, and every path the main process loads by hand, live under out/.
  assert.equal(pkg.main, './out/main/index.js')
  assert.ok(pkg.main.startsWith('./out/'))

  const main = await readText('src/main/index.ts')
  assert.match(main, /'\.\.\/preload\/index\.js'/, 'the preload script is loaded from out/preload')
  assert.match(
    main,
    /'\.\.\/renderer\/index\.html'/,
    'the dashboard page is loaded from out/renderer'
  )
})

test('the Windows NSIS target and application identity are preserved', async () => {
  const pkg = await readJson('package.json')
  // The stable technical identity (appId) is unchanged; only the user-facing product name
  // became ManuscrIt in Phase 12, so the executable and shortcut are now named ManuscrIt.
  assert.equal(pkg.build.appId, 'com.electron.medieval-sticky-notes')
  assert.equal(pkg.build.productName, 'ManuscrIt')
  assert.deepEqual(pkg.build.win.target, ['nsis'])
  assert.equal(pkg.build.directories.output, 'dist')
})

test('the allow-list packages no development-only path', async () => {
  const pkg = await readJson('package.json')
  const patterns = pkg.build.files

  // An empty or negation-only list would be read by electron-builder as "package everything".
  assert.ok(patterns.length > 0, 'the allow-list must not be empty')
  assert.ok(
    patterns.some((pattern) => !pattern.startsWith('!')),
    'the allow-list needs at least one inclusive pattern'
  )

  const forbidden = ['scripts', 'node_modules', 'src', 'dist', '.git', 'test', 'results', 'coverage']
  for (const pattern of patterns) {
    const segments = pattern.split(/[\\/]/)
    for (const name of forbidden) {
      assert.ok(
        !segments.includes(name),
        `the allow-list must not include "${name}" (found in "${pattern}")`
      )
    }
  }
})

test('the four paper textures and the bundled fonts are real, importable source assets', async () => {
  const materials = join(repoRoot, 'src/renderer/src/assets/paper/materials')
  const textures = (await readdir(materials)).filter((name) => name.endsWith('.webp')).sort()
  assert.deepEqual(textures, [
    'aged-parchment.webp',
    'handmade-paper.webp',
    'vellum.webp',
    'weathered-parchment.webp'
  ])

  // The fonts enter the bundle through the renderer entry point, so Vite emits them into
  // out/renderer/assets - inside the allow-list - and no node_modules copy is needed at runtime.
  const entry = await readText('src/renderer/src/main.tsx')
  for (const family of [
    'eb-garamond',
    'cormorant-garamond',
    'im-fell-english',
    'medievalsharp'
  ]) {
    assert.match(entry, new RegExp(`@fontsource/${family}/`), `${family} must be imported`)
  }
  const fontImports = entry.match(/@fontsource\/[a-z-]+\/latin-400[a-z-]*\.css/g) ?? []
  assert.equal(fontImports.length, 7, `expected 7 font style entry points, got ${fontImports.length}`)
})

test('a built out/ directory holds exactly what the allow-list packages', async (t) => {
  const out = join(repoRoot, 'out')
  if (!existsSync(join(out, 'main', 'index.js'))) {
    t.skip('out/ has not been built in this checkout')
    return
  }

  // The three compiled entry points.
  assert.ok(existsSync(join(out, 'main', 'index.js')), 'out/main/index.js must exist')
  assert.ok(existsSync(join(out, 'preload', 'index.js')), 'out/preload/index.js must exist')
  assert.ok(existsSync(join(out, 'renderer', 'index.html')), 'out/renderer/index.html must exist')

  // The hashed renderer assets: the four paper textures and the bundled font files.
  const assets = await readdir(join(out, 'renderer', 'assets'))
  const textures = assets.filter((name) => name.endsWith('.webp'))
  assert.equal(textures.length, 4, `expected 4 paper textures, found ${textures.length}`)
  const fonts = assets.filter((name) => /\.(woff2?|ttf|otf)$/.test(name))
  assert.ok(fonts.length >= 14, `expected the bundled font files, found ${fonts.length}`)

  // The illuminated-initial alphabet: 26 letters x 4 treatments = 104 SVGs. The renderer
  // reaches them through the `import.meta.glob` in `illuminatedInitialAssets.ts`, so Vite
  // emits all 104 into out/renderer/assets - inside the allow-list - and no copy step is
  // needed for a packaged build to resolve them.
  const initials = assets.filter((name) => name.endsWith('.svg'))
  assert.equal(initials.length, 104, `expected the 104 illuminated initials, found ${initials.length}`)
  for (const sample of ['A-red-gold', 'H-blue-gold', 'M-green-gold', 'Z-gold']) {
    assert.ok(
      initials.some((name) => name.startsWith(`${sample}-`)),
      `${sample} is emitted as a packaged renderer asset`
    )
  }
})
