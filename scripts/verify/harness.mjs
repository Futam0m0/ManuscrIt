/**
 * Shared scaffolding for the Medieval Sticky Notes Windows integration harnesses.
 *
 * Every integration harness in this folder drives the *real built application*
 * (`npx electron .`) over the Chrome DevTools Protocol: it launches the app with a
 * throwaway Chromium profile and a remote-debugging port, talks to the note windows and
 * the diagnostic development panel exactly as they would be driven in production, and
 * checks what the application actually computes - never a mock.
 *
 * This module owns the parts every harness needs, so a harness only contains its own
 * checklist:
 *
 *  - `createReport()` - the pass/fail counter and the transcript.
 *  - `Cdp` - a tiny DevTools-protocol client (Runtime.evaluate + raw Input events).
 *  - `App` - launching the built app, finding note windows, opening/closing/settling them.
 *  - `readNoteFile()` - reading a note's JSON back off disk, so a claim can be checked
 *    against the file the app actually wrote rather than against what it says it did.
 *
 * Nothing here reaches into the application's own modules except the pure shared helpers a
 * harness may import directly (`../../src/shared/...`, `../../src/renderer/src/...`).
 */
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

const require = createRequire(import.meta.url)

/** The Electron binary, resolved from the installed `electron` package. */
export const electronPath = require('electron')

/** Repository root (this file lives in `scripts/verify/`). */
export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

/** Every note file is `<id>.note.json`. */
export const NOTE_SUFFIX = '.note.json'

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Shorthand for `JSON.stringify`, used to splice values into evaluated expressions. */
export const q = (value) => JSON.stringify(value)

/**
 * Create the pass/fail counter and transcript for one harness run.
 *
 * `check` records a named assertion and prints it; `error` records a harness-level failure
 * (an exception thrown out of the checklist) so a crash is never reported as a pass; and
 * `summary` returns everything the caller needs to write the transcript and pick an exit code.
 */
export function createReport() {
  const lines = []
  let pass = 0
  let fail = 0

  const log = (line = '') => {
    lines.push(line)
    console.log(line)
  }

  const check = (name, ok, detail) => {
    if (ok) {
      pass++
      log(`  [PASS] ${name}`)
    } else {
      fail++
      log(`  [FAIL] ${name}`)
    }
    if (detail !== undefined) log(`         ${detail}`)
  }

  const error = (err) => {
    fail++
    log('')
    log(`=== HARNESS ERROR: ${err instanceof Error ? err.stack : String(err)} ===`)
  }

  return { log, check, error, summary: () => ({ pass, fail, lines }) }
}

/** Read a note's persisted JSON back from the notes folder. */
export async function readNoteFile(notesDir, id) {
  return JSON.parse(await readFile(join(notesDir, `${id}${NOTE_SUFFIX}`), 'utf8'))
}

/**
 * Write a note file straight into the notes folder, *before* the app is launched.
 *
 * The application loads every stored note once, at startup, so a file written while it is
 * already running is never read; a note seeded this way only becomes visible to the *next*
 * launch. The note's `style` is written verbatim, so the legacy `paperEdge` / `paperDetails`
 * fields an earlier phase may have stored - and any unknown field - are reproduced exactly.
 * This is how a harness proves backward compatibility against a note the app really reads
 * from disk, rather than against a value it merely echoed back.
 */
export async function seedNoteFile(notesDir, note) {
  await mkdir(notesDir, { recursive: true })
  await writeFile(
    join(notesDir, `${note.id}${NOTE_SUFFIX}`),
    `${JSON.stringify(note, null, 2)}\n`,
    'utf8'
  )
}

/** Write the transcript and return the process exit code (0 only when nothing failed). */
export async function writeTranscript(path, lines, failCount) {
  await writeFile(path, `${lines.join('\n')}\n`, 'utf8')
  return failCount === 0 ? 0 : 1
}

/* ------------------------------------------------------------------------ CDP */

/** A minimal Chrome DevTools Protocol client over one websocket. */
export class Cdp {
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

/* --------------------------------------------------------------------- the app */

/**
 * The running built application, launched against a throwaway Chromium profile.
 *
 * `launch()` passes `--remote-debugging-port`, which is also what makes the diagnostic
 * development panel open (see `devPanelRequested()` in the main process), so the panel is
 * always available as a trusted control surface for creating, opening and deleting notes.
 */
export class App {
  constructor(child, { debugUrl, userDataDir }) {
    this.child = child
    this.debugUrl = debugUrl
    this.userDataDir = userDataDir
    this.panel = null
    // Note-window CDP connections, cached by stable CDP target id. Reusing a connection for a
    // target that is still present avoids opening (and leaking) a fresh WebSocket on every scan.
    this.connections = new Map()
    this.stopped = false
  }

