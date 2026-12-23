#!/usr/bin/env node
/**
 * Phase 4 verification harness for Medieval Sticky Notes.
 *
 * Drives the *real* built application (`npx electron .`) through the Phase 4 test plan:
 * a rich-text editor inside a desktop-attached parchment note, whose document is stored
 * as TipTap JSON by the Phase 3 autosave queue.
 *
 * Where the Phase 3 harness invoked everything through the preload bridge, this harness
 * has to reach *into* the note window, so it uses Chromium's remote debugging protocol
 * directly:
 *
 *  - real mouse presses (`Input.dispatchMouseEvent`) drive the toolbar buttons, so the
 *    `keepSelection` behaviour is genuinely exercised, and
 *  - real text input (`Input.insertText`) and a real Ctrl+A drive the editor, so the
 *    document under test is one a user could actually have typed.
 *
 * Every claim is then checked independently against the JSON file on disk, which is the
 * artefact the next application launch reads - the harness cannot pass just because the
 * UI *says* it saved something.
 *
 * Usage:
 *   node scripts/verify-phase4.mjs
 *
 * Notes:
 *  - The harness only ever deletes notes it created itself.
 *  - A full transcript is written to scripts/phase4-results.txt.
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
const PORT = 9334
const DEBUG_URL = `http://127.0.0.1:${PORT}`
const TRANSCRIPT = join(ROOT, 'scripts', 'phase4-results.txt')
const NOTE_SUFFIX = '.note.json'
/**
 * A profile of its own, so a Phase 4 run never disturbs a Phase 3 run's cache. Kept
 * inside the repository so the harness never writes to %APPDATA%; note storage is
 * unaffected, because it still comes from `app.getPath('documents')`.
 */
const USER_DATA_DIR = join(ROOT, '.electron-userdata-phase4')

/* The vocabulary the assertions compare against. Kept in step with
 * `src/shared/richText.ts` by copying the small, stable parts of it. */
const EB_GARAMOND_STACK = "'EB Garamond', Georgia, serif"
const VERMILION_HEX = '#9c2b1b'
const MANUSCRIPT_BLUE_HEX = '#23456b'
const DEFAULT_INK_HEX = '#2b1d0e'
const FONT_IDS = ['georgia', 'eb-garamond', 'cormorant-garamond', 'im-fell-english', 'medievalsharp']
const INK_HEXES = ['#2b1d0e', '#4a2c12', '#9c2b1b', '#23456b', '#2f5d3a', '#8a6a1f', '#5a2f63', '#6b6156']
/**
 * The text `createNote()` seeds a fresh note with (`DEFAULT_NOTE_TEXT` in
 * `src/main/windows/noteManager.ts`). A brand-new note is deliberately not blank paper, so
 * the checks below assert the seed is there rather than expecting an empty document.
 */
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

/** The text of a stored document, including a list's items. */
function textOf(doc) {
  return allTextNodes(doc)
    .map((node) => node.text)
    .join('')
}

/** The `textStyle` attributes of the first text node, or `{}`. */
function textStyleOf(doc) {
  const node = allTextNodes(doc)[0]
  const mark = (node?.marks ?? []).find((entry) => entry.type === 'textStyle')
  return mark?.attrs ?? {}
}

/** Every mark type on the first text node, sorted. */
function markTypesOf(doc) {
  return (allTextNodes(doc)[0]?.marks ?? []).map((mark) => mark.type).sort()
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
  const box = await rectOf(cdp, selector)
  if (!box) throw new Error(`no element matches ${q(selector)} ${note}`)
  await pressPoint(cdp, box.x, box.y)
}

/** A real left press-and-release at a viewport point. */
async function pressPoint(cdp, x, y) {
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x,
    y,
    button: 'none',
    buttons: 0
  })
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
 * The heading is a strip: its title field and its buttons deliberately swallow the press
 * (`stopPropagation`), and the invisible resize handles are laid over the note's edges
 * (`z-index: 3`), so the free band has to be *found* rather than assumed. The scan tests
 * candidate points against `elementFromPoint` until one belongs to the header itself.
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
  await sleep(200)
}

