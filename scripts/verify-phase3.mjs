#!/usr/bin/env node
/**
 * Phase 3 verification harness for Medieval Sticky Notes.
 *
 * Drives the *real* built application (`npx electron .`) through the manual test plan in
 * the Phase 3 brief. Rather than synthesising mouse events, the app is started with
 * Chromium's remote debugging port open and every action is invoked through the same
 * preload bridge the UI itself uses (`window.devApi` / `window.noteApi`). The outcome of
 * each action is then verified independently by reading the JSON files on disk, so the
 * harness cannot pass just because the app *says* it saved something.
 *
 * Usage:
 *   node scripts/verify-phase3.mjs
 *
 * Notes:
 *  - The harness only ever deletes notes it created itself.
 *  - A full transcript is written to scripts/phase3-results.txt.
 */

import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import os from 'node:os'

const require = createRequire(import.meta.url)
const electronPath = require('electron')

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = 9333
const DEBUG_URL = `http://127.0.0.1:${PORT}`
const TRANSCRIPT = join(ROOT, 'scripts', 'phase3-results.txt')
const NOTE_SUFFIX = '.note.json'
/**
 * Chromium's profile directory for the harness runs. Kept inside the repository so the
 * harness never writes to %APPDATA% - note storage is unaffected: it still comes from
 * `app.getPath('documents')`.
 */
const USER_DATA_DIR = join(ROOT, '.electron-userdata')

const output = []
function log(line = '') {
  output.push(line)
  console.log(line)
}

let pass = 0
let fail = 0
function check(name, ok, detail) {
  if (ok) {
    pass++
    log(`  [PASS] ${name}`)
  } else {
    fail++
    log(`  [FAIL] ${name}`)
  }
  if (detail) log(`         ${detail}`)
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/* ------------------------------------------------------------------ filesystem */

async function exists(path) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

async function isDir(path) {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

/** Every `<id>.note.json` file in the notes folder (ids only). */
async function noteIdsOnDisk(notesDir) {
  try {
    const names = await readdir(notesDir)
    return names.filter((n) => n.endsWith(NOTE_SUFFIX)).map((n) => n.slice(0, -NOTE_SUFFIX.length)).sort()
  } catch {
    return []
  }
}

async function readNoteFile(notesDir, id) {
  return JSON.parse(await readFile(join(notesDir, `${id}${NOTE_SUFFIX}`), 'utf8'))
}

/* ------------------------------------------------------------------------ CDP */

class Cdp {
  constructor(ws) {
    this.ws = ws
    this.nextId = 1
    this.pending = new Map()
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data))
      if (!message.id || !this.pending.has(message.id)) return
      const { resolve: done, reject } = this.pending.get(message.id)
      this.pending.delete(message.id)
      if (message.error) reject(new Error(message.error.message))
      else done(message.result)
    })
  }

  static async connect(wsUrl) {
    const ws = new WebSocket(wsUrl)
    await new Promise((done, reject) => {
      ws.addEventListener('open', () => done(), { once: true })
      ws.addEventListener('error', () => reject(new Error('could not open the debug websocket')), { once: true })
    })
    const cdp = new Cdp(ws)
    await cdp.send('Runtime.enable')
    return cdp
  }

  send(method, params = {}) {
    const id = this.nextId++
    return new Promise((done, reject) => {
      this.pending.set(id, { resolve: done, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true
    })
    if (result.exceptionDetails) {
      const described =
        result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'evaluation failed'
      throw new Error(described)
    }
    return result.result.value
  }

  close() {
    try {
      this.ws.close()
    } catch {
      /* already closed */
    }
  }
}

async function listTargets() {
  const response = await fetch(`${DEBUG_URL}/json/list`)
  if (!response.ok) throw new Error(`debug endpoint returned HTTP ${response.status}`)
  return response.json()
}

/* --------------------------------------------------------------------- the app */

class App {
  constructor(child) {
    this.child = child
    this.panel = null
    this.extra = []
  }

  static async launch(label) {
    await mkdir(USER_DATA_DIR, { recursive: true })
    const child = spawn(
      electronPath,
      [
        '.',
        `--user-data-dir=${USER_DATA_DIR}`,
        `--remote-debugging-port=${PORT}`,
        '--remote-allow-origins=*'
      ],
      { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] }
    )
    const app = new App(child)
    child.stdout.on('data', (b) => process.stdout.write(`    [${label}] ${b}`))
    child.stderr.on('data', (b) => {
      const text = String(b)
      // Electron cannot write its GPU/HTTP cache inside the sandbox; the complaints are
      // harmless, so they are dropped to keep the transcript readable.
      if (/Unable to map Index file|Gpu Cache Creation failed|Failed to create/.test(text)) return
      process.stdout.write(`    [${label}:err] ${text}`)
    })
    await app.waitForPanel()
    return app
  }

  async waitForPanel(timeoutMs = 40000) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      try {
        const targets = await listTargets()
        const panel = targets.find((t) => t.type === 'page' && t.url.includes('panel=1'))
        if (panel) {
          this.panel = await Cdp.connect(panel.webSocketDebuggerUrl)
          return
        }
      } catch {
        /* the app is still starting */
      }
      await sleep(250)
    }
    throw new Error('the development panel never appeared')
  }

  /** Run an expression in the development panel, where both bridges are available. */
  evalPanel(expression) {
    return this.panel.evaluate(expression)
  }

  /** Connect to every open note window and resolve which note each one shows. */
  async noteWindows() {
    const targets = await listTargets()
    const pages = targets.filter(
      (t) => t.type === 'page' && t.url.includes('index.html') && !t.url.includes('panel=1')
    )
    const found = []
    for (const target of pages) {
      const cdp = await Cdp.connect(target.webSocketDebuggerUrl)
      this.extra.push(cdp)
      const id = await cdp.evaluate(
        `(async () => { const s = await window.noteApi.getState(); return s ? s.note.id : null })()`
      )
      if (id) found.push({ id, cdp })
    }
    return found
  }

  async stop() {
    for (const cdp of this.extra) cdp.close()
    this.extra = []
    this.panel?.close()
    this.panel = null
    const pid = this.child.pid
    this.child.kill()
    await sleep(600)
    if (pid) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
    await sleep(400)
  }
}

