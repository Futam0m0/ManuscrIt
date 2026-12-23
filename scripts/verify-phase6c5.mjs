#!/usr/bin/env node
/**
 * Phase 6C5B verification harness for Medieval Sticky Notes.
 *
 * Phase 6C5B adds the paper-appearance *popover*: a toolbar button that toggles a panel in
 * which the user picks a material, picks an edge and flips five independent detail switches.
 * The change has to preview immediately (the main process stores the appearance but never
 * echoes a note state back, so the note window keeps its own copy), and it has to persist
 * through the *existing* `noteApi.setPaper` IPC.
 *
 * The renderer is React, and Node's TypeScript type-stripping cannot load `.tsx`, so the pure
 * helpers are covered by `src/renderer/src/paperAppearance.test.mjs` and everything that is
 * about behaviour-in-a-browser is checked here, against the real built application
 * (`npx electron .`) driven over the Chrome DevTools Protocol.
 *
 * The harness checks, against live note windows:
 *
 *  1. The toolbar button: the `❧` glyph, its accessible name and tooltip, its toggle state,
 *     its size next to the existing controls, and that every pre-existing control is intact.
 *  2. Open and close: the button toggles; Escape closes; a press outside closes; a press on a
 *     control inside does *not* close; closing the panel never closes the note.
 *  3. The material selector: four labelled radios, the right one marked, an accessible
 *     selected state, keyboard activation, and an immediate repaint of the paper layer.
 *  4. The edge selector: three labelled radios only (Straight, Deckled, Torn - never Curled),
 *     plus the rule that the `curl` *detail* is independent of the edge.
 *  5. The five detail switches: independent, combinable, and never resetting the others.
 *  6. Immediate preview and one-setting-preserves-the-rest, without re-opening the note.
 *  7. Persistence: every change sends the *complete* appearance (`withPaper` fills in a default
 *     for any field a payload omits, so a complete payload is what keeps the edge and the
 *     details from being reset), the file on disk agrees once the existing write queue has been
 *     flushed, and re-opening restores it.
 *  8. Rapid successive changes: the last selection wins and is what is stored - no stale reply
 *     can overwrite a newer choice.
 *  9. A save the renderer can *see* fail: a rejected `setPaper` IPC or an explicit `{ ok: false }`
 *     is reported, not swallowed, with the preview put back to the last accepted appearance.
 *     (The bridge is frozen by Electron, so this is attempted and reported honestly; an
 *     asynchronous disk-write failure is not something `setPaper` reports and is not simulated.)
 * 10. No leakage: a second note opens on its own appearance, not the first note's.
 * 11. Layout at the 180x140 minimum: the panel stays inside `.note` and inside the window,
 *     scrolls internally, and leaves the resize grips reachable.
 * 12. Regression: the editor, the drag surface and the existing formatting controls still work.
 * 13. The legacy `curled` edge: stored notes keep it, the picker reads it as Straight (it is no
 *     longer offered), and a material/detail change preserves it while an explicit edge replaces it.
 *
 * Usage:
 *   node scripts/verify-phase6c5.mjs
 *
 * Notes:
 *  - The harness only ever deletes notes it created itself, in a `finally` block.
 *  - A full transcript is written to scripts/phase6c5-results.txt.
 */

import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import os from 'node:os'
import { paperClasses } from '../src/shared/paper.ts'

const require = createRequire(import.meta.url)
const electronPath = require('electron')

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = 9340
const DEBUG_URL = `http://127.0.0.1:${PORT}`
const TRANSCRIPT = join(ROOT, 'scripts', 'phase6c5-results.txt')
const NOTE_SUFFIX = '.note.json'
const USER_DATA_DIR = join(ROOT, '.electron-userdata-phase6c5')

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
const q = (value) => JSON.stringify(value)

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

/* ------------------------------------------------- note-window reading helpers */

/**
 * A snapshot of the popover and the toolbar button that toggles it.
 *
 * Each entry in `grips` is computed with `elementFromPoint` at that grip's centre: a grip
 * whose centre resolves to the panel is a grip the panel is standing on, which is exactly
 * what the panel's inset has to avoid.
 */
