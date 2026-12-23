#!/usr/bin/env node
/**
 * Phase 5 verification harness for Medieval Sticky Notes.
 *
 * Drives the *real* built application (`npx electron .`) through the Phase 5 test plan:
 * illuminated initials - the decorative first letter of a medieval manuscript - rendered as
 * a ProseMirror decoration over the character the user typed.
 *
 * The point of the feature is that the decorated letter **is** the character in the
 * document. So every check below is made twice:
 *
 *  - against the note window, to prove the initial is actually drawn and follows the
 *    settings the user chose through the toolbar, and
 *  - against the JSON file on disk, to prove the *text was never touched* - the document
 *    written back is byte-for-byte the document that was typed, with the settings stored
 *    separately on the note (`style.illuminatedInitials`).
 *
 * Like the Phase 3 and Phase 4 harnesses it uses Chromium's remote debugging protocol, so
 * the toolbar is driven by real mouse presses and the editor by real key input. It also
 * captures a screenshot of each mode and colour treatment, for the Phase 5 report.
 *
 * Usage:
 *   node scripts/verify-phase5.mjs
 *
 * Notes:
 *  - The harness only ever deletes the notes it created itself, and the fixture files it
 *    writes into the notes folder are removed again at the end.
 *  - A full transcript is written to scripts/phase5-results.txt.
 *  - Screenshots are written to scripts/screenshots/.
 */

import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import os from 'node:os'

const require = createRequire(import.meta.url)
const electronPath = require('electron')

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = 9335
const DEBUG_URL = `http://127.0.0.1:${PORT}`
const TRANSCRIPT = join(ROOT, 'scripts', 'phase5-results.txt')
const SHOTS_DIR = join(ROOT, 'scripts', 'screenshots')
const NOTE_SUFFIX = '.note.json'
/** A profile of its own, so a Phase 5 run never disturbs an earlier phase's cache. */
const USER_DATA_DIR = join(ROOT, '.electron-userdata-phase5')

/* The vocabulary the assertions compare against. Kept in step with
 * `src/shared/illuminatedInitials.ts`; the shared unit tests check the two against each
 * other, and this harness checks the running application against them. */
const MODES = ['off', 'note', 'paragraph']
const TREATMENTS = [
  { id: 'red-gold', label: 'Red and gold', colour: '#9c2b1b', accent: '#8a6a1f' },
  { id: 'blue-gold', label: 'Blue and gold', colour: '#23456b', accent: '#8a6a1f' },
  { id: 'green-gold', label: 'Green and gold', colour: '#2f5d3a', accent: '#8a6a1f' },
  { id: 'gold', label: 'Gold', colour: '#8a6a1f', accent: '#6b4f13' }
]
const SIZES = ['small', 'medium', 'large']
const FACES = ['medievalsharp', 'im-fell-english', 'cormorant-garamond']
const FACE_FAMILIES = {
  medievalsharp: 'MedievalSharp',
  'im-fell-english': 'IM Fell English',
  'cormorant-garamond': 'Cormorant Garamond'
}
const DEFAULT_INITIALS = { mode: 'note', treatment: 'red-gold', size: 'medium', face: 'medievalsharp' }
const MANUSCRIPT_BLUE_HEX = '#23456b'
const PALETTE_GOLD_HEX = '#8a6a1f'
const EB_GARAMOND_STACK = "'EB Garamond', Georgia, serif"
const DEFAULT_NOTE_TEXT =
  'Hear ye, hear ye. This parchment lives on the Windows desktop - drag the header to move it, drag an edge to resize it.'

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
const q = (value) => JSON.stringify(value)

/* ------------------------------------------------------------------ filesystem */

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

/** Every `text` node anywhere in a stored document, in reading order. */
function allTextNodes(doc) {
  const found = []
  const walk = (node) => {
    if (!node || typeof node !== 'object') return
    if (node.type === 'text') found.push(node)
    if (Array.isArray(node.content)) node.content.forEach(walk)
  }
  walk(doc)
  return found
}

/** Node types present anywhere in a stored document. */
function allTypes(doc) {
  const found = new Set()
  const walk = (node) => {
    if (!node || typeof node !== 'object') return
    if (typeof node.type === 'string') found.add(node.type)
    if (Array.isArray(node.content)) node.content.forEach(walk)
  }
  walk(doc)
  return found
}

/** The text of a stored document, joined the same way the DOM joins it. */
function textOf(doc) {
  return allTextNodes(doc)
    .map((node) => node.text)
    .join('')
}

/** What the note stored for its illuminated initial, normalised for comparison. */
function storedInitials(file) {
  const value = file?.style?.illuminatedInitials
  return value && typeof value === 'object' ? value : null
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

/* ------------------------------------------------- note-window driving helpers */

/** The centre of an element, in viewport CSS pixels. */
function rectOf(cdp, selector) {
  return cdp.evaluate(`(() => {
    const el = document.querySelector(${q(selector)})
    if (!el) return null
    const r = el.getBoundingClientRect()
    if (r.width === 0 && r.height === 0) return null
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
  })()`)
}

/** A real left press-and-release on the centre of an element. */
async function pressAt(cdp, selector, note = '') {
  const point = await rectOf(cdp, selector)
  if (!point) throw new Error(`no element matches ${q(selector)} ${note}`)
  await pressPoint(cdp, point.x, point.y)
}

/** A real left press-and-release at a viewport point. */
async function pressPoint(cdp, x, y) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 })
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x,
    y,
    button: 'left',
    buttons: 1,
    clickCount: 1
  })
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x,
    y,
    button: 'left',
    buttons: 0,
    clickCount: 1
  })
  await sleep(180)
}