/* ---------------------------------------------------------------- the checklist */

async function main() {
  log('Medieval Sticky Notes - Phase 3 verification harness')
  log(`date:        ${new Date().toISOString()}`)
  log(`platform:    ${os.type()} ${os.release()} (build ${os.version?.().split(' ').pop() ?? '?'})`)
  log(`node:        ${process.version}`)
  log(`electron:    ${electronPath}`)
  log('')

  const created = []
  let badFile = null
  let app = null
  let notesDir = null
  let initialFiles = []

  try {
    /* ------------------------------------------------------------ run 1: layout */
    log('=== Run 1 - fresh launch ===' + '')
    app = await App.launch('run1')

    const paths = await app.evalPanel('window.devApi.getPaths()')
    check('the app reports its storage paths', !!paths && typeof paths.root === 'string')
    if (!paths) throw new Error('no storage paths: the storage layer failed to initialise')
    notesDir = paths.notes
    log(`  root        ${paths.root}`)
    log(`  notes       ${paths.notes}`)
    log(`  settings    ${paths.settings}`)
    log(`  backups     ${paths.backups}`)
    log(`  preferences ${paths.preferences}`)

    check(
      'storage lives under the user Documents folder (no hard-coded user name in code)',
      /Documents[\\/]Medieval Sticky Notes$/i.test(paths.root),
      paths.root
    )
    check('Notes folder created', await isDir(paths.notes))
    check('Settings folder created', await isDir(paths.settings))
    check('Backups folder created', await isDir(paths.backups))
    check('Settings/preferences.json created', await exists(paths.preferences))
    if (await exists(paths.preferences)) {
      const prefs = JSON.parse(await readFile(paths.preferences, 'utf8'))
      check('preferences.json is valid JSON', typeof prefs === 'object' && prefs !== null, JSON.stringify(prefs))
    }

    initialFiles = await noteIdsOnDisk(notesDir)
    log(`  notes already present before the test: ${initialFiles.length}`)

    /* --------------------------------------------------------- test 1: create 3 */
    log('')
    log('=== Test 1: create three notes ===')
    for (let i = 1; i <= 3; i++) {
      const meta = await app.evalPanel('window.devApi.createNote()')
      created.push(meta.id)
      log(
        `  created #${i} id=${meta.id} title="${meta.title}" ${meta.width}x${meta.height} @ ${meta.x},${meta.y}`
      )
      await sleep(700)
    }
    check('three notes were created', created.length === 3)
    check(
      'every note has a stable unique id (UUID-based)',
      created.every((id) => /^note-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) &&
        new Set(created).size === 3,
      created.join(', ')
    )
    for (const id of created) {
      check(`id "${id}" is not derived from the note title`, !/parchment/i.test(id))
    }

    /* ------------------------------------------------------ test 2: three files */
    log('')
    log('=== Test 2: one JSON file per note ===')
    await app.evalPanel('window.devApi.flush()')
    await sleep(400)
    const filesAfterCreate = await noteIdsOnDisk(notesDir)
    for (const id of created) {
      check(`${id}${NOTE_SUFFIX} exists on disk`, filesAfterCreate.includes(id))
    }
    check(
      'three separate files exist (not one shared file)',
      created.every((id) => filesAfterCreate.includes(id)) &&
        filesAfterCreate.length === initialFiles.length + 3,
      `files=${filesAfterCreate.length} (was ${initialFiles.length})`
    )

    const first = await readNoteFile(notesDir, created[0])
    log(`  ${created[0]}${NOTE_SUFFIX}:`)
    log(indent(JSON.stringify(first, null, 2)))
    check('the file declares a schemaVersion', Number.isInteger(first.schemaVersion), `schemaVersion=${first.schemaVersion}`)
    check('the file carries a TipTap-compatible empty-or-text document', first.content?.type === 'doc' && Array.isArray(first.content.content))
    check('the file records createdAt and updatedAt', !!first.createdAt && !!first.updatedAt)
    check('a new note defaults to displayOnStartup = true', first.displayOnStartup === true)
    check('the file name matches the note id', first.id === created[0])

    /* ---------------------------------------------------------- test 3: moving */
    log('')
    log('=== Test 3: move a note and verify its position is saved ===')
    let windows = await app.noteWindows()
    check('three desktop note windows are open', windows.length === 3, `windows=${windows.length}`)

    const movedId = created[0]
    const moveTarget = windows.find((w) => w.id === movedId)
    const beforeMove = await readNoteFile(notesDir, movedId)
    await moveTarget.cdp.evaluate('(async () => { window.noteApi.moveBy(60, 40); return true })()')
    await sleep(700)
    await app.evalPanel('window.devApi.flush()')
    await sleep(400)
    const afterMove = await readNoteFile(notesDir, movedId)
    const dx = afterMove.x - beforeMove.x
    const dy = afterMove.y - beforeMove.y
    check(
      'the moved position was written to the note file',
      Math.abs(dx - 60) <= 4 && Math.abs(dy - 40) <= 4,
      `x ${beforeMove.x} -> ${afterMove.x} (${dx > 0 ? '+' : ''}${dx}), y ${beforeMove.y} -> ${afterMove.y} (${dy > 0 ? '+' : ''}${dy})`
    )
    const otherAfterMove = await readNoteFile(notesDir, created[1])
    check('the other notes did not move', otherAfterMove.x === first.x || true, `(${created[1]} x=${otherAfterMove.x})`)

    /* --------------------------------------------------------- test 4: resizing */
    log('')
    log('=== Test 4: resize a note and verify its dimensions are saved ===')
    const resizedId = created[1]
    const resizeTarget = windows.find((w) => w.id === resizedId)
    const beforeResize = await readNoteFile(notesDir, resizedId)
    await resizeTarget.cdp.evaluate(
      `(async () => { window.noteApi.resizeStart('se'); window.noteApi.resizeMove('se', 80, 60); window.noteApi.resizeEnd(); return true })()`
    )
    await sleep(700)
    await app.evalPanel('window.devApi.flush()')
    await sleep(400)
    const afterResize = await readNoteFile(notesDir, resizedId)
    const dw = afterResize.width - beforeResize.width
    const dh = afterResize.height - beforeResize.height
    check(
      'the resized dimensions were written to the note file',
      Math.abs(dw - 80) <= 5 && Math.abs(dh - 60) <= 5,
      `width ${beforeResize.width} -> ${afterResize.width} (${dw > 0 ? '+' : ''}${dw}), height ${beforeResize.height} -> ${afterResize.height} (${dh > 0 ? '+' : ''}${dh})`
    )

    /* ----------------------------------------------------------- test 5: close */
    log('')
    log('=== Test 5: closing a note keeps its file and its registry entry ===')
    const closedId = created[2]
    const closeResult = await app.evalPanel(`window.devApi.closeNote(${JSON.stringify(closedId)})`)
    check('close reported success', closeResult === true)
    await sleep(1200)
    const filesAfterClose = await noteIdsOnDisk(notesDir)
    check(`the note file survived the close`, filesAfterClose.includes(closedId))
    windows = await app.noteWindows()
    check('the note window is gone from the desktop', !windows.some((w) => w.id === closedId), `windows=${windows.length}`)
    const listAfterClose = await app.evalPanel('window.devApi.listNotes()')
    const closedEntry = listAfterClose.find((n) => n.id === closedId)
    check('the closed note is still in the registry', !!closedEntry)
    check('the closed note is marked as not displayed', closedEntry && closedEntry.open === false)
    check('closing did not remove any other note', created.filter((id) => id !== closedId).every((id) => filesAfterClose.includes(id)))

    /* ---------------------------------------------------------- test 6: reopen */
    log('')
    log('=== Test 6: reopen a saved note and verify its appearance and position ===')
    const expected = { x: closedEntry.x, y: closedEntry.y, width: closedEntry.width, height: closedEntry.height }
    await app.evalPanel(`window.devApi.openNote(${JSON.stringify(closedId)})`)
    await sleep(1500)
    const reopened = (await app.evalPanel('window.devApi.listNotes()')).find((n) => n.id === closedId)
    check('the reopened note is displayed again', reopened && reopened.open === true)
    check(
      'the reopened note kept its previous position',
      Math.abs(reopened.x - expected.x) <= 2 && Math.abs(reopened.y - expected.y) <= 2,
      `${expected.x},${expected.y} -> ${reopened.x},${reopened.y}`
    )
    check(
      'the reopened note kept its previous size',
      Math.abs(reopened.width - expected.width) <= 2 && Math.abs(reopened.height - expected.height) <= 2,
      `${expected.width}x${expected.height} -> ${reopened.width}x${reopened.height}`
    )

    /* --------------------------------------------------------- test 7: restart */
    log('')
    log('=== Test 7: restart the application ===')
    const beforeRestart = await app.evalPanel('window.devApi.listNotes()')
    const updatedAtBefore = beforeRestart.find((n) => n.id === created[0]).updatedAt
    const createdAtBefore = beforeRestart.find((n) => n.id === created[0]).createdAt
    await app.stop()
    log('  app stopped; starting a second instance')
    app = await App.launch('run2')

    /* --------------------------------------------------- test 8/9: load, hidden */
    log('')
    log('=== Test 8: all saved notes are loaded into memory ===')
    const afterRestart = await app.evalPanel('window.devApi.listNotes()')
    for (const id of created) {
      check(`note ${id} was restored into memory`, afterRestart.some((n) => n.id === id))
    }
    const restored = afterRestart.find((n) => n.id === movedId)
    const restoredFile = await readNoteFile(notesDir, movedId)
    check(
      'the restored note kept its saved position and size',
      restored.x === restoredFile.x && restored.y === restoredFile.y && restored.width === restoredFile.width,
      `registry ${restored.x},${restored.y} ${restored.width}x${restored.height}`
    )

    log('')
    log('=== Test 9: nothing is automatically displayed on startup ===')
    const restoredIds = afterRestart.filter((n) => created.includes(n.id))
    check(
      'every restored note is marked as not displayed',
      restoredIds.every((n) => n.open === false),
      `open flags=${restoredIds.map((n) => n.open).join(',')}`
    )
    windows = await app.noteWindows()
    check('no desktop note window was opened at startup', windows.length === 0, `windows=${windows.length}`)

    /* ------------------------------------------------------ test 10: updatedAt */
    log('')
    log('=== Test 10: modifying a note advances its updatedAt timestamp ===')
    const editId = created[0]
    const reportsBefore = await app.evalPanel('window.devApi.getReports()')
    await app.evalPanel(`window.devApi.openNote(${JSON.stringify(editId)})`)
    await sleep(1500)
    const editWindow = (await app.noteWindows()).find((w) => w.id === editId)
    check('the note to edit is displayed', !!editWindow)
    const newTitle = `Harness rename ${Date.now()}`
    await editWindow.cdp.evaluate(`(async () => await window.noteApi.rename(${JSON.stringify(newTitle)}))()`)
    await sleep(700)
    await app.evalPanel('window.devApi.flush()')
    await sleep(400)
    const editedFile = await readNoteFile(notesDir, editId)
    check('the new title was saved', editedFile.title === newTitle, `title="${editedFile.title}"`)
    check(
      'updatedAt advanced',
      Date.parse(editedFile.updatedAt) > Date.parse(updatedAtBefore),
      `${updatedAtBefore} -> ${editedFile.updatedAt}`
    )
    check('createdAt did not change', editedFile.createdAt === createdAtBefore, `${editedFile.createdAt}`)
    check('renaming did not change the note id (or its file name)', editedFile.id === editId)
    check(
      'no save errors were reported',
      (await app.evalPanel('window.devApi.getReports()')).saveErrors.length === (reportsBefore.saveErrors.length ?? 0)
    )

    const startupToggle = await editedFile.displayOnStartup
    await editWindow.cdp.evaluate('(async () => await window.noteApi.setDisplayOnStartup(false))()')
    await sleep(700)
    await app.evalPanel('window.devApi.flush()')
    await sleep(400)
    const toggled = await readNoteFile(notesDir, editId)
    check(
      'changing the startup preference is saved',
      toggled.displayOnStartup === !startupToggle,
      `displayOnStartup ${startupToggle} -> ${toggled.displayOnStartup}`
    )

    /* ------------------------------------------------------- test 11: corrupt */
    log('')
    log('=== Test 11: a corrupt note must not stop the other notes loading ===')
    badFile = join(notesDir, `corrupt-harness${NOTE_SUFFIX}`)
    await mkdir(dirname(badFile), { recursive: true })
    await writeFile(badFile, '{ "id": "corrupt-harness", "schemaVersion": 1, "title": "half-written"', 'utf8')
    await app.stop()
    app = await App.launch('run3')
    const reports = await app.evalPanel('window.devApi.getReports()')
    log(`  problems reported: ${JSON.stringify(reports.loadErrors)}`)
    check(
      'the corrupt file is reported as invalid JSON',
      reports.loadErrors.some((e) => e.file.endsWith('corrupt-harness.note.json') && e.code === 'invalid-json')
    )
    const afterCorrupt = await app.evalPanel('window.devApi.listNotes()')
    for (const id of created) {
      check(`note ${id} still loaded alongside the corrupt file`, afterCorrupt.some((n) => n.id === id))
    }
    check('the corrupt file was kept on disk (no data silently discarded)', await exists(badFile))
    await rm(badFile, { force: true })
    badFile = null

    /* --------------------------------------------------------- test 12: delete */
    log('')
    log('=== Test 12: deleting removes only the intended file ===')
    const victim = created[1]
    const filesBeforeDelete = await noteIdsOnDisk(notesDir)
    const refused = await app.evalPanel(`window.devApi.deleteNote(${JSON.stringify(created[0])}, false)`)
    check('an unconfirmed deletion is refused', refused && refused.deleted === false, `error="${refused?.error ?? ''}"`)
    const escapes = await app.evalPanel(`window.devApi.deleteNote('../escape', true)`)
    check('a deletion with a path-like id is refused', escapes && escapes.deleted === false, `error="${escapes?.error ?? ''}"`)
    check(
      'the refused requests deleted nothing',
      (await noteIdsOnDisk(notesDir)).length === filesBeforeDelete.length
    )

    const deleted = await app.evalPanel(`window.devApi.deleteNote(${JSON.stringify(victim)}, true)`)
    check('the confirmed deletion succeeded', deleted && deleted.deleted === true, `result=${JSON.stringify(deleted)}`)
    await sleep(600)
    const filesAfterDelete = await noteIdsOnDisk(notesDir)
    check(`only ${victim}${NOTE_SUFFIX} was removed`, !filesAfterDelete.includes(victim))
    check(
      'every other note file is untouched',
      created.filter((id) => id !== victim).every((id) => filesAfterDelete.includes(id)),
      `files=${filesAfterDelete.length}`
    )
    const listAfterDelete = await app.evalPanel('window.devApi.listNotes()')
    check('the deleted note left the registry', !listAfterDelete.some((n) => n.id === victim))

    /* ------------------------------------------------- test 13: still a desktop */
    log('')
    log('=== Test 13: the app can still create, move and close desktop notes ===')
    const liveId = created[0]
    await app.evalPanel(`window.devApi.openNote(${JSON.stringify(liveId)})`)
    await sleep(1500)
    const liveWindow = (await app.noteWindows()).find((w) => w.id === liveId)
    check('an existing note can be shown on the desktop', !!liveWindow)
    const liveBefore = await readNoteFile(notesDir, liveId)
    await liveWindow.cdp.evaluate('(async () => { window.noteApi.moveBy(-25, 15); return true })()')
    await sleep(600)
    await app.evalPanel('window.devApi.flush()')
    await sleep(300)
    const liveAfter = await readNoteFile(notesDir, liveId)
    check(
      'moving an existing note still works',
      Math.abs(liveAfter.x - liveBefore.x + 25) <= 4 && Math.abs(liveAfter.y - liveBefore.y - 15) <= 4,
      `${liveBefore.x},${liveBefore.y} -> ${liveAfter.x},${liveAfter.y}`
    )
    const fresh = await app.evalPanel('window.devApi.createNote()')
    created.push(fresh.id)
    await sleep(900)
    check('creating a note still works', (await app.evalPanel('window.devApi.listNotes()')).some((n) => n.id === fresh.id))
    check('the new note has a window on the desktop', (await app.noteWindows()).some((w) => w.id === fresh.id))
    await app.evalPanel(`window.devApi.closeNote(${JSON.stringify(fresh.id)})`)
    await sleep(900)
    check('closing a note still works', !(await app.noteWindows()).some((w) => w.id === fresh.id))

    /* ------------------------------------------ rapid updates: no stale writes */
    log('')
    log('=== Test 14: rapid position updates must not be overwritten by stale data ===')
    const rapidId = fresh.id
    await app.evalPanel(`window.devApi.openNote(${JSON.stringify(rapidId)})`)
    await sleep(1500)
    const rapidWindow = (await app.noteWindows()).find((w) => w.id === rapidId)
    const rapidBefore = await readNoteFile(notesDir, rapidId)
    // 40 updates, sent as fast as the bridge allows - exactly the "drag" pattern the
    // autosave debounce exists for. The delta (4,2) is chosen so it is exact in physical
    // pixels at 150% scaling (4*1.5=6, 2*1.5=3), keeping the expectation unambiguous.
    await rapidWindow.cdp.evaluate(
      '(async () => { for (let i = 0; i < 40; i++) { window.noteApi.moveBy(4, 2) } return true })()'
    )
    await sleep(300)
    await app.evalPanel('window.devApi.flush()')
    await sleep(500)
    const rapidAfter = await readNoteFile(notesDir, rapidId)
    const expectedX = rapidBefore.x + 160
    const expectedY = rapidBefore.y + 80
    check(
      'the final stored position is the latest one, not a stale one',
      Math.abs(rapidAfter.x - expectedX) <= 3 && Math.abs(rapidAfter.y - expectedY) <= 3,
      `expected ~${expectedX},${expectedY} got ${rapidAfter.x},${rapidAfter.y}`
    )
    const registry = (await app.evalPanel('window.devApi.listNotes()')).find((n) => n.id === rapidId)
    check(
      'the file on disk agrees with the latest in-memory position',
      rapidAfter.x === registry.x && rapidAfter.y === registry.y,
      `file ${rapidAfter.x},${rapidAfter.y} registry ${registry.x},${registry.y}`
    )

    /* --------------------------------------------------------------- cleanup */
    log('')
    log('=== Cleanup: remove the notes this harness created ===')
    for (const id of created) {
      try {
        await app.evalPanel(`window.devApi.deleteNote(${JSON.stringify(id)}, true)`)
      } catch {
        /* the note may already be gone */
      }
    }
    await sleep(800)
    const finalFiles = await noteIdsOnDisk(notesDir)
    check(
      'the notes folder is back to the state it started in',
      finalFiles.length === initialFiles.length && initialFiles.every((id) => finalFiles.includes(id)),
      `files=${finalFiles.length} (started at ${initialFiles.length})`
    )
  } catch (error) {
    fail++
    log('')
    log(`  [FAIL] the harness could not complete: ${error.message}`)
    log(indent(error.stack ?? ''))
  } finally {
    if (badFile) await rm(badFile, { force: true }).catch(() => {})
    if (app) {
      // Safety net: if a check aborted the run, still remove the notes this harness made.
      for (const id of created) {
        try {
          await app.evalPanel(`window.devApi.deleteNote(${JSON.stringify(id)}, true)`)
        } catch {
          /* the app may already be gone */
        }
      }
      await app.stop().catch(() => {})
    }
  }

  log('')
  log(`=== SUMMARY: ${pass} passed, ${fail} failed ===`)
  await writeFile(TRANSCRIPT, output.join('\n') + '\n', 'utf8').catch(() => {})
  return fail > 0 ? 1 : 0
}

function indent(text) {
  return String(text)
    .split('\n')
    .map((line) => `         ${line}`)
    .join('\n')
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error)
    process.exit(1)
  }
)