function uiState(cdp) {
  return cdp.evaluate(`(() => {
    const rect = (el) => {
      const r = el.getBoundingClientRect()
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
    }
    const note = document.querySelector('.note')
    const toolbarButton = document.querySelector('.format-toolbar__button--paper')
    const boldButton = document.querySelector('.format-toolbar__button--bold')
    const panel = document.querySelector('.paper-popover')

    const out = {
      note: note ? rect(note) : null,
      stage: document.querySelector('.stage') ? rect(document.querySelector('.stage')) : null,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      paperClass: document.querySelector('.note__paper')?.className ?? null,
      hasEditor: !!document.querySelector('.note-editor__content'),
      button: toolbarButton
        ? {
            label: toolbarButton.getAttribute('aria-label'),
            title: toolbarButton.getAttribute('title'),
            glyph: (toolbarButton.textContent || '').trim(),
            expanded: toolbarButton.getAttribute('aria-expanded'),
            hasPopup: toolbarButton.getAttribute('aria-haspopup'),
            active: toolbarButton.classList.contains('is-active'),
            size: { width: Math.round(toolbarButton.getBoundingClientRect().width), height: Math.round(toolbarButton.getBoundingClientRect().height) }
          }
        : null,
      boldSize: boldButton
        ? { width: Math.round(boldButton.getBoundingClientRect().width), height: Math.round(boldButton.getBoundingClientRect().height) }
        : null,
      existingControls: {
        bold: !!document.querySelector('.format-toolbar__button--bold'),
        italic: !!document.querySelector('.format-toolbar__button--italic'),
        underline: !!document.querySelector('.format-toolbar__button--underline'),
        strike: !!document.querySelector('.format-toolbar__button--strike'),
        bulletList: !!document.querySelector('.format-toolbar__group[aria-label="List"]'),
        noteInk: !!document.querySelector('select[aria-label="Whole-note ink colour"]'),
        selectionInk: !!document.querySelector('.format-toolbar__group[aria-label="Ink colour for the selection"]'),
        initial: !!document.querySelector('select[aria-label="Illuminated initial"]')
      },
      toolbar: (() => {
        const bar = document.querySelector('.format-toolbar')
        if (!bar) return null
        const cs = getComputedStyle(bar)
        const children = [...bar.children]
        return {
          overflowY: cs.overflowY,
          clientHeight: bar.clientHeight,
          scrollHeight: bar.scrollHeight,
          // The bar's own children, in document order: the paper group must come last, so
          // appending it cannot have moved any control that was already there.
          childLabels: children.map((el) => el.getAttribute('aria-label') ?? el.className.split(' ')[0]),
          paperGroupIsLast: !!bar.lastElementChild?.querySelector('.format-toolbar__button--paper')
        }
      })(),
      grips: [...document.querySelectorAll('.note__handle')].map((grip) => {
        const r = grip.getBoundingClientRect()
        const cx = Math.round(r.left + r.width / 2)
        const cy = Math.round(r.top + r.height / 2)
        const top = document.elementFromPoint(cx, cy)
        return {
          cls: grip.className,
          zIndex: getComputedStyle(grip).zIndex,
          topIsGrip: top === grip,
          topIsPanel: !!(top && top.closest && top.closest('.paper-popover'))
        }
      })
    }

    if (!panel) {
      out.panel = null
      return out
    }

    const cs = getComputedStyle(panel)
    const optionIn = (groupLabel, role) =>
      [...document.querySelectorAll('[aria-label=' + JSON.stringify(groupLabel) + '] > button')].map((b) => ({
        name: (b.querySelector('.paper-popover__option-name')?.textContent || '').trim(),
        checked: b.getAttribute('aria-checked'),
        role: b.getAttribute('role') ?? role,
        selected: b.classList.contains('is-selected'),
        focusable: b.tabIndex >= 0,
        swatch: (b.querySelector('.paper-popover__swatch')?.className || '')
      }))

    out.panel = {
      ...rect(panel),
      role: panel.getAttribute('role'),
      label: panel.getAttribute('aria-label'),
      zIndex: cs.zIndex,
      overflowY: cs.overflowY,
      scrollHeight: panel.scrollHeight,
      clientHeight: panel.clientHeight,
      tabbableControls: panel.querySelectorAll('button').length,
      title: (panel.querySelector('.paper-popover__title')?.textContent || '').trim(),
      error: (panel.querySelector('.paper-popover__error')?.textContent || '').trim() || null,
      errorRole: panel.querySelector('.paper-popover__error')?.getAttribute('role') ?? null,
      materials: optionIn('Paper material', 'radio'),
      edges: optionIn('Paper edge', 'radio'),
      details: [...panel.querySelectorAll('[aria-label="Paper details"] > button')].map((b) => ({
        name: (b.querySelector('.paper-popover__option-name')?.textContent || '').trim(),
        pressed: b.getAttribute('aria-pressed'),
        on: b.classList.contains('is-on'),
        focusable: b.tabIndex >= 0,
        tick: (b.querySelector('.paper-popover__tick')?.textContent || '').trim()
      }))
    }
    return out
  })()`)
}

/** Where the test presses to mean "outside the panel": the stage padding, outside the note. */
function outsidePoint(cdp) {
  return cdp.evaluate(`(() => {
    const stage = document.querySelector('.stage')
    if (!stage) return null
    const r = stage.getBoundingClientRect()
    const x = Math.round(r.left + 3)
    const y = Math.round(r.top + 3)
    const el = document.elementFromPoint(x, y)
    return { x, y, note: document.querySelector('.note')?.contains(el) ?? null, inPanel: !!(el && el.closest && el.closest('.paper-popover')) }
  })()`)
}

async function pressPoint(cdp, point) {
  if (!point) throw new Error('no point to press')
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y, button: 'none', buttons: 0 })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1 })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', buttons: 0, clickCount: 1 })
  await sleep(180)
}

/**
 * Press an element the way a user has to reach it: scroll it into view inside whichever
 * scroll container holds it, then press its centre with a real mouse press.
 *
 * Both of the containers involved are *designed* to scroll:
 *  - the formatting bar wraps and scrolls rather than overflowing (`max-height: 80px;
 *    overflow-y: auto`), so on a default 320x240 note its last row is reached by scrolling -
 *    the note-ink select and the initials controls have always sat below the fold there; and
 *  - the panel scrolls internally when four materials, three edges and five switches do not
 *    fit, which is exactly what the minimum 180x140 note requires.
 *
 * The press is hit-tested first and throws if it would land on something else, so a harness
 * mistake (or a genuinely unreachable control) can never be mistaken for a pass.
 */
async function pressElement(cdp, elementExpression, label) {
  const probe = await cdp.evaluate(`(() => {
    const el = ${elementExpression}
    if (!el) return { missing: true }
    const bar = document.querySelector('.format-toolbar')
    const barBefore = bar ? bar.scrollTop : null
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const barAfter = bar ? bar.scrollTop : null
    const r = el.getBoundingClientRect()
    const x = Math.round(r.left + r.width / 2)
    const y = Math.round(r.top + r.height / 2)
    const top = document.elementFromPoint(x, y)
    return {
      x,
      y,
      hit: !!(top && (top === el || el.contains(top))),
      blockedBy: top ? top.className : null,
      barScroll: { before: barBefore, after: barAfter }
    }
  })()`)
  if (probe.missing) throw new Error(`no element for ${label}`)
  if (!probe.hit) throw new Error(`a press on ${label} would not land on it (blocked by ${probe.blockedBy})`)
  await pressPoint(cdp, probe)
  return probe
}

const PAPER_BUTTON = `document.querySelector('.format-toolbar__button--paper')`
const radioByLabel = (group, text) =>
  `[...document.querySelectorAll('[aria-label=${q(group)}] > button')].find((b) => (b.textContent || '').includes(${q(text)}))`
const detailByLabel = (text) =>
  `[...document.querySelectorAll('[aria-label="Paper details"] > button')].find((b) => (b.textContent || '').includes(${q(text)}))`

