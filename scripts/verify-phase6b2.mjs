#!/usr/bin/env node
/**
 * Phase 6B2 verification harness for Medieval Sticky Notes.
 *
 * Drives the *real* built application (`npx electron .`) and exercises the main-process
 * library API through `window.libraryApi` - the same preload surface Phase 6B3's dashboard
 * will call - from the development panel's page, which shares the same preload bundle.
 *
 * Everything that needs Electron lives here, because `node --test` cannot load
 * `noteManager.ts` or the native dialog: opening, closing, creating, deleting, the duplicate
 * window guard and the change notification. The pure listing/search logic is covered by
 * `src/main/library/noteLibrary.test.mjs`; where a check depends on the repository, this
 * harness also reads the note JSON files back from disk, so it cannot pass merely because the
 * application says it saved something.
 *
 * Usage:
 *   node scripts/verify-phase6b2.mjs
 *
 * Notes:
 *  - The harness only ever deletes notes it created itself.
 *  - The deletion tests answer Electron's real native confirmation dialog the way a user does:
 *    Escape or Enter keeps the note (Enter activates the default button, which is "Keep note"),
 *    and deletion happens only when the "Delete note" button is explicitly clicked. The cancel
 *    and confirm paths are therefore exercised, never bypassed.
 *  - A full transcript is written to scripts/phase6b2-results.txt.
 */

import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import os from 'node:os'

const require = createRequire(import.meta.url)
const electronPath = require('electron')

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = 9336
const DEBUG_URL = `http://127.0.0.1:${PORT}`
const TRANSCRIPT = join(ROOT, 'scripts', 'phase6b2-results.txt')
const NOTE_SUFFIX = '.note.json'
const USER_DATA_DIR = join(ROOT, '.electron-userdata-phase6b2')

/** Caption of the native confirmation dialog in `src/main/index.ts`. */
const DELETE_DIALOG_TITLE = 'Delete note'
const VK_ESCAPE = 0x1b
const VK_RETURN = 0x0d
/** WM_CLOSE: the same thing as clicking the dialog's X, i.e. cancelling it. */
const WM_CLOSE = 0x0010
/** BM_CLICK: the message a button sends itself when it is really pressed. */
const BM_CLICK = 0x00f5
/** The dialog's buttons, as `src/main/index.ts` declares them. */
const DELETE_BUTTON = 'Delete note'
const KEEP_BUTTON = 'Keep note'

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

function indent(text) {
  return text
    .split('\n')
    .map((line) => `         ${line}`)
    .join('\n')
}

/** Resolve with `fallback` if `promise` has not settled in time, so a stuck dialog cannot hang the run. */
function withTimeout(promise, ms, fallback) {
  return Promise.race([promise, sleep(ms).then(() => fallback)])
}

/* ------------------------------------------------------------------ filesystem */

async function exists(path) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

async function noteIdsOnDisk(notesDir) {
  try {
    const names = await readdir(notesDir)
    return names
      .filter((n) => n.endsWith(NOTE_SUFFIX))
      .map((n) => n.slice(0, -NOTE_SUFFIX.length))
      .sort()
  } catch {
    return []
  }
}

async function readNoteFile(notesDir, id) {
  return JSON.parse(await readFile(join(notesDir, `${id}${NOTE_SUFFIX}`), 'utf8'))
}

/* ------------------------------------------------------ the native confirmation dialog */

/**
 * The shared PowerShell prelude: enough of the dialog's native behaviour to find it, press a
 * key on it, or click one of its named buttons.
 *
 * The dialog belongs to the Electron process, so it cannot be reached over CDP. It is driven
 * the way a user drives it - located by its caption (`#32770` is the class Windows gives every
 * dialogue box), then given a keystroke or a click.
 *
 * The script is written to a temporary `.ps1` and run with `-File`: piping it in on stdin
 * (`-Command -`) silently produced no output on this machine, and `FindWindow(null, title)`
 * did not locate this dialog, so the top-level windows are enumerated instead.
 */