/**
 * A point on the heading that really is the drag surface.
 *
 * The heading's title field and buttons swallow the press (`stopPropagation`) and the
 * invisible resize handles are laid over the note's edges, so the free band has to be
 * found rather than assumed.
 */
function dragPointOnHeader(cdp) {
  return cdp.evaluate(`(() => {
    const header = document.querySelector('.note__header')
    if (!header) return null
    const r = header.getBoundingClientRect()
    for (let y = Math.round(r.top) + 1; y < r.bottom; y += 1) {
      for (let x = Math.round(r.left) + 1; x < r.right; x += 1) {
        if (document.elementFromPoint(x, y) === header) return { x, y }
      }
    }
    return null
  })()`)
}

/** Focus the editable area so real text input lands in the document. */
function focusEditor(cdp) {
  return cdp.evaluate(`(() => {
    const el = document.querySelector('.note-editor__content')
    if (!el) return false
    el.focus()
    return document.activeElement === el
  })()`)
}

/** Real text input, exactly as a keyboard would deliver it. */
async function typeText(cdp, text) {
  await cdp.send('Input.insertText', { text })
  await sleep(220)
}

/** A real Ctrl+A, which the editor's own keymap turns into "select all". */
async function selectAll(cdp) {
  const base = { modifiers: 2, key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65 }
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
  await sleep(180)
}

/** A real key press, for keys such as Backspace. */
async function pressKey(cdp, key, code, vk) {
  const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
  await sleep(220)
}

/** Choose a `<select>` value the way React expects, then announce it. */
function chooseOption(cdp, selector, value) {
  return cdp.evaluate(`(() => {
    const el = document.querySelector(${q(selector)})
    if (!el) return null
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
    setter.call(el, ${q(value)})
    el.dispatchEvent(new Event('change', { bubbles: true }))
    return el.value
  })()`)
}

/** Every illuminated-initial `<span>` the editor is currently drawing. */
function initialSnapshot(cdp) {
  return cdp.evaluate(`(() => {
    const nodes = [...document.querySelectorAll('.note-editor__content .illuminated-initial')]
    return nodes.map((el) => {
      const style = getComputedStyle(el)
      return {
        letter: el.getAttribute('data-initial'),
        text: el.textContent,
        colour: style.color,
        borderColour: style.borderTopColor,
        fontFamily: style.fontFamily,
        fontSize: Math.round(parseFloat(style.fontSize) * 100) / 100,
        display: style.display,
        classes: el.className.trim().split(/\\s+/).sort().join(' ')
      }
    })
  })()`)
}

/** The text the editor is rendering, exactly as the DOM joins it. */
function editorText(cdp) {
  return cdp.evaluate(`document.querySelector('.note-editor__content')?.textContent ?? null`)
}

/** Which illuminated-initial controls the toolbar rendered, and what they show. */
function initialsControls(cdp) {
  return cdp.evaluate(`(() => {
    const sel = (label) => document.querySelector('select[aria-label="' + label + '"]')
    const opts = (label) => [...(sel(label)?.querySelectorAll('option') ?? [])].map((o) => o.value)
    return {
      group: !!document.querySelector('[role="group"][aria-label="Illuminated initial"]'),
      preview: !!document.querySelector('.format-toolbar__initial-preview'),
      modeOptions: opts('Illuminated initial'),
      treatmentOptions: opts('Initial colour treatment'),
      sizeOptions: opts('Initial size'),
      faceOptions: opts('Initial lettering'),
      mode: sel('Illuminated initial')?.value ?? null,
      treatment: sel('Initial colour treatment')?.value ?? null,
      size: sel('Initial size')?.value ?? null,
      face: sel('Initial lettering')?.value ?? null,
      inHeader: !!document.querySelector('.note__header .format-toolbar')
    }
  })()`)
}

/** The whole-note ink the editor is inheriting, as `rgb(...)`. */
function noteInk(cdp) {
  return cdp.evaluate(
    `(() => { const el = document.querySelector('.note-editor'); return el ? getComputedStyle(el).color : null })()`
  )
}

/** Reads the window position. */
function readWindowPos(cdp) {
  return cdp.evaluate(`({ x: window.screenX, y: window.screenY })`)
}

/** Wait for the editor to mount (it is created after the first paint). */
async function waitForEditor(cdp, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await cdp.evaluate(`!!document.querySelector('.note-editor__content')`)) return true
    await sleep(200)
  }
  return false
}

/** What the note window is actually rendering, for diagnosing a missing editor. */
function bodyDump(cdp) {
  return cdp.evaluate(`(() => ({
    url: location.href,
    rootChildren: document.getElementById('root')?.children.length ?? -1,
    body: (document.body?.innerHTML ?? '').slice(0, 4000)
  }))()`)
}

/** CSS pixels as `rgb(r, g, b)`, for comparing a computed colour with a hex value. */
function hexToRgb(hex) {
  const value = hex.replace('#', '')
  return `rgb(${parseInt(value.slice(0, 2), 16)}, ${parseInt(value.slice(2, 4), 16)}, ${parseInt(value.slice(4, 6), 16)})`
}

