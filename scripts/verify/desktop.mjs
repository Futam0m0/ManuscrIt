#!/usr/bin/env node
/**
 * Consolidated Windows desktop-integration harness for Medieval Sticky Notes.
 *
 * This one harness replaces the three phase-specific integration harnesses that covered the
 * Windows desktop layer - Phase 2 (attachment, movement, resizing), Phase 3 (storage, note
 * files, registry) and Phase 6B2 (persistence, autosave, atomic writes). Each section below
 * began life as one of those harnesses and keeps its important assertions; only the shared
 * scaffolding moved into `harness.mjs`.
 *
 * It drives the *real built application* (`npx electron .`) over the Chrome DevTools
 * Protocol, so nothing is mocked - every change is made through the same preload bridge a
 * note window uses, and the persisted JSON is read back off disk, so a claim is checked
 * against the file the application actually wrote rather than against what it says it did.
 *
 *  Section 1 - desktop attachment.
 *    The note window is parented into the Windows desktop layer: the note's own state reports
 *    `attached: true`, `mode: "progman-interactive"`, `host: "Progman"` and `interactive: true`,
 *    and the window really has rendered its editor.
 *
 *  Section 2 - note lifecycle.
 *    Create / open / close / reopen a note window. A new note is in the registry with a
 *    window; closing removes the window but keeps the note and its file; reopening shows the
 *    window again and the registry says it is displayed.
 *
 *  Section 3 - movement.
 *    `noteApi.moveBy(dx, dy)` moves the window, the new position is written to the note file,
 *    and another note is left untouched.
 *
 *  Section 4 - resizing.
 *    `noteApi.resizeStart/resizeMove/resizeEnd` resize the window from the south-east corner
 *    (top-left fixed), the new size is written to disk, and a drag below the minimum clamps to
 *    the shared 180x140 minimum without moving the fixed corner.
 *
 *  Section 5 - persistence.
 *    A renamed title, a changed content document and the geometry survive a close + reopen,
 *    and the same values are found in the note's local JSON file on disk.
 *
 *  Section 6 - the secure preload surface.
 *    A note window exposes exactly the documented `noteApi` operations and cannot reach Node
 *    (`require`/`module`) directly; the control panel stays on its separate `devApi`.
 *
 *  Section 7 - per-note Display on Startup.
 *    A new note defaults to `displayOnStartup: true`; turning it off through `noteApi` is
 *    written to the note file, is per-note, and survives a close + reopen.
 *
 * Usage:
 *   npm run build
 *   node scripts/verify/desktop.mjs
 *
 * Notes:
 *  - The harness only ever deletes notes it created itself, in a `finally` block.
 *  - A full transcript is written to scripts/verify/results/desktop.txt.
 */
import os from 'node:os'
import { dirname, join } from 'node:path'
import { mkdir, stat } from 'node:fs/promises'
import {
  App,
  NOTE_SUFFIX,
  ROOT,
  createReport,
  electronPath,
  q,
  readNoteFile,
  sleep,
  writeTranscript
} from './harness.mjs'

const PORT = 9339
const USER_DATA_DIR = join(ROOT, '.electron-userdata-desktop')
const TRANSCRIPT = join(ROOT, 'scripts', 'verify', 'results', 'desktop.txt')

/** The shared minimum size a note must never shrink below (CSS pixels). */
const MIN_WIDTH = 180
const MIN_HEIGHT = 140

/* ----------------------------------------------------------- reading helpers */

/** The four persisted geometry fields, as a comparable list. */
const GEOM_KEYS = ['x', 'y', 'width', 'height']
const pickGeom = (note) => GEOM_KEYS.map((k) => note[k])

/** Whether two notes' geometry matches within `tolerance` CSS pixels on every axis. */
function geometryEquals(a, b, tolerance = 2) {
  return GEOM_KEYS.every((k) => Math.abs(a[k] - b[k]) <= tolerance)
}

/** Flatten a TipTap document back to its text, so content can be compared without a parser. */
function docText(node) {
  if (!node || typeof node !== 'object') return ''
  if (typeof node.text === 'string') return node.text
  if (!Array.isArray(node.content)) return ''
  return node.content.map(docText).join('')
}