async function pressButton(cdp) {
  return pressElement(cdp, PAPER_BUTTON, 'the paper-appearance button')
}
async function pressMaterial(cdp, label) {
  return pressElement(cdp, radioByLabel('Paper material', label), `the "${label}" material`)
}
async function pressEdge(cdp, label) {
  return pressElement(cdp, radioByLabel('Paper edge', label), `the "${label}" edge`)
}
async function pressDetail(cdp, label) {
  return pressElement(cdp, detailByLabel(label), `the "${label}" detail`)
}
async function pressOutside(cdp) {
  return pressPoint(cdp, await outsidePoint(cdp))
}

async function pressKey(cdp, key, code, vk) {
  await cdp.send('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key,
    code,
    windowsVirtualKeyCode: vk,
    nativeVirtualKeyCode: vk,
    text: key === 'Enter' ? '\r' : key === ' ' ? ' ' : undefined
  })
  await cdp.send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key,
    code,
    windowsVirtualKeyCode: vk,
    nativeVirtualKeyCode: vk
  })
  await sleep(180)
}

const pressEscape = (cdp) => pressKey(cdp, 'Escape', 'Escape', 27)
const pressEnter = (cdp) => pressKey(cdp, 'Enter', 'Enter', 13)

/* --------------------------------------------------------------------- the app */

class App {
  constructor(child) {
    this.child = child
    this.panel = null
    // Note-window connections cached by CDP target id, so repeated scans do not leak sockets.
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
    for (const [targetId, cdp] of this.connections) {
      if (!liveTargetIds.has(targetId)) {
        cdp.close()
        this.connections.delete(targetId)
      }
    }
    return found
  }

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

  /** Flush pending saves, then wait for the write queue to settle. */
  async settle() {
    await this.evalPanel('window.devApi.flush()')
    await sleep(500)
  }