  static async launch({ label = 'app', port, userDataDir, args = [], env = {} }) {
    await mkdir(userDataDir, { recursive: true })
    // Every harness runs against a throwaway storage folder inside its own throwaway profile,
    // so the note library a harness seeds, opens and deletes is never the developer's real
    // `Documents/Medieval Sticky Notes` library (the Phase 9B2 storage-safety rule). A harness
    // may override `MSN_STORAGE_DIR` when the folder has to outlive a single launch - as the
    // restoration harness does, so its seeded notes survive the probe launch.
    //
    // The redirect is only honoured by a *declared* verification run, so this launcher also sets
    // `MSN_VERIFY_MODE=1`. Without that marker the application ignores `MSN_STORAGE_DIR` and uses
    // the real Documents folder - which is exactly why an ordinary launch cannot be redirected.
    const storageDir = env.MSN_STORAGE_DIR ?? join(userDataDir, 'storage')
    const child = spawn(
      electronPath,
      [
        '.',
        `--user-data-dir=${userDataDir}`,
        `--remote-debugging-port=${port}`,
        `--remote-allow-origins=*`,
        ...args
      ],
      {
        cwd: ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, ...env, MSN_VERIFY_MODE: '1', MSN_STORAGE_DIR: storageDir }
      }
    )
    const app = new App(child, { debugUrl: `http://127.0.0.1:${port}`, userDataDir })
    child.stdout.on('data', (b) => process.stdout.write(`    [${label}] ${b}`))
    child.stderr.on('data', (b) => {
      const text = String(b)
      if (/Unable to map Index file|Gpu Cache creation failed|Failed to create/.test(text)) return
      process.stdout.write(`    [${label}:err] ${text}`)
    })
    // If the panel never comes up, the caller's `finally` has no App to stop, so tear the
    // child down here and rethrow. `stop()` is idempotent, so a later cleanup cannot double-stop.
    try {
      await app.waitForPanel()
    } catch (err) {
      await app.stop()
      throw err
    }
    return app
  }

  async listTargets() {
    const response = await fetch(`${this.debugUrl}/json/list`)
    if (!response.ok) throw new Error(`debug endpoint returned HTTP ${response.status}`)
    return response.json()
  }

  async waitForPanel(timeoutMs = 40000) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      try {
        const targets = await this.listTargets()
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

  /** Create a note through the library API and return its metadata. */
  createNote() {
    return this.evalPanel('window.libraryApi.create()')
  }

  /**
   * Connect to every open note window and resolve which note each one shows.
   *
   * Connections are cached by CDP *target id*: a target that is still present keeps its
   * existing connection (no new WebSocket per scan), and a target that has disappeared has
   * its connection closed and dropped. The cache is the only place note-window connections
   * live, so nothing stale is left behind.
   */
  async noteWindows() {
    const targets = await this.listTargets()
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
    for (const [targetId, cdp] of this.connections) {
      if (!liveTargetIds.has(targetId)) {
        cdp.close()
        this.connections.delete(targetId)
      }
    }
    return found
  }

  /** Open a note window (if needed) and wait for its editor to mount. */
  async openNoteWindow(noteId, timeoutMs = 12000) {
    await this.evalPanel(`window.devApi.openNote(${q(noteId)})`)
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const found = (await this.noteWindows()).find((w) => w.id === noteId)
      if (found) {
        const ready = await found.cdp.evaluate(`!!document.querySelector('.note-editor__content')`)
        if (ready) return found
      }
      await sleep(300)
    }
    throw new Error(`no ready window appeared for ${noteId}`)
  }

  async closeNoteWindow(noteId) {
    await this.evalPanel(`window.devApi.closeNote(${q(noteId)})`)
    await sleep(500)
  }

  /** Close and reopen a note, returning the window it reappears in. */
  async reopenNote(noteId) {
    await this.closeNoteWindow(noteId)
    return this.openNoteWindow(noteId)
  }

  /** Flush pending saves, then wait for the write queue to settle. */
  async settle() {
    await this.evalPanel('window.devApi.flush()')
    await sleep(500)
  }

  /**
   * Set a note's paper **material** through the real IPC boundary and reopen the note, so the
   * paper layer is painted from the material that was actually persisted.
   *
   * Since Phase 7D3 the material is the only paper axis a note persists: `noteApi.setPaper()`
   * takes a single material id and `setNotePaper()` writes only `style.paperMaterial`. Since
   * Phase 7D5 the Quill writing-settings palette offers only the material, so there is no edge
   * or detail control left in the interface to drive.
   */
  async applyAppearance(noteId, material) {
    const open = await this.openNoteWindow(noteId)
    const result = await open.cdp.evaluate(`window.noteApi.setPaper(${JSON.stringify(material)})`)
    if (!result?.ok) throw new Error(`setPaper failed: ${JSON.stringify(result)}`)
    await this.settle()
    await this.closeNoteWindow(noteId)
    return this.openNoteWindow(noteId)
  }

  /** Delete every harness-created note, reporting what was confirmed, then stop the app. */
  async cleanup(created, log) {
    log('')
    log('=== Cleanup: remove the notes this harness created ===')
    if (this.panel) {
      let confirmed = 0
      for (const id of created) {
        try {
          const result = await this.evalPanel(`window.devApi.deleteNote(${q(id)}, true)`)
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
  }

  async stop() {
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

  /** Stop the app and remove the throwaway Chromium profile. */
  async dispose() {
    await this.stop()
    await rm(this.userDataDir, { recursive: true, force: true }).catch(() => {})
  }
}