async function exists(path) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

/* ---------------------------------------------------------------- section 1 */

/** Section 1 - the note window is attached to the Windows desktop layer. */
async function sectionAttachment(app, { log, check }, ctx) {
  log('=== Section 1: desktop attachment into the Windows desktop layer ===')
  const window = await app.openNoteWindow(ctx.primaryId)
  const state = await window.cdp.evaluate('window.noteApi.getState()')
  const attachment = state?.attachment
  check('the note window reports a desktop attachment', !!attachment, JSON.stringify(attachment))
  check(
    'the note is attached to the Windows desktop',
    attachment?.attached === true,
    `attached=${attachment?.attached}`
  )
  check(
    'the attachment mode is progman-interactive (a Progman child above the icon list)',
    attachment?.mode === 'progman-interactive',
    `mode=${attachment?.mode}`
  )
  check('the desktop host is Progman', attachment?.host === 'Progman', `host=${attachment?.host}`)
  check(
    'the attached note is interactive (it receives mouse input)',
    attachment?.interactive === true,
    `interactive=${attachment?.interactive}`
  )
  check('the attachment reports no error', !attachment?.error, `error=${attachment?.error ?? 'none'}`)
  const mounted = await window.cdp.evaluate(`!!document.querySelector('.note-editor__content')`)
  check('the attached window has actually rendered its editor', mounted === true)
}

/* ---------------------------------------------------------------- section 2 */

/** Section 2 - create / open / close / reopen a note window. */
async function sectionLifecycle(app, { log, check }, ctx) {
  log('=== Section 2: note lifecycle (create / open / close / reopen) ===')

  const created = (await app.evalPanel('window.devApi.listNotes()')).find((n) => n.id === ctx.primaryId)
  check('the created note is in the registry', !!created, `id=${ctx.primaryId}`)
  check('the created note is marked as displayed', created?.open === true, `open=${created?.open}`)
  check(
    'the created note has a desktop window',
    (await app.noteWindows()).some((w) => w.id === ctx.primaryId)
  )

  await app.closeNoteWindow(ctx.primaryId)
  check(
    'closing removes the note window',
    !(await app.noteWindows()).some((w) => w.id === ctx.primaryId)
  )
  const afterClose = (await app.evalPanel('window.devApi.listNotes()')).find((n) => n.id === ctx.primaryId)
  check('the closed note is still in the registry', !!afterClose)
  check('the closed note is marked as not displayed', afterClose?.open === false, `open=${afterClose?.open}`)
  check(
    'the note file survived the close',
    await exists(join(ctx.notesDir, `${ctx.primaryId}${NOTE_SUFFIX}`))
  )

  const reopened = await app.openNoteWindow(ctx.primaryId)
  check('reopening shows the note window again', !!reopened)
  const reopenedListed = (await app.evalPanel('window.devApi.listNotes()')).find((n) => n.id === ctx.primaryId)
  check(
    'the reopened note is marked as displayed again',
    reopenedListed?.open === true,
    `open=${reopenedListed?.open}`
  )
  const reopenedState = await reopened.cdp.evaluate('window.noteApi.getState()')
  check(
    'the reopened window resolves to the same note',
    reopenedState?.note?.id === ctx.primaryId,
    `id=${reopenedState?.note?.id}`
  )
}

/* ---------------------------------------------------------------- section 3 */

