#!/usr/bin/env node
/**
 * Phase 6C3 verification harness for Medieval Sticky Notes.
 *
 * Phase 6C3 connects the shared paper appearance to the existing note persistence and the
 * secure IPC boundary, and deliberately adds *no* user interface: there is no toolbar
 * control to click. The only honest way to exercise the new IPC boundary - `note:set-paper`
 * behind `noteApi.setPaper` - is therefore to drive the *real* built application
 * (`npx electron .`) and call it exactly as a note window would.
 *
 * This harness does that, and reads the note JSON back from disk afterwards, so it cannot
 * pass merely because the application says it saved something:
 *
 *  1. The bridge surface: `noteApi.setPaper` exists, takes only the appearance (never an id),
 *     and no raw Node/Electron API reaches the renderer.
 *  2. A real note window sets its paper appearance through the IPC boundary; the returned
 *     value is the *normalised* appearance, and the three paper fields reach the file.
 *  3. An unknown material, edge or detail is normalised rather than written through.
 *  4. A window that is not a note cannot use the channel at all (the note is resolved from
 *     the sender, so a renderer can never name - or forge - a note id).
 *  5. The note renders the appearance it stores: a brand-new note opens on the default paper
 *     (aged parchment, straight edge), and after an appearance update the note is reopened and
 *     the paper classes in the DOM match the stored material, edge and details - while every
 *     existing style field (ink, illuminated initial) survives the update.
 *  6. `note:get-state` still reports the appearance, and the schema version is unchanged.
 *
 * Usage:
 *   node scripts/verify-phase6c3.mjs
 *
 * Notes:
 *  - The harness only ever deletes notes it created itself.
 *  - A full transcript is written to scripts/phase6c3-results.txt.
 */

import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import os from 'node:os'

