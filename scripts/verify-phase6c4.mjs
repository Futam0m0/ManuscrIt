#!/usr/bin/env node
/**
 * Phase 6C4 verification harness for Medieval Sticky Notes.
 *
 * Phase 6C4 paints the paper appearance that Phase 6C3 already persists: a paper *material*,
 * a paper *edge* silhouette and five independent paper *details*. There is still no UI for
 * any of it (the toolbar controls are Phase 6C5), so the only honest way to check the
 * *rendering* is to drive the real built application (`npx electron .`), set the appearance
 * through the real IPC boundary, and then read what the note window actually computes.
 *
 * The renderer applies a note's appearance from its `NoteStyle` when it receives a note
 * state - exactly as it does for ink and illuminated initials - so each change below is made
 * with a real `noteApi.setPaper(...)` and then made visible by re-opening the note. That also
 * exercises the requirement that reopening a note keeps the same (deterministic) appearance.
 *
 * The harness checks, against live note windows:
 *
 *  1. Default / legacy compatibility: a note with no paper fields of its own renders the
 *     original Phase 5 look - the aged-parchment gradients, border and shadow, on a paper
 *     layer that carries no details - while `.note` itself is a transparent layout box.
 *  2. The four materials each paint a distinct surface and reach the right class.
 *  3. The four edges are represented; deckled and torn use a stretched SVG mask that scales
 *     with the box (never a fixed `clip-path: path()`), straight and curled need no mask, and
 *     the curled edge never switches the independent curl detail on.
 *  4. All five details work independently and combine; depth keeps the baseline shadow.
 *  5. Deterministic ageing: the stain anchors come from the note id, match the shared
 *     `stainVars` derivation exactly, stay stable across a reopen and differ between notes.
 *  6. Interaction safety: the paper layer never takes input (text, toolbar, drag), the grips
 *     keep their z-index and offsets, and the note stays attached and interactive.
 *  7. Dimensions: the paper layer's *element bounds* stay inside the window and stage at the
 *     smallest and a large note size, and the masks still cover the box. (These checks measure
 *     the elements' bounding rectangles, not painted pixels - CSS shadow/effect pixels are not
 *     independently pixel-sampled in this phase. The C1 requirement that decorative effects
 *     create no external halo is met by keeping the silhouette inside the window; see the report.)
 *
 * Usage:
 *   node scripts/verify-phase6c4.mjs
 *
 * Notes:
 *  - The harness only ever deletes notes it created itself, in a `finally` block.
 *  - A full transcript is written to scripts/phase6c4-results.txt.
 */

import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import os from 'node:os'
import { stainVars } from '../src/renderer/src/paperSurface.ts'

const require = createRequire(import.meta.url)
const electronPath = require('electron')

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = 9339
const DEBUG_URL = `http://127.0.0.1:${PORT}`
const TRANSCRIPT = join(ROOT, 'scripts', 'phase6c4-results.txt')
const NOTE_SUFFIX = '.note.json'
const USER_DATA_DIR = join(ROOT, '.electron-userdata-phase6c4')

const MATERIALS = ['aged-parchment', 'vellum', 'weathered-parchment', 'handmade-paper']
const EDGES = ['straight', 'deckled', 'torn', 'curled']
const DETAILS = ['texture', 'fibres', 'ageing', 'depth', 'curl']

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