/** Section 3 - move a note with `noteApi.moveBy` and confirm the position persists. */
async function sectionMovement(app, { log, check }, ctx) {
  log('=== Section 3: note movement (noteApi.moveBy) ===')
  const window = await app.openNoteWindow(ctx.primaryId)
  const before = await readNoteFile(ctx.notesDir, ctx.primaryId)
  const otherBefore = await readNoteFile(ctx.notesDir, ctx.secondaryId)

  const dx = 60
  const dy = 40
  await window.cdp.evaluate(`(async () => { window.noteApi.moveBy(${dx}, ${dy}); return true })()`)
  await app.settle()

  const after = await readNoteFile(ctx.notesDir, ctx.primaryId)
  const actualDx = after.x - before.x
  const actualDy = after.y - before.y
  check(
    'moveBy moved the window by the requested delta',
    Math.abs(actualDx - dx) <= 4 && Math.abs(actualDy - dy) <= 4,
    `delta=(${actualDx},${actualDy}) expected (${dx},${dy})`
  )
  check(
    'the moved position was written to the note file on disk',
    Math.abs(actualDx - dx) <= 4 && Math.abs(actualDy - dy) <= 4,
    `file (${before.x},${before.y}) -> (${after.x},${after.y})`
  )
  check(
    'moving did not change the note size',
    after.width === before.width && after.height === before.height,
    `size ${after.width}x${after.height}`
  )
  const registry = (await app.evalPanel('window.devApi.listNotes()')).find((n) => n.id === ctx.primaryId)
  check(
    'the file on disk agrees with the in-memory position',
    Math.abs(registry.x - after.x) <= 1 && Math.abs(registry.y - after.y) <= 1,
    `file (${after.x},${after.y}) registry (${registry.x},${registry.y})`
  )
  const otherAfter = await readNoteFile(ctx.notesDir, ctx.secondaryId)
  check(
    'another note was left untouched by the move',
    otherAfter.x === otherBefore.x && otherAfter.y === otherBefore.y,
    `other (${otherBefore.x},${otherBefore.y}) -> (${otherAfter.x},${otherAfter.y})`
  )
}

/* ---------------------------------------------------------------- section 4 */

/** Section 4 - resize a note and confirm persistence and the minimum-size clamp. */
async function sectionResize(app, { log, check }, ctx) {
  log('=== Section 4: note resizing (noteApi.resizeStart/Move/End + minimum clamp) ===')
  const window = await app.openNoteWindow(ctx.secondaryId)
  const primaryBefore = await readNoteFile(ctx.notesDir, ctx.primaryId)
  const before = await readNoteFile(ctx.notesDir, ctx.secondaryId)

  const dw = 80
  const dh = 60
  await window.cdp.evaluate(
    `(async () => { window.noteApi.resizeStart('se'); window.noteApi.resizeMove('se', ${dw}, ${dh}); window.noteApi.resizeEnd(); return true })()`
  )
  await app.settle()

  const grown = await readNoteFile(ctx.notesDir, ctx.secondaryId)
  check(
    'resizing from the south-east grew the note by the drag delta',
    Math.abs(grown.width - before.width - dw) <= 6 && Math.abs(grown.height - before.height - dh) <= 6,
    `size ${before.width}x${before.height} -> ${grown.width}x${grown.height} (expected +${dw},+${dh})`
  )
  check(
    'the resized size was written to the note file on disk',
    grown.width > before.width &&
      grown.height > before.height &&
      Math.abs(grown.width - before.width - dw) <= 6 &&
      Math.abs(grown.height - before.height - dh) <= 6,
    `file size=${grown.width}x${grown.height}`
  )
  check(
    'the south-east resize kept the top-left corner fixed',
    Math.abs(grown.x - before.x) <= 2 && Math.abs(grown.y - before.y) <= 2,
    `origin (${before.x},${before.y}) -> (${grown.x},${grown.y})`
  )

  await window.cdp.evaluate(
    `(async () => { window.noteApi.resizeStart('se'); window.noteApi.resizeMove('se', -1000, -1000); window.noteApi.resizeEnd(); return true })()`
  )
  await app.settle()

  const clamped = await readNoteFile(ctx.notesDir, ctx.secondaryId)
  check(
    `a resize below the minimum clamps the width to ${MIN_WIDTH}`,
    Math.abs(clamped.width - MIN_WIDTH) <= 6,
    `width=${clamped.width}`
  )
  check(
    `a resize below the minimum clamps the height to ${MIN_HEIGHT}`,
    Math.abs(clamped.height - MIN_HEIGHT) <= 6,
    `height=${clamped.height}`
  )
  check(
    'the clamped minimum size was written to the note file on disk',
    Math.abs(clamped.width - MIN_WIDTH) <= 6 && Math.abs(clamped.height - MIN_HEIGHT) <= 6,
    `file size=${clamped.width}x${clamped.height}`
  )
  check(
    'the clamped note kept its top-left corner',
    Math.abs(clamped.x - grown.x) <= 2 && Math.abs(clamped.y - grown.y) <= 2,
    `origin (${grown.x},${grown.y}) -> (${clamped.x},${clamped.y})`
  )

  const primaryAfter = await readNoteFile(ctx.notesDir, ctx.primaryId)
  check(
    'resizing the second note did not touch the first',
    geometryEquals(primaryAfter, primaryBefore, 1),
    `first ${JSON.stringify(pickGeom(primaryBefore))} -> ${JSON.stringify(pickGeom(primaryAfter))}`
  )
}