const require = createRequire(import.meta.url)
const electronPath = require('electron')

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = 9338
const DEBUG_URL = `http://127.0.0.1:${PORT}`
const TRANSCRIPT = join(ROOT, 'scripts', 'phase6c3-results.txt')
const NOTE_SUFFIX = '.note.json'
const USER_DATA_DIR = join(ROOT, '.electron-userdata-phase6c3')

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
  if (detail !== undefined) log(`         ${detail}`)
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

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
      ws.addEventListener('error', () => reject(new Error('could not open the debug websocket')), {
        once: true
      })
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
        result.exceptionDetails.exception?.description ??
        result.exceptionDetails.text ??
        'evaluation failed'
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
    // Note-window CDP connections, cached by stable CDP target id. Reusing a connection for a
    // target that is still present avoids opening (and leaking) a fresh WebSocket on every scan
    // - `reopenNote()` polls `noteWindows()` repeatedly, so it matters.
    this.connections = new Map()
    this.stopped = false
  }

  static async launch(label) {
    await mkdir(USER_DATA_DIR, { recursive: true })
    const child = spawn(
      electronPath,
      [
        '.',
        `--user-data-dir=${USER_DATA_DIR}`,
        `--remote-debugging-port=${PORT}`,
        `--remote-allow-origins=*`
      ],
      { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] }
    )
    const app = new App(child)
    child.stdout.on('data', (b) => process.stdout.write(`    [${label}] ${b}`))
    child.stderr.on('data', (b) => {
      const text = String(b)
      if (/Unable to map Index file|Gpu Cache creation failed|Failed to create/.test(text)) return
      process.stdout.write(`    [${label}:err] ${text}`)
    })
    // If the panel never comes up, the caller's `app = await App.launch(...)` never completes,
    // so its `finally` has no App instance to stop. Tear the child down here, then rethrow the
    // original error so the harness still reports the failure. `stop()` is idempotent, so a
    // later cleanup cannot double-stop it.
    try {
      await app.waitForPanel()
    } catch (error) {
      await app.stop()
      throw error
    }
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

  evalPanel(expression) {
    return this.panel.evaluate(expression)
  }

  /**
   * Connect to every open note window and resolve which note each one shows.
   *
   * Connections are cached by CDP *target id*: a scan reuses the connection it already has
   * for a target that is still present, and closes and forgets the connection for a target
   * that has disappeared. Without the cache, a polling scan such as `reopenNote()`'s would
   * open a fresh WebSocket on every iteration and never release it.
   */
  async noteWindows() {
    const targets = await listTargets()
    const pages = targets.filter(
      (t) =>
        t.type === 'page' &&
        t.url.includes('index.html') &&
        !t.url.includes('panel=1') &&
        !t.url.includes('dashboard=1')
    )
    const liveTargetIds = new Set(pages.map((t) => t.id))
    const found = []
    for (const target of pages) {
      let cdp = this.connections.get(target.id)
      if (!cdp) {
        cdp = await Cdp.connect(target.webSocketDebuggerUrl)
        this.connections.set(target.id, cdp)
      }
      const id = await cdp.evaluate(
        `(async () => { const s = await window.noteApi.getState(); return s ? s.note.id : null })()`
      )
      if (id) found.push({ id, cdp })
    }
    // Drop any cached connection whose target is no longer a live note page.
    for (const [targetId, cdp] of this.connections) {
      if (!liveTargetIds.has(targetId)) {
        cdp.close()
        this.connections.delete(targetId)
      }
    }
    return found
  }

  /**
   * Close and reopen a note, then return the window it reappears in.
   *
   * A note applies its stored `NoteStyle` - and therefore its paper appearance - when it is
   * opened. `setPaper` deliberately persists without pushing state back to a renderer, so
   * reopening is the honest way to see the appearance a note actually renders.
   */
  async reopenNote(noteId, timeoutMs = 12000) {
    await this.evalPanel(`window.devApi.closeNote(${JSON.stringify(noteId)})`)
    await sleep(600)
    await this.evalPanel(`window.devApi.openNote(${JSON.stringify(noteId)})`)
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const found = (await this.noteWindows()).find((w) => w.id === noteId)
      if (found) {
        const ready = await found.cdp.evaluate(
          `!!document.querySelector('.note-editor__content')`
        )
        if (ready) return found
      }
      await sleep(300)
    }
    throw new Error(`no ready window reappeared for ${noteId}`)
  }

  async stop() {
    // Idempotent: a failed launch calls `stop()` before rethrowing, and a later cleanup must
    // be able to call it again without double-killing the child or its task tree.
    if (this.stopped) return
    this.stopped = true
    for (const cdp of this.connections.values()) cdp.close()
    this.connections.clear()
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

/** Every class token in the note's DOM, so "it looks the same" can be observed, not assumed. */
const CLASS_TOKENS = `JSON.stringify([...new Set(Array.from(document.querySelectorAll('*')).flatMap((e) => [...e.classList]))].sort())`

async function main() {
  log('Medieval Sticky Notes - Phase 6C3 verification harness (paper appearance persistence and IPC)')
  log(`date:        ${new Date().toISOString()}`)
  log(`platform:    ${os.type()} ${os.release()}`)
  log(`node:        ${process.version}`)
  log(`electron:    ${electronPath}`)
  log('')

  const created = []
  let app = null
  let notesDir = null

  try {
    /* --------------------------------------------------------------- bridge surface */
    log('=== Test 1: the bridge exposes a narrow paper operation and nothing raw ===')
    app = await App.launch('run1')
    const setPaperType = await app.evalPanel('typeof window.noteApi.setPaper')
    check('noteApi.setPaper is exposed', setPaperType === 'function', `typeof = ${setPaperType}`)
    // `contextBridge` wraps every bridged function, so a function's declared arity does not
    // survive into the isolated world (every bridged member reports `.length === 0`). What
    // *is* observable is that the surface offers no id-taking paper operation at all: the
    // note is always resolved from the sender, so the renderer cannot name another note.
    const paperMembers = await app.evalPanel(
      `JSON.stringify(Object.keys(window.noteApi).filter((k) => /paper/i.test(k)))`
    )
    check(
      'the paper surface is a single operation that never names a note',
      paperMembers === '["setPaper"]',
      `paper members = ${paperMembers}`
    )
    const raw = await app.evalPanel(
      'JSON.stringify({ require: typeof window.require, ipcRenderer: typeof window.ipcRenderer, process: typeof window.process })'
    )
    check(
      'no raw Node/Electron API reaches the renderer',
      /"require":"undefined"/.test(raw) && /"ipcRenderer":"undefined"/.test(raw),
      raw
    )

    const paths = await app.evalPanel('window.devApi.getPaths()')
    if (!paths) throw new Error('no storage paths: the storage layer failed to initialise')
    notesDir = paths.notes
    log(`  notes folder: ${notesDir}`)

    /* ------------------------------------------------------- a real note updates */
    log('')
    log('=== Test 2: a note window updates its paper appearance through the IPC boundary ===')
    const meta = await app.evalPanel('window.libraryApi.create()')
    created.push(meta.id)
    await sleep(1500)
    const noteWindow = (await app.noteWindows()).find((w) => w.id === meta.id)
    check('the note has a window to drive', !!noteWindow, `id=${meta.id}`)
    if (!noteWindow) throw new Error('no note window appeared')

    const tokensBefore = await noteWindow.cdp.evaluate(CLASS_TOKENS)
    const textBefore = await noteWindow.cdp.evaluate('document.body.innerText')
    const styleBefore = await noteWindow.cdp.evaluate(
      `(async () => { const s = await window.noteApi.getState(); return JSON.stringify(s.note.style) })()`
    )
    // A note with no paper fields of its own must render the default appearance - the very
    // look every pre-6C note had - so the paper layer starts as aged parchment / straight.
    check(
      'a new note renders the default paper (aged parchment, straight edge)',
      tokensBefore.includes('paper-material--aged-parchment') &&
        tokensBefore.includes('paper-edge--straight'),
      tokensBefore
    )

    const result = await noteWindow.cdp.evaluate(
      `window.noteApi.setPaper({ material: 'vellum', edge: 'deckled', details: { curl: true } })`
    )
    check('the update reports success', result?.ok === true, JSON.stringify(result))
    check(
      'only the normalised appearance comes back - not the note or its file',
      JSON.stringify(Object.keys(result).sort()) === '["ok","paper"]' &&
        !JSON.stringify(result).includes('content') &&
        !JSON.stringify(result).includes('note.json'),
      JSON.stringify(Object.keys(result ?? {}).sort())
    )
    check(
      'the returned appearance is normalised (all five details are present)',
      JSON.stringify(result?.paper) ===
        JSON.stringify({
          material: 'vellum',
          edge: 'deckled',
          details: { texture: false, fibres: false, ageing: false, depth: false, curl: true }
        }),
      JSON.stringify(result?.paper)
    )

    await app.evalPanel('window.devApi.flush()')
    await sleep(500)
    const onDisk = await readNoteFile(notesDir, meta.id)
    check(
      'the material and edge reached the file',
      onDisk.style?.paperMaterial === 'vellum' && onDisk.style?.paperEdge === 'deckled',
      JSON.stringify({ material: onDisk.style?.paperMaterial, edge: onDisk.style?.paperEdge })
    )
    check(
      'the detail switches reached the file',
      JSON.stringify(onDisk.style?.paperDetails) ===
        JSON.stringify({ texture: false, fibres: false, ageing: false, depth: false, curl: true }),
      JSON.stringify(onDisk.style?.paperDetails)
    )
    check(
      'the illuminated initial the note was created with survived the update',
      !!onDisk.style?.illuminatedInitials &&
        JSON.stringify(onDisk.style.illuminatedInitials) ===
          JSON.stringify(JSON.parse(styleBefore).illuminatedInitials),
      `${JSON.stringify(onDisk.style?.illuminatedInitials)} (was ${JSON.stringify(JSON.parse(styleBefore).illuminatedInitials)})`
    )
    check('the schema version is unchanged', onDisk.schemaVersion === 1, String(onDisk.schemaVersion))

    /* --------------------------------------------------------------- normalisation */
    log('')
    log('=== Test 3: an unusable appearance is normalised, not written through ===')
    const bad = await noteWindow.cdp.evaluate(
      `window.noteApi.setPaper({ material: 'plutonium', edge: 'serrated', details: { texture: 'yes', curl: 1 } })`
    )
    await app.evalPanel('window.devApi.flush()')
    await sleep(500)
    const normalised = await readNoteFile(notesDir, meta.id)
    check(
      'an unknown material, edge and detail fall back to the approved defaults',
      bad?.ok === true &&
        bad.paper.material === 'aged-parchment' &&
        bad.paper.edge === 'straight' &&
        JSON.stringify(bad.paper.details) ===
          JSON.stringify({ texture: false, fibres: false, ageing: false, depth: false, curl: false }),
      JSON.stringify(bad?.paper)
    )
    check(
      'the fallback is what is on disk too',
      normalised.style?.paperMaterial === 'aged-parchment' &&
        normalised.style?.paperEdge === 'straight',
      JSON.stringify({
        material: normalised.style?.paperMaterial,
        edge: normalised.style?.paperEdge
      })
    )

    /* --------------------------------------------------- the note resolves its own id */
    log('')
    log('=== Test 4: a window that is not a note cannot use the paper channel ===')
    const fromPanel = await app.evalPanel(
      `window.noteApi.setPaper({ material: 'vellum', edge: 'torn', details: {} })`
    )
    check(
      'a non-note window is refused (the note is resolved from the sender)',
      fromPanel?.ok === false && typeof fromPanel?.error === 'string',
      JSON.stringify(fromPanel)
    )
    await app.evalPanel('window.devApi.flush()')
    await sleep(400)
    const untouched = await readNoteFile(notesDir, meta.id)
    check(
      'the refused request changed no note',
      untouched.style?.paperMaterial === 'aged-parchment',
      JSON.stringify(untouched.style?.paperMaterial)
    )

    /* ------------------------------------------------------------- read path + renders */
    log('')
    log('=== Test 5: the note reads its appearance back and renders it ===')
    await noteWindow.cdp.evaluate(
      `window.noteApi.setPaper({ material: 'weathered-parchment', edge: 'torn', details: { ageing: true, depth: true } })`
    )
    const state = await noteWindow.cdp.evaluate(
      `(async () => { const s = await window.noteApi.getState(); return JSON.stringify(s.note.style) })()`
    )
    const style = JSON.parse(state)
    check(
      'note:get-state still reports the paper appearance',
      style?.paperMaterial === 'weathered-parchment' &&
        style?.paperEdge === 'torn' &&
        style?.paperDetails?.ageing === true &&
        style?.paperDetails?.depth === true,
      state
    )

    const textAfter = await noteWindow.cdp.evaluate('document.body.innerText')
    // Phase 6C4 paints a note's stored appearance onto its paper layer when the note is
    // *opened*, and `setPaper` persists without pushing state to the already-open window. So
    // reopen the note to render the appearance just stored - the path a user takes when they
    // look at the note again - and read the classes back.
    const reopened = await app.reopenNote(meta.id)
    const renderedTokens = await reopened.cdp.evaluate(CLASS_TOKENS)
    const paperTokens = JSON.parse(renderedTokens).filter((token) =>
      /^paper-(material|edge|detail)--/.test(token)
    )
    check(
      'the reopened note renders exactly the stored appearance as paper classes',
      JSON.stringify(paperTokens) ===
        JSON.stringify([
          'paper-detail--ageing',
          'paper-detail--depth',
          'paper-edge--torn',
          'paper-material--weathered-parchment'
        ]),
      renderedTokens
    )
    check('the note text is unchanged', textAfter === textBefore)

    /* ---------------------------------------------------------- two notes, two papers */
    log('')
    log('=== Test 6: each note keeps its own paper appearance ===')
    const second = await app.evalPanel('window.libraryApi.create()')
    created.push(second.id)
    await sleep(1500)
    const secondWindow = (await app.noteWindows()).find((w) => w.id === second.id)
    check('the second note has a window', !!secondWindow, `id=${second.id}`)
    if (secondWindow) {
      await secondWindow.cdp.evaluate(
        `window.noteApi.setPaper({ material: 'handmade-paper', edge: 'curled', details: { curl: true } })`
      )
      await app.evalPanel('window.devApi.flush()')
      await sleep(500)
      const first = await readNoteFile(notesDir, meta.id)
      const other = await readNoteFile(notesDir, second.id)
      check(
        'the first note was not disturbed by the second',
        first.style?.paperMaterial === 'weathered-parchment' &&
          first.style?.paperEdge === 'torn',
        JSON.stringify({ material: first.style?.paperMaterial, edge: first.style?.paperEdge })
      )
      check(
        'the second note has its own appearance',
        other.style?.paperMaterial === 'handmade-paper' && other.style?.paperEdge === 'curled',
        JSON.stringify({ material: other.style?.paperMaterial, edge: other.style?.paperEdge })
      )
    }
  } catch (error) {
    fail++
    log('')
    log(`=== HARNESS ERROR: ${error instanceof Error ? error.stack : String(error)} ===`)
  } finally {
    /* ------------------------------------------------------------------ cleanup */
    // Runs whether the checklist succeeded or threw, so a failed assertion can never leave
    // notes behind. Each id is attempted on its own, so one deletion cannot stop the rest,
    // and the app or its panel may already be gone by now, so nothing here may throw.
    //
    // Deletion errors are tolerated, so this is deliberately *not* a passing assertion: it
    // reports what was **attempted**, and only counts a note as removed when the main process
    // actually confirmed it. It never claims every note was removed just because the loop ran.
    log('')
    log('=== Cleanup: remove the notes this harness created ===')
    if (app?.panel) {
      let confirmed = 0
      for (const id of created) {
        try {
          const result = await app.evalPanel(
            `window.devApi.deleteNote(${JSON.stringify(id)}, true)`
          )
          if (result?.deleted === true) confirmed++
        } catch {
          /* the note may already be gone, or the panel is closing */
        }
      }
      await sleep(600)
      log(`Cleanup attempted for ${created.length} harness-created note(s).`)
      log(`Confirmed deleted: ${confirmed} of ${created.length}.`)
    } else {
      log('Cleanup skipped: the app or panel was already unavailable.')
      log(`Cleanup not attempted for ${created.length} harness-created note(s).`)
    }
    if (app) await app.stop()
    await rm(USER_DATA_DIR, { recursive: true, force: true }).catch(() => {})
  }

  log('')
  log(`=== SUMMARY: ${pass} passed, ${fail} failed ===`)
  await writeFile(TRANSCRIPT, `${output.join('\n')}\n`, 'utf8')
  process.exit(fail === 0 ? 0 : 1)
}

main()