const DIALOG_LOOKUP = [
  '$sig = @"',
  'using System;',
  'using System.Text;',
  'using System.Collections.Generic;',
  'using System.Runtime.InteropServices;',
  'public static class MedievalDialog {',
  '  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);',
  '  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);',
  '  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, IntPtr extra);',
  '  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);',
  '  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);',
  '  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc proc, IntPtr lParam);',
  '  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumProc proc, IntPtr lParam);',
  '  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int max);',
  '  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder text, int max);',
  '  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);',
  '  static readonly List<string> Found = new List<string>();',
  '  static readonly List<string> Kids = new List<string>();',
  '  static IntPtr Match = IntPtr.Zero;',
  '  static string Want = "";',
  '  static bool Callback(IntPtr h, IntPtr l) {',
  '    if (!IsWindowVisible(h)) return true;',
  '    var t = new StringBuilder(512); GetWindowText(h, t, 512);',
  '    var c = new StringBuilder(256); GetClassName(h, c, 256);',
  '    if (t.Length > 0) Found.Add(c.ToString() + " | " + t.ToString());',
  '    return true;',
  '  }',
  '  static bool Matcher(IntPtr h, IntPtr l) {',
  '    if (!IsWindowVisible(h)) return true;',
  '    var c = new StringBuilder(256); GetClassName(h, c, 256);',
  '    if (c.ToString() != "#32770") return true;',
  '    var t = new StringBuilder(512); GetWindowText(h, t, 512);',
  '    if (t.ToString() == Want) { Match = h; return false; }',
  '    return true;',
  '  }',
  '  static bool KidCallback(IntPtr h, IntPtr l) {',
  '    var t = new StringBuilder(512); GetWindowText(h, t, 512);',
  '    var c = new StringBuilder(256); GetClassName(h, c, 256);',
  '    Kids.Add(c.ToString() + " | " + t.ToString());',
  '    if (t.ToString() == Want) Match = h;',
  '    return true;',
  '  }',
  '  public static List<string> VisibleTitles() { Found.Clear(); EnumWindows(Callback, IntPtr.Zero); return Found; }',
  '  public static IntPtr FindDialog(string title) { Want = title; Match = IntPtr.Zero; EnumWindows(Matcher, IntPtr.Zero); return Match; }',
  '  public static List<string> Children(IntPtr parent) { Kids.Clear(); EnumChildWindows(parent, KidCallback, IntPtr.Zero); return Kids; }',
  '  public static IntPtr FindChild(IntPtr parent, string text) { Want = text; Match = IntPtr.Zero; EnumChildWindows(parent, KidCallback, IntPtr.Zero); return Match; }',
  '}',
  '"@',
  'Add-Type -TypeDefinition $sig'
]

/** Wait for the dialog, or report that it never appeared. */
function dialogWaitLines(title) {
  return [
    `$title = '${title.replace(/'/g, "''")}'`,
    '$deadline = (Get-Date).AddSeconds(12)',
    '$h = [IntPtr]::Zero',
    'while ((Get-Date) -lt $deadline) {',
    '  $h = [MedievalDialog]::FindDialog($title)',
    '  if ($h -ne [IntPtr]::Zero) { break }',
    '  Start-Sleep -Milliseconds 200',
    '}',
    'if ($h -eq [IntPtr]::Zero) {',
    '  Write-Output "NOT_FOUND"',
    '  foreach ($w in [MedievalDialog]::VisibleTitles()) { Write-Output ("WINDOW " + $w) }',
    '  exit 0',
    '}'
  ]
}