/* ---------------------------------------------------------------- section 5 */

/** Section 5 - title, content and geometry survive a close + reopen, and reach the file. */
async function sectionPersistence(app, { log, check }, ctx) {
  log('=== Section 5: persistence across close + reopen (title, content, geometry) ===')
  let window = await app.openNoteWindow(ctx.primaryId)

  const title = `Harness parchment ${Date.now()}`
  const text = `A line the harness wrote at ${Date.now()}`
  const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }
  await window.cdp.evaluate(
    `(async () => { await window.noteApi.rename(${q(title)}); window.noteApi.setContent(${q(doc)}); return true })()`
  )
  await app.settle()

  const onDisk = await readNoteFile(ctx.notesDir, ctx.primaryId)
  check('the new title was written to the note file', onDisk.title === title, `title="${onDisk.title}"`)
  check(
    'the new content was written to the note file',
    onDisk.content?.type === 'doc' && docText(onDisk.content) === text,
    `text="${docText(onDisk.content)}"`
  )
  const geometryBefore = { x: onDisk.x, y: onDisk.y, width: onDisk.width, height: onDisk.height }

  await app.closeNoteWindow(ctx.primaryId)
  check(
    'the note window is closed before the reopen check',
    !(await app.noteWindows()).some((w) => w.id === ctx.primaryId)
  )
  window = await app.openNoteWindow(ctx.primaryId)

  const state = await window.cdp.evaluate('window.noteApi.getState()')
  check('the reopened note kept its title', state?.note?.title === title, `title="${state?.note?.title}"`)
  check(
    'the reopened note kept its content',
    state?.note?.content?.type === 'doc' && docText(state.note.content) === text,
    `text="${docText(state?.note?.content)}"`
  )
  check(
    'the reopened note kept its geometry',
    geometryEquals(state?.note ?? {}, geometryBefore, 2),
    `disk ${JSON.stringify(pickGeom(geometryBefore))} -> state ${JSON.stringify(pickGeom(state?.note ?? {}))}`
  )

  const onDiskAfter = await readNoteFile(ctx.notesDir, ctx.primaryId)
  check(
    'the note file still holds the same title, content and geometry',
    onDiskAfter.title === title &&
      docText(onDiskAfter.content) === text &&
      geometryEquals(onDiskAfter, geometryBefore, 2),
    `file title="${onDiskAfter.title}" geom=${JSON.stringify(pickGeom(onDiskAfter))}`
  )
}

/* ---------------------------------------------------------------- section 6 */

/**
 * Section 6 - the preload surface is exactly the documented bridge, and nothing more.
 *
 * This is the security boundary: the renderer talks to the main process only through these
 * named operations and can reach no Node.js API of its own.
 */
const NOTE_API_KEYS = [
  'close',
  'createNote',
  'focus',
  'getState',
  'moveBy',
  'onState',
  'rename',
  'resizeEnd',
  'resizeMove',
  'resizeStart',
  'setContent',
  'setDisplayOnStartup',
  'setInitials',
  'setInk',
  'setPaper'
]

async function sectionPreloadSurface(app, { log, check }, ctx) {
  log('=== Section 6: the secure preload surface ===')
  const window = await app.openNoteWindow(ctx.primaryId)
  const surface = await window.cdp.evaluate(`(() => ({
    keys: Object.keys(window.noteApi).sort(),
    hasRequire: typeof window.require !== 'undefined',
    hasModule: typeof window.module !== 'undefined',
    hasDevApi: typeof window.devApi === 'object' && window.devApi !== null
  }))()`)

  check(
    'the note window exposes exactly the documented noteApi operations',
    JSON.stringify(surface.keys) === JSON.stringify(NOTE_API_KEYS),
    `keys=${JSON.stringify(surface.keys)}`
  )
  check(
    'the renderer cannot reach Node directly (no require/module)',
    surface.hasRequire === false && surface.hasModule === false,
    `require=${surface.hasRequire} module=${surface.hasModule}`
  )
  check('the control panel is available through the separate devApi', surface.hasDevApi === true)
}