/** Capture the note window as a PNG, so the report can show what was actually drawn. */
async function screenshot(cdp, name) {
  await cdp.send('Page.enable').catch(() => {})
  const result = await cdp.send('Page.captureScreenshot', { format: 'png' })
  const buffer = Buffer.from(result.data, 'base64')
  await writeFile(join(SHOTS_DIR, name), buffer)
  return buffer.length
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
      ['.', `--user-data-dir=${USER_DATA_DIR}`, `--remote-debugging-port=${PORT}`, '--remote-allow-origins=*'],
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

  evalPanel(expression) {
    return this.panel.evaluate(expression)
  }

  /** Connect to every open note window and resolve which note each one shows. */
  async noteWindows() {
    const targets = await listTargets()
    const pages = targets.filter((t) => t.type === 'page' && t.url.includes('index.html') && !t.url.includes('panel=1'))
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

  /** The debug channel for one note, waiting for its window to appear. */
  async noteWindow(id, timeoutMs = 12000) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const targets = await listTargets()
      const pages = targets.filter((t) => t.type === 'page' && t.url.includes('index.html') && !t.url.includes('panel=1'))
      for (const target of pages) {
        const cdp = await Cdp.connect(target.webSocketDebuggerUrl)
        this.extra.push(cdp)
        const found = await cdp.evaluate(
          `(async () => { const s = await window.noteApi.getState(); return s ? s.note.id : null })()`
        )
        if (found === id) return cdp
        cdp.close()
        this.extra.pop()
      }
      await sleep(300)
    }
    throw new Error(`note ${id} never opened a window`)
  }

  /** Wait for the autosave debounce, force a write, and let the file settle. */
  async settle() {
    await sleep(700)
    await this.evalPanel('window.devApi.flush()')
    await sleep(450)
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

/* ----------------------------------------------------------------- fixtures */

/** A document with two plain paragraphs, an empty one, a list and a closing paragraph. */
function mixedDoc() {
  return {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Hear ye' }] },
      { type: 'paragraph' },
      {
        type: 'bulletList',
        content: [
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'oats' }] }] },
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'ale' }] }] }
        ]
      },
      { type: 'paragraph', content: [{ type: 'text', text: 'Bye now' }] }
    ]
  }
}

/** A document that begins with a list, so "the first letter of the note" is not a paragraph's. */
function listFirstDoc() {
  return {
    type: 'doc',
    content: [
      {
        type: 'bulletList',
        content: [
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'oats' }] }] },
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'ale' }] }] }
        ]
      },
      { type: 'paragraph', content: [{ type: 'text', text: 'Farewell' }] }
    ]
  }
}

/* ---------------------------------------------------------------- the checklist */