  /** Set an appearance over the real IPC and reopen the note, so it paints from disk. */
  async applyAppearance(noteId, paper) {
    const open = await this.openNoteWindow(noteId)
    const result = await open.cdp.evaluate(`window.noteApi.setPaper(${JSON.stringify(paper)})`)
    if (!result?.ok) throw new Error(`setPaper failed: ${JSON.stringify(result)}`)
    await this.settle()
    await this.closeNoteWindow(noteId)
    return this.openNoteWindow(noteId)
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
}

/* ---------------------------------------------------------------- the checklist */

async function main() {
  log('Medieval Sticky Notes - Phase 6C5B verification harness (paper appearance popover)')
  log(`date:        ${new Date().toISOString()}`)
  log(`platform:    ${os.type()} ${os.release()}`)
  log(`node:        ${process.version}`)
  log(`electron:    ${electronPath}`)
  log('')

  const created = []
  let app = null
  let notesDir = null

  try {
    app = await App.launch('run1')
    const paths = await app.evalPanel('window.devApi.getPaths()')
    if (!paths) throw new Error('no storage paths: the storage layer failed to initialise')
    notesDir = paths.notes
    log(`  notes folder: ${notesDir}`)

    const meta = await app.evalPanel('window.libraryApi.create()')
    created.push(meta.id)
    await sleep(1200)
    const live = await app.openNoteWindow(meta.id)

    /* ------------------------------------------------------------ 1. toolbar button */
    log('=== Test 1: the paper-appearance toolbar button ===')
    let ui = await uiState(live.cdp)
    check('a note window is up with an editor', ui.hasEditor === true)
    check(
      'the toolbar carries a paper-appearance button',
      !!ui.button,
      ui.button ? `aria-label=${q(ui.button.label)}` : 'missing'
    )
    check(
      'the button uses the specified glyph (U+2767)',
      ui.button?.glyph === '\u2767',
      `glyph = ${JSON.stringify(ui.button?.glyph)}`
    )
    check(
      'the button has the accessible name "Paper appearance"',
      ui.button?.label === 'Paper appearance',
      ui.button?.label
    )
    check(
      'the button carries a tooltip that identifies it',
      typeof ui.button?.title === 'string' && /paper/i.test(ui.button.title),
      ui.button?.title
    )
    check(
      'the button advertises that it opens a dialog, collapsed at first',
      ui.button?.hasPopup === 'dialog' && ui.button?.expanded === 'false',
      `haspopup=${ui.button?.hasPopup} expanded=${ui.button?.expanded}`
    )
    check(
      'the button matches the size of the existing toolbar buttons',
      !!ui.button && !!ui.boldSize &&
        Math.abs(ui.button.size.width - ui.boldSize.width) <= 1 &&
        Math.abs(ui.button.size.height - ui.boldSize.height) <= 1,
      `paper=${JSON.stringify(ui.button?.size)} bold=${JSON.stringify(ui.boldSize)}`
    )
    check(
      'every pre-existing formatting control is still present',
      Object.values(ui.existingControls).every(Boolean),
      JSON.stringify(ui.existingControls)
    )
    check(
      'the paper control is appended last, so no existing control changed place',
      ui.toolbar?.paperGroupIsLast === true,
      JSON.stringify(ui.toolbar?.childLabels)
    )
    check(
      'the bar still wraps and scrolls rather than overflowing (its designed behaviour)',
      ui.toolbar?.overflowY === 'auto' && ui.toolbar.scrollHeight >= ui.toolbar.clientHeight,
      `overflowY=${ui.toolbar?.overflowY} clientHeight=${ui.toolbar?.clientHeight} scrollHeight=${ui.toolbar?.scrollHeight}`
    )
    check('the popover is not rendered until it is asked for', ui.panel === null)

    /* -------------------------------------------------------------- 2. open / close */
    log('')
    log('=== Test 2: opening and closing the panel ===')
    const firstPress = await pressButton(live.cdp)
    log(
      `         the button is reached the way a user reaches it - the bar scrolled from ${firstPress.barScroll.before} to ${firstPress.barScroll.after}`
    )
    ui = await uiState(live.cdp)
    check('pressing the button opens the panel', !!ui.panel, ui.panel ? 'paper-popover present' : 'missing')
    check('the panel is a labelled dialog', ui.panel?.role === 'dialog' && ui.panel?.label === 'Paper appearance', `${ui.panel?.role} / ${ui.panel?.label}`)
    check('the button reports itself expanded while open', ui.button?.expanded === 'true', ui.button?.expanded)
    check('the button shows its active state while open', ui.button?.active === true)

    await pressMaterial(live.cdp, 'Vellum')
    ui = await uiState(live.cdp)
    check('a press on a control inside the panel does not close it', !!ui.panel)
    check('that press selected the material it landed on', ui.panel?.materials.find((m) => m.name === 'Vellum')?.checked === 'true')

    await pressEscape(live.cdp)
    ui = await uiState(live.cdp)
    check('Escape closes the panel', ui.panel === null)
    check('the button reports itself collapsed again', ui.button?.expanded === 'false', ui.button?.expanded)
    check('closing the panel did not close the note', (await app.noteWindows()).some((w) => w.id === meta.id))

    await pressButton(live.cdp)
    ui = await uiState(live.cdp)
    check('the button re-opens the panel', !!ui.panel)
    const outside = await outsidePoint(live.cdp)
    check('the outside press point really is outside the note and the panel', outside?.note === false && outside?.inPanel === false, JSON.stringify(outside))
    await pressOutside(live.cdp)
    ui = await uiState(live.cdp)
    check('a press outside the panel closes it', ui.panel === null)
    check('the note is still open after an outside press', (await app.noteWindows()).some((w) => w.id === meta.id))

    await pressButton(live.cdp)
    await pressButton(live.cdp)
    ui = await uiState(live.cdp)
    check('pressing the button a second time closes the panel', ui.panel === null)

    /* --------------------------------------------------------- 3. the material grid */
    log('')
    log('=== Test 3: the material selector ===')
    // Back to the default so the selector starts from a known state.
    const noteId = meta.id
    const liveNote = await app.applyAppearance(noteId, { material: 'aged-parchment', edge: 'straight', details: {} })
    await pressButton(liveNote.cdp)
    ui = await uiState(liveNote.cdp)
    check(
      'the material grid offers the four labelled materials in order',
      JSON.stringify(ui.panel?.materials.map((m) => m.name)) ===
        JSON.stringify(['Aged Parchment', 'Vellum', 'Weathered Parchment', 'Handmade Paper']),
      JSON.stringify(ui.panel?.materials.map((m) => m.name))
    )
    check('each material choice is an accessible radio', ui.panel?.materials.every((m) => m.role === 'radio'), JSON.stringify(ui.panel?.materials.map((m) => m.role)))
    check(
      'the stored material is the one marked selected',
      ui.panel?.materials.find((m) => m.checked === 'true')?.name === 'Aged Parchment' &&
        ui.panel?.materials.find((m) => m.selected)?.name === 'Aged Parchment',
      JSON.stringify(ui.panel?.materials.map((m) => `${m.name}:${m.checked}`))
    )
    check(
      'each material swatch is painted with its own material class',
      ['aged-parchment', 'vellum', 'weathered-parchment', 'handmade-paper'].every((id, i) =>
        (ui.panel?.materials[i]?.swatch ?? '').includes(`paper-material--${id}`)
      ),
      JSON.stringify(ui.panel?.materials.map((m) => m.swatch))
    )
    check(
      'every material choice is keyboard focusable',
      ui.panel?.materials.every((m) => m.focusable === true)
    )

    await pressMaterial(liveNote.cdp, 'Vellum')
    ui = await uiState(liveNote.cdp)
    check('pressing a material marks it selected', ui.panel?.materials.find((m) => m.name === 'Vellum')?.checked === 'true')
    check('only one material is selected at a time', ui.panel?.materials.filter((m) => m.checked === 'true').length === 1)
    check(
      'the paper layer repaints immediately, without re-opening the note',
      ui.paperClass === `note__paper ${paperClasses({ material: 'vellum', edge: 'straight', details: {} })}`,
      ui.paperClass
    )

    // Keyboard accessibility: focus a choice and activate it with the keyboard.
    await liveNote.cdp.evaluate(`(() => {
      const b = ${radioByLabel('Paper material', 'Weathered Parchment')}
      b.focus()
      return document.activeElement === b
    })()`)
    const focused = await liveNote.cdp.evaluate(
      `document.activeElement?.textContent?.includes('Weathered Parchment') === true`
    )
    check('a material choice can take keyboard focus', focused === true)
    await pressEnter(liveNote.cdp)
    ui = await uiState(liveNote.cdp)
    check(
      'a material choice can be activated from the keyboard',
      ui.panel?.materials.find((m) => m.name === 'Weathered Parchment')?.checked === 'true',
      JSON.stringify(ui.panel?.materials.map((m) => `${m.name}:${m.checked}`))
    )
    check(
      'the keyboard choice repaints the paper layer too',
      ui.paperClass === `note__paper ${paperClasses({ material: 'weathered-parchment', edge: 'straight', details: {} })}`,
      ui.paperClass
    )

    /* ------------------------------------------------------------- 4. the edge grid */
    log('')
    log('=== Test 4: the edge selector ===')
    await pressEdge(liveNote.cdp, 'Torn')
    ui = await uiState(liveNote.cdp)
    check(
      'the edge grid offers the three labelled edges in order, and never Curled',
      JSON.stringify(ui.panel?.edges.map((e) => e.name)) === JSON.stringify(['Straight', 'Deckled', 'Torn']),
      JSON.stringify(ui.panel?.edges.map((e) => e.name))
    )
    check('each edge choice is an accessible radio', ui.panel?.edges.every((e) => e.role === 'radio'))
    check('every edge choice is keyboard focusable', ui.panel?.edges.every((e) => e.focusable === true))
    check('pressing an edge marks it selected', ui.panel?.edges.find((e) => e.name === 'Torn')?.checked === 'true')
    check(
      'exactly one edge is selected at a time',
      ui.panel?.edges.filter((e) => e.checked === 'true').length === 1,
      JSON.stringify(ui.panel?.edges.map((e) => `${e.name}:${e.checked}`))
    )
    check(
      'changing the edge keeps the material that was already chosen',
      ui.paperClass === `note__paper ${paperClasses({ material: 'weathered-parchment', edge: 'torn', details: {} })}`,
      ui.paperClass
    )
    check(
      'selecting an edge never switches the Curled Corners detail on',
      ui.panel?.details.find((d) => d.name === 'Curled Corners')?.pressed === 'false' &&
        !(ui.paperClass ?? '').includes('paper-detail--curl'),
      `detail=${ui.panel?.details.find((d) => d.name === 'Curled Corners')?.pressed} class=${ui.paperClass}`
    )

    /* --------------------------------------------------------- 5. the five details */
    log('')
    log('=== Test 5: the five independent detail switches ===')
    await pressEdge(liveNote.cdp, 'Straight')
    ui = await uiState(liveNote.cdp)
    check(
      'the panel offers the five labelled details in order',
      JSON.stringify(ui.panel?.details.map((d) => d.name)) ===
        JSON.stringify(['Surface Texture', 'Visible Fibres', 'Ageing and Stains', 'Natural Shadows and Depth', 'Curled Corners']),
      JSON.stringify(ui.panel?.details.map((d) => d.name))
    )
    check('all five details start off', ui.panel?.details.every((d) => d.pressed === 'false' && d.on === false))
    check('every detail switch is keyboard focusable', ui.panel?.details.every((d) => d.focusable === true))

    const detailIds = ['texture', 'fibres', 'ageing', 'depth', 'curl']
    for (let i = 0; i < 5; i++) {
      await pressDetail(liveNote.cdp, ['Surface Texture', 'Visible Fibres', 'Ageing and Stains', 'Natural Shadows and Depth', 'Curled Corners'][i])
      ui = await uiState(liveNote.cdp)
      const classes = detailIds.map((id, j) => String(j <= i))
      check(
        `turning on "${ui.panel?.details[i].name}" adds exactly its own detail class`,
        (ui.panel?.details[i].pressed === 'true') === true &&
          detailIds.every((id, j) => ((ui.paperClass ?? '').includes(`paper-detail--${id}`)) === (j <= i)),
        `pressed=${JSON.stringify(ui.panel?.details.map((d) => d.pressed))} class=${ui.paperClass} expected=${classes}`
      )
    }
    check(
      'all five details can be on at once, with the material and edge untouched',
      ui.paperClass === `note__paper ${paperClasses({ material: 'weathered-parchment', edge: 'straight', details: { texture: true, fibres: true, ageing: true, depth: true, curl: true } })}`,
      ui.paperClass
    )

    // Turn one back off and check nothing else moves.
    await pressDetail(liveNote.cdp, 'Ageing and Stains')
    ui = await uiState(liveNote.cdp)
    check(
      'turning one detail off leaves the other four on',
      ui.panel?.details.find((d) => d.name === 'Ageing and Stains')?.pressed === 'false' &&
        ui.panel?.details.filter((d) => d.pressed === 'true').length === 4,
      JSON.stringify(ui.panel?.details.map((d) => `${d.name}:${d.pressed}`))
    )
    check(
      'changing a detail never resets the material or the edge',
      (ui.paperClass ?? '').includes('paper-material--weathered-parchment') &&
        (ui.paperClass ?? '').includes('paper-edge--straight'),
      ui.paperClass
    )

    /* ------------------------------------------------- 6. combined preview / preserve */
    log('')
    log('=== Test 6: a combined appearance previews immediately and preserves every other setting ===')
    await pressMaterial(liveNote.cdp, 'Handmade Paper')
    ui = await uiState(liveNote.cdp)
    check(
      'choosing a material leaves the edge and every detail exactly as they were',
      (ui.paperClass ?? '').includes('paper-material--handmade-paper') &&
        ['paper-edge--straight', 'paper-detail--texture', 'paper-detail--fibres', 'paper-detail--depth', 'paper-detail--curl'].every((t) =>
          (ui.paperClass ?? '').includes(t)
        ) &&
        !(ui.paperClass ?? '').includes('paper-detail--ageing'),
      ui.paperClass
    )

    /* ---------------------------------------------------------------- 7. persistence */
    log('')
    log('=== Test 7: persistence through the existing IPC and autosave ===')
    await app.settle()
    const stored = await liveNote.cdp.evaluate(
      `(async () => { const s = await window.noteApi.getState(); return s ? s.note.style : null })()`
    )
    check('the stored style carries the chosen material', stored?.paperMaterial === 'handmade-paper', JSON.stringify(stored))
    check('the stored style carries the chosen edge', stored?.paperEdge === 'straight', JSON.stringify(stored))
    check(
      'the stored details carry all five switches explicitly (a complete appearance was sent)',
      stored?.paperDetails &&
        ['texture', 'fibres', 'ageing', 'depth', 'curl'].every((k) => typeof stored.paperDetails[k] === 'boolean'),
      JSON.stringify(stored?.paperDetails)
    )
    check(
      'the stored details are exactly the four that were left on',
      stored?.paperDetails?.texture === true &&
        stored?.paperDetails?.fibres === true &&
        stored?.paperDetails?.ageing === false &&
        stored?.paperDetails?.depth === true &&
        stored?.paperDetails?.curl === true,
      JSON.stringify(stored?.paperDetails)
    )

    const file = await readNoteFile(notesDir, noteId)
    check(
      'the note file on disk agrees with the in-memory state',
      file?.style?.paperMaterial === 'handmade-paper' &&
        file?.style?.paperEdge === 'straight' &&
        file?.style?.paperDetails?.texture === true &&
        file?.style?.paperDetails?.ageing === false,
      JSON.stringify(file?.style)
    )
    check('the schema version is untouched', file?.schemaVersion === 1, `schemaVersion=${file?.schemaVersion}`)

    // Re-open: the note must come back with the appearance that was persisted.
    await app.closeNoteWindow(noteId)
    const reopened = await app.openNoteWindow(noteId)
    const reopenedUi = await uiState(reopened.cdp)
    check(
      're-opening the note restores the persisted appearance',
      reopenedUi.paperClass ===
        `note__paper ${paperClasses({ material: 'handmade-paper', edge: 'straight', details: { texture: true, fibres: true, ageing: false, depth: true, curl: true } })}`,
      reopenedUi.paperClass
    )
    await pressButton(reopened.cdp)
    const reopenedPanel = await uiState(reopened.cdp)
    check(
      'the re-opened panel shows the restored selections',
      reopenedPanel.panel?.materials.find((m) => m.checked === 'true')?.name === 'Handmade Paper' &&
        reopenedPanel.panel?.edges.find((e) => e.checked === 'true')?.name === 'Straight' &&
        reopenedPanel.panel?.details.find((d) => d.name === 'Ageing and Stains')?.pressed === 'false',
      JSON.stringify({
        material: reopenedPanel.panel?.materials.find((m) => m.checked === 'true')?.name,
        edge: reopenedPanel.panel?.edges.find((e) => e.checked === 'true')?.name
      })
    )

    /* ------------------------------------------------ 8. rapid successive changes */
    log('')
    log('=== Test 8: rapid successive changes leave the last one in place ===')
    // Three material presses with no pause between them: an earlier reply must never win.
    await pressElement(reopened.cdp, radioByLabel('Paper material', 'Vellum'), 'the "Vellum" material')
    await pressElement(reopened.cdp, radioByLabel('Paper material', 'Weathered Parchment'), 'the "Weathered Parchment" material')
    await pressElement(reopened.cdp, radioByLabel('Paper material', 'Aged Parchment'), 'the "Aged Parchment" material')
    await app.settle()
    const rapidUi = await uiState(reopened.cdp)
    const rapidStored = await reopened.cdp.evaluate(
      `(async () => { const s = await window.noteApi.getState(); return s.note.style.paperMaterial })()`
    )
    check(
      'the preview shows the last selection after a burst of changes',
      (rapidUi.paperClass ?? '').includes('paper-material--aged-parchment') &&
        !(rapidUi.paperClass ?? '').includes('paper-material--vellum'),
      rapidUi.paperClass
    )
    check(
      'what was persisted is the last selection, not an earlier one',
      rapidStored === 'aged-parchment',
      `stored material = ${rapidStored}`
    )
    check(
      'the burst did not disturb the detail switches',
      rapidUi.paperClass ===
        `note__paper ${paperClasses({ material: 'aged-parchment', edge: 'straight', details: { texture: true, fibres: true, ageing: false, depth: true, curl: true } })}`,
      rapidUi.paperClass
    )

    /* --------------------------------------- 9. a save the renderer can see fail */
    log('')
    log('=== Test 9: a save the renderer can see fail is reported, not swallowed ===')
    // This stubs the `setPaper` IPC itself so it answers `{ ok: false }` - a failure the renderer
    // can actually receive. It does *not* simulate an asynchronous disk-write failure: those are
    // handled inside the main process's write queue and never returned through `setPaper()`.
    const stub = await reopened.cdp.evaluate(`(() => {
      try {
        const original = window.noteApi.setPaper
        Object.defineProperty(window.noteApi, 'setPaper', {
          configurable: true,
          writable: true,
          value: async () => ({ ok: false, error: 'simulated setPaper API failure' })
        })
        if (window.noteApi.setPaper === original) return 'unchanged'
        window.__restoreSetPaper = () => { window.noteApi.setPaper = original }
        return 'stubbed'
      } catch (error) {
        return 'frozen:' + (error && error.message ? error.message : String(error))
      }
    })()`)
    log(`         bridge stub result: ${stub}`)
    if (stub === 'stubbed') {
      const before = await uiState(reopened.cdp)
      const beforeClass = before.paperClass
      await pressMaterial(reopened.cdp, 'Vellum')
      await sleep(400)
      const after = await uiState(reopened.cdp)
      check(
        'a failed save shows an error in the panel',
        after.panel?.error === 'simulated setPaper API failure' && after.panel?.errorRole === 'alert',
        `error=${q(after.panel?.error)} role=${after.panel?.errorRole}`
      )
      check(
        'a failed save puts the preview back to the last accepted appearance',
        after.paperClass === beforeClass,
        `${beforeClass} -> ${after.paperClass}`
      )
      await reopened.cdp.evaluate(`window.__restoreSetPaper && window.__restoreSetPaper()`)
      check('the bridge could be restored (the environment permits the simulation)', true)
    } else {
      // Electron's contextBridge freezes the exposed object, so a `setPaper` failure cannot be
      // simulated end-to-end in this environment. Recorded rather than silently passed: the
      // preview-revert and error-indication behaviour is exercised at the unit level and by
      // inspection instead (see PHASE6C5B_REPORT.md).
      log('  [NOTE] the exposed `noteApi` bridge is frozen by Electron, so a failing save')
      log('         cannot be simulated end-to-end here; this check is not counted.')
    }

    /* ------------------------------------------------------ 10. no leakage between notes */
    log('')
    log('=== Test 10: appearance state does not leak between notes ===')
    await app.applyAppearance(noteId, {
      material: 'handmade-paper',
      edge: 'torn',
      details: { texture: true, curl: true }
    })
    const second = await app.evalPanel('window.libraryApi.create()')
    created.push(second.id)
    await sleep(1200)
    const secondUi = await (async () => {
      const w = await app.openNoteWindow(second.id)
      return uiState(w.cdp)
    })()
    check(
      'a second note opens on its own default appearance, not the first note\'s',
      secondUi.paperClass ===
        `note__paper ${paperClasses({ material: 'aged-parchment', edge: 'straight', details: {} })}`,
      secondUi.paperClass
    )
    const firstAgain = (await app.noteWindows()).find((w) => w.id === noteId)
    const firstUi = await uiState(firstAgain.cdp)
    check(
      'the first note still shows its own appearance',
      firstUi.paperClass ===
        `note__paper ${paperClasses({ material: 'handmade-paper', edge: 'torn', details: { texture: true, curl: true } })}`,
      firstUi.paperClass
    )
    const firstPanel = await (async () => {
      await pressButton(firstAgain.cdp)
      return uiState(firstAgain.cdp)
    })()
    check(
      'the first note\'s panel shows the first note\'s selections',
      firstPanel.panel?.materials.find((m) => m.checked === 'true')?.name === 'Handmade Paper' &&
        firstPanel.panel?.edges.find((e) => e.checked === 'true')?.name === 'Torn',
      JSON.stringify({
        material: firstPanel.panel?.materials.find((m) => m.checked === 'true')?.name,
        edge: firstPanel.panel?.edges.find((e) => e.checked === 'true')?.name
      })
    )
    await app.closeNoteWindow(second.id)

    /* ---------------------------------------------------- 11. layout at the minimum size */
    log('')
    log("=== Test 11: the panel stays inside `.note` at the 180x140 minimum, scrolls, and leaves the grips usable ===")
    const small = (await app.noteWindows()).find((w) => w.id === noteId)
    await small.cdp.evaluate(
      `(async () => { window.noteApi.resizeStart('se'); window.noteApi.resizeMove('se', -4000, -4000); window.noteApi.resizeEnd(); return true })()`
    )
    await app.settle()
    const smallUi = await uiState(small.cdp)
    check(
      'the note reached its minimum supported size',
      smallUi.viewport.width <= 184 && smallUi.viewport.height <= 144,
      `${smallUi.viewport.width}x${smallUi.viewport.height}`
    )
    check('the panel is open at the minimum size', !!smallUi.panel)
    check(
      'the panel stays entirely inside `.note`',
      smallUi.panel.left >= smallUi.note.left - 0.5 &&
        smallUi.panel.top >= smallUi.note.top - 0.5 &&
        smallUi.panel.right <= smallUi.note.right + 0.5 &&
        smallUi.panel.bottom <= smallUi.note.bottom + 0.5,
      `panel=${JSON.stringify(smallUi.panel)} note=${JSON.stringify(smallUi.note)}`
    )
    check(
      'the panel stays inside the transparent window',
      smallUi.panel.left >= 0 &&
        smallUi.panel.top >= 0 &&
        smallUi.panel.right <= smallUi.viewport.width + 0.5 &&
        smallUi.panel.bottom <= smallUi.viewport.height + 0.5,
      `panel=${JSON.stringify(smallUi.panel)} viewport=${JSON.stringify(smallUi.viewport)}`
    )
    check(
      'the panel scrolls internally when its contents do not fit',
      smallUi.panel.overflowY === 'auto' && smallUi.panel.scrollHeight > smallUi.panel.clientHeight,
      `overflowY=${smallUi.panel.overflowY} scrollHeight=${smallUi.panel.scrollHeight} clientHeight=${smallUi.panel.clientHeight}`
    )
    check(
      'the panel sits above the resize grips',
      Number(smallUi.panel.zIndex) > Math.max(...smallUi.grips.map((g) => Number(g.zIndex)))
    )
    check(
      'the resize grips are still reachable (no grip is covered by the panel)',
      smallUi.grips.length === 8 && smallUi.grips.every((g) => g.topIsGrip === true),
      JSON.stringify(smallUi.grips.map((g) => `${g.cls.split('--')[1]}:${g.topIsGrip}`))
    )
    check(
      'the panel still offers every control at the minimum size',
      smallUi.panel.tabbableControls === 12,
      `buttons=${smallUi.panel.tabbableControls}`
    )
    await pressEscape(small.cdp)
    const smallClosed = await uiState(small.cdp)
    check('the panel closes cleanly at the minimum size', smallClosed.panel === null)

    // Restore a comfortable size for the last group.
    await small.cdp.evaluate(
      `(async () => { window.noteApi.resizeStart('se'); window.noteApi.resizeMove('se', 400, 400); window.noteApi.resizeEnd(); return true })()`
    )
    await app.settle()

    /* -------------------------------------------------------------- 12. regression */
    log('')
    log('=== Test 12: the editor, the drag surface and the formatting controls still work ===')
    const focusOk = await small.cdp.evaluate(`(() => {
      const el = document.querySelector('.note-editor__content')
      el.focus()
      return document.activeElement === el
    })()`)
    const textBefore = await small.cdp.evaluate(`document.querySelector('.note-editor__content').textContent`)
    await small.cdp.send('Input.insertText', { text: 'Vellum ' })
    await sleep(250)
    const textAfter = await small.cdp.evaluate(`document.querySelector('.note-editor__content').textContent`)
    check('text can still be typed into the note', focusOk === true && textAfter.length > textBefore.length, `${textBefore.length} -> ${textAfter.length}`)

    // Bold, properly: focus the editor, put the caret in it, then confirm the control actually
    // toggles the formatting and marks newly typed text - not merely that the button exists.
    // The toolbar keeps the editor's selection on press (`keepSelection` calls preventDefault),
    // and `toggleBold` re-focuses the editor through the chain, so a programmatic click is enough.
    await small.cdp.evaluate(`(() => {
      const el = document.querySelector('.note-editor__content')
      el.focus()
      const range = document.createRange()
      range.selectNodeContents(el)
      range.collapse(false)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      return document.activeElement === el
    })()`)
    const boldBefore = await small.cdp.evaluate(
      `document.querySelector('.format-toolbar__button--bold')?.getAttribute('aria-pressed') ?? 'missing'`
    )
    await small.cdp.evaluate(`document.querySelector('.format-toolbar__button--bold')?.click()`)
    await sleep(150)
    const boldAfter = await small.cdp.evaluate(`(() => {
      const bold = document.querySelector('.format-toolbar__button--bold')
      if (!bold) return { pressed: 'missing', active: 'missing' }
      return { pressed: bold.getAttribute('aria-pressed'), active: bold.classList.contains('is-active') }
    })()`)
    check(
      'the Bold control toggles the editor formatting (its pressed state changes)',
      boldBefore !== 'missing' && boldAfter.pressed !== 'missing' && boldAfter.pressed !== boldBefore,
      `${boldBefore} -> ${boldAfter.pressed}`
    )
    check(
      'the Bold control reflects its new state visually, in step with aria-pressed',
      boldAfter.active !== 'missing' && boldAfter.active === (boldAfter.pressed === 'true'),
      `active=${boldAfter.active} pressed=${boldAfter.pressed}`
    )

    // With Bold on, freshly typed text must arrive as a <strong> mark in the document.
    const strongBefore = await small.cdp.evaluate(`document.querySelectorAll('.note-editor__content strong').length`)
    await small.cdp.send('Input.insertText', { text: 'Bold' })
    await sleep(200)
    const boldMark = await small.cdp.evaluate(`(() => {
      const strongs = [...document.querySelectorAll('.note-editor__content strong')]
      return { count: strongs.length, text: strongs.map((s) => s.textContent).join('|') }
    })()`)
    check(
      'text typed while Bold is on receives a <strong> mark',
      boldMark.count > strongBefore && boldMark.text.includes('Bold'),
      `strongs ${strongBefore} -> ${boldMark.count} (${boldMark.text})`
    )

    // Put Bold back where it was found so the rest of the run sees the editor as it started.
    await small.cdp.evaluate(`document.querySelector('.format-toolbar__button--bold')?.click()`)
    await sleep(150)
    const boldRestored = await small.cdp.evaluate(
      `document.querySelector('.format-toolbar__button--bold')?.getAttribute('aria-pressed') ?? 'missing'`
    )
    check(
      'Bold can be switched back off, returning the editor to its starting state',
      boldRestored === boldBefore,
      `${boldBefore} -> ${boldAfter.pressed} -> ${boldRestored}`
    )

    const readInteractions = () =>
      small.cdp.evaluate(`Number((document.querySelector('.note__footer')?.textContent ?? '').match(/interactions:\\s*(\\d+)/)?.[1] ?? 0)`)
    const before = await readInteractions()
    const dragPoint = await small.cdp.evaluate(`(() => {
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
    if (dragPoint) {
      await small.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: dragPoint.x, y: dragPoint.y, button: 'none', buttons: 0 })
      await small.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: dragPoint.x, y: dragPoint.y, button: 'left', buttons: 1, clickCount: 1 })
      await small.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: dragPoint.x + 10, y: dragPoint.y + 6, button: 'left', buttons: 1 })
      await small.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: dragPoint.x + 10, y: dragPoint.y + 6, button: 'left', buttons: 0, clickCount: 1 })
      await sleep(250)
    }
    const after = await readInteractions()
    check('the heading still receives the drag pointer', !!dragPoint && after > before, `${before} -> ${after}`)

    const attachment = await small.cdp.evaluate(
      `(async () => { const s = await window.noteApi.getState(); return JSON.stringify(s.attachment) })()`
    )
    check(
      'the note is still attached to the desktop and interactive',
      /"attached":true/.test(attachment) && /"interactive":true/.test(attachment),
      attachment
    )

    /* ------------------------------------------------------ 13. the legacy curled edge */
    log('')
    log('=== Test 13: a legacy curled edge is kept, read as Straight, and only replaced by a real choice ===')
    // A note written by an earlier phase can still store `paperEdge: "curled"`. Its value has to
    // survive every change except an explicit edge selection, and the picker must never offer it.
    const legacyWindow = await app.applyAppearance(noteId, {
      material: 'weathered-parchment',
      edge: 'curled',
      details: {}
    })
    const legacyStart = await uiState(legacyWindow.cdp)
    check(
      'a note stored with the legacy curled edge still renders with that value',
      legacyStart.paperClass ===
        `note__paper ${paperClasses({ material: 'weathered-parchment', edge: 'curled', details: {} })}`,
      legacyStart.paperClass
    )

    await pressButton(legacyWindow.cdp)
    let legacyPanel = await uiState(legacyWindow.cdp)
    check(
      'the picker does not offer Curled as an edge at all',
      legacyPanel.panel?.edges.length === 3 &&
        !(legacyPanel.panel?.edges ?? []).some((e) => e.name === 'Curled'),
      JSON.stringify(legacyPanel.panel?.edges.map((e) => e.name))
    )
    check(
      'the picker reads the legacy curled edge as Straight selected',
      legacyPanel.panel?.edges.find((e) => e.name === 'Straight')?.checked === 'true' &&
        legacyPanel.panel?.edges.filter((e) => e.checked === 'true').length === 1,
      JSON.stringify(legacyPanel.panel?.edges.map((e) => `${e.name}:${e.checked}`))
    )
    check(
      'reading it as Straight did not turn the Curled Corners detail on',
      legacyPanel.panel?.details.find((d) => d.name === 'Curled Corners')?.pressed === 'false' &&
        !(legacyPanel.paperClass ?? '').includes('paper-detail--curl'),
      `detail=${legacyPanel.panel?.details.find((d) => d.name === 'Curled Corners')?.pressed} class=${legacyPanel.paperClass}`
    )

    // Changing the material must preserve the stored legacy edge.
    await pressMaterial(legacyWindow.cdp, 'Vellum')
    await app.settle()
    const afterMaterial = await readNoteFile(notesDir, noteId)
    check(
      'changing the material preserves the legacy curled edge on disk',
      afterMaterial?.style?.paperEdge === 'curled' && afterMaterial?.style?.paperMaterial === 'vellum',
      JSON.stringify({ edge: afterMaterial?.style?.paperEdge, material: afterMaterial?.style?.paperMaterial })
    )

    // Toggling a detail must preserve it too.
    await pressDetail(legacyWindow.cdp, 'Visible Fibres')
    await app.settle()
    const afterDetail = await readNoteFile(notesDir, noteId)
    check(
      'toggling a detail preserves the legacy curled edge on disk',
      afterDetail?.style?.paperEdge === 'curled' && afterDetail?.style?.paperDetails?.fibres === true,
      JSON.stringify({ edge: afterDetail?.style?.paperEdge, fibres: afterDetail?.style?.paperDetails?.fibres })
    )

    // Explicitly choosing a real edge must replace it.
    await pressEdge(legacyWindow.cdp, 'Deckled')
    await app.settle()
    const afterEdge = await readNoteFile(notesDir, noteId)
    check(
      'explicitly choosing an edge replaces the legacy curled value on disk',
      afterEdge?.style?.paperEdge === 'deckled',
      JSON.stringify(afterEdge?.style?.paperEdge)
    )
    legacyPanel = await uiState(legacyWindow.cdp)
    check(
      'after choosing a real edge the picker marks that choice',
      legacyPanel.panel?.edges.find((e) => e.checked === 'true')?.name === 'Deckled',
      JSON.stringify(legacyPanel.panel?.edges.map((e) => `${e.name}:${e.checked}`))
    )
  } catch (error) {
    fail++
    log('')
    log(`=== HARNESS ERROR: ${error instanceof Error ? error.stack : String(error)} ===`)
  } finally {
    log('')
    log('=== Cleanup: remove the notes this harness created ===')
    if (app?.panel) {
      let confirmed = 0
      for (const id of created) {
        try {
          const result = await app.evalPanel(`window.devApi.deleteNote(${q(id)}, true)`)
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