/* ---------------------------------------------------------------- section 7 */

/** Section 7 - the per-note Display on Startup preference is stored and persists. */
async function sectionDisplayOnStartup(app, { log, check }, ctx) {
  log('=== Section 7: per-note Display on Startup ===')
  let window = await app.openNoteWindow(ctx.primaryId)

  const initial = await readNoteFile(ctx.notesDir, ctx.primaryId)
  check(
    'a new note defaults to Display on Startup = true',
    initial.displayOnStartup === true,
    `displayOnStartup=${initial.displayOnStartup}`
  )

  await window.cdp.evaluate(
    `(async () => { await window.noteApi.setDisplayOnStartup(false); return true })()`
  )
  await app.settle()

  const toggled = await readNoteFile(ctx.notesDir, ctx.primaryId)
  check(
    'turning Display on Startup off is written to the note file',
    toggled.displayOnStartup === false,
    `displayOnStartup=${toggled.displayOnStartup}`
  )

  const other = await readNoteFile(ctx.notesDir, ctx.secondaryId)
  check(
    'the preference is per-note (the other note is unchanged)',
    other.displayOnStartup === true,
    `other displayOnStartup=${other.displayOnStartup}`
  )

  await app.closeNoteWindow(ctx.primaryId)
  window = await app.openNoteWindow(ctx.primaryId)
  const state = await window.cdp.evaluate('window.noteApi.getState()')
  check(
    'the preference survives a close and reopen',
    state?.note?.displayOnStartup === false,
    `displayOnStartup=${state?.note?.displayOnStartup}`
  )
}

/* ---------------------------------------------------------------- the run */

async function main() {
  const report = createReport()
  const { log, check, error, summary } = report
  log(
    'Medieval Sticky Notes - desktop-integration harness (attachment, lifecycle, move, resize, persistence, preload surface, Display on Startup)'
  )
  log(`date:        ${new Date().toISOString()}`)
  log(`platform:    ${os.type()} ${os.release()}`)
  log(`node:        ${process.version}`)
  log(`electron:    ${electronPath}`)
  log('')

  const created = []
  let app = null
  let notesDir = null

  try {
    app = await App.launch({ label: 'desktop', port: PORT, userDataDir: USER_DATA_DIR })
    const paths = await app.evalPanel('window.devApi.getPaths()')
    if (!paths) throw new Error('no storage paths: the storage layer failed to initialise')
    notesDir = paths.notes
    log(`  notes folder: ${notesDir}`)

    const first = await app.createNote()
    created.push(first.id)
    await sleep(1500)
    const second = await app.createNote()
    created.push(second.id)
    await sleep(1500)

    const ctx = { primaryId: first.id, secondaryId: second.id, notesDir }
    log(`  created ${first.id} and ${second.id}`)

    await sectionAttachment(app, report, ctx)
    await sectionLifecycle(app, report, ctx)
    await sectionMovement(app, report, ctx)
    await sectionResize(app, report, ctx)
    await sectionPersistence(app, report, ctx)
    await sectionPreloadSurface(app, report, ctx)
    await sectionDisplayOnStartup(app, report, ctx)
  } catch (err) {
    error(err)
  } finally {
    if (app) {
      await app.cleanup(created, log)
      await app.dispose()
    } else {
      log('')
      log('Cleanup skipped: the app or panel was already unavailable.')
      log(`Cleanup not attempted for ${created.length} harness-created note(s).`)
    }
  }

  const { pass, fail, lines } = summary()
  log('')
  log(`=== SUMMARY: ${pass} passed, ${fail} failed ===`)
  await mkdir(dirname(TRANSCRIPT), { recursive: true })
  process.exit(await writeTranscript(TRANSCRIPT, lines, fail))
}

main()