/** A snapshot of everything the paper layer is actually computing right now. */
function paperInfo(cdp) {
  return cdp.evaluate(`(() => {
    const el = document.querySelector('.note__paper')
    if (!el) return null
    const own = getComputedStyle(el)
    const before = getComputedStyle(el, '::before')
    const after = getComputedStyle(el, '::after')
    // A pristine authored 1px border, measured in this same window, so the paper's border can
    // be compared against the browser's own computed representation of 1px on this display
    // (a fractional-DPR display reports a 1px CSS border as e.g. "0.666667px").
    const ref = document.createElement('div')
    ref.style.cssText = 'position:absolute;width:0;height:0;border-top:1px solid red;pointer-events:none'
    document.body.appendChild(ref)
    const borderReference = getComputedStyle(ref).borderTopWidth
    ref.remove()
    return {
      className: el.className,
      pointerEvents: own.pointerEvents,
      boxShadow: own.boxShadow,
      filter: own.filter,
      beforeBackground: before.backgroundImage,
      beforeMask: before.maskImage || before.webkitMaskImage,
      beforeMaskSize: before.maskSize || before.webkitMaskSize,
      beforeShadow: before.boxShadow,
      beforeBorderTopWidth: before.borderTopWidth,
      beforeBorderTopStyle: before.borderTopStyle,
      beforeBorderTopColor: before.borderTopColor,
      borderReference,
      devicePixelRatio: window.devicePixelRatio,
      afterContent: after.content,
      material: own.getPropertyValue('--paper-material').trim(),
      texture: own.getPropertyValue('--paper-texture').trim(),
      fibres: own.getPropertyValue('--paper-fibres').trim(),
      ageing: own.getPropertyValue('--paper-ageing').trim(),
      edgeMask: own.getPropertyValue('--edge-mask').trim(),
      inlineStain1x: el.style.getPropertyValue('--stain-1-x'),
      inlineStain1y: el.style.getPropertyValue('--stain-1-y'),
      inlineStain3y: el.style.getPropertyValue('--stain-3-y'),
      layerCount: document.querySelectorAll('.note__paper').length
    }
  })()`)
}

/**
 * Bounding rectangles of the note, the paper layer, the stage and the window.
 *
 * These are the *elements'* boxes, not a pixel sample of what is painted: a `box-shadow`, a
 * `drop-shadow` or a masked silhouette can extend beyond its element's rect, so containment
 * here is a statement about element layout, not a proof that every painted pixel stays inside
 * the window.
 */
function geometry(cdp) {
  return cdp.evaluate(`(() => {
    const box = (selector) => {
      const el = document.querySelector(selector)
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
    }
    const note = document.querySelector('.note')
    return {
      note: box('.note'),
      paper: box('.note__paper'),
      stage: box('.stage'),
      viewport: { width: window.innerWidth, height: window.innerHeight },
      noteBackground: note ? getComputedStyle(note).backgroundImage : null,
      noteBorderColor: note ? getComputedStyle(note).borderTopColor : null
    }
  })()`)
}

/** Whether a point over each layer resolves to the paper element (it must never). */
function elementFromPointScan(cdp) {
  return cdp.evaluate(`(() => {
    const paper = document.querySelector('.note__paper')
    const out = {}
    const sample = (name, selector) => {
      const el = document.querySelector(selector)
      if (!el) { out[name] = 'missing'; return }
      const b = el.getBoundingClientRect()
      const x = Math.round(b.left + Math.min(24, b.width / 2))
      const y = Math.round(b.top + b.height / 2)
      const top = document.elementFromPoint(x, y)
      out[name] = top === paper ? 'PAPER' : top ? top.className || top.tagName : 'null'
    }
    sample('header', '.note__header')
    sample('body', '.note__body')
    sample('editor', '.note-editor__content')
    sample('toolbar', '.format-toolbar')
    return out
  })()`)
}

/** A real left press-and-release on an element. */
async function pressAt(cdp, selector) {
  const box = await cdp.evaluate(`(() => {
    const el = document.querySelector(${q(selector)})
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
  })()`)
  if (!box) throw new Error(`no element matches ${q(selector)}`)
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y, button: 'none', buttons: 0 })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', buttons: 1, clickCount: 1 })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', buttons: 0, clickCount: 1 })
  await sleep(200)
}

/** A point on the heading that really is the drag surface (not a button or grip). */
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

/* --------------------------------------------------------------------- the app */