/** Run one dialog-driving script; returns its status, every line it printed, and its errors. */
function runDialogScript(title, actionLines) {
  const source = [...DIALOG_LOOKUP, ...dialogWaitLines(title), ...actionLines].join('\r\n')
  const scriptPath = join(os.tmpdir(), `medieval-dialog-${process.pid}.ps1`)
  writeFileSync(scriptPath, source, 'utf8')
  const result = spawnSync(
    'powershell',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
    { encoding: 'utf8' }
  )
  if (result.error) return { status: `ERROR: ${result.error.message}`, lines: [], stderr: '' }
  const lines = (result.stdout ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  return { status: lines[0] ?? '', lines, stderr: result.stderr ?? '' }
}

/** Print whatever the dialog helper could not do, so a failure is diagnosable from the log. */
function reportDialogFailure(label, { status, lines, stderr }) {
  if (status === 'SENT' || status === 'CLOSED' || status === 'CLICKED') return
  if (status === 'NOT_FOUND') {
    log(`  ${label}: the native dialog was never found; visible captions were:`)
    for (const line of lines.slice(1, 25)) log(indent(line))
    return
  }
  log(`  ${label}: dialog helper returned ${JSON.stringify(lines.slice(0, 8))}`)
  if (stderr) log(indent(String(stderr).slice(0, 400)))
}

/**
 * Press a key on the dialog, as a user pressing it would.
 *
 * `vk = 0` posts WM_CLOSE instead, which is what the dialog's close button does.
 * Returns 'SENT', 'CLOSED' or 'NOT_FOUND'.
 */
function pressDialogKey(title, vk) {
  const action =
    vk === 0
      ? [
          `[void][MedievalDialog]::PostMessage($h, ${WM_CLOSE}, [IntPtr]::Zero, [IntPtr]::Zero)`,
          'Write-Output "CLOSED"'
        ]
      : [
          '[void][MedievalDialog]::SetForegroundWindow($h)',
          'Start-Sleep -Milliseconds 300',
          `[MedievalDialog]::keybd_event(${vk}, 0, 0, [IntPtr]::Zero)`,
          'Start-Sleep -Milliseconds 60',
          `[MedievalDialog]::keybd_event(${vk}, 0, 2, [IntPtr]::Zero)`,
          'Write-Output "SENT"'
        ]
  const outcome = runDialogScript(title, action)
  reportDialogFailure('keyboard', outcome)
  return outcome.status
}

/**
 * Click a named button on the dialog.
 *
 * Now that the default button is the safe one, Enter keeps the note, so confirming a deletion
 * is an explicit act: the `Delete note` button is the one that has to be pressed. The button
 * is found by its caption and sent BM_CLICK - the same message a real press sends.
 * Returns 'CLICKED', 'NO_BUTTON' or 'NOT_FOUND'.
 */
function clickDialogButton(title, caption) {
  const text = caption.replace(/'/g, "''")
  const action = [
    `$btn = [MedievalDialog]::FindChild($h, '${text}')`,
    'if ($btn -eq [IntPtr]::Zero) {',
    '  Write-Output "NO_BUTTON"',
    '  foreach ($k in [MedievalDialog]::Children($h)) { Write-Output ("CHILD " + $k) }',
    '  exit 0',
    '}',
    `[void][MedievalDialog]::SendMessage($btn, ${BM_CLICK}, [IntPtr]::Zero, [IntPtr]::Zero)`,
    'Write-Output "CLICKED"'
  ]
  const outcome = runDialogScript(title, action)
  reportDialogFailure('click', outcome)
  return outcome.status
}

/**
 * Call `window.libraryApi.remove(id)` and answer the confirmation dialog it opens.
 *
 * `answer` is either a virtual-key code (pressed on the dialog) or the caption of the button
 * to click. The call is started first and awaited afterwards: the invocation only resolves
 * once the dialog has been answered, so the answer has to arrive while it is still pending.
 */
async function removeWithDialog(app, id, answer) {
  const pending = app.panel.evaluateLater(
    `(async () => await window.libraryApi.remove(${JSON.stringify(id)}))()`
  )
  const responded =
    typeof answer === 'string'
      ? clickDialogButton(DELETE_DIALOG_TITLE, answer)
      : pressDialogKey(DELETE_DIALOG_TITLE, answer)
  const result = await withTimeout(pending, 20000, 'TIMEOUT')
  if (result === 'TIMEOUT') {
    // Leave the application usable for the remaining checks instead of hanging on a modal.
    pressDialogKey(DELETE_DIALOG_TITLE, 0)
  }
  return { answered: responded, result }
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

  /** Evaluate an expression and return a promise for its value, without awaiting it here. */
  async evaluateLater(expression) {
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

  evaluate(expression) {
    return this.evaluateLater(expression)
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
        `--remote-allow-origins=*`
      ],
      { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] }
    )
    const app = new App(child)
    child.stdout.on('data', (b) => process.stdout.write(`    [${label}] ${b}`))
    child.stderr.on('data', (b) => {
      const text = String(b)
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

  /** Run an expression in the development panel, where every bridge is available. */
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

/* ------------------------------------------------------------- small expectations */

/** The dashboard's contract: newest first, ties broken by id, so the order is total. */
function isSortedNewestFirst(notes) {
  for (let i = 1; i < notes.length; i++) {
    const previous = notes[i - 1].meta
    const current = notes[i].meta
    if (previous.updatedAt < current.updatedAt) return false
    if (previous.updatedAt === current.updatedAt && previous.id > current.id) return false
  }
  return true
}

const LIBRARY_KEYS = ['close', 'create', 'list', 'onChanged', 'open', 'remove']

/* ---------------------------------------------------------------- the checklist */

async function main() {
  log('Medieval Sticky Notes - Phase 6B2 verification harness (main-process library API)')
  log(`date:        ${new Date().toISOString()}`)
  log(`platform:    ${os.type()} ${os.release()}`)
  log(`node:        ${process.version}`)
  log(`electron:    ${electronPath}`)
  log('')

  const created = []
  let app = null
  let notesDir = null

  try {
    /* ------------------------------------------------------------- bridge surface */
    log('=== Test 1: the library bridge is a small, explicit surface ===')
    app = await App.launch('run1')
    const kind = await app.evalPanel('typeof window.libraryApi')
    check('the preload bridge exposes libraryApi', kind === 'object', `typeof = ${kind}`)
    const keys = await app.evalPanel('Object.keys(window.libraryApi).sort()')
    check(
      'libraryApi exposes exactly the six library operations',
      JSON.stringify(keys) === JSON.stringify(LIBRARY_KEYS),
      JSON.stringify(keys)
    )
    const raw = await app.evalPanel(
      'JSON.stringify({ require: typeof window.require, process: typeof window.process, versions: typeof window.process?.versions })'
    )
    check('no raw Node/Electron API reaches the renderer', /"require":"undefined"/.test(raw), raw)
    const leaked = await app.evalPanel(
      `JSON.stringify(Object.keys(window.libraryApi).filter((k) => /path|file|write|eval|exec|registry|repo/i.test(k)))`
    )
    check('libraryApi exposes no path, file or registry operation', leaked === '[]', leaked)

    const paths = await app.evalPanel('window.devApi.getPaths()')
    if (!paths) throw new Error('no storage paths: the storage layer failed to initialise')
    notesDir = paths.notes
    log(`  notes folder: ${notesDir}`)
    const initialFiles = await noteIdsOnDisk(notesDir)

    /* ---------------------------------------------------------------- listing */
    log('')
    log('=== Test 2: listing the library ===')
    const beforeList = await app.evalPanel('window.libraryApi.list("")')
    check('list() resolves to an array', Array.isArray(beforeList), `length=${beforeList?.length}`)
    check(
      'every entry is a note summary plus an excerpt, and nothing else',
      beforeList.every(
        (entry) =>
          JSON.stringify(Object.keys(entry).sort()) === '["excerpt","meta"]' &&
          typeof entry.excerpt === 'string' &&
          typeof entry.meta?.id === 'string'
      ),
      JSON.stringify(Object.keys(beforeList[0] ?? {}))
    )
    check(
      'no note document or path crosses the IPC boundary',
      !JSON.stringify(beforeList).includes('"content"') && !JSON.stringify(beforeList).includes('note.json')
    )
    check(
      'the list is ordered newest first',
      isSortedNewestFirst(beforeList),
      beforeList.map((n) => n.meta.updatedAt).join(' | ')
    )

    /* ---------------------------------------------------------------- creating */
    log('')
    log('=== Test 3: creating notes through the library API ===')
    for (let i = 1; i <= 3; i++) {
      const meta = await app.evalPanel('window.libraryApi.create()')
      created.push(meta.id)
      log(`  created #${i} id=${meta.id} title="${meta.title}" open=${meta.open}`)
      await sleep(600)
    }
    check('three notes were created', created.length === 3 && new Set(created).size === 3, created.join(', '))
    check(
      'create() returns enough for the dashboard to follow the new note',
      typeof created[0] === 'string' && (await app.evalPanel(`window.devApi.listNotes().then((n) => n.some((x) => x.id === ${JSON.stringify(created[0])}))`)),
      JSON.stringify(created)
    )
    await app.evalPanel('window.devApi.flush()')
    await sleep(400)
    const filesAfterCreate = await noteIdsOnDisk(notesDir)
    check(
      'each new note has its own file on disk',
      created.every((id) => filesAfterCreate.includes(id)),
      `files=${filesAfterCreate.length} (was ${initialFiles.length})`
    )
    check(
      'a new note is shown on the desktop',
      (await app.noteWindows()).filter((w) => created.includes(w.id)).length === 3
    )

    const listed = await app.evalPanel('window.libraryApi.list("")')
    check(
      'the new notes appear in the library',
      created.every((id) => listed.some((n) => n.meta.id === id))
    )
    check('the library is still ordered newest first', isSortedNewestFirst(listed))
    check(
      'a listed note reports whether it has a window',
      listed.filter((n) => created.includes(n.meta.id)).every((n) => n.meta.open === true)
    )

    /* -------------------------------------------------------- search by title */
    log('')
    log('=== Test 4: searching by title ===')
    const [titleTarget, contentTarget, deleteTarget] = created
    await app.evalPanel('window.devApi.flush()')
    const titleWindow = (await app.noteWindows()).find((w) => w.id === titleTarget)
    check('the note to rename has a window to rename it from', !!titleWindow)
    const token = `Grimoire${Date.now()}`
    await titleWindow.cdp.evaluate(`(async () => await window.noteApi.rename(${JSON.stringify(token)}))()`)
    await sleep(500)

    const byTitle = await app.evalPanel(`window.libraryApi.list(${JSON.stringify(token)})`)
    check(
      'a note is found by its title',
      byTitle.length === 1 && byTitle[0].meta.id === titleTarget,
      JSON.stringify(byTitle.map((n) => n.meta.id))
    )
    const byTitleUpper = await app.evalPanel(`window.libraryApi.list(${JSON.stringify(token.toUpperCase())})`)
    check(
      'the title search is case-insensitive',
      byTitleUpper.length === 1 && byTitleUpper[0].meta.id === titleTarget,
      JSON.stringify(byTitleUpper.map((n) => n.meta.id))
    )

    /* ------------------------------------------------- search outside the preview */
    log('')
    log('=== Test 5: searching content that lies past the end of the preview ===')
    const longText = `${'filler words '.repeat(30)}a hidden zephyr of a phrase`
    const longDoc = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: longText }] }]
    }
    const contentWindow = (await app.noteWindows()).find((w) => w.id === contentTarget)
    check('the note to edit has a window to edit it from', !!contentWindow)
    await contentWindow.cdp.evaluate(`window.noteApi.setContent(${JSON.stringify(longDoc)})`)
    await sleep(600)

    const deep = await app.evalPanel('window.libraryApi.list("zephyr")')
    check(
      'a phrase past the end of the preview is still found',
      deep.length === 1 && deep[0].meta.id === contentTarget,
      JSON.stringify(deep.map((n) => n.meta.id))
    )
    const contentPreview = (await app.evalPanel('window.libraryApi.list("")')).find(
      (n) => n.meta.id === contentTarget
    )
    check(
      'the preview really does stop before the phrase (so the search went deeper)',
      !contentPreview.excerpt.includes('zephyr') && contentPreview.excerpt.endsWith('\u2026'),
      `excerpt="${contentPreview.excerpt}"`
    )
    const caseInsensitiveBody = await app.evalPanel('window.libraryApi.list("ZEPHYR")')
    check(
      'the content search is case-insensitive too',
      caseInsensitiveBody.length === 1 && caseInsensitiveBody[0].meta.id === contentTarget
    )

    /* ------------------------------------------------------ empty and no matches */
    log('')
    log('=== Test 6: an empty search lists everything, a miss lists nothing ===')
    const allEmpty = await app.evalPanel('window.libraryApi.list("")')
    const allBlank = await app.evalPanel('window.libraryApi.list("   ")')
    check(
      'an empty query returns the whole library',
      allEmpty.length === allBlank.length && created.every((id) => allEmpty.some((n) => n.meta.id === id)),
      `${allEmpty.length} notes`
    )
    const noMatch = await app.evalPanel('window.libraryApi.list("no such phrase anywhere")')
    check('a query that matches nothing returns an empty list', noMatch.length === 0, JSON.stringify(noMatch))
    const malformed = await app.evalPanel('window.libraryApi.list(42)')
    check(
      'a malformed query is treated as an empty one, not an error',
      Array.isArray(malformed) && malformed.length === allEmpty.length
    )

    /* --------------------------------------------------------------- closing */
    log('')
    log('=== Test 7: closing a note closes only its window ===')
    const beforeClose = await readNoteFile(notesDir, contentTarget)
    const closed = await app.evalPanel(`window.libraryApi.close(${JSON.stringify(contentTarget)})`)
    await sleep(900)
    check('close() reports success', closed === true, String(closed))
    check(
      'the note window is gone',
      !(await app.noteWindows()).some((w) => w.id === contentTarget)
    )
    check('the note file is still on disk', await exists(join(notesDir, `${contentTarget}${NOTE_SUFFIX}`)))
    const afterCloseFile = await readNoteFile(notesDir, contentTarget)
    check(
      'closing changed nothing about the note',
      afterCloseFile.updatedAt === beforeClose.updatedAt &&
        afterCloseFile.title === beforeClose.title &&
        JSON.stringify(afterCloseFile.content) === JSON.stringify(beforeClose.content)
    )
    const stillListed = await app.evalPanel('window.libraryApi.list("")')
    const closedEntry = stillListed.find((n) => n.meta.id === contentTarget)
    check('the closed note is still in the library', !!closedEntry)
    check('the closed note is reported as having no window', closedEntry?.meta.open === false)

    /* ------------------------------------------------- opening, without duplicates */
    log('')
    log('=== Test 8: opening a note never creates a second window for it ===')
    const opened = await app.evalPanel(`window.libraryApi.open(${JSON.stringify(contentTarget)})`)
    await sleep(1200)
    check(
      'open() returns the note summary and marks it open',
      opened?.id === contentTarget && opened?.open === true,
      JSON.stringify(opened)
    )
    check(
      'the note is displayed again',
      (await app.noteWindows()).some((w) => w.id === contentTarget)
    )
    await app.evalPanel(`window.libraryApi.open(${JSON.stringify(contentTarget)})`)
    await app.evalPanel(`window.libraryApi.open(${JSON.stringify(contentTarget)})`)
    await sleep(900)
    const windowsForNote = (await app.noteWindows()).filter((w) => w.id === contentTarget)
    check(
      'opening an already-open note does not open a second window',
      windowsForNote.length === 1,
      `windows=${windowsForNote.length}`
    )

    /* --------------------------------------------------------- invalid and missing ids */
    log('')
    log('=== Test 9: invalid and unknown ids are refused safely ===')
    const badIds = ['../escape', 'a/b', '', '..', 'x'.repeat(200), 'evil\\path']
    for (const bad of badIds) {
      const label = JSON.stringify(bad).slice(0, 24)
      const openedBad = await app.evalPanel(`window.libraryApi.open(${JSON.stringify(bad)})`)
      const closedBad = await app.evalPanel(`window.libraryApi.close(${JSON.stringify(bad)})`)
      const removedBad = await app.evalPanel(`window.libraryApi.remove(${JSON.stringify(bad)})`)
      check(
        `id ${label} is refused by open/close/remove`,
        openedBad === null &&
          closedBad === false &&
          removedBad?.deleted === false &&
          removedBad?.error === 'not a valid note id' &&
          removedBad?.cancelled === undefined,
        JSON.stringify(removedBad)
      )
    }
    const missing = 'note-00000000-0000-0000-0000-000000000000'
    const openedMissing = await app.evalPanel(`window.libraryApi.open(${JSON.stringify(missing)})`)
    const closedMissing = await app.evalPanel(`window.libraryApi.close(${JSON.stringify(missing)})`)
    const removedMissing = await app.evalPanel(`window.libraryApi.remove(${JSON.stringify(missing)})`)
    check('opening an unknown note resolves to null', openedMissing === null, JSON.stringify(openedMissing))
    check('closing an unknown note reports failure', closedMissing === false, String(closedMissing))
    check(
      'deleting an unknown note is refused without a dialog',
      removedMissing?.deleted === false && removedMissing?.error === 'no such note',
      JSON.stringify(removedMissing)
    )
    check(
      'the refused requests deleted nothing',
      (await noteIdsOnDisk(notesDir)).length === filesAfterCreate.length
    )

    /* ------------------------------------------------------------- notifications */
    log('')
    log('=== Test 10: the library announces its changes ===')
    await app.evalPanel(
      '(window.__changes = 0, window.__off = window.libraryApi.onChanged(() => { window.__changes++ }), true)'
    )
    const notifNote = await app.evalPanel('window.libraryApi.create()')
    created.push(notifNote.id)
    await sleep(600)
    const afterCreate = await app.evalPanel('window.__changes')
    check('creating a note notifies the library', afterCreate >= 1, `notifications=${afterCreate}`)
    await app.evalPanel(`window.libraryApi.close(${JSON.stringify(notifNote.id)})`)
    await sleep(700)
    const afterCloseCount = await app.evalPanel('window.__changes')
    check(
      'closing a note notifies the library',
      afterCloseCount > afterCreate,
      `${afterCreate} -> ${afterCloseCount}`
    )

    const notifWindow = (await app.noteWindows()).find((w) => w.id === contentTarget)
    const beforeTyping = await app.evalPanel('window.__changes')
    await notifWindow.cdp.evaluate(
      `window.noteApi.setContent(${JSON.stringify({
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'typing a whole sentence' }] }]
      })})`
    )
    await sleep(900)
    const afterTyping = await app.evalPanel('window.__changes')
    check(
      'typing does not notify the library (no refresh on every keystroke)',
      afterTyping === beforeTyping,
      `${beforeTyping} -> ${afterTyping}`
    )
    const typed = (await app.evalPanel('window.libraryApi.list("whole sentence")')).some(
      (n) => n.meta.id === contentTarget
    )
    check('the typed text is searchable straight away (the registry is the source of truth)', typed)

    await app.evalPanel('(window.__off(), true)')
    const beforeUnsubscribe = await app.evalPanel('window.__changes')
    await app.evalPanel(`window.libraryApi.close(${JSON.stringify(contentTarget)})`)
    await sleep(700)
    const afterUnsubscribe = await app.evalPanel('window.__changes')
    check(
      'unsubscribing stops the notifications',
      afterUnsubscribe === beforeUnsubscribe,
      `${beforeUnsubscribe} -> ${afterUnsubscribe}`
    )

    /* ---------------------------------------------------------- deletion: cancel */
    log('')
    log('=== Test 11: cancelling the native confirmation keeps the note ===')
    const filesBeforeCancel = await noteIdsOnDisk(notesDir)
    const cancelled = await removeWithDialog(app, deleteTarget, VK_ESCAPE)
    check(
      'the native confirmation dialog appeared',
      cancelled.answered === 'SENT',
      `dialog=${cancelled.answered}`
    )
    check(
      'cancelling reports a cancellation, not an error',
      cancelled.result &&
        cancelled.result.deleted === false &&
        cancelled.result.cancelled === true &&
        cancelled.result.error === undefined,
      JSON.stringify(cancelled.result)
    )
    await sleep(400)
    check(
      'the cancelled note is still on disk',
      await exists(join(notesDir, `${deleteTarget}${NOTE_SUFFIX}`))
    )
    check(
      'no note was deleted by the cancelled request',
      JSON.stringify(await noteIdsOnDisk(notesDir)) === JSON.stringify(filesBeforeCancel)
    )
    check(
      'the cancelled note is still in the library',
      (await app.evalPanel('window.libraryApi.list("")')).some((n) => n.meta.id === deleteTarget)
    )

    /* ------------------------------------------- deletion: the default button is safe */
    log('')
    log('=== Test 11b: pressing Enter keeps the note, because Keep note is the default ===')
    const filesBeforeEnter = await noteIdsOnDisk(notesDir)
    const enterKept = await removeWithDialog(app, deleteTarget, VK_RETURN)
    check(
      'the native confirmation dialog appeared',
      enterKept.answered === 'SENT',
      `dialog=${enterKept.answered}`
    )
    check(
      'pressing Enter keeps the note rather than deleting it',
      enterKept.result &&
        enterKept.result.deleted === false &&
        enterKept.result.cancelled === true,
      JSON.stringify(enterKept.result)
    )
    await sleep(400)
    check(
      'the note survived the default button',
      await exists(join(notesDir, `${deleteTarget}${NOTE_SUFFIX}`))
    )
    check(
      'nothing was deleted by the default button',
      JSON.stringify(await noteIdsOnDisk(notesDir)) === JSON.stringify(filesBeforeEnter)
    )

    /* --------------------------------------------------------- deletion: confirm */
    log('')
    log('=== Test 12: explicitly clicking Delete note deletes only that note ===')
    const filesBeforeDelete = await noteIdsOnDisk(notesDir)
    const confirmed = await removeWithDialog(app, deleteTarget, DELETE_BUTTON)
    check(
      'the native confirmation dialog appeared',
      confirmed.answered === 'CLICKED',
      `dialog=${confirmed.answered}`
    )
    check(
      'confirming deletes the note',
      confirmed.result && confirmed.result.deleted === true,
      JSON.stringify(confirmed.result)
    )
    await sleep(700)
    const filesAfterDelete = await noteIdsOnDisk(notesDir)
    check(`only ${deleteTarget}${NOTE_SUFFIX} was removed`, !filesAfterDelete.includes(deleteTarget))
    check(
      'every other note file is untouched',
      filesBeforeDelete.filter((id) => id !== deleteTarget).every((id) => filesAfterDelete.includes(id)),
      `files=${filesAfterDelete.length} (was ${filesBeforeDelete.length})`
    )
    check(
      'the deleted note left the library',
      !(await app.evalPanel('window.libraryApi.list("")')).some((n) => n.meta.id === deleteTarget)
    )

    /* ------------------------------------------------------------------ security */
    log('')
    log('=== Test 13: the rest of the application is unchanged ===')
    const devKeys = await app.evalPanel('Object.keys(window.devApi).sort().join(",")')
    check(
      'every devApi method is still present',
      devKeys ===
        'closeNote,createNote,deleteNote,flush,getPaths,getReports,listNotes,openNote',
      devKeys
    )
    const noteKeys = await app.evalPanel(
      `(async () => Object.keys(window.noteApi).sort().join(","))()`
    )
    check(
      'every noteApi method is still present',
      noteKeys ===
        'close,createNote,getState,moveBy,onState,rename,resizeEnd,resizeMove,resizeStart,setContent,setDisplayOnStartup,setInitials,setInk,setPaper',
      noteKeys
    )
    const devDelete = await app.evalPanel(
      `window.devApi.deleteNote(${JSON.stringify('no-such-note')}, true)`
    )
    check(
      'the existing dev:delete-note channel still validates ids and reports errors',
      devDelete?.deleted === false && devDelete?.error === 'no such note',
      JSON.stringify(devDelete)
    )
    const stillOnDisk = await noteIdsOnDisk(notesDir)
    check(
      'the harness left no note behind that it did not create',
      created.every((id) => stillOnDisk.includes(id) || id === deleteTarget)
    )

    /* ------------------------------------------------------------------- cleanup */
    log('')
    log('=== Cleanup: remove the notes this harness created ===')
    for (const id of created) {
      try {
        await app.evalPanel(`window.devApi.deleteNote(${JSON.stringify(id)}, true)`)
      } catch {
        /* the note may already be gone */
      }
    }
    await sleep(600)
    const finalFiles = await noteIdsOnDisk(notesDir)
    check(
      'every note this harness created was removed again',
      created.every((id) => !finalFiles.includes(id)),
      `files=${finalFiles.length} (was ${initialFiles.length} at the start)`
    )
  } catch (error) {
    fail++
    log('')
    log(`=== HARNESS ERROR: ${error instanceof Error ? error.stack : String(error)} ===`)
  } finally {
    if (app) await app.stop()
    await rm(USER_DATA_DIR, { recursive: true, force: true }).catch(() => {})
  }

  log('')
  log(`=== SUMMARY: ${pass} passed, ${fail} failed ===`)
  await writeFile(TRANSCRIPT, `${output.join('\n')}\n`, 'utf8')
  process.exit(fail === 0 ? 0 : 1)
}

main()