async function main() {
  log('Medieval Sticky Notes - Phase 5 verification harness (illuminated initials)')
  log(`date:        ${new Date().toISOString()}`)
  log(`platform:    ${os.type()} ${os.release()} (build ${os.version?.().split(' ').pop() ?? '?'})`)
  log(`node:        ${process.version}`)
  log(`electron:    ${electronPath}`)
  log('')

  await mkdir(SHOTS_DIR, { recursive: true })

  const created = []
  const fixturePaths = []
  let app = null
  let notesDir = null
  let initialFiles = []
  /** Fixture ids, filled in once the notes folder is known. */
  const fixtures = {}

  try {
    /* ------------------------------------------------------------ run 1: a live note */
    log('=== Run 1 - fresh launch, one live note ===')
    app = await App.launch('run1')

    const paths = await app.evalPanel('window.devApi.getPaths()')
    check('the app reports its storage paths', !!paths && typeof paths.notes === 'string')
    if (!paths) throw new Error('no storage paths: the storage layer failed to initialise')
    notesDir = paths.notes
    log(`  notes       ${notesDir}`)
    initialFiles = await noteIdsOnDisk(notesDir)
    log(`  notes already present before the test: ${initialFiles.length}`)

    const meta = await app.evalPanel('window.devApi.createNote()')
    created.push(meta.id)
    log(`  created id=${meta.id} ${meta.width}x${meta.height} @ ${meta.x},${meta.y}`)
    const note = await app.noteWindow(meta.id)

    /* --------------------------------------------------- the controls are present */
    log('')
    log('=== Test 1: a brand-new note starts with the default illuminated initial ===')
    const mounted = await waitForEditor(note)
    if (!mounted) log(`  diagnostic: ${JSON.stringify(await bodyDump(note), null, 2)}`)
    const controls = await initialsControls(note)
    check('the toolbar has an illuminated-initial group', controls?.group === true)
    check(
      'the three modes are offered',
      JSON.stringify(controls?.modeOptions) === JSON.stringify(MODES),
      `modes=${JSON.stringify(controls?.modeOptions)}`
    )
    check(
      'the four colour treatments are offered',
      JSON.stringify(controls?.treatmentOptions) === JSON.stringify(TREATMENTS.map((t) => t.id)),
      `treatments=${JSON.stringify(controls?.treatmentOptions)}`
    )
    check(
      'the three size presets are offered',
      JSON.stringify(controls?.sizeOptions) === JSON.stringify(SIZES),
      `sizes=${JSON.stringify(controls?.sizeOptions)}`
    )
    check(
      'the decorative faces are the bundled manuscript fonts',
      JSON.stringify(controls?.faceOptions) === JSON.stringify(FACES),
      `faces=${JSON.stringify(controls?.faceOptions)}`
    )
    check('a preview of the initial is shown', controls?.preview === true)
    check(
      'the controls show the default settings',
      controls?.mode === 'note' &&
        controls?.treatment === 'red-gold' &&
        controls?.size === 'medium' &&
        controls?.face === 'medievalsharp',
      `mode=${controls?.mode} treatment=${controls?.treatment} size=${controls?.size} face=${controls?.face}`
    )

    await app.settle()
    let file = await readNoteFile(notesDir, meta.id)
    check(
      'the note stored the default settings in style.illuminatedInitials',
      JSON.stringify(storedInitials(file)) === JSON.stringify(DEFAULT_INITIALS),
      `style=${JSON.stringify(file.style)}`
    )
    check(
      'the seeded text is untouched by the default initial',
      textOf(file.content) === DEFAULT_NOTE_TEXT,
      `text=${q(textOf(file.content))}`
    )

    let drawn = await initialSnapshot(note)
    check('the note draws exactly one illuminated initial', drawn?.length === 1, `count=${drawn?.length}`)
    check('the initial is the note\u2019s first letter', drawn?.[0]?.letter === 'H', `letter=${q(drawn?.[0]?.letter)}`)
    check(
      'the initial carries its treatment, size and face classes',
      drawn?.[0]?.classes ===
        ['illuminated-initial', 'illuminated-initial--medievalsharp', 'illuminated-initial--medium', 'illuminated-initial--red-gold']
          .sort()
          .join(' '),
      `classes=${q(drawn?.[0]?.classes)}`
    )
    check(
      'the drawn text is the paragraph \u2013 the letter was never duplicated',
      (await editorText(note)) === DEFAULT_NOTE_TEXT,
      `rendered=${q(await editorText(note))}`
    )
    check(
      'the initial is an ordinary inline run, so the caret can sit before, in and after it',
      drawn?.[0]?.display === 'inline',
      `display=${drawn?.[0]?.display}`
    )

    /* ----------------------------------------------------- toolbar is not a drag */
    log('')
    log('=== Test 2: the toolbar and the text must never start a window drag ===')
    check('the initials controls are not inside the heading drag surface', controls?.inHeader === false)
    const beforePos = await readWindowPos(note)

    // Attempt to drag from toolbar
    const toolbarGrab = await note.evaluate(`(() => { const el = document.querySelector('.format-toolbar__label'); return el ? { x: Math.round(el.getBoundingClientRect().left) + 2, y: Math.round(el.getBoundingClientRect().top) + 2 } : null })()`)
    if (toolbarGrab) {
      await note.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: toolbarGrab.x, y: toolbarGrab.y, button: 'none', buttons: 0 })
      await note.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: toolbarGrab.x, y: toolbarGrab.y, button: 'left', buttons: 1, clickCount: 1 })
      await note.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: toolbarGrab.x + 10, y: toolbarGrab.y + 10, button: 'left', buttons: 1 })
      await note.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: toolbarGrab.x + 10, y: toolbarGrab.y + 10, button: 'left', buttons: 0, clickCount: 1 })
      await sleep(100)
    }
    const afterToolbarPos = await readWindowPos(note)

    // Attempt to drag from editor
    const editorGrab = await note.evaluate(`(() => { const el = document.querySelector('.note-editor__content'); return el ? { x: Math.round(el.getBoundingClientRect().left) + 20, y: Math.round(el.getBoundingClientRect().top) + 20 } : null })()`)
    if (editorGrab) {
      await note.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: editorGrab.x, y: editorGrab.y, button: 'none', buttons: 0 })
      await note.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: editorGrab.x, y: editorGrab.y, button: 'left', buttons: 1, clickCount: 1 })
      await note.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: editorGrab.x + 10, y: editorGrab.y + 10, button: 'left', buttons: 1 })
      await note.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: editorGrab.x + 10, y: editorGrab.y + 10, button: 'left', buttons: 0, clickCount: 1 })
      await sleep(100)
    }
    const afterEditorPos = await readWindowPos(note)

    // The heading's own drag surface: the title field and the buttons are meant to swallow
    // the press, so the pad band of the heading itself is pressed instead.
    const grab = await dragPointOnHeader(note)
    check('the heading still exposes a drag surface', !!grab, `point=${JSON.stringify(grab)}`)
    if (grab) {
      await note.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: grab.x, y: grab.y, button: 'none', buttons: 0 })
      await note.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: grab.x, y: grab.y, button: 'left', buttons: 1, clickCount: 1 })
      await note.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: grab.x + 10, y: grab.y + 10, button: 'left', buttons: 1 })
      await note.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: grab.x + 10, y: grab.y + 10, button: 'left', buttons: 0, clickCount: 1 })
      await sleep(100)
    }
    const afterHeaderPos = await readWindowPos(note)

    const toolbarMoved = afterToolbarPos.x !== beforePos.x || afterToolbarPos.y !== beforePos.y
    const editorMoved = afterEditorPos.x !== afterToolbarPos.x || afterEditorPos.y !== afterToolbarPos.y
    const headerMoved = afterHeaderPos.x !== afterEditorPos.x || afterHeaderPos.y !== afterEditorPos.y

    check(
      'pressing the initial controls does not begin a drag',
      !toolbarMoved,
      `moved: ${toolbarMoved}`
    )
    check(
      'pressing the text does not begin a drag',
      !editorMoved,
      `moved: ${editorMoved}`
    )
    check(
      'pressing the heading does begin a drag (so the note can still be moved)',
      headerMoved,
      `moved: ${headerMoved}`
    )

    /* ------------------------------------------------------------ modes, on a live note */
    log('')
    log('=== Test 3: the three modes, driven through the real toolbar ===')
    check('the editor can be focused for typing', (await focusEditor(note)) === true)
    await selectAll(note)
    await typeText(note, 'Hear ye')
    await app.settle()
    file = await readNoteFile(notesDir, meta.id)
    check('the typed words reached the note file', textOf(file.content) === 'Hear ye', `text=${q(textOf(file.content))}`)

    await chooseOption(note, 'select[aria-label="Illuminated initial"]', 'off')
    await sleep(400)
    drawn = await initialSnapshot(note)
    check('mode "off" draws no initial at all', drawn?.length === 0, `count=${drawn?.length}`)
    check('and the appearance controls are hidden while it is off', (await initialsControls(note))?.treatment === null)
    check('mode "off" left the text alone', (await editorText(note)) === 'Hear ye')
    await app.settle()
    file = await readNoteFile(notesDir, meta.id)
    check('mode "off" was stored without touching the text', storedInitials(file)?.mode === 'off', `style=${JSON.stringify(file.style)}`)
    check('the text is still "Hear ye" on disk', textOf(file.content) === 'Hear ye')
    const offBytes = await screenshot(note, 'phase5-mode-off.png')
    check('a screenshot of mode "off" was captured', offBytes > 3000, `${offBytes} bytes`)

    await chooseOption(note, 'select[aria-label="Illuminated initial"]', 'note')
    await sleep(400)
    drawn = await initialSnapshot(note)
    check('mode "note" draws exactly one initial, however long the note is', drawn?.length === 1, `count=${drawn?.length}`)
    check('and it is the note\u2019s first letter', drawn?.[0]?.letter === 'H', `letter=${q(drawn?.[0]?.letter)}`)
    check('the appearance controls came back', (await initialsControls(note))?.treatment === 'red-gold')
    await app.settle()
    file = await readNoteFile(notesDir, meta.id)
    check('mode "note" was stored', storedInitials(file)?.mode === 'note', `style=${JSON.stringify(file.style)}`)
    check('changing the mode did not change the text on disk', textOf(file.content) === 'Hear ye')
    const noteBytes = await screenshot(note, 'phase5-mode-note.png')
    check('a screenshot of mode "note" was captured', noteBytes > 3000, `${noteBytes} bytes`)

    /* --------------------------------------------------------- the colour treatments */
    log('')
    log('=== Test 4: the four colour treatments ===')
    for (const treatment of TREATMENTS) {
      await chooseOption(note, 'select[aria-label="Initial colour treatment"]', treatment.id)
      await sleep(350)
      const one = (await initialSnapshot(note))?.[0]
      check(
        `the "${treatment.label}" treatment paints the letter and its rule`,
        one?.classes.includes(`illuminated-initial--${treatment.id}`) &&
          one?.colour === hexToRgb(treatment.colour) &&
          one?.borderColour === hexToRgb(treatment.accent),
        `colour=${one?.colour} border=${one?.borderColour}`
      )
      check(`the "${treatment.label}" treatment left the text alone`, (await editorText(note)) === 'Hear ye')
      await app.settle()
      file = await readNoteFile(notesDir, meta.id)
      check(
        `the "${treatment.label}" treatment is stored on the note, not in the text`,
        storedInitials(file)?.treatment === treatment.id && textOf(file.content) === 'Hear ye',
        `treatment=${storedInitials(file)?.treatment}`
      )
      const bytes = await screenshot(note, `phase5-treatment-${treatment.id}.png`)
      check(`a screenshot of "${treatment.label}" was captured`, bytes > 3000, `${bytes} bytes`)
    }

    /* ------------------------------------------------------------ size and lettering */
    log('')
    log('=== Test 5: the size presets and the decorative faces ===')
    const sizesSeen = {}
    for (const size of SIZES) {
      await chooseOption(note, 'select[aria-label="Initial size"]', size)
      await sleep(350)
      const one = (await initialSnapshot(note))?.[0]
      sizesSeen[size] = one?.fontSize
      check(
        `the "${size}" size is applied and drawn larger than the body text`,
        one?.classes.includes(`illuminated-initial--${size}`) && (one?.fontSize ?? 0) > 16,
        `fontSize=${one?.fontSize}px classes=${q(one?.classes)}`
      )
    }
    check(
      'the three sizes really are ordered small < medium < large',
      sizesSeen.small < sizesSeen.medium && sizesSeen.medium < sizesSeen.large,
      `small=${sizesSeen.small} medium=${sizesSeen.medium} large=${sizesSeen.large}`
    )
    await chooseOption(note, 'select[aria-label="Initial size"]', 'medium')
    await sleep(300)

    for (const face of FACES) {
      await chooseOption(note, 'select[aria-label="Initial lettering"]', face)
      await sleep(350)
      const one = (await initialSnapshot(note))?.[0]
      check(
        `the "${FACE_FAMILIES[face]}" lettering is applied`,
        one?.classes.includes(`illuminated-initial--${face}`) &&
          (one?.fontFamily ?? '').includes(FACE_FAMILIES[face]),
        `fontFamily=${q(one?.fontFamily)}`
      )
      check(`the "${FACE_FAMILIES[face]}" lettering left the text alone`, (await editorText(note)) === 'Hear ye')
    }

    /* ----------------------------------------------------- editing, driven for real */
    log('')
    log('=== Test 6: the initial follows the text, and the decoration never changes it ===')
    await chooseOption(note, 'select[aria-label="Initial lettering"]', 'medievalsharp')
    await sleep(300)
    await focusEditor(note)
    await selectAll(note)
    await typeText(note, 'By your leave')
    await sleep(250)
    drawn = await initialSnapshot(note)
    check('retyping the opening word moves the initial to the new first letter', drawn?.[0]?.letter === 'B', `letter=${q(drawn?.[0]?.letter)}`)
    check('the retyped text is exactly what was typed', (await editorText(note)) === 'By your leave', `rendered=${q(await editorText(note))}`)
    await app.settle()
    file = await readNoteFile(notesDir, meta.id)
    check(
      'the stored document is the typed text and nothing else',
      textOf(file.content) === 'By your leave' && allTextNodes(file.content).length === 1,
      `text=${q(textOf(file.content))} nodes=${allTextNodes(file.content).length}`
    )
    check(
      'the stored document carries no mark added by the decoration',
      (allTextNodes(file.content)[0]?.marks ?? []).length === 0,
      `marks=${JSON.stringify(allTextNodes(file.content)[0]?.marks ?? [])}`
    )

    // Selecting everything and deleting it must leave an empty but valid note, with no
    // orphaned decoration.
    await focusEditor(note)
    await selectAll(note)
    await pressKey(note, 'Backspace', 'Backspace', 8)
    await sleep(250)
    check('deleting the whole note leaves no decoration behind', (await initialSnapshot(note))?.length === 0)
    await app.settle()
    file = await readNoteFile(notesDir, meta.id)
    check(
      'the emptied note is still a valid document with one empty paragraph',
      file.content?.type === 'doc' &&
        file.content.content?.length === 1 &&
        file.content.content[0].type === 'paragraph' &&
        textOf(file.content) === '',
      `content=${JSON.stringify(file.content)}`
    )
    await focusEditor(note)
    await selectAll(note)
    await typeText(note, 'Hear ye')
    await app.settle()

    /* ------------------------------------------- a distinctive config, then a restart */
    log('')
    log('=== Test 7: a chosen appearance survives closing and reopening ===')
    await chooseOption(note, 'select[aria-label="Whole-note ink colour"]', MANUSCRIPT_BLUE_HEX)
    await sleep(250)
    await chooseOption(note, 'select[aria-label="Initial colour treatment"]', 'blue-gold')
    await sleep(250)
    await chooseOption(note, 'select[aria-label="Initial size"]', 'large')
    await sleep(250)
    await chooseOption(note, 'select[aria-label="Initial lettering"]', 'im-fell-english')
    await sleep(400)
    await app.settle()
    file = await readNoteFile(notesDir, meta.id)
    check(
      'the chosen appearance is stored on the note',
      JSON.stringify(storedInitials(file)) ===
        JSON.stringify({ mode: 'note', treatment: 'blue-gold', size: 'large', face: 'im-fell-english' }),
      `illuminatedInitials=${JSON.stringify(storedInitials(file))}`
    )
    check('the whole-note ink is stored beside it', file.style?.inkColour === MANUSCRIPT_BLUE_HEX, `style=${JSON.stringify(file.style)}`)
    check('choosing an appearance never changed the text', textOf(file.content) === 'Hear ye')
    const liveBytes = await screenshot(note, 'phase5-chosen-appearance.png')
    check('a screenshot of the chosen appearance was captured', liveBytes > 3000, `${liveBytes} bytes`)

    await app.evalPanel(`window.devApi.closeNote(${q(meta.id)})`)
    await sleep(1000)
    check('the note window is gone', !(await app.noteWindows()).some((w) => w.id === meta.id))
    check('the note file survived the close', (await noteIdsOnDisk(notesDir)).includes(meta.id))

    /* ------------------------------------------------------------- write the fixtures */
    log('')
    log('=== Test 8: fixtures for notes written before and around this phase ===')
    const now = new Date().toISOString()
    const writeFixture = async (name, body) => {
      const id = `note-${randomUUID()}`
      const path = join(notesDir, `${id}${NOTE_SUFFIX}`)
      await writeFile(path, JSON.stringify({ id, schemaVersion: 1, title: name, x: 60, y: 60, width: 340, height: 260, displayOnStartup: false, createdAt: now, updatedAt: now, ...body }), 'utf8')
      fixturePaths.push(path)
      return id
    }

    fixtures.mixed = await writeFixture('A Phase 4 parchment', {
      content: mixedDoc(),
      style: { inkColour: MANUSCRIPT_BLUE_HEX, fontFamily: EB_GARAMOND_STACK }
    })
    fixtures.listFirst = await writeFixture('A Phase 3 parchment', { content: listFirstDoc() })
    fixtures.malformed = await writeFixture('A damaged parchment', {
      content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Bewitched' }] }] },
      style: { illuminatedInitials: { mode: 'chartreuse', treatment: 12, size: null }, inkColour: PALETTE_GOLD_HEX }
    })
    fixtures.reserved = await writeFixture('A very old parchment', {
      content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Nought' }] }] },
      style: { illuminatedInitials: false }
    })
    // An older note whose style is *not* an object at all must not break loading either.
    fixtures.noStyle = await writeFixture('A bare parchment', {
      content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Marble' }] }] },
      style: { illuminatedInitials: 'yes please' }
    })
    log(`  fixtures: ${Object.values(fixtures).join(', ')}`)

    /* ---------------------------------------------------------------- restart */
    log('')
    log('=== Test 9: restart the application ===')
    await app.stop()
    app = await App.launch('run2')
    const loaded = await app.evalPanel('window.devApi.listNotes()')
    check('every fixture was loaded into memory', Object.values(fixtures).every((id) => loaded.some((n) => n.id === id)), `ids=${loaded.length}`)

    /* -------------------------------------------------- the live note, after a restart */
    log('')
    log('=== Test 10: the live note reopens with its chosen initial ===')
    await app.evalPanel(`window.devApi.openNote(${q(meta.id)})`)
    await sleep(1500)
    const reopened = await app.noteWindow(meta.id)
    await waitForEditor(reopened)
    const reopenedControls = await initialsControls(reopened)
    check(
      'the toolbar reopened showing the chosen settings',
      reopenedControls?.mode === 'note' &&
        reopenedControls?.treatment === 'blue-gold' &&
        reopenedControls?.size === 'large' &&
        reopenedControls?.face === 'im-fell-english',
      `mode=${reopenedControls?.mode} treatment=${reopenedControls?.treatment} size=${reopenedControls?.size} face=${reopenedControls?.face}`
    )
    const reopenedDrawn = await initialSnapshot(reopened)
    check(
      'the initial is redrawn with the chosen appearance',
      reopenedDrawn?.length === 1 &&
        reopenedDrawn[0].letter === 'H' &&
        reopenedDrawn[0].colour === hexToRgb('#23456b') &&
        reopenedDrawn[0].fontFamily.includes('IM Fell English'),
      `initial=${JSON.stringify(reopenedDrawn?.[0])}`
    )
    check('the text survived the restart unchanged', (await editorText(reopened)) === 'Hear ye', `rendered=${q(await editorText(reopened))}`)
    check('the whole-note ink survived too', (await noteInk(reopened)) === hexToRgb(MANUSCRIPT_BLUE_HEX))

    /* ------------------------------------------------- the mixed fixture: all modes */
    log('')
    log('=== Test 11: modes and treatments on a note with paragraphs and a list ===')
    await app.evalPanel(`window.devApi.openNote(${q(fixtures.mixed)})`)
    await sleep(1500)
    const mixed = await app.noteWindow(fixtures.mixed)
    await waitForEditor(mixed)
    const mixedControls = await initialsControls(mixed)
    check(
      'a Phase 4 note with no illuminated initial reads as the defaults',
      mixedControls?.mode === 'note' && mixedControls?.treatment === 'red-gold' && mixedControls?.size === 'medium' && mixedControls?.face === 'medievalsharp',
      `mode=${mixedControls?.mode} treatment=${mixedControls?.treatment}`
    )
    let mixedDrawn = await initialSnapshot(mixed)
    check('it draws the note\u2019s first letter', mixedDrawn?.length === 1 && mixedDrawn[0].letter === 'H', `letters=${JSON.stringify(mixedDrawn?.map((d) => d.letter))}`)
    check(
      'every word of the older note is still there',
      (await editorText(mixed)) === 'Hear yeoatsaleBye now',
      `rendered=${q(await editorText(mixed))}`
    )
    check('the older note kept its own ink', (await noteInk(mixed)) === hexToRgb(MANUSCRIPT_BLUE_HEX))

    await chooseOption(mixed, 'select[aria-label="Illuminated initial"]', 'paragraph')
    await sleep(450)
    mixedDrawn = await initialSnapshot(mixed)
    check(
      'mode "paragraph" draws one initial per text block, lists included',
      JSON.stringify(mixedDrawn?.map((d) => d.letter)) === JSON.stringify(['H', 'o', 'a', 'B']),
      `letters=${JSON.stringify(mixedDrawn?.map((d) => d.letter))}`
    )
    check('the empty paragraph produced no broken decoration', !mixedDrawn?.some((d) => d.letter === ''))
    check('the paragraph mode left the text alone', (await editorText(mixed)) === 'Hear yeoatsaleBye now')
    const paragraphBytes = await screenshot(mixed, 'phase5-mode-paragraph.png')
    check('a screenshot of mode "paragraph" was captured', paragraphBytes > 3000, `${paragraphBytes} bytes`)
    await app.settle()
    let mixedFile = await readNoteFile(notesDir, fixtures.mixed)
    check(
      'the list is still structurally valid TipTap JSON',
      allTypes(mixedFile.content).has('bulletList') && allTypes(mixedFile.content).has('listItem'),
      `types=${JSON.stringify([...allTypes(mixedFile.content)])}`
    )
    check('the paragraph mode is stored on the note', storedInitials(mixedFile)?.mode === 'paragraph')
    check('the whole document text is unchanged on disk', textOf(mixedFile.content) === 'Hear yeoatsaleBye now')
    check('and the note kept its ink', mixedFile.style?.inkColour === MANUSCRIPT_BLUE_HEX, `style=${JSON.stringify(mixedFile.style)}`)

    /* ------------------------------------------------------- the list-first fixture */
    log('')
    log('=== Test 12: a note that begins with a list ===')
    await app.evalPanel(`window.devApi.openNote(${q(fixtures.listFirst)})`)
    await sleep(1500)
    const listed = await app.noteWindow(fixtures.listFirst)
    await waitForEditor(listed)
    let listedDrawn = await initialSnapshot(listed)
    check(
      'the note\u2019s first letter is found inside the first list item',
      listedDrawn?.length === 1 && listedDrawn[0].letter === 'o',
      `letters=${JSON.stringify(listedDrawn?.map((d) => d.letter))}`
    )
    const listedShape = await listed.evaluate(
      `(() => { const c = document.querySelector('.note-editor__content'); return { ul: c.querySelectorAll('ul').length, li: c.querySelectorAll('li').length, text: c.textContent } })()`
    )
    check('the list renders as a real list', listedShape?.ul === 1 && listedShape?.li === 2, `ul=${listedShape?.ul} li=${listedShape?.li}`)
    check('every word is present', listedShape?.text === 'oatsaleFarewell', `text=${q(listedShape?.text)}`)
    await chooseOption(listed, 'select[aria-label="Illuminated initial"]', 'paragraph')
    await sleep(450)
    listedDrawn = await initialSnapshot(listed)
    check(
      'the per-paragraph mode decorates each list item too',
      JSON.stringify(listedDrawn?.map((d) => d.letter)) === JSON.stringify(['o', 'a', 'F']),
      `letters=${JSON.stringify(listedDrawn?.map((d) => d.letter))}`
    )
    check('and the text is unchanged', (await editorText(listed)) === 'oatsaleFarewell')

    /* --------------------------------------------------------- invalid settings */
    log('')
    log('=== Test 13: unusable settings fall back rather than breaking a note ===')
    await app.evalPanel(`window.devApi.openNote(${q(fixtures.malformed)})`)
    await sleep(1500)
    const malformed = await app.noteWindow(fixtures.malformed)
    await waitForEditor(malformed)
    const malformedControls = await initialsControls(malformed)
    check(
      'a malformed setting reads as the defaults',
      malformedControls?.mode === 'note' && malformedControls?.treatment === 'red-gold' && malformedControls?.size === 'medium' && malformedControls?.face === 'medievalsharp',
      `mode=${malformedControls?.mode} treatment=${malformedControls?.treatment} size=${malformedControls?.size} face=${malformedControls?.face}`
    )
    check(
      'the note still opens with its words and draws its initial',
      (await editorText(malformed)) === 'Bewitched' && (await initialSnapshot(malformed))?.[0]?.letter === 'B',
      `rendered=${q(await editorText(malformed))}`
    )
    check('and it kept the style fields it did have', (await noteInk(malformed)) === hexToRgb(PALETTE_GOLD_HEX))
    await app.settle()
    const malformedFile = await readNoteFile(notesDir, fixtures.malformed)
    check(
      'a malformed initial did not cost the note its other style fields',
      malformedFile.style?.inkColour === PALETTE_GOLD_HEX && textOf(malformedFile.content) === 'Bewitched',
      `style=${JSON.stringify(malformedFile.style)}`
    )

    /* ------------------------------------------------------- the reserved boolean */
    log('')
    log('=== Test 14: the reserved true/false initial of an older note is still read ===')
    await app.evalPanel(`window.devApi.openNote(${q(fixtures.reserved)})`)
    await sleep(1500)
    const reserved = await app.noteWindow(fixtures.reserved)
    await waitForEditor(reserved)
    check(
      'the reserved "false" still means no initial',
      (await initialsControls(reserved))?.mode === 'off' && (await initialSnapshot(reserved))?.length === 0,
      `mode=${(await initialsControls(reserved))?.mode}`
    )
    check('and its text is untouched', (await editorText(reserved)) === 'Nought')

    /* ------------------------------------------------------- an unusable style value */
    log('')
    log('=== Test 15: an unreadable style value is ignored, not fatal ===')
    await app.evalPanel(`window.devApi.openNote(${q(fixtures.noStyle)})`)
    await sleep(1500)
    const noStyle = await app.noteWindow(fixtures.noStyle)
    await waitForEditor(noStyle)
    check(
      'a note whose initial value is a stray string still opens with the defaults',
      (await initialsControls(noStyle))?.mode === 'note' &&
        (await initialSnapshot(noStyle))?.[0]?.letter === 'M' &&
        (await editorText(noStyle)) === 'Marble',
      `mode=${(await initialsControls(noStyle))?.mode} rendered=${q(await editorText(noStyle))}`
    )

    /* --------------------------------------------------- independent per-note settings */
    log('')
    log('=== Test 16: two notes keep their own illuminated initial ===')
    await chooseOption(listed, 'select[aria-label="Initial colour treatment"]', 'green-gold')
    await sleep(400)
    await app.settle()
    const listedFile = await readNoteFile(notesDir, fixtures.listFirst)
    mixedFile = await readNoteFile(notesDir, fixtures.mixed)
    check(
      'the first note kept its own treatment and mode',
      storedInitials(mixedFile)?.mode === 'paragraph' && storedInitials(mixedFile)?.treatment.includes('red-gold'),
      `first=${JSON.stringify(storedInitials(mixedFile))}`
    )
    check(
      'the second note kept its own treatment and mode',
      storedInitials(listedFile)?.mode === 'paragraph' && storedInitials(listedFile)?.treatment === 'green-gold',
      `second=${JSON.stringify(storedInitials(listedFile))}`
    )
    check(
      'changing one note did not change the other\u2019s text',
      textOf(mixedFile.content) === 'Hear yeoatsaleBye now' && textOf(listedFile.content) === 'oatsaleFarewell'
    )
    check(
      'and each note still keeps its own list structure',
      allTypes(mixedFile.content).has('bulletList') && allTypes(listedFile.content).has('bulletList')
    )

    /* ---------------------------------------------------------------- no errors */
    log('')
    log('=== Test 17: nothing was reported as a storage failure ===')
    const reports = await app.evalPanel('window.devApi.getReports()')
    log(`  load errors: ${JSON.stringify(reports.loadErrors)}`)
    log(`  save errors: ${JSON.stringify(reports.saveErrors)}`)
    check('no save failures were reported', reports.saveErrors.length === 0)
    check('no load failures were reported', reports.loadErrors.length === 0, JSON.stringify(reports.loadErrors))

    /* --------------------------------------------------------------- cleanup */
    log('')
    log('=== Cleanup: remove the notes this harness created ===')
    for (const id of created) {
      try {
        await app.evalPanel(`window.devApi.deleteNote(${q(id)}, true)`)
      } catch {
        /* the note may already be gone */
      }
    }
    for (const path of fixturePaths) await rm(path, { force: true })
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
    for (const path of fixturePaths) await rm(path, { force: true }).catch(() => {})
    if (app) {
      for (const id of created) {
        try {
          await app.evalPanel(`window.devApi.deleteNote(${q(id)}, true)`)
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