class App {
  constructor(child) {
    this.child = child
    this.panel = null
    // Note-window CDP connections, cached by stable CDP target id. Reusing a connection for a
    // target that is still present avoids opening (and leaking) a fresh WebSocket on every scan
    // - `openNoteWindow()`/`applyAppearance()` poll `noteWindows()` repeatedly, so it matters.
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
    // If the panel never comes up, the caller's `finally` has no App to stop, so tear the
    // child down here and rethrow the original error. `stop()` is idempotent.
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
   * Connections are cached by CDP *target id*: a note window that is still present keeps its
   * existing connection (no new WebSocket per scan), and a target that has disappeared - a
   * closed or reloaded window - has its connection closed and dropped from the cache. The
   * cache is the only place note-window connections live, so nothing stale is left behind.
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

  /** Flush pending saves, then wait for the write queue to settle. */
  async settle() {
    await this.evalPanel('window.devApi.flush()')
    await sleep(500)
  }

  /**
   * Set an appearance through the real IPC boundary and reopen the note, so the paper layer is
   * painted from the *persisted* appearance - which is how a note applies its `NoteStyle`.
   */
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
  log('Medieval Sticky Notes - Phase 6C4 verification harness (paper appearance rendering)')
  log(`date:        ${new Date().toISOString()}`)
  log(`platform:    ${os.type()} ${os.release()}`)
  log(`node:        ${process.version}`)
  log(`electron:    ${electronPath}`)
  log('')

  const created = []
  let app = null
  let notesDir = null

  try {
    log('=== Test 1: a note with no paper fields still renders the original parchment ===')
    app = await App.launch('run1')
    const paths = await app.evalPanel('window.devApi.getPaths()')
    if (!paths) throw new Error('no storage paths: the storage layer failed to initialise')
    notesDir = paths.notes
    log(`  notes folder: ${notesDir}`)

    const meta = await app.evalPanel('window.libraryApi.create()')
    created.push(meta.id)
    await sleep(1200)
    let live = await app.openNoteWindow(meta.id)
    check('the note has a window to drive', !!live, `id=${meta.id}`)

    const styleBefore = await live.cdp.evaluate(
      `(async () => { const s = await window.noteApi.getState(); return JSON.stringify(s.note.style) })()`
    )
    check(
      'the created note carries no paper fields of its own (a legacy-style note)',
      !/paperMaterial|paperEdge|paperDetails/.test(styleBefore),
      styleBefore
    )

    const base = await paperInfo(live.cdp)
    check('exactly one paper layer is painted', base?.layerCount === 1, `layers = ${base?.layerCount}`)
    check(
      'the default appearance is aged parchment with a straight edge and no details',
      base?.className === 'note__paper paper-material--aged-parchment paper-edge--straight',
      base?.className
    )
    // The three original parchment gradients, plus the highlight and shade, unchanged.
    check(
      'the default surface is still the Phase 5 parchment recipe',
      base?.beforeBackground.includes('rgb(239, 224, 184)') &&
        base?.beforeBackground.includes('rgb(230, 211, 163)') &&
        base?.beforeBackground.includes('rgb(220, 198, 145)') &&
        base?.beforeBackground.includes('rgba(255, 250, 230, 0.85)') &&
        base?.beforeBackground.includes('rgba(150, 110, 60, 0.28)'),
      base?.beforeBackground
    )
    // The border moved onto `::before` with the rest of the paint, so the default must still
    // carry the authored `1px solid rgba(122, 86, 45, 0.55)` border. The width is compared
    // against the browser's own computed representation of an authored 1px border *on this
    // display* (measured live as `borderReference`) rather than the literal string "1px": a
    // fractional-DPR display (this machine is devicePixelRatio 1.5) reports 1px as "0.666667px".
    // The colour is compared in the browser's computed `rgba(...)` form, whitespace normalised.
    check(
      'the default paper keeps the original 1px solid border',
      base?.beforeBorderTopStyle === 'solid' &&
        base?.beforeBorderTopWidth === base?.borderReference &&
        (base?.beforeBorderTopColor ?? '').replace(/\s+/g, '') === 'rgba(122,86,45,0.55)',
      `${base?.beforeBorderTopWidth} ${base?.beforeBorderTopStyle} ${base?.beforeBorderTopColor} ` +
        `(1px reference = ${base?.borderReference} @ dpr ${base?.devicePixelRatio})`
    )
    check(
      'the default inner and outer shadows are unchanged',
      base?.beforeShadow.includes('rgba(120, 84, 40, 0.35)') &&
        base?.beforeShadow.includes('rgba(120, 84, 40, 0.5)') &&
        base?.boxShadow.includes('rgba(0, 0, 0, 0.45)'),
      `${base?.beforeShadow} | ${base?.boxShadow}`
    )
    check(
      'the straight edge adds no mask',
      base?.beforeMask === 'none' && base?.edgeMask === '',
      `mask=${base?.beforeMask}`
    )
    check(
      'the curl overlay is absent when the curl detail is off',
      base?.afterContent === 'none' || base?.afterContent === 'normal',
      `::after content = ${base?.afterContent}`
    )

    const geom = await geometry(live.cdp)
    check(
      '.note itself paints nothing any more (a transparent layout box)',
      geom?.noteBackground === 'none' && /rgba\(0, 0, 0, 0\)/.test(geom?.noteBorderColor ?? ''),
      `background=${geom?.noteBackground} border=${geom?.noteBorderColor}`
    )
    check(
      'the paper layer lines up with the old note border box (1px outset on every side)',
      Math.abs(geom.paper.left - (geom.note.left - 1)) <= 1.5 &&
        Math.abs(geom.paper.top - (geom.note.top - 1)) <= 1.5 &&
        Math.abs(geom.paper.width - (geom.note.width + 2)) <= 2 &&
        Math.abs(geom.paper.height - (geom.note.height + 2)) <= 2,
      `note=${JSON.stringify(geom.note)} paper=${JSON.stringify(geom.paper)}`
    )

    /* ----------------------------------------------------------------- materials */
    log('')
    log('=== Test 2: all four materials paint a distinct surface ===')
    const backgrounds = {}
    for (const material of MATERIALS) {
      live = await app.applyAppearance(meta.id, { material, edge: 'straight', details: {} })
      const info = await paperInfo(live.cdp)
      backgrounds[material] = info.beforeBackground
      check(
        `the ${material} material reaches its class and paints a surface`,
        info.className.includes(`paper-material--${material}`) &&
          info.material.length > 0 &&
          info.beforeBackground.includes('gradient'),
        info.className
      )
    }
    check(
      'the four materials paint four different surfaces',
      new Set(Object.values(backgrounds)).size === 4,
      Object.keys(backgrounds).join(', ')
    )
    check(
      'the default material is genuinely the aged-parchment surface',
      backgrounds['aged-parchment'] === base.beforeBackground
    )

    /* --------------------------------------------------------------------- edges */
    log('')
    log('=== Test 3: the four edges, and the curl detail beside them ===')
    for (const edge of EDGES) {
      live = await app.applyAppearance(meta.id, { material: 'aged-parchment', edge, details: {} })
      const info = await paperInfo(live.cdp)
      check(`the ${edge} edge reaches its class`, info.className.includes(`paper-edge--${edge}`), info.className)
      if (edge === 'deckled' || edge === 'torn') {
        check(
          `the ${edge} edge uses a stretched SVG mask, not a fixed path`,
          info.beforeMask !== 'none' &&
            info.beforeMaskSize === '100% 100%' &&
            info.edgeMask.startsWith('url("data:image/svg'),
          `mask=${info.beforeMask.slice(0, 32)}… size=${info.beforeMaskSize}`
        )
        check(
          `the ${edge} edge replaces the rectangular shadow with one that follows the silhouette`,
          info.boxShadow === 'none' && info.filter.includes('drop-shadow'),
          `box-shadow=${info.boxShadow} filter=${info.filter}`
        )
      } else {
        check(`the ${edge} edge reshapes nothing (no mask)`, info.beforeMask === 'none', info.beforeMask)
      }
    }

    // The curled edge must never switch the independent curl detail on, and the curl detail
    // must ride on top of any edge.
    live = await app.applyAppearance(meta.id, { material: 'aged-parchment', edge: 'curled', details: {} })
    const curledEdgeOnly = await paperInfo(live.cdp)
    check(
      'choosing the curled edge does not enable the curl detail',
      curledEdgeOnly.className.includes('paper-edge--curled') &&
        !curledEdgeOnly.className.includes('paper-detail--curl') &&
        (curledEdgeOnly.afterContent === 'none' || curledEdgeOnly.afterContent === 'normal'),
      curledEdgeOnly.className
    )

    live = await app.applyAppearance(meta.id, { material: 'aged-parchment', edge: 'straight', details: { curl: true } })
    const curlOnly = await paperInfo(live.cdp)
    check(
      'the curl detail can be on with a straight edge',
      curlOnly.className.includes('paper-edge--straight') &&
        curlOnly.className.includes('paper-detail--curl') &&
        curlOnly.afterContent !== 'none' &&
        curlOnly.afterContent !== 'normal',
      `${curlOnly.className} ::after=${curlOnly.afterContent}`
    )

    live = await app.applyAppearance(meta.id, { material: 'aged-parchment', edge: 'torn', details: { curl: true } })
    const curlOnTorn = await paperInfo(live.cdp)
    check(
      'the curl detail composes with a torn edge instead of replacing it',
      curlOnTorn.className.includes('paper-edge--torn') &&
        curlOnTorn.className.includes('paper-detail--curl') &&
        curlOnTorn.beforeMask !== 'none' &&
        curlOnTorn.afterContent !== 'none' &&
        curlOnTorn.afterContent !== 'normal',
      curlOnTorn.className
    )

    /* ------------------------------------------------------------------- details */
    log('')
    log('=== Test 4: the five details work independently, and combine ===')
    for (const detail of DETAILS) {
      live = await app.applyAppearance(meta.id, {
        material: 'aged-parchment',
        edge: 'straight',
        details: { [detail]: true }
      })
      const info = await paperInfo(live.cdp)
      const on = (info.className.match(/paper-detail--[a-z]+/g) ?? []).join(',')
      check(
        `only the ${detail} detail is switched on`,
        on === `paper-detail--${detail}`,
        `details on: ${on || '(none)'}`
      )
      if (detail === 'texture' || detail === 'fibres' || detail === 'ageing') {
        check(`the ${detail} detail wires its own texture variable`, info[detail].length > 0, info[detail].slice(0, 40))
      }
      if (detail === 'depth') {
        check(
          'the depth detail keeps the baseline shadow and adds a highlight',
          info.beforeShadow.includes('rgba(255, 252, 240, 0.55)') &&
            info.beforeShadow.includes('rgba(120, 84, 40, 0.35)'),
          info.beforeShadow
        )
      }
      if (detail === 'curl') {
        check(
          'the curl detail draws the corner overlay',
          info.afterContent !== 'none' && info.afterContent !== 'normal',
          info.afterContent
        )
      }
    }

    live = await app.applyAppearance(meta.id, {
      material: 'aged-parchment',
      edge: 'straight',
      details: { texture: true, fibres: true, ageing: true, depth: true, curl: true }
    })
    const allDetails = await paperInfo(live.cdp)
    check(
      'all five details can be on at once',
      (allDetails.className.match(/paper-detail--[a-z]+/g) ?? []).length === 5,
      allDetails.className
    )

    /* ------------------------------------------------------- deterministic ageing */
    log('')
    log('=== Test 5: the ageing stains are deterministic and per-note ===')
    live = await app.applyAppearance(meta.id, {
      material: 'aged-parchment',
      edge: 'straight',
      details: { ageing: true }
    })
    const firstStains = await paperInfo(live.cdp)
    const expectedA = stainVars(meta.id)
    check(
      'the note derives its stain anchors from its own id (matching stainVars exactly)',
      firstStains.inlineStain1x === expectedA['--stain-1-x'] &&
        firstStains.inlineStain1y === expectedA['--stain-1-y'] &&
        firstStains.inlineStain3y === expectedA['--stain-3-y'],
      `dom=${firstStains.inlineStain1x},${firstStains.inlineStain1y} expected=${expectedA['--stain-1-x']},${expectedA['--stain-1-y']}`
    )
    const storedStyle = JSON.stringify((await readNoteFile(notesDir, meta.id)).style ?? {})
    check(
      'no stain coordinates were written to the note file (they are derived, not stored)',
      !/stain/i.test(storedStyle),
      storedStyle
    )
    // Reopen once more with the same appearance: the anchors must not move.
    live = await app.applyAppearance(meta.id, {
      material: 'aged-parchment',
      edge: 'straight',
      details: { ageing: true }
    })
    const reopened = await paperInfo(live.cdp)
    check(
      'reopening the note keeps the same stain arrangement',
      reopened.inlineStain1x === firstStains.inlineStain1x &&
        reopened.inlineStain1y === firstStains.inlineStain1y &&
        reopened.inlineStain3y === firstStains.inlineStain3y,
      `${reopened.inlineStain1x},${reopened.inlineStain1y}`
    )

    const second = await app.evalPanel('window.libraryApi.create()')
    created.push(second.id)
    await sleep(1200)
    const secondLive = await app.applyAppearance(second.id, {
      material: 'aged-parchment',
      edge: 'straight',
      details: { ageing: true }
    })
    const secondStains = await paperInfo(secondLive.cdp)
    const expectedB = stainVars(second.id)
    check(
      'the second note derives a different arrangement from its own id',
      secondStains.inlineStain1x === expectedB['--stain-1-x'] &&
        (secondStains.inlineStain1x !== firstStains.inlineStain1x ||
          secondStains.inlineStain1y !== firstStains.inlineStain1y),
      `first=${firstStains.inlineStain1x},${firstStains.inlineStain1y} second=${secondStains.inlineStain1x},${secondStains.inlineStain1y}`
    )

    /* ---------------------------------------------------------- interaction safety */
    log('')
    log('=== Test 6: the decorative layer never intercepts input ===')
    live = await app.applyAppearance(meta.id, {
      material: 'handmade-paper',
      edge: 'torn',
      details: { texture: true, fibres: true, ageing: true, depth: true, curl: true }
    })
    const busy = await paperInfo(live.cdp)
    check(
      'the paper layer is pointer-events: none',
      busy.pointerEvents === 'none',
      busy.pointerEvents
    )
    const scan = await elementFromPointScan(live.cdp)
    check(
      'every layer of the note still resolves to its own content, never the paper',
      Object.values(scan).every((hit) => hit !== 'PAPER' && hit !== 'missing'),
      JSON.stringify(scan)
    )

    const footerPresent = await live.cdp.evaluate(`!!document.querySelector('.note__footer')`)
    check(
      'the footer is completely removed from the DOM, not just visually hidden',
      footerPresent === false,
      `footer element present: ${footerPresent}`
    )

    const grips = await live.cdp.evaluate(`(() => {
      const handles = [...document.querySelectorAll('.note__handle')]
      const se = document.querySelector('.note__handle--se')
      return {
        count: handles.length,
        zIndexes: [...new Set(handles.map((h) => getComputedStyle(h).zIndex))],
        se: se ? { right: getComputedStyle(se).right, bottom: getComputedStyle(se).bottom } : null
      }
    })()`)
    check(
      'the eight resize grips keep their count and z-index',
      grips.count === 8 && grips.zIndexes.length === 1 && grips.zIndexes[0] === '3',
      JSON.stringify(grips)
    )
    check(
      'the resize grip offsets are unchanged',
      grips.se?.right === '-3px' && grips.se?.bottom === '-3px',
      JSON.stringify(grips.se)
    )

    const toolbarPresent = await live.cdp.evaluate(
      `!!document.querySelector('.note__body .format-toolbar')`
    )
    check('the formatting toolbar is still in the note body', toolbarPresent === true)

    const boldBefore = await live.cdp.evaluate(
      `document.querySelector('button[aria-label="Bold"]')?.getAttribute('aria-pressed')`
    )
    await pressAt(live.cdp, 'button[aria-label="Bold"]')
    const boldAfter = await live.cdp.evaluate(
      `document.querySelector('button[aria-label="Bold"]')?.getAttribute('aria-pressed')`
    )
    check(
      'a toolbar button is still clickable through the paper layer',
      boldBefore !== boldAfter,
      `${boldBefore} -> ${boldAfter}`
    )

    const focused = await live.cdp.evaluate(`(() => {
      const el = document.querySelector('.note-editor__content')
      if (!el) return false
      el.focus()
      return document.activeElement === el
    })()`)
    const textBeforeEdit = await live.cdp.evaluate(
      `document.querySelector('.note-editor__content').textContent`
    )
    await live.cdp.send('Input.insertText', { text: 'Rendering ' })
    await sleep(250)
    const textAfterEdit = await live.cdp.evaluate(
      `document.querySelector('.note-editor__content').textContent`
    )
    check(
      'text can still be typed into the note',
      focused === true && textAfterEdit.length > textBeforeEdit.length,
      `${textBeforeEdit.length} -> ${textAfterEdit.length}`
    )

    const readWindowPos = () => live.cdp.evaluate(`({ x: window.screenX, y: window.screenY })`)
    const posBeforeDrag = await readWindowPos()
    const dragPoint = await dragPointOnHeader(live.cdp)
    if (dragPoint) {
      await live.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: dragPoint.x, y: dragPoint.y, button: 'none', buttons: 0 })
      await live.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: dragPoint.x, y: dragPoint.y, button: 'left', buttons: 1, clickCount: 1 })
      await live.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: dragPoint.x + 12, y: dragPoint.y + 8, button: 'left', buttons: 1 })
      await live.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: dragPoint.x + 12, y: dragPoint.y + 8, button: 'left', buttons: 0, clickCount: 1 })
      await sleep(250)
    }
    const posAfterDrag = await readWindowPos()
    const moved = posAfterDrag.x !== posBeforeDrag.x || posAfterDrag.y !== posBeforeDrag.y
    check(
      'the heading still receives the drag pointer',
      !!dragPoint && moved,
      `moved: ${moved}`
    )

    const attachment = await live.cdp.evaluate(
      `(async () => { const s = await window.noteApi.getState(); return JSON.stringify(s.attachment) })()`
    )
    check(
      'the note is still attached to the desktop and interactive',
      /"attached":true/.test(attachment) && /"interactive":true/.test(attachment),
      attachment
    )

    /* ---------------------------------------------------------------- dimensions */
    // These checks assert that the paper layer's *element bounds* stay within the window and the
    // stage padding at the size extremes. They do not sample painted pixels, so they do not by
    // themselves prove that shadow/effect pixels stay inside - the harness measures elements, not
    // the raster the compositor produces.
    log('')
    log("=== Test 7: the paper layer's element bounds stay inside the window at the smallest and a large size ===")
    const sizeOf = () => live.cdp.evaluate(`({ width: window.innerWidth, height: window.innerHeight })`)

    await live.cdp.evaluate(
      `(async () => { window.noteApi.resizeStart('se'); window.noteApi.resizeMove('se', -4000, -4000); window.noteApi.resizeEnd(); return true })()`
    )
    await app.settle()
    const small = await sizeOf()
    const smallGeom = await geometry(live.cdp)
    const smallInfo = await paperInfo(live.cdp)
    check(
      'the note reached its minimum supported size',
      small.width <= 184 && small.height <= 144,
      `${small.width}x${small.height}`
    )
    check(
      'at the minimum size the paper element bounds stay inside the window and stage',
      smallGeom.paper.left >= -1 &&
        smallGeom.paper.top >= -1 &&
        smallGeom.paper.right <= smallGeom.viewport.width + 1 &&
        smallGeom.paper.bottom <= smallGeom.viewport.height + 1 &&
        smallGeom.paper.left >= smallGeom.stage.left - 1 &&
        smallGeom.paper.right <= smallGeom.stage.right + 1,
      `paper=${JSON.stringify(smallGeom.paper)} viewport=${JSON.stringify(smallGeom.viewport)}`
    )
    check(
      'the torn mask still covers the whole (tiny) box',
      smallInfo.beforeMaskSize === '100% 100%' && smallInfo.beforeMask !== 'none',
      smallInfo.beforeMaskSize
    )

    await live.cdp.evaluate(
      `(async () => { window.noteApi.resizeStart('se'); window.noteApi.resizeMove('se', 4000, 4000); window.noteApi.resizeEnd(); return true })()`
    )
    await app.settle()
    const large = await sizeOf()
    const largeGeom = await geometry(live.cdp)
    const largeInfo = await paperInfo(live.cdp)
    check(
      'the note reached its maximum supported size',
      large.width >= 896 && large.height >= 696,
      `${large.width}x${large.height}`
    )
    check(
      'at the maximum size the paper element bounds stay inside the window and stage',
      largeGeom.paper.left >= -1 &&
        largeGeom.paper.top >= -1 &&
        largeGeom.paper.right <= largeGeom.viewport.width + 1 &&
        largeGeom.paper.bottom <= largeGeom.viewport.height + 1 &&
        largeGeom.paper.right <= largeGeom.stage.right + 1,
      `paper=${JSON.stringify(largeGeom.paper)} viewport=${JSON.stringify(largeGeom.viewport)}`
    )
    check(
      'the torn mask still covers the whole (large) box',
      largeInfo.beforeMaskSize === '100% 100%' && largeInfo.beforeMask !== 'none',
      largeInfo.beforeMaskSize
    )
  } catch (error) {
    fail++
    log('')
    log(`=== HARNESS ERROR: ${error instanceof Error ? error.stack : String(error)} ===`)
  } finally {
    /* ------------------------------------------------------------------ cleanup */
    // Runs whether the checklist succeeded or threw, so a failed assertion can never leave
    // notes behind in the user's real Notes folder. Each id is attempted on its own, and the
    // app or its panel may already be gone, so nothing here may throw.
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