/** A real Ctrl+A, which the editor's own keymap turns into "select all". */
async function selectAll(cdp) {
  const base = { modifiers: 2, key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65 }
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
  await sleep(180)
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

/** Which controls the toolbar actually rendered. */
function toolbarSnapshot(cdp) {
  return cdp.evaluate(`(() => {
    const has = (label) => !!document.querySelector('button[aria-label="' + label + '"]')
    return {
      present: !!document.querySelector('.format-toolbar'),
      bold: has('Bold'),
      italic: has('Italic'),
      underline: has('Underline'),
      strike: has('Strikethrough'),
      bullet: has('Bullet list'),
      ordered: has('Numbered list'),
      fonts: [...document.querySelectorAll('select[aria-label="Font family"] option')].map((o) => o.value),
      inks: [...document.querySelectorAll('select[aria-label="Whole-note ink colour"] option')].map((o) => o.value),
      swatches: document.querySelectorAll('.format-toolbar__swatch:not(.format-toolbar__swatch--clear)').length,
      clear: !!document.querySelector('.format-toolbar__swatch--clear'),
      pressed: [...document.querySelectorAll('.format-toolbar__button[aria-pressed="true"]')].map((b) =>
        b.getAttribute('aria-label')
      )
    }
  })()`)
}

/** What the editor is currently rendering, and the whole-note ink in force. */
function editorSnapshot(cdp) {
  return cdp.evaluate(`(() => {
    const content = document.querySelector('.note-editor__content')
    if (!content) return null
    const shell = document.querySelector('.note-editor')
    return {
      editable: content.getAttribute('contenteditable'),
      text: content.textContent,
      strong: content.querySelectorAll('strong').length,
      em: content.querySelectorAll('em').length,
      u: content.querySelectorAll('u').length,
      s: content.querySelectorAll('s').length,
      ul: content.querySelectorAll('ul').length,
      ol: content.querySelectorAll('ol').length,
      li: content.querySelectorAll('li').length,
      spanStyles: [...content.querySelectorAll('span')].map((s) => s.getAttribute('style') ?? ''),
      noteColour: shell ? getComputedStyle(shell).color : null
    }
  })()`)
}

/** Reads the window position. */
function readWindowPos(cdp) {
  return cdp.evaluate(`({ x: window.screenX, y: window.screenY })`)
}

/**
 * Wait for the editor to mount.
 *
 * The editor is created after the first paint (`immediatelyRender: false`), so the note body
 * is briefly empty when its window first opens.
 */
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

const EB_GARAMOND_NEEDLE = 'EB Garamond'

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

  /** The debug channel for one note, waiting for its window to appear. */
  async noteWindow(id, timeoutMs = 12000) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const targets = await listTargets()
      const pages = targets.filter(
        (t) => t.type === 'page' && t.url.includes('index.html') && !t.url.includes('panel=1')
      )
      for (const target of pages) {
        const cdp = await Cdp.connect(target.webSocketDebuggerUrl)
        this.extra.push(cdp)
        const found = await cdp.evaluate(
          `(async () => { const s = await window.noteApi.getState(); return s ? s.note.id : null })()`
        )
        if (found === id) return cdp
        // Not the note being waited for: drop the channel again so none are leaked.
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

/* ---------------------------------------------------------------- the checklist */

async function main() {
  log('Medieval Sticky Notes - Phase 4 verification harness')
  log(`date:        ${new Date().toISOString()}`)
  log(`platform:    ${os.type()} ${os.release()} (build ${os.version?.().split(' ').pop() ?? '?'})`)
  log(`node:        ${process.version}`)
  log(`electron:    ${electronPath}`)
  log('')

  const created = []
  let fixtureId = null
  let fixturePath = null
  let app = null
  let notesDir = null
  let initialFiles = []

  try {
    /* ------------------------------------------------------------ run 1: typing */
    log('=== Run 1 - fresh launch, one rich-text note ===')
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

    /* ----------------------------------------------------- the editor and toolbar */
    log('')
    log('=== Test 1: the note window contains an editor and a formatting toolbar ===')
    const mounted = await waitForEditor(note)
    if (!mounted) log(`  diagnostic: ${JSON.stringify(await bodyDump(note), null, 2)}`)
    const snap = await editorSnapshot(note)
    check('the note renders a rich-text editor', !!snap, JSON.stringify(snap))
    check('the editor is editable', snap && snap.editable === 'true', `contenteditable=${snap?.editable}`)
    check(
      'a brand-new note opens with the seeded parchment text',
      (snap?.text ?? '').includes(DEFAULT_NOTE_TEXT),
      `text=${q(snap?.text ?? '')}`
    )

    const bar = await toolbarSnapshot(note)
    check('the formatting toolbar is present', bar?.present === true)
    check('toolbar has Bold', bar?.bold === true)
    check('toolbar has Italic', bar?.italic === true)
    check('toolbar has Underline', bar?.underline === true)
    check('toolbar has Strikethrough', bar?.strike === true)
    check('toolbar has a bullet-list control', bar?.bullet === true)
    check('toolbar has a numbered-list control', bar?.ordered === true)
    check(
      'the font list offers every bundled manuscript face plus the Georgia default',
      JSON.stringify(bar?.fonts) === JSON.stringify(FONT_IDS),
      `fonts=${JSON.stringify(bar?.fonts)}`
    )
    check(
      'the whole-note ink list offers the eight named inks',
      JSON.stringify(bar?.inks) === JSON.stringify(INK_HEXES),
      `inks=${JSON.stringify(bar?.inks)}`
    )
    check('there are eight selection-ink swatches', bar?.swatches === 8, `swatches=${bar?.swatches}`)
    check('there is a "return to note ink" swatch', bar?.clear === true)

    /* ----------------------------------------------------- toolbar is not a drag */
    log('')
    log('=== Test 2: the toolbar and the text must never start a window drag ===')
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
    check('the heading exposes a drag surface', !!grab, `point=${JSON.stringify(grab)}`)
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
      'pressing the toolbar does not begin a drag',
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

    /* ------------------------------------------------------------------ typing */
    log('')
    log('=== Test 3: typing text and formatting it with the real toolbar ===')
    check('the editor can be focused for typing', (await focusEditor(note)) === true)
    // Select the seeded text first, so the typed words *replace* it (inserting over a
    // selection swaps the text, exactly as it does in any editor).
    await selectAll(note)
    await typeText(note, 'Hear ye')
    await app.settle()
    let file = await readNoteFile(notesDir, meta.id)
    check('the typed words reached the note file', textOf(file.content) === 'Hear ye', `text=${q(textOf(file.content))}`)
    check(
      'the saved content is structured TipTap JSON, not an HTML string',
      file.content?.type === 'doc' && Array.isArray(file.content.content),
      `content.type=${file.content?.type}`
    )
    check('typing alone adds no marks', markTypesOf(file.content).length === 0, `marks=${JSON.stringify(markTypesOf(file.content))}`)

    const markSteps = [
      ['Bold', 'bold'],
      ['Italic', 'italic'],
      ['Underline', 'underline'],
      ['Strikethrough', 'strike']
    ]
    for (const [label, mark] of markSteps) {
      await selectAll(note)
      await pressAt(note, `button[aria-label=${q(label)}]`, `(${label})`)
      await app.settle()
      file = await readNoteFile(notesDir, meta.id)
      check(
        `${label} pressed on the selection is stored as a "${mark}" mark`,
        markTypesOf(file.content).includes(mark),
        `marks=${JSON.stringify(markTypesOf(file.content))}`
      )
    }
    check(
      'all four text marks are kept together',
      JSON.stringify(markTypesOf(file.content)) === JSON.stringify(['bold', 'italic', 'strike', 'underline']),
      `marks=${JSON.stringify(markTypesOf(file.content))}`
    )
    const active = await toolbarSnapshot(note)
    check(
      'the toolbar reports the active marks',
      ['Bold', 'Italic', 'Underline', 'Strikethrough'].every((l) => (active?.pressed ?? []).includes(l)),
      `pressed=${JSON.stringify(active?.pressed)}`
    )

    /* ------------------------------------------------------------------- lists */
    log('')
    log('=== Test 4: bullet and numbered lists ===')
    await selectAll(note)
    await pressAt(note, 'button[aria-label="Bullet list"]')
    await app.settle()
    file = await readNoteFile(notesDir, meta.id)
    check(
      'the bullet-list control wraps the paragraph in a bulletList',
      allTypes(file.content).has('bulletList') && allTypes(file.content).has('listItem'),
      `types=${JSON.stringify([...allTypes(file.content)])}`
    )
    check('the words survive being listed', textOf(file.content) === 'Hear ye', `text=${q(textOf(file.content))}`)

    await selectAll(note)
    await pressAt(note, 'button[aria-label="Numbered list"]')
    await app.settle()
    file = await readNoteFile(notesDir, meta.id)
    check(
      'the numbered-list control converts it to an orderedList',
      allTypes(file.content).has('orderedList') && !allTypes(file.content).has('bulletList'),
      `types=${JSON.stringify([...allTypes(file.content)])}`
    )
    check('the marks survived the list conversion', markTypesOf(file.content).includes('bold'))

    /* ------------------------------------------------------------------- fonts */
    log('')
    log('=== Test 5: font selection ===')
    await selectAll(note)
    const chosenFont = await chooseOption(note, 'select[aria-label="Font family"]', 'eb-garamond')
    check('the font list accepted the choice', chosenFont === 'eb-garamond', `value=${chosenFont}`)
    await app.settle()
    file = await readNoteFile(notesDir, meta.id)
    check(
      'the chosen font is stored on the text as a fontFamily attribute',
      textStyleOf(file.content).fontFamily === EB_GARAMOND_STACK,
      `fontFamily=${q(textStyleOf(file.content).fontFamily ?? '')}`
    )
    check('changing the font kept the bold mark', markTypesOf(file.content).includes('bold'))

    /* -------------------------------------------------------------------- ink */
    log('')
    log('=== Test 6: whole-note ink and selected-text ink are independent ===')
    const noteInk = await chooseOption(note, 'select[aria-label="Whole-note ink colour"]', MANUSCRIPT_BLUE_HEX)
    check('the note-ink list accepted the choice', noteInk === MANUSCRIPT_BLUE_HEX, `value=${noteInk}`)
    await app.settle()
    file = await readNoteFile(notesDir, meta.id)
    check(
      'the whole-note ink is stored on the note itself',
      file.style?.inkColour === MANUSCRIPT_BLUE_HEX,
      `style=${JSON.stringify(file.style)}`
    )
    check('changing the note ink did not touch the text', textOf(file.content) === 'Hear ye')
    check(
      'changing the note ink did not disturb the font on the text',
      textStyleOf(file.content).fontFamily === EB_GARAMOND_STACK
    )
    check(
      'the text still carries no colour mark of its own',
      !textStyleOf(file.content).color,
      `color=${q(String(textStyleOf(file.content).color))}`
    )

    const swatch = `button[aria-label=${q('Selection ink: Vermilion red')}]`
    await selectAll(note)
    await pressAt(note, swatch)
    await app.settle()
    file = await readNoteFile(notesDir, meta.id)
    check(
      'the selection ink is stored as a colour mark on the text',
      textStyleOf(file.content).color === VERMILION_HEX,
      `color=${q(textStyleOf(file.content).color ?? '')}`
    )
    check(
      'applying a selection ink left the whole-note ink alone',
      file.style?.inkColour === MANUSCRIPT_BLUE_HEX,
      `style=${JSON.stringify(file.style)}`
    )
    check(
      'the colour and the font share one textStyle attribute bag',
      Object.keys(textStyleOf(file.content)).sort().join(',') === 'color,fontFamily',
      `attrs=${JSON.stringify(textStyleOf(file.content))}`
    )

    /* ------------------------------------------------ clearing the selection ink */
    log('')
    log('=== Test 7: a selection colour can be removed without changing the note ===')
    await selectAll(note)
    await pressAt(note, '.format-toolbar__swatch--clear')
    await app.settle()
    file = await readNoteFile(notesDir, meta.id)
    check(
      'the selection colour mark is gone',
      !textStyleOf(file.content).color,
      `attrs=${JSON.stringify(textStyleOf(file.content))}`
    )
    check('the whole-note ink is untouched', file.style?.inkColour === MANUSCRIPT_BLUE_HEX)
    check('the font is untouched', textStyleOf(file.content).fontFamily === EB_GARAMOND_STACK)

    /* ------------------------------------------------------- closing keeps it all */
    log('')
    log('=== Test 8: closing a note keeps its rich content ===')
    const closedFile = await readNoteFile(notesDir, meta.id)
    await app.evalPanel(`window.devApi.closeNote(${q(meta.id)})`)
    await sleep(1000)
    check('the note window is gone', !(await app.noteWindows()).some((w) => w.id === meta.id))
    check(`the note file survived the close`, (await noteIdsOnDisk(notesDir)).includes(meta.id))
    const afterClose = await readNoteFile(notesDir, meta.id)
    check(
      'the saved file is byte-for-byte the content that was on screen',
      JSON.stringify(afterClose.content) === JSON.stringify(closedFile.content),
      `text=${q(textOf(afterClose.content))}`
    )

    /* ---------------------------------------------------- a Phase 3 note fixture */
    log('')
    log('=== Test 9: a note written by Phase 3 still loads and keeps its text ===')
    fixtureId = `note-${randomUUID()}`
    fixturePath = join(notesDir, `${fixtureId}${NOTE_SUFFIX}`)
    const now = new Date().toISOString()
    await writeFile(
      fixturePath,
      JSON.stringify({
        id: fixtureId,
        schemaVersion: 1,
        title: 'An older parchment',
        content: {
          type: 'doc',
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'Written before the editor existed' }] },
            { type: 'paragraph' },
            { type: 'paragraph', content: [{ type: 'text', text: 'Second line' }] }
          ]
        },
        x: 40,
        y: 40,
        width: 320,
        height: 240,
        displayOnStartup: false,
        createdAt: now,
        updatedAt: now
      }),
      'utf8'
    )

    /* -------------------------------------------------------------- restart, open */
    log('')
    log('=== Test 10: restart the application and reopen the notes ===')
    await app.stop()
    app = await App.launch('run2')

    const loaded = await app.evalPanel('window.devApi.listNotes()')
    check(
      'the Phase 3-style note was loaded into memory',
      loaded.some((n) => n.id === fixtureId),
      `ids=${loaded.length}`
    )

    await app.evalPanel(`window.devApi.openNote(${q(meta.id)})`)
    await sleep(1500)
    const reopenedCdp = await app.noteWindow(meta.id)
    const reopened = await editorSnapshot(reopenedCdp)
    check('the reopened note renders its words', (reopened?.text ?? '').includes('Hear ye'), `text=${q(reopened?.text ?? '')}`)
    check('the reopened note renders the bold mark', (reopened?.strong ?? 0) >= 1, `strong=${reopened?.strong}`)
    check('the reopened note renders the italic mark', (reopened?.em ?? 0) >= 1, `em=${reopened?.em}`)
    check('the reopened note renders the underline mark', (reopened?.u ?? 0) >= 1, `u=${reopened?.u}`)
    check('the reopened note renders the strikethrough mark', (reopened?.s ?? 0) >= 1, `s=${reopened?.s}`)
    check('the reopened note renders the numbered list', (reopened?.ol ?? 0) >= 1, `ol=${reopened?.ol} li=${reopened?.li}`)
    check(
      'the reopened note renders the chosen font',
      (reopened?.spanStyles ?? []).some((style) => style.includes(EB_GARAMOND_NEEDLE)),
      `spans=${JSON.stringify(reopened?.spanStyles)}`
    )
    check(
      'the whole-note ink is the one that was chosen',
      reopened?.noteColour === hexToRgb(MANUSCRIPT_BLUE_HEX),
      `colour=${reopened?.noteColour} (expected ${hexToRgb(MANUSCRIPT_BLUE_HEX)})`
    )
    const reopenedBar = await toolbarSnapshot(reopenedCdp)
    check(
      'the toolbar reopened with the marks shown as active',
      ['Bold', 'Italic', 'Underline', 'Strikethrough'].every((l) => (reopenedBar?.pressed ?? []).includes(l)),
      `pressed=${JSON.stringify(reopenedBar?.pressed)}`
    )

    log('')
    log('=== Test 11: the older note opens in the editor without losing its text ===')
    await app.evalPanel(`window.devApi.openNote(${q(fixtureId)})`)
    await sleep(1500)
    const fixtureCdp = await app.noteWindow(fixtureId)
    const fixtureSnap = await editorSnapshot(fixtureCdp)
    check(
      'the older note shows all of its original words',
      (fixtureSnap?.text ?? '').includes('Written before the editor existed') &&
        (fixtureSnap?.text ?? '').includes('Second line'),
      `text=${q(fixtureSnap?.text ?? '')}`
    )
    check('the older note carries no formatting', (fixtureSnap?.strong ?? 0) === 0 && (fixtureSnap?.ul ?? 0) === 0)
    check(
      'an older note with no whole-note ink falls back to the default ink',
      fixtureSnap?.noteColour === hexToRgb(DEFAULT_INK_HEX),
      `colour=${fixtureSnap?.noteColour}`
    )

    // Retype nothing: the editor has read the document, so saving it back must be a no-op.
    await app.settle()
    const fixtureFile = await readNoteFile(notesDir, fixtureId)
    check(
      'saving an older note back keeps every word',
      textOf(fixtureFile.content) === 'Written before the editor existedSecond line',
      `text=${q(textOf(fixtureFile.content))}`
    )
    check(
      'the older note was saved as a document the editor can reopen',
      fixtureFile.content?.type === 'doc' &&
        fixtureFile.content.content.every((node) => node.type === 'paragraph'),
      `types=${JSON.stringify([...allTypes(fixtureFile.content)])}`
    )

    /* --------------------------------------------------------- two notes differ */
    log('')
    log('=== Test 12: two notes stay independent ===')
    const second = await app.evalPanel('window.devApi.createNote()')
    created.push(second.id)
    await sleep(1200)
    const secondCdp = await app.noteWindow(second.id)
    await focusEditor(secondCdp)
    // Replace this note's own seeded text, so the two notes are told apart by what they hold.
    await selectAll(secondCdp)
    await typeText(secondCdp, 'A separate note')
    await app.settle()
    const secondFile = await readNoteFile(notesDir, second.id)
    const firstFile = await readNoteFile(notesDir, meta.id)
    check('the new note holds its own words', textOf(secondFile.content) === 'A separate note', `text=${q(textOf(secondFile.content))}`)
    check('the first note is unchanged', textOf(firstFile.content) === 'Hear ye', `text=${q(textOf(firstFile.content))}`)
    check(
      'the first note kept its whole-note ink',
      firstFile.style?.inkColour === MANUSCRIPT_BLUE_HEX,
      `style=${JSON.stringify(firstFile.style)}`
    )

    /* -------------------------------------------------- move and resize regress */
    log('')
    log('=== Test 13: moving and resizing the desktop note still works ===')
    const liveId = meta.id
    await app.evalPanel(`window.devApi.openNote(${q(liveId)})`)
    await sleep(1500)
    const liveCdp = await app.noteWindow(liveId)
    const beforeMove = await readNoteFile(notesDir, liveId)
    await liveCdp.evaluate('(async () => { window.noteApi.moveBy(60, 40); return true })()')
    await app.settle()
    const afterMove = await readNoteFile(notesDir, liveId)
    check(
      'the note can still be moved and the move is saved',
      Math.abs(afterMove.x - beforeMove.x - 60) <= 4 && Math.abs(afterMove.y - beforeMove.y - 40) <= 4,
      `x ${beforeMove.x} -> ${afterMove.x}, y ${beforeMove.y} -> ${afterMove.y}`
    )
    const beforeResize = await readNoteFile(notesDir, liveId)
    await liveCdp.evaluate(
      `(async () => { window.noteApi.resizeStart('se'); window.noteApi.resizeMove('se', 70, 50); window.noteApi.resizeEnd(); return true })()`
    )
    await app.settle()
    const afterResize = await readNoteFile(notesDir, liveId)
    check(
      'the note can still be resized and the size is saved',
      Math.abs(afterResize.width - beforeResize.width - 70) <= 5 &&
        Math.abs(afterResize.height - beforeResize.height - 50) <= 5,
      `width ${beforeResize.width} -> ${afterResize.width}, height ${beforeResize.height} -> ${afterResize.height}`
    )
    check('moving and resizing did not disturb the text', textOf(afterResize.content) === 'Hear ye')
    check(
      'moving and resizing did not disturb the ink',
      afterResize.style?.inkColour === MANUSCRIPT_BLUE_HEX
    )

    /* --------------------------------------------------- note is still attached */
    log('')
    log('=== Test 14: the note is still attached to the Windows desktop ===')
    const state = await liveCdp.evaluate('(async () => await window.noteApi.getState())()')
    log(`  attachment: ${JSON.stringify(state?.attachment)}`)
    check('the note reports itself attached to the desktop', state?.attachment?.attached === true)
    check('the note remains interactive', state?.attachment?.interactive === true)

    /* ---------------------------------------------------------------- no errors */
    log('')
    log('=== Test 15: nothing was reported as a storage failure ===')
    const reports = await app.evalPanel('window.devApi.getReports()')
    log(`  load errors: ${JSON.stringify(reports.loadErrors)}`)
    log(`  save errors: ${JSON.stringify(reports.saveErrors)}`)
    check('no save failures were reported', reports.saveErrors.length === 0)
    check(
      'no unexpected load failures were reported',
      reports.loadErrors.every((e) => !e.file.includes(meta.id)),
      JSON.stringify(reports.loadErrors)
    )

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
    if (fixturePath) {
      await rm(fixturePath, { force: true })
      fixturePath = null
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
    if (fixturePath) await rm(fixturePath, { force: true }).catch(() => {})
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
