#!/usr/bin/env node
/**
 * Paper-appearance integration harness for Medieval Sticky Notes.
 *
 * This one harness replaces the three phase-specific paper harnesses (6C3 persistence and
 * IPC, 6C4 rendering, 6C5 the paper-appearance controls) with a single run that covers the
 * whole paper feature end to end. Each section below began life as one of those harnesses and
 * keeps its assertions; the appearance controls have since become the Quill writing-settings
 * palette (Phase 7D5). Only the shared scaffolding moved into `harness.mjs`.
 *
 * It drives the *real built application* (`npx electron .`) over the Chrome DevTools
 * Protocol, so nothing is mocked - every change is made through the same bridge a note
 * window uses, and the persisted JSON is read back off disk.
 *
 *  Section 1 - IPC and persistence.
 *    The narrow `noteApi.setPaper` surface, which now takes a single material id; a real note
 *    window stores its material and only `style.paperMaterial` reaches the file (no legacy edge
 *    or detail field is invented); an unknown material is normalised rather than written
 *    through; a window that is not a note cannot use the channel at all (the note is resolved
 *    from the sender); `note:get-state` still reports the material and the schema version is
 *    unchanged; two notes keep independent materials.
 *
 *  Section 2 - rendering.
 *    A note with no paper fields still renders the approved default material; the four
 *    materials paint four distinct bundled WebP sheets, each covering the whole window
 *    (`cover` / `center` / `no-repeat`) with no mask, clip path, shadow, border, radius or
 *    margin; the paper reaches every window boundary (no wallpaper gap); the decorative layer
 *    never intercepts input; and the paper still fills the window at the smallest and largest
 *    sizes.
 *
 *  Section 3 - the quill writing-settings palette.
 *    The heading quill button (`❧`, "Writing settings"); open/close (button, Escape, outside
 *    press, inside press); the four-material grid previewed with the bundled sheets; immediate
 *    preview; material-only persistence; last-write-wins under rapid changes; a visible save
 *    failure; no leakage between notes; layout at the 180x140 minimum; the *absence* of any
 *    edge or paper-detail control; and regression of the editor and drag surface.
 *
 *  Section 4 - legacy paper fields.
 *    Notes seeded on disk before launch - one carrying a legacy `paperEdge`, five `paperDetails`
 *    switches and an unknown style field, one carrying the legacy `curled` edge - keep every one
 *    of them when their material changes, while their legacy classes still reach the paper layer
 *    but paint nothing (the note stays a clean rectangle).
 *
 * Usage:
 *   npm run build
 *   node scripts/verify/paper.mjs
 *
 * Notes:
 *  - The harness only ever deletes notes it created itself, in a `finally` block.
 *  - A full transcript is written to scripts/verify/results/paper.txt.
 */
import { dirname, join } from 'node:path'
import os from 'node:os'
import { mkdir, rm } from 'node:fs/promises'
import {
  App,
  NOTE_SUFFIX,
  ROOT,
  createReport,
  electronPath,
  q,
  readNoteFile,
  seedNoteFile,
  sleep,
  writeTranscript
} from './harness.mjs'
import { paperClasses } from '../../src/shared/paper.ts'

const PORT = 9338
const TRANSCRIPT = join(ROOT, 'scripts', 'verify', 'results', 'paper.txt')
const USER_DATA_DIR = join(ROOT, '.electron-userdata-paper')

const MATERIALS = ['aged-parchment', 'vellum', 'weathered-parchment', 'handmade-paper']

/** Labels the palette prints, so a selection can be driven by the ids the app stores. */
const MATERIAL_LABELS = {
  'aged-parchment': 'Aged Parchment',
  vellum: 'Vellum',
  'weathered-parchment': 'Weathered Parchment',
  'handmade-paper': 'Handmade Paper'
}

/**
 * Ids of the two legacy notes the harness seeds on disk *before* the app is launched, so the
 * app reads them at startup exactly as an earlier phase would have written them.
 */
const LEGACY_ID = 'harness-legacy-paper'
const LEGACY_CURLED_ID = 'harness-legacy-curled'
const LEGACY_STYLE = {
  paperMaterial: 'aged-parchment',
  paperEdge: 'torn',
  paperDetails: { texture: true, fibres: true, ageing: false, depth: true, curl: false },
  // A style property the vocabulary does not know: the spread must carry it through.
  futureFlag: 'keep me'
}
const LEGACY_CURLED_STYLE = {
  paperMaterial: 'aged-parchment',
  paperEdge: 'curled',
  paperDetails: { texture: false, fibres: false, ageing: false, depth: false, curl: false }
}

/** Every class token in the note's DOM, so "it looks the same" can be observed, not assumed. */
const CLASS_TOKENS = `JSON.stringify([...new Set(Array.from(document.querySelectorAll('*')).flatMap((e) => [...e.classList]))].sort())`

/* ------------------------------------------------- note-window reading helpers */

/** A snapshot of everything the paper layer is actually computing right now. */
function paperInfo(cdp) {
  return cdp.evaluate(`(() => {
    const el = document.querySelector('.note__paper')
    if (!el) return null
    const own = getComputedStyle(el)
    return {
      className: el.className,
      pointerEvents: own.pointerEvents,
      // Since Phase 7D4 the note is painted from exactly one image: the selected material's
      // bundled WebP, applied as the element's own inline background. There is no ::before
      // pseudo-element and no silhouette, so the element itself is the whole story.
      backgroundImage: own.backgroundImage,
      backgroundSize: own.backgroundSize,
      backgroundPosition: own.backgroundPosition,
      backgroundRepeat: own.backgroundRepeat,
      maskImage: own.maskImage || own.webkitMaskImage,
      clipPath: own.clipPath,
      boxShadow: own.boxShadow,
      filter: own.filter,
      borderTopWidth: own.borderTopWidth,
      borderTopStyle: own.borderTopStyle,
      borderTopColor: own.borderTopColor,
      borderTopLeftRadius: own.borderTopLeftRadius,
      marginTop: own.marginTop,
      layerCount: document.querySelectorAll('.note__paper').length
    }
  })()`)
}

/**
 * Bounding rectangles of the note, the paper layer, the stage and the window, plus the
 * layout properties that prove neither the note nor the stage leaves any room around the
 * paper (no padding, border, radius, shadow or margin).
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
    const noteStyle = note ? getComputedStyle(note) : null
    const stage = document.querySelector('.stage')
    const stageStyle = stage ? getComputedStyle(stage) : null
    return {
      note: box('.note'),
      paper: box('.note__paper'),
      stage: box('.stage'),
      viewport: { width: window.innerWidth, height: window.innerHeight },
      noteBackground: noteStyle ? noteStyle.backgroundImage : null,
      noteBorderColor: noteStyle ? noteStyle.borderTopColor : null,
      noteBorderStyle: noteStyle ? noteStyle.borderTopStyle : null,
      noteBoxShadow: noteStyle ? noteStyle.boxShadow : null,
      noteBorderRadius: noteStyle ? noteStyle.borderTopLeftRadius : null,
      noteMargin: noteStyle ? noteStyle.marginTop : null,
      stagePadding: stageStyle ? stageStyle.paddingTop : null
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

/* -------------------------------------------------------- palette reading helpers */

/**
 * A snapshot of the note's heading quill button, the basic formatting bar and (when open) the
 * floating writing-settings palette.
 *
 * Each entry in `grips` is computed with `elementFromPoint` at that grip's centre: a grip
 * whose centre resolves to the palette is a grip the palette is standing on, which is exactly
 * what the palette's inset has to avoid.
 */
function uiState(cdp) {
  return cdp.evaluate(`(() => {
    const rect = (el) => {
      const r = el.getBoundingClientRect()
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
    }
    const note = document.querySelector('.note')
    const quillButton = document.querySelector('.note__quill')
    const actionButton = document.querySelector('.note__action')
    const boldButton = document.querySelector('.format-toolbar__button--bold')
    const panel = document.querySelector('.quill-palette')

    const out = {
      note: note ? rect(note) : null,
      stage: document.querySelector('.stage') ? rect(document.querySelector('.stage')) : null,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      paperClass: document.querySelector('.note__paper')?.className ?? null,
      hasEditor: !!document.querySelector('.note-editor__content'),
      button: quillButton
        ? {
            label: quillButton.getAttribute('aria-label'),
            title: quillButton.getAttribute('title'),
            glyph: (quillButton.textContent || '').trim(),
            expanded: quillButton.getAttribute('aria-expanded'),
            hasPopup: quillButton.getAttribute('aria-haspopup'),
            active: quillButton.classList.contains('is-active'),
            rect: rect(quillButton),
            size: { width: Math.round(quillButton.getBoundingClientRect().width), height: Math.round(quillButton.getBoundingClientRect().height) }
          }
        : null,
      actionSize: actionButton
        ? { width: Math.round(actionButton.getBoundingClientRect().width), height: Math.round(actionButton.getBoundingClientRect().height) }
        : null,
      boldSize: boldButton
        ? { width: Math.round(boldButton.getBoundingClientRect().width), height: Math.round(boldButton.getBoundingClientRect().height) }
        : null,
      // The always-visible basic bar - present whether or not the palette is open.
      basicControls: {
        bold: !!document.querySelector('.format-toolbar__button--bold'),
        italic: !!document.querySelector('.format-toolbar__button--italic'),
        underline: !!document.querySelector('.format-toolbar__button--underline'),
        strike: !!document.querySelector('.format-toolbar__button--strike'),
        bulletList: !!document.querySelector('.format-toolbar__group[aria-label="List"]'),
        font: !!document.querySelector('select[aria-label="Font family"]')
      },
      // The secondary controls live in the palette; they are on screen only while it is open.
      paletteControls: {
        noteInk: !!document.querySelector('select[aria-label="Whole-note ink colour"]'),
        selectionInk: !!document.querySelector('.format-toolbar__group[aria-label="Ink colour for the selection"]'),
        initial: !!document.querySelector('select[aria-label="Illuminated initial"]')
      },
      // There must be no edge or paper-detail control anywhere in the finished interface.
      edgeControls: document.querySelectorAll('[aria-label*="paper edge" i], [aria-label*="deckled" i], [aria-label*="torn edge" i], [aria-label*="curled edge" i]').length,
      detailControls: document.querySelectorAll('[aria-label*="paper detail" i], [aria-label*="surface texture" i], [aria-label*="visible fibres" i], [aria-label*="ageing and stains" i], [aria-label*="natural shadows" i], [aria-label*="curled corners" i]').length,
      toolbar: (() => {
        const bar = document.querySelector('.format-toolbar')
        if (!bar) return null
        const cs = getComputedStyle(bar)
        const children = [...bar.children]
        return {
          overflowY: cs.overflowY,
          clientHeight: bar.clientHeight,
          scrollHeight: bar.scrollHeight,
          childLabels: children.map((el) => el.getAttribute('aria-label') ?? el.className.split(' ')[0])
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
          topIsPanel: !!(top && top.closest && top.closest('.quill-palette'))
        }
      })
    }

    if (!panel) {
      out.panel = null
      return out
    }

    const cs = getComputedStyle(panel)
    const optionIn = (groupLabel) =>
      [...document.querySelectorAll('[aria-label=' + JSON.stringify(groupLabel) + '] > button')].map((b) => ({
        name: (b.querySelector('.quill-palette__option-name')?.textContent || '').trim(),
        checked: b.getAttribute('aria-checked'),
        role: b.getAttribute('role'),
        selected: b.classList.contains('is-selected'),
        focusable: b.tabIndex >= 0,
        // The swatch is painted with the material's own bundled sheet as an inline background.
        swatch: (b.querySelector('.quill-palette__swatch')?.getAttribute('style') || '')
      }))

    out.panel = {
      ...rect(panel),
      role: panel.getAttribute('role'),
      label: panel.getAttribute('aria-label'),
      zIndex: cs.zIndex,
      overflowY: cs.overflowY,
      scrollHeight: panel.scrollHeight,
      clientHeight: panel.clientHeight,
      // Every control a keyboard can reach inside the palette.
      tabbableControls: panel.querySelectorAll('button, select, input, [tabindex]').length,
      headingTexts: [...panel.querySelectorAll('.quill-palette__heading')].map((h) => (h.textContent || '').trim()),
      error: (panel.querySelector('.quill-palette__error')?.textContent || '').trim() || null,
      errorRole: panel.querySelector('.quill-palette__error')?.getAttribute('role') ?? null,
      materials: optionIn('Paper material')
    }
    return out
  })()`)
}

/**
 * The eight resize grips, each probed with the browser's own hit-testing while the palette is
 * open.
 *
 * A grip is only reachable if a pointer over it actually reaches it. Every integer point inside
 * a grip's box - clamped to the window, because a corner grip deliberately overhangs the note by
 * a few pixels - is resolved with `document.elementFromPoint`, which is the very hit-test a real
 * pointer event performs. A point that resolves to the palette is a point of the grip the
 * palette is standing on, i.e. part of the grip a user could not grab.
 *
 * A point that resolves to a *different* grip still counts as reachable: two grips overlap at
 * each corner by design, and either one resizes the note. What must never happen is a grip's own
 * area resolving to the palette. (This is a DOM-level hit-test - the element a pointer reaches -
 * which is exactly the property in question; it is not an OS-level window hit-test, and does not
 * claim to be.)
 */
function gripsReachability(cdp) {
  return cdp.evaluate(`(() => {
    const W = window.innerWidth
    const H = window.innerHeight
    const panel = document.querySelector('.quill-palette')
    const pr = panel ? panel.getBoundingClientRect() : null
    const overlaps = (r) =>
      !!pr && !(r.right <= pr.left || r.left >= pr.right || r.bottom <= pr.top || r.top >= pr.bottom)
    return [...document.querySelectorAll('.note__handle')].map((grip) => {
      const r = grip.getBoundingClientRect()
      const cx = Math.round(r.left + r.width / 2)
      const cy = Math.round(r.top + r.height / 2)
      // Inset by 2px so the grip's own 2px rounded corners are never sampled, then clamp to the
      // window (a corner grip overhangs the note, so part of its box is off-screen).
      let x0 = Math.max(1, Math.floor(r.left) + 2)
      let x1 = Math.min(W - 2, Math.ceil(r.right) - 2)
      let y0 = Math.max(1, Math.floor(r.top) + 2)
      let y1 = Math.min(H - 2, Math.ceil(r.bottom) - 2)
      // Never leave a grip unsampled: fall back to its centre point if the inset removed the box.
      if (x1 < x0) x0 = x1 = Math.min(Math.max(cx, 0), W - 1)
      if (y1 < y0) y0 = y1 = Math.min(Math.max(cy, 0), H - 1)
      let samples = 0
      let onGrip = 0
      let onPanel = 0
      const other = new Set()
      for (let x = x0; x <= x1; x += 2) {
        for (let y = y0; y <= y1; y += 2) {
          samples += 1
          const top = document.elementFromPoint(x, y)
          if (top && top.closest && top.closest('.note__handle')) onGrip += 1
          else if (top && top.closest && top.closest('.quill-palette')) onPanel += 1
          else other.add((top && (top.className || top.tagName)) || 'null')
        }
      }
      return {
        cls: grip.className.replace('note__handle ', ''),
        samples,
        onGrip,
        onPanel,
        otherBlocked: [...other],
        overlapsPanel: overlaps(r),
        reachable: samples > 0 && onGrip === samples
      }
    })
  })()`)
}

/**
 * Where the test presses to mean "outside the palette".
 *
 * With the paper reaching every window boundary there is no wallpaper gap left, so the only
 * useful "outside" a press can mean is *outside the palette*. The heading's own drag surface is
 * used first: a press there does not stop propagation, so it reaches the note window's own
 * "close the palette" listener. The editable body is the fallback for a note large enough that
 * the palette does not cover it.
 */
function outsidePoint(cdp) {
  return cdp.evaluate(`(() => {
    const note = document.querySelector('.note')
    if (!note) return null
    const blocked = (hit) => !!(hit.closest && (hit.closest('.quill-palette') || hit.closest('.note__handle')))
    const header = document.querySelector('.note__header')
    if (header) {
      const r = header.getBoundingClientRect()
      for (let y = Math.round(r.top) + 2; y < r.bottom - 1; y += 2) {
        for (let x = Math.round(r.left) + 2; x < r.right - 1; x += 2) {
          const hit = document.elementFromPoint(x, y)
          if (!hit || blocked(hit)) continue
          if (hit === header) return { x, y, note: true, inPanel: false, target: 'note__header' }
        }
      }
    }
    const body = document.querySelector('.note-editor__content')
    if (body) {
      const r = body.getBoundingClientRect()
      for (let y = Math.round(r.top) + 2; y < r.bottom - 1; y += 3) {
        for (let x = Math.round(r.left) + 2; x < r.right - 1; x += 3) {
          const hit = document.elementFromPoint(x, y)
          if (!hit || blocked(hit)) continue
          if (hit === body || body.contains(hit)) {
            return { x, y, note: note.contains(hit), inPanel: false, target: hit.className || hit.tagName }
          }
        }
      }
    }
    return null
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
 * The palette scrolls internally when the three sections do not fit - exactly what the
 * minimum 180x140 note requires - so a material choice may have to be scrolled to first.
 *
 * The press is hit-tested first and throws if it would land on something else, so a harness
 * mistake (or a genuinely unreachable control) can never be mistaken for a pass.
 */
async function pressElement(cdp, elementExpression, label) {
  const probe = await cdp.evaluate(`(() => {
    const el = ${elementExpression}
    if (!el) return { missing: true }
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const r = el.getBoundingClientRect()
    const x = Math.round(r.left + r.width / 2)
    const y = Math.round(r.top + r.height / 2)
    const top = document.elementFromPoint(x, y)
    return {
      x,
      y,
      hit: !!(top && (top === el || el.contains(top))),
      blockedBy: top ? top.className : null
    }
  })()`)
  if (probe.missing) throw new Error(`no element for ${label}`)
  if (!probe.hit) throw new Error(`a press on ${label} would not land on it (blocked by ${probe.blockedBy})`)
  await pressPoint(cdp, probe)
  return probe
}

const QUILL_BUTTON = `document.querySelector('.note__quill')`
const PALETTE_PRESENT = `!!document.querySelector('.quill-palette')`
const radioByLabel = (group, text) =>
  `[...document.querySelectorAll('[aria-label=${q(group)}] > button')].find((b) => (b.textContent || '').includes(${q(text)}))`
const materialByLabel = (text) => radioByLabel('Paper material', text)

const pressQuill = (cdp) => pressElement(cdp, QUILL_BUTTON, 'the quill "Writing settings" button')
const pressMaterial = (cdp, label) => pressElement(cdp, materialByLabel(label), `the "${label}" material`)
const pressOutside = async (cdp) => pressPoint(cdp, await outsidePoint(cdp))

/** Open the quill palette the way a user does - a real press on its button - if it is not open. */
async function openPalette(cdp) {
  if (await cdp.evaluate(PALETTE_PRESENT)) return
  await pressQuill(cdp)
  await sleep(160)
}

/** Close the quill palette with a real Escape press, if it is open. */
async function closePalette(cdp) {
  if (!(await cdp.evaluate(PALETTE_PRESENT))) return
  await pressEscape(cdp)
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

/* ---------------------------------------------------------------- section 1: IPC */

/** Section 1 - the IPC boundary and persistence (Phase 6C3). */
async function sectionIpc(app, { log, check }, created) {
  log('=== Section 1: paper appearance through the IPC boundary and on disk ===')
  const setPaperType = await app.evalPanel('typeof window.noteApi.setPaper')
  check('noteApi.setPaper is exposed', setPaperType === 'function', `typeof = ${setPaperType}`)
  // `contextBridge` wraps every bridged function, so a function's declared arity does not
  // survive into the isolated world. What *is* observable is that the surface offers no
  // id-taking paper operation at all: the note is always resolved from the sender.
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
  const notesDir = paths.notes
  log(`  notes folder: ${notesDir}`)

  const meta = await app.createNote()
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
  check(
    'a new note renders the default paper (aged parchment, straight edge)',
    tokensBefore.includes('paper-material--aged-parchment') &&
      tokensBefore.includes('paper-edge--straight'),
    tokensBefore
  )

  const result = await noteWindow.cdp.evaluate(`window.noteApi.setPaper('vellum')`)
  check('the update reports success', result?.ok === true, JSON.stringify(result))
  check(
    'only the accepted material comes back - not the note or its file',
    JSON.stringify(Object.keys(result).sort()) === '["ok","paper"]' &&
      !JSON.stringify(result).includes('content') &&
      !JSON.stringify(result).includes('note.json'),
    JSON.stringify(Object.keys(result ?? {}).sort())
  )
  check(
    'the returned value is the accepted material id',
    result?.paper === 'vellum',
    JSON.stringify(result?.paper)
  )

  await app.settle()
  const onDisk = await readNoteFile(notesDir, meta.id)
  check(
    'the material reached the file',
    onDisk.style?.paperMaterial === 'vellum',
    JSON.stringify({ material: onDisk.style?.paperMaterial })
  )
  check(
    'no legacy edge or detail field was invented by the material write',
    onDisk.style?.paperEdge === undefined && onDisk.style?.paperDetails === undefined,
    JSON.stringify({ edge: onDisk.style?.paperEdge, details: onDisk.style?.paperDetails })
  )
  check(
    'the illuminated initial the note was created with survived the update',
    !!onDisk.style?.illuminatedInitials &&
      JSON.stringify(onDisk.style.illuminatedInitials) ===
        JSON.stringify(JSON.parse(styleBefore).illuminatedInitials),
    `${JSON.stringify(onDisk.style?.illuminatedInitials)} (was ${JSON.stringify(JSON.parse(styleBefore).illuminatedInitials)})`
  )
  check('the schema version is unchanged', onDisk.schemaVersion === 1, String(onDisk.schemaVersion))

  log('')
  log('--- an unusable material is normalised, not written through ---')
  const bad = await noteWindow.cdp.evaluate(`window.noteApi.setPaper('plutonium')`)
  await app.settle()
  const normalised = await readNoteFile(notesDir, meta.id)
  check(
    'an unknown material falls back to the approved default',
    bad?.ok === true && bad.paper === 'aged-parchment',
    JSON.stringify(bad?.paper)
  )
  check(
    'the fallback is what is on disk too',
    normalised.style?.paperMaterial === 'aged-parchment' &&
      normalised.style?.paperEdge === undefined,
    JSON.stringify({ material: normalised.style?.paperMaterial, edge: normalised.style?.paperEdge })
  )
  const missing = await noteWindow.cdp.evaluate(`window.noteApi.setPaper(undefined)`)
  await app.settle()
  const afterMissing = await readNoteFile(notesDir, meta.id)
  check(
    'a missing material value also defaults to aged parchment',
    missing?.ok === true &&
      missing.paper === 'aged-parchment' &&
      afterMissing.style?.paperMaterial === 'aged-parchment',
    JSON.stringify(missing?.paper)
  )

  log('')
  log('--- a window that is not a note cannot use the paper channel ---')
  const fromPanel = await app.evalPanel(`window.noteApi.setPaper('vellum')`)
  check(
    'a non-note window is refused (the note is resolved from the sender)',
    fromPanel?.ok === false && typeof fromPanel?.error === 'string',
    JSON.stringify(fromPanel)
  )
  await app.settle()
  const untouched = await readNoteFile(notesDir, meta.id)
  check(
    'the refused request changed no note',
    untouched.style?.paperMaterial === 'aged-parchment',
    JSON.stringify(untouched.style?.paperMaterial)
  )

  log('')
  log('--- the note reads its material back and renders it ---')
  await noteWindow.cdp.evaluate(`window.noteApi.setPaper('weathered-parchment')`)
  const state = await noteWindow.cdp.evaluate(
    `(async () => { const s = await window.noteApi.getState(); return JSON.stringify(s.note.style) })()`
  )
  const style = JSON.parse(state)
  check(
    'note:get-state still reports the material',
    style?.paperMaterial === 'weathered-parchment' &&
      style?.paperEdge === undefined &&
      style?.paperDetails === undefined,
    state
  )

  const textAfter = await noteWindow.cdp.evaluate('document.body.innerText')
  const reopened = await app.reopenNote(meta.id)
  const renderedTokens = await reopened.cdp.evaluate(CLASS_TOKENS)
  const paperTokens = JSON.parse(renderedTokens).filter((token) =>
    /^paper-(material|edge|detail)--/.test(token)
  )
  check(
    'the reopened note renders exactly the stored material (the edge falls back to its default)',
    JSON.stringify(paperTokens) ===
      JSON.stringify(['paper-edge--straight', 'paper-material--weathered-parchment']),
    renderedTokens
  )
  check('the note text is unchanged', textAfter === textBefore)

  log('')
  log('--- each note keeps its own material ---')
  const second = await app.createNote()
  created.push(second.id)
  await sleep(1500)
  const secondWindow = (await app.noteWindows()).find((w) => w.id === second.id)
  check('the second note has a window', !!secondWindow, `id=${second.id}`)
  if (secondWindow) {
    await secondWindow.cdp.evaluate(`window.noteApi.setPaper('handmade-paper')`)
    await app.settle()
    const first = await readNoteFile(notesDir, meta.id)
    const other = await readNoteFile(notesDir, second.id)
    check(
      'the first note was not disturbed by the second',
      first.style?.paperMaterial === 'weathered-parchment',
      JSON.stringify({ material: first.style?.paperMaterial })
    )
    check(
      'the second note has its own material',
      other.style?.paperMaterial === 'handmade-paper',
      JSON.stringify({ material: other.style?.paperMaterial })
    )
    await app.closeNoteWindow(second.id)
  }
}

/* -------------------------------------------------------- section 2: rendering */

/** Section 2 - how the stored appearance is painted (Phase 6C4, corrected by 7D4). */
async function sectionRendering(app, { log, check }, created, notesDir) {
  log('')
  log('=== Section 2: a note with no paper fields still renders the default material ===')
  const meta = await app.createNote()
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
  check(
    'the default surface is the aged-parchment sheet, painted from a bundled image',
    /^url\(/.test(base?.backgroundImage ?? '') && /aged-parchment/.test(base?.backgroundImage ?? ''),
    base?.backgroundImage
  )
  check(
    'the paper image covers the whole window and is never tiled, mirrored or stretched',
    base?.backgroundSize === 'cover' &&
      (base?.backgroundPosition === 'center' || base?.backgroundPosition === '50% 50%') &&
      base?.backgroundRepeat === 'no-repeat',
    `size=${base?.backgroundSize} position=${base?.backgroundPosition} repeat=${base?.backgroundRepeat}`
  )
  check(
    'the paper carries no border any more',
    base?.borderTopStyle === 'none' || base?.borderTopWidth === '0px',
    `${base?.borderTopWidth} ${base?.borderTopStyle} ${base?.borderTopColor}`
  )
  check(
    'the paper carries no shadow, filter, mask, clip path or rounded corner',
    base?.boxShadow === 'none' &&
      (base?.filter === 'none' || base?.filter === '') &&
      base?.maskImage === 'none' &&
      base?.clipPath === 'none' &&
      base?.borderTopLeftRadius === '0px',
    `shadow=${base?.boxShadow} filter=${base?.filter} mask=${base?.maskImage} clip=${base?.clipPath} radius=${base?.borderTopLeftRadius}`
  )
  check('the paper layer leaves no margin of its own', base?.marginTop === '0px', `margin-top=${base?.marginTop}`)

  const geom = await geometry(live.cdp)
  check(
    '.note itself paints nothing any more (a transparent layout box)',
    geom?.noteBackground === 'none' &&
      (geom?.noteBorderStyle === 'none' || /rgba\(0, 0, 0, 0\)/.test(geom?.noteBorderColor ?? '')) &&
      geom?.noteBoxShadow === 'none' &&
      geom?.noteBorderRadius === '0px' &&
      geom?.noteMargin === '0px',
    `background=${geom?.noteBackground} border=${geom?.noteBorderColor} shadow=${geom?.noteBoxShadow} radius=${geom?.noteBorderRadius} margin=${geom?.noteMargin}`
  )
  check(
    'the stage reserves no padding around the note',
    geom?.stagePadding === '0px',
    `stage padding-top = ${geom?.stagePadding}`
  )
  // The paper has to reach every boundary of the native note window: no wallpaper may be visible
  // inside the window rectangle, so the paper's box must be the window's box exactly.
  check(
    'the paper layer reaches every boundary of the note window',
    Math.abs(geom.paper.left) <= 1.5 &&
      Math.abs(geom.paper.top) <= 1.5 &&
      Math.abs(geom.paper.right - geom.viewport.width) <= 1.5 &&
      Math.abs(geom.paper.bottom - geom.viewport.height) <= 1.5,
    `paper=${JSON.stringify(geom.paper)} viewport=${JSON.stringify(geom.viewport)}`
  )

  log('')
  log('--- all four materials paint a distinct bundled sheet ---')
  const backgrounds = {}
  for (const material of MATERIALS) {
    live = await app.applyAppearance(meta.id, material)
    const info = await paperInfo(live.cdp)
    backgrounds[material] = info.backgroundImage
    check(
      `the ${material} material reaches its class and paints its own sheet`,
      info.className.includes(`paper-material--${material}`) &&
        /^url\(/.test(info.backgroundImage) &&
        info.backgroundImage.includes(material),
      `${info.className} -> ${info.backgroundImage}`
    )
  }
  check(
    'the four materials paint four different sheets',
    new Set(Object.values(backgrounds)).size === 4,
    Object.keys(backgrounds).join(', ')
  )
  check(
    'the default material is genuinely the aged-parchment sheet',
    backgrounds['aged-parchment'] === base.backgroundImage,
    `${backgrounds['aged-parchment']} vs ${base.backgroundImage}`
  )

  log('')
  log('--- the decorative layer never intercepts input ---')
  // The four-material loop above left the note on the handmade-paper sheet.
  const busy = await paperInfo(live.cdp)
  check('the paper layer is pointer-events: none', busy.pointerEvents === 'none', busy.pointerEvents)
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

  const toolbarPresent = await live.cdp.evaluate(`!!document.querySelector('.note__body .format-toolbar')`)
  check('the basic formatting toolbar is still in the note body', toolbarPresent === true)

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
  const textBeforeEdit = await live.cdp.evaluate(`document.querySelector('.note-editor__content').textContent`)
  await live.cdp.send('Input.insertText', { text: 'Rendering ' })
  await sleep(250)
  const textAfterEdit = await live.cdp.evaluate(`document.querySelector('.note-editor__content').textContent`)
  check(
    'text can still be typed into the note',
    focused === true && textAfterEdit.length > textBeforeEdit.length,
    `${textBeforeEdit.length} -> ${textAfterEdit.length}`
  )

  const posBeforeDrag = await live.cdp.evaluate(`({ x: window.screenX, y: window.screenY })`)
  const dragPoint = await dragPointOnHeader(live.cdp)
  if (dragPoint) {
    await live.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: dragPoint.x, y: dragPoint.y, button: 'none', buttons: 0 })
    await live.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: dragPoint.x, y: dragPoint.y, button: 'left', buttons: 1, clickCount: 1 })
    await live.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: dragPoint.x + 12, y: dragPoint.y + 8, button: 'left', buttons: 1 })
    await live.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: dragPoint.x + 12, y: dragPoint.y + 8, button: 'left', buttons: 0, clickCount: 1 })
    await sleep(250)
  }
  const posAfterDrag = await live.cdp.evaluate(`({ x: window.screenX, y: window.screenY })`)
  const moved = posAfterDrag.x !== posBeforeDrag.x || posAfterDrag.y !== posBeforeDrag.y
  check('the heading still receives the drag pointer', !!dragPoint && moved, `moved: ${moved}`)

  const attachment = await live.cdp.evaluate(
    `(async () => { const s = await window.noteApi.getState(); return JSON.stringify(s.attachment) })()`
  )
  check(
    'the note is still attached to the desktop and interactive',
    /"attached":true/.test(attachment) && /"interactive":true/.test(attachment),
    attachment
  )

  /* ---------------------------------------------------------------- dimensions */
  // The paper must fill the whole window at every supported size: its element box is the
  // window's box, so the sheet reaches every boundary and no wallpaper can show through.
  log('')
  log('--- the paper still fills the whole window at the smallest and largest sizes ---')
  const sizeOf = () => live.cdp.evaluate(`({ width: window.innerWidth, height: window.innerHeight })`)
  const fills = (g) =>
    Math.abs(g.paper.left) <= 1.5 &&
    Math.abs(g.paper.top) <= 1.5 &&
    Math.abs(g.paper.right - g.viewport.width) <= 1.5 &&
    Math.abs(g.paper.bottom - g.viewport.height) <= 1.5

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
    'at the minimum size the paper still reaches every window boundary',
    fills(smallGeom),
    `paper=${JSON.stringify(smallGeom.paper)} viewport=${JSON.stringify(smallGeom.viewport)}`
  )
  check(
    'at the minimum size the sheet still covers the tiny window without tiling',
    smallInfo.backgroundSize === 'cover' && smallInfo.backgroundRepeat === 'no-repeat',
    `size=${smallInfo.backgroundSize} repeat=${smallInfo.backgroundRepeat}`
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
    'at the maximum size the paper still reaches every window boundary',
    fills(largeGeom),
    `paper=${JSON.stringify(largeGeom.paper)} viewport=${JSON.stringify(largeGeom.viewport)}`
  )
  check(
    'at the maximum size the sheet still covers the window without tiling',
    largeInfo.backgroundSize === 'cover' && largeInfo.backgroundRepeat === 'no-repeat',
    `size=${largeInfo.backgroundSize} repeat=${largeInfo.backgroundRepeat}`
  )
}

/* ------------------------------------------------------- section 3: quill palette */

/** Section 3 - the quill writing-settings palette (Phase 7D5). */
async function sectionQuillPalette(app, { log, check }, created, notesDir) {
  log('')
  log('=== Section 3: the quill writing-settings palette ===')
  const meta = await app.createNote()
  created.push(meta.id)
  const noteId = meta.id
  await sleep(1200)
  const live = await app.openNoteWindow(noteId)

  /* --------------------------------------------------------- 1. the quill button */
  log('--- the quill button in the note heading ---')
  let ui = await uiState(live.cdp)
  check('a note window is up with an editor', ui.hasEditor === true)
  check(
    'the heading carries a writing-settings button',
    !!ui.button,
    ui.button ? `aria-label=${q(ui.button.label)}` : 'missing'
  )
  check(
    'the button uses the quill glyph (U+2767)',
    ui.button?.glyph === '\u2767',
    `glyph = ${JSON.stringify(ui.button?.glyph)}`
  )
  check(
    'the button has the accessible name "Writing settings"',
    ui.button?.label === 'Writing settings',
    ui.button?.label
  )
  check(
    'the button carries a tooltip that identifies it',
    typeof ui.button?.title === 'string' && /writing settings/i.test(ui.button.title),
    ui.button?.title
  )
  check(
    'the button advertises that it opens a dialog, collapsed at first',
    ui.button?.hasPopup === 'dialog' && ui.button?.expanded === 'false',
    `haspopup=${ui.button?.hasPopup} expanded=${ui.button?.expanded}`
  )
  check(
    'the button matches the size of the other heading buttons',
    !!ui.button &&
      !!ui.actionSize &&
      Math.abs(ui.button.size.width - ui.actionSize.width) <= 1 &&
      Math.abs(ui.button.size.height - ui.actionSize.height) <= 1,
    `quill=${JSON.stringify(ui.button?.size)} action=${JSON.stringify(ui.actionSize)}`
  )
  check(
    'every basic formatting control is still present on the always-visible bar',
    Object.values(ui.basicControls).every(Boolean),
    JSON.stringify(ui.basicControls)
  )
  check(
    'no secondary control is on the bar while the palette is closed',
    Object.values(ui.paletteControls).every((present) => present === false),
    JSON.stringify(ui.paletteControls)
  )
  check(
    'no paper-edge control exists anywhere in the interface',
    ui.edgeControls === 0,
    `${ui.edgeControls} found`
  )
  check(
    'no paper-detail control exists anywhere in the interface',
    ui.detailControls === 0,
    `${ui.detailControls} found`
  )
  check(
    'the basic bar keeps its own scroll behaviour',
    ui.toolbar?.overflowY === 'auto',
    `overflowY=${ui.toolbar?.overflowY}`
  )
  check('the palette is not rendered until it is asked for', ui.panel === null)

  /* ------------------------------------------------------------ 2. open / close */
  log('')
  log('--- opening and closing the palette ---')
  await pressQuill(live.cdp)
  ui = await uiState(live.cdp)
  check('pressing the quill opens the palette', !!ui.panel, ui.panel ? 'quill-palette present' : 'missing')
  check(
    'the palette is a labelled dialog',
    ui.panel?.role === 'dialog' && ui.panel?.label === 'Writing settings',
    `${ui.panel?.role} / ${ui.panel?.label}`
  )
  check(
    'the palette shows its three sections in order',
    JSON.stringify(ui.panel?.headingTexts) === JSON.stringify(['Ink', 'Illuminated initials', 'Paper material']),
    JSON.stringify(ui.panel?.headingTexts)
  )
  check('the button reports itself expanded while open', ui.button?.expanded === 'true', ui.button?.expanded)
  check('the button shows its active state while open', ui.button?.active === true)

  await pressMaterial(live.cdp, 'Vellum')
  ui = await uiState(live.cdp)
  check('a press on a control inside the palette does not close it', !!ui.panel)
  check('that press selected the material it landed on', ui.panel?.materials.find((m) => m.name === 'Vellum')?.checked === 'true')

  await pressEscape(live.cdp)
  ui = await uiState(live.cdp)
  check('Escape closes the palette', ui.panel === null)
  check('the button reports itself collapsed again', ui.button?.expanded === 'false', ui.button?.expanded)
  check('closing the palette did not close the note', (await app.noteWindows()).some((w) => w.id === noteId))

  await pressQuill(live.cdp)
  ui = await uiState(live.cdp)
  check('the quill re-opens the palette', !!ui.panel)
  const outside = await outsidePoint(live.cdp)
  check('the outside press point really is outside the palette', outside?.note === true && outside?.inPanel === false, JSON.stringify(outside))
  await pressOutside(live.cdp)
  ui = await uiState(live.cdp)
  check('a press outside the palette closes it', ui.panel === null)
  check('the note is still open after an outside press', (await app.noteWindows()).some((w) => w.id === noteId))

  await pressQuill(live.cdp)
  await pressQuill(live.cdp)
  ui = await uiState(live.cdp)
  check('pressing the quill a second time closes the palette', ui.panel === null)

  /* --------------------------------------------------------- 3. the material grid */
  log('')
  log('--- the material selector ---')
  // Back to the default so the selector starts from a known state.
  const liveNote = await app.applyAppearance(noteId, 'aged-parchment')
  await openPalette(liveNote.cdp)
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
    'each material swatch is previewed with its own bundled sheet',
    ['aged-parchment', 'vellum', 'weathered-parchment', 'handmade-paper'].every((id, i) =>
      (ui.panel?.materials[i]?.swatch ?? '').includes(id)
    ),
    JSON.stringify(ui.panel?.materials.map((m) => m.swatch))
  )
  check('every material choice is keyboard focusable', ui.panel?.materials.every((m) => m.focusable === true))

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

  /* --------------------------------------------------------- 4. persistence */
  log('')
  log('--- persistence: only the material is written, through the existing IPC and autosave ---')
  await pressMaterial(liveNote.cdp, 'Handmade Paper')
  await app.settle()
  const stored = await liveNote.cdp.evaluate(
    `(async () => { const s = await window.noteApi.getState(); return s ? s.note.style : null })()`
  )
  check('the stored style carries the chosen material', stored?.paperMaterial === 'handmade-paper', JSON.stringify(stored))
  check(
    'no legacy edge field is written by a material change',
    stored?.paperEdge === undefined,
    JSON.stringify(stored?.paperEdge)
  )
  check(
    'no legacy detail field is written by a material change',
    stored?.paperDetails === undefined,
    JSON.stringify(stored?.paperDetails)
  )

  const file = await readNoteFile(notesDir, noteId)
  check(
    'the note file on disk agrees with the in-memory state (material only)',
    file?.style?.paperMaterial === 'handmade-paper' &&
      file?.style?.paperEdge === undefined &&
      file?.style?.paperDetails === undefined,
    JSON.stringify(file?.style)
  )
  check('the schema version is untouched', file?.schemaVersion === 1, `schemaVersion=${file?.schemaVersion}`)

  // Re-open: the note must come back with the material that was persisted.
  await app.closeNoteWindow(noteId)
  const reopened = await app.openNoteWindow(noteId)
  const reopenedUi = await uiState(reopened.cdp)
  check(
    're-opening the note restores the persisted material',
    reopenedUi.paperClass ===
      `note__paper ${paperClasses({ material: 'handmade-paper', edge: 'straight', details: {} })}`,
    reopenedUi.paperClass
  )
  await openPalette(reopened.cdp)
  const reopenedPanel = await uiState(reopened.cdp)
  check(
    'the re-opened palette shows the restored material selected',
    reopenedPanel.panel?.materials.find((m) => m.checked === 'true')?.name === 'Handmade Paper',
    JSON.stringify(reopenedPanel.panel?.materials.map((m) => `${m.name}:${m.checked}`))
  )
  check(
    'no edge or detail control appeared after re-opening',
    reopenedPanel.edgeControls === 0 && reopenedPanel.detailControls === 0,
    `edge=${reopenedPanel.edgeControls} detail=${reopenedPanel.detailControls}`
  )

  /* ------------------------------------------------ 5. rapid successive changes */
  log('')
  log('--- rapid successive changes leave the last one in place ---')
  // Three material presses with no pause between them: an earlier reply must never win.
  await pressElement(reopened.cdp, materialByLabel('Vellum'), 'the "Vellum" material')
  await pressElement(reopened.cdp, materialByLabel('Weathered Parchment'), 'the "Weathered Parchment" material')
  await pressElement(reopened.cdp, materialByLabel('Aged Parchment'), 'the "Aged Parchment" material')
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
    'the burst left the note on the plain rectangle (only the material persisted)',
    rapidUi.paperClass ===
      `note__paper ${paperClasses({ material: 'aged-parchment', edge: 'straight', details: {} })}`,
    rapidUi.paperClass
  )

  /* --------------------------------------- 6. a save the renderer can see fail */
  log('')
  log('--- a save the renderer can see fail is reported, not swallowed ---')
  // This stubs the `setPaper` IPC itself so it answers `{ ok: false }` - a failure the renderer
  // can actually receive. It does *not* simulate an asynchronous disk-write failure.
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
      'a failed save shows an error in the palette',
      after.panel?.error === 'simulated setPaper API failure' && after.panel?.errorRole === 'alert',
      `error=${q(after.panel?.error)} role=${after.panel?.errorRole}`
    )
    check(
      'a failed save puts the preview back to the last accepted material',
      after.paperClass === beforeClass,
      `${beforeClass} -> ${after.paperClass}`
    )
    await reopened.cdp.evaluate(`window.__restoreSetPaper && window.__restoreSetPaper()`)
    check('the bridge could be restored (the environment permits the simulation)', true)
  } else {
    // Electron's contextBridge freezes the exposed object, so a `setPaper` failure cannot be
    // simulated end-to-end in this environment. Recorded rather than silently passed.
    log('  [NOTE] the exposed `noteApi` bridge is frozen by Electron, so a failing save')
    log('         cannot be simulated end-to-end here; this check is not counted.')
  }

  /* ------------------------------------------------------ 7. no leakage between notes */
  log('')
  log('--- appearance state does not leak between notes ---')
  await app.applyAppearance(noteId, 'handmade-paper')
  const second = await app.createNote()
  created.push(second.id)
  await sleep(1200)
  const secondUi = await (async () => {
    const w = await app.openNoteWindow(second.id)
    return uiState(w.cdp)
  })()
  check(
    "a second note opens on its own default appearance, not the first note's",
    secondUi.paperClass ===
      `note__paper ${paperClasses({ material: 'aged-parchment', edge: 'straight', details: {} })}`,
    secondUi.paperClass
  )
  const firstAgain = (await app.noteWindows()).find((w) => w.id === noteId)
  const firstUi = await uiState(firstAgain.cdp)
  check(
    'the first note still shows its own material',
    firstUi.paperClass ===
      `note__paper ${paperClasses({ material: 'handmade-paper', edge: 'straight', details: {} })}`,
    firstUi.paperClass
  )
  await openPalette(firstAgain.cdp)
  const firstPanel = await uiState(firstAgain.cdp)
  check(
    "the first note's palette shows the first note's material",
    firstPanel.panel?.materials.find((m) => m.checked === 'true')?.name === 'Handmade Paper',
    JSON.stringify(firstPanel.panel?.materials.map((m) => `${m.name}:${m.checked}`))
  )
  await app.closeNoteWindow(second.id)

  /* ---------------------------------------------------- 8. layout at the minimum size */
  log('')
  log('--- the palette stays inside `.note` at the 180x140 minimum, scrolls, and leaves the grips usable ---')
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
  check('the palette is open at the minimum size', !!smallUi.panel)
  // `note.css` positions the palette with CSS anchor positioning - `top: anchor(--quill bottom,
  // 34px)` - so its top edge meets the quill button's real bottom (or the fallback offset on an
  // engine without anchor positioning).
  check(
    'the palette opens directly below the quill button',
    !!smallUi.button && !!smallUi.panel &&
      smallUi.panel.top >= smallUi.button.rect.bottom - 2 &&
      smallUi.panel.top <= smallUi.button.rect.bottom + 12,
    `panel.top=${smallUi.panel?.top} quill.bottom=${smallUi.button?.rect.bottom}`
  )
  check(
    'the palette stays within the note horizontally',
    smallUi.panel.left >= smallUi.note.left - 0.5 && smallUi.panel.right <= smallUi.note.right + 0.5,
    `panel=${smallUi.panel.left}..${smallUi.panel.right} note=${smallUi.note.left}..${smallUi.note.right}`
  )
  check(
    'the palette stays inside the transparent window',
    smallUi.panel.left >= 0 &&
      smallUi.panel.top >= 0 &&
      smallUi.panel.right <= smallUi.viewport.width + 0.5 &&
      smallUi.panel.bottom <= smallUi.viewport.height + 0.5,
    `panel=${JSON.stringify({ left: smallUi.panel.left, top: smallUi.panel.top, right: smallUi.panel.right, bottom: smallUi.panel.bottom })} viewport=${JSON.stringify(smallUi.viewport)}`
  )
  check(
    'the palette scrolls internally when its contents do not fit',
    smallUi.panel.overflowY === 'auto' && smallUi.panel.scrollHeight > smallUi.panel.clientHeight,
    `overflowY=${smallUi.panel.overflowY} scrollHeight=${smallUi.panel.scrollHeight} clientHeight=${smallUi.panel.clientHeight}`
  )
  check(
    'the palette sits above the resize grips',
    Number(smallUi.panel.zIndex) > Math.max(...smallUi.grips.map((g) => Number(g.zIndex))),
    `panel z=${smallUi.panel.zIndex} grips=${JSON.stringify(smallUi.grips.map((g) => g.zIndex))}`
  )

  // The palette sits above the grips, so the inset - not the stacking order - has to keep the
  // grips grabbable. Every point of every grip is hit-tested at the tightest note size, where the
  // palette is largest relative to the note and so most likely to stand on a corner grip.
  const reach = await gripsReachability(small.cdp)
  check(
    'all eight resize grips exist while the palette is open',
    reach.length === 8,
    JSON.stringify(reach.map((g) => g.cls))
  )
  check(
    'every resize grip stays reachable while the palette is open (no part of a grip resolves to the palette)',
    reach.length === 8 && reach.every((g) => g.reachable),
    JSON.stringify(
      reach.map((g) => ({
        cls: g.cls,
        samples: g.samples,
        onGrip: g.onGrip,
        onPanel: g.onPanel,
        other: g.otherBlocked,
        overlapsPanel: g.overlapsPanel
      }))
    )
  )
  check(
    'the palette still offers every control at the minimum size',
    smallUi.panel.tabbableControls >= 14 && smallUi.panel.materials.length === 4,
    `controls=${smallUi.panel.tabbableControls} materials=${smallUi.panel.materials.length}`
  )
  await pressEscape(small.cdp)
  const smallClosed = await uiState(small.cdp)
  check('the palette closes cleanly at the minimum size', smallClosed.panel === null)

  // Restore a comfortable size for the last group.
  await small.cdp.evaluate(
    `(async () => { window.noteApi.resizeStart('se'); window.noteApi.resizeMove('se', 400, 400); window.noteApi.resizeEnd(); return true })()`
  )
  await app.settle()

  /* -------------------------------------------------------------- 9. regression */
  log('')
  log('--- the editor, the drag surface and the formatting controls still work ---')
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

  const posBefore = await small.cdp.evaluate(`({ x: window.screenX, y: window.screenY })`)
  const dragPoint = await dragPointOnHeader(small.cdp)
  if (dragPoint) {
    await small.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: dragPoint.x, y: dragPoint.y, button: 'none', buttons: 0 })
    await small.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: dragPoint.x, y: dragPoint.y, button: 'left', buttons: 1, clickCount: 1 })
    await small.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: dragPoint.x + 10, y: dragPoint.y + 6, button: 'left', buttons: 1 })
    await small.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: dragPoint.x + 10, y: dragPoint.y + 6, button: 'left', buttons: 0, clickCount: 1 })
    await sleep(250)
  }
  const posAfter = await small.cdp.evaluate(`({ x: window.screenX, y: window.screenY })`)
  const moved = posAfter.x !== posBefore.x || posAfter.y !== posBefore.y
  check('the heading still receives the drag pointer', !!dragPoint && moved, `moved: ${moved}`)

  const attachment = await small.cdp.evaluate(
    `(async () => { const s = await window.noteApi.getState(); return JSON.stringify(s.attachment) })()`
  )
  check(
    'the note is still attached to the desktop and interactive',
    /"attached":true/.test(attachment) && /"interactive":true/.test(attachment),
    attachment
  )
}

/* ---------------------------------------------------- section 4: legacy paper fields */

/**
 * A complete, valid stored note, written exactly as an earlier phase would have left it.
 *
 * The `style` is written verbatim, so the legacy `paperEdge` / `paperDetails` fields and any
 * unknown field reach the app untouched. `displayOnStartup` is off so the note does not open on
 * its own - the harness opens it explicitly.
 */
function legacyNote(id, style) {
  return {
    id,
    schemaVersion: 1,
    title: `Legacy paper ${id}`,
    content: {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'A note from an earlier phase.' }] }
      ]
    },
    x: 160,
    y: 160,
    width: 320,
    height: 240,
    displayOnStartup: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    style
  }
}

/**
 * Section 4 - the legacy paper fields (Phase 7D3, kept through 7D5).
 *
 * Two notes are written straight into the notes folder *before* the app is launched, in the
 * exact shape an earlier phase would have stored them: one carries a legacy `paperEdge`, all
 * five `paperDetails` switches and an unknown style field; the other carries the legacy `curled`
 * edge. The application reads them once at startup, so every claim below is made against a note
 * the app really loaded from disk - not against a value it merely echoed back.
 *
 * A material change must leave those legacy fields exactly as they were. The legacy classes
 * still reach the paper layer (they are bytes in the file), but they paint nothing: the note is
 * a clean rectangle painted by the material alone.
 */
async function sectionLegacy(app, { log, check }, notesDir) {
  log('')
  log('=== Section 4: legacy paper fields survive a material change ===')

  const legacy = await app.openNoteWindow(LEGACY_ID)
  const started = await uiState(legacy.cdp)
  check(
    'the seeded note still carries its legacy torn edge and stored detail classes (which no longer paint)',
    started.paperClass ===
      `note__paper ${paperClasses({ material: 'aged-parchment', edge: 'torn', details: LEGACY_STYLE.paperDetails })}`,
    started.paperClass
  )
  // The legacy classes reach the element, but they contribute no paint: the surface is the plain
  // aged-parchment rectangle - the material's own bundled sheet, cover/center/no-repeat, and no
  // mask, clip path, shadow, border or radius.
  const legacyPaint = await paperInfo(legacy.cdp)
  check(
    'the legacy edge and detail classes paint nothing: the paper stays a plain rectangle',
    /^url\(/.test(legacyPaint?.backgroundImage ?? '') &&
      legacyPaint.backgroundImage.includes('aged-parchment') &&
      legacyPaint.backgroundSize === 'cover' &&
      legacyPaint.backgroundRepeat === 'no-repeat' &&
      legacyPaint.maskImage === 'none' &&
      legacyPaint.clipPath === 'none' &&
      legacyPaint.boxShadow === 'none' &&
      legacyPaint.borderTopLeftRadius === '0px',
    `image=${legacyPaint?.backgroundImage} mask=${legacyPaint?.maskImage} clip=${legacyPaint?.clipPath}`
  )

  // Change the material through the real UI, exactly as a user would: the palette option runs
  // `noteApi.setPaper()` over the IPC boundary and repaints the note at once. (A bare
  // `window.noteApi.setPaper()` call would not repaint it - the main process never echoes a note
  // state back, so the note only repaints from the local choice the UI handler makes.)
  await openPalette(legacy.cdp)
  await pressMaterial(legacy.cdp, 'Vellum')
  await app.settle()

  const accepted = await legacy.cdp.evaluate(
    `(async () => { const s = await window.noteApi.getState(); return s.note.style.paperMaterial })()`
  )
  check(
    'changing the material is accepted',
    accepted === 'vellum',
    JSON.stringify(accepted)
  )

  const afterMaterial = await readNoteFile(notesDir, LEGACY_ID)
  check(
    'the legacy torn edge is retained after a material change',
    afterMaterial?.style?.paperEdge === 'torn',
    JSON.stringify(afterMaterial?.style?.paperEdge)
  )
  check(
    'the material did change, and nothing else did',
    afterMaterial?.style?.paperMaterial === 'vellum',
    JSON.stringify(afterMaterial?.style?.paperMaterial)
  )
  check(
    'all five legacy detail switches survive the material change',
    JSON.stringify(afterMaterial?.style?.paperDetails) === JSON.stringify(LEGACY_STYLE.paperDetails),
    `${JSON.stringify(afterMaterial?.style?.paperDetails)} (was ${JSON.stringify(LEGACY_STYLE.paperDetails)})`
  )
  check(
    'the unknown style field survives the material change',
    afterMaterial?.style?.futureFlag === 'keep me',
    JSON.stringify(afterMaterial?.style?.futureFlag)
  )
  check(
    'the seeded note still keeps schema version 1',
    afterMaterial?.schemaVersion === 1,
    String(afterMaterial?.schemaVersion)
  )

  const styleNow = await legacy.cdp.evaluate(
    `(async () => { const s = await window.noteApi.getState(); return JSON.stringify(s.note.style) })()`
  )
  const style = JSON.parse(styleNow)
  check(
    'the note in memory also still carries the legacy edge, details and unknown field',
    style?.paperEdge === 'torn' &&
      JSON.stringify(style?.paperDetails) === JSON.stringify(LEGACY_STYLE.paperDetails) &&
      style?.futureFlag === 'keep me',
    styleNow
  )
  check(
    'the legacy note still renders its legacy edge class after the material change',
    ((await uiState(legacy.cdp)).paperClass ?? '').includes('paper-edge--torn') &&
      ((await uiState(legacy.cdp)).paperClass ?? '').includes('paper-material--vellum'),
    (await uiState(legacy.cdp)).paperClass
  )
  await app.closeNoteWindow(LEGACY_ID)

  log('')
  log('--- a legacy curled edge renders, reads as aged parchment, and is never rewritten ---')
  const curled = await app.openNoteWindow(LEGACY_CURLED_ID)
  const curledStart = await uiState(curled.cdp)
  check(
    'the seeded note still carries the legacy curled edge class',
    curledStart.paperClass ===
      `note__paper ${paperClasses({ material: 'aged-parchment', edge: 'curled', details: {} })}`,
    curledStart.paperClass
  )
  check(
    'the legacy curled edge does not switch the independent curl detail on',
    !(curledStart.paperClass ?? '').includes('paper-detail--curl'),
    curledStart.paperClass
  )
  check(
    'no edge control exists in the palette for the legacy curled note',
    curledStart.edgeControls === 0 && curledStart.detailControls === 0,
    `edge=${curledStart.edgeControls} detail=${curledStart.detailControls}`
  )

  await openPalette(curled.cdp)
  const curledPanel = await uiState(curled.cdp)
  check(
    'the palette still offers exactly the four materials and nothing else',
    JSON.stringify(curledPanel.panel?.materials.map((m) => m.name)) ===
      JSON.stringify(['Aged Parchment', 'Vellum', 'Weathered Parchment', 'Handmade Paper']) &&
      curledPanel.edgeControls === 0 &&
      curledPanel.detailControls === 0,
    JSON.stringify(curledPanel.panel?.materials.map((m) => m.name))
  )
  check(
    'the palette shows the stored material selected',
    curledPanel.panel?.materials.find((m) => m.checked === 'true')?.name === 'Aged Parchment',
    JSON.stringify(curledPanel.panel?.materials.map((m) => `${m.name}:${m.checked}`))
  )

  // Changing the material must preserve the stored legacy value.
  await pressMaterial(curled.cdp, 'Vellum')
  await app.settle()
  const curledAfterMaterial = await readNoteFile(notesDir, LEGACY_CURLED_ID)
  check(
    'changing the material preserves the legacy curled edge on disk',
    curledAfterMaterial?.style?.paperEdge === 'curled' &&
      curledAfterMaterial?.style?.paperMaterial === 'vellum',
    JSON.stringify({
      edge: curledAfterMaterial?.style?.paperEdge,
      material: curledAfterMaterial?.style?.paperMaterial
    })
  )
  check(
    'the legacy curled edge class is still on the element after the material change',
    ((await uiState(curled.cdp)).paperClass ?? '').includes('paper-edge--curled'),
    (await uiState(curled.cdp)).paperClass
  )
  check(
    'the material-only write never rewrote the legacy details either',
    JSON.stringify(curledAfterMaterial?.style?.paperDetails) ===
      JSON.stringify(LEGACY_CURLED_STYLE.paperDetails),
    JSON.stringify(curledAfterMaterial?.style?.paperDetails)
  )
  await app.closeNoteWindow(LEGACY_CURLED_ID)
}

/* ------------------------------------------------------------------- the run */

async function main() {
  const report = createReport()
  const { log, check, error, summary } = report
  log('Medieval Sticky Notes - paper-appearance integration harness (IPC, rendering, quill palette, legacy fields)')
  log(`date:        ${new Date().toISOString()}`)
  log(`platform:    ${os.type()} ${os.release()}`)
  log(`node:        ${process.version}`)
  log(`electron:    ${electronPath}`)
  log('')

  const created = []
  let app = null
  let notesDir = null

  try {
    // The two legacy notes have to be on disk *before* the run that reads them starts, so the
    // notes folder is resolved with a short probe launch, which is then stopped; the notes are
    // written, and the real run launches over them (the app loads every note once, at startup).
    const probe = await App.launch({ label: 'probe', port: PORT, userDataDir: USER_DATA_DIR })
    const probePaths = await probe.evalPanel('window.devApi.getPaths()')
    if (!probePaths) throw new Error('no storage paths: the storage layer failed to initialise')
    notesDir = probePaths.notes
    await probe.dispose()
    log(`  notes folder: ${notesDir}`)

    await seedNoteFile(notesDir, legacyNote(LEGACY_ID, LEGACY_STYLE))
    await seedNoteFile(notesDir, legacyNote(LEGACY_CURLED_ID, LEGACY_CURLED_STYLE))
    log(`  seeded legacy notes: ${LEGACY_ID}, ${LEGACY_CURLED_ID}`)
    log('')

    app = await App.launch({ label: 'run', port: PORT, userDataDir: USER_DATA_DIR })
    const paths = await app.evalPanel('window.devApi.getPaths()')
    if (!paths) throw new Error('no storage paths: the storage layer failed to initialise')
    notesDir = paths.notes

    await sectionIpc(app, report, created)
    await sectionRendering(app, report, created, notesDir)
    await sectionQuillPalette(app, report, created, notesDir)
    await sectionLegacy(app, report, notesDir)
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
    // The seeded notes are not part of `created`, so they are removed by hand - after the app has
    // stopped, so it cannot rewrite one on its way out.
    if (notesDir) {
      log('')
      log('=== Cleanup: remove the legacy notes this harness seeded ===')
      await rm(join(notesDir, `${LEGACY_ID}${NOTE_SUFFIX}`), { force: true }).catch(() => {})
      await rm(join(notesDir, `${LEGACY_CURLED_ID}${NOTE_SUFFIX}`), { force: true }).catch(() => {})
      log(`Removed seeded notes: ${LEGACY_ID}, ${LEGACY_CURLED_ID}.`)
    }
  }

  const { pass, fail, lines } = summary()
  log('')
  log(`=== SUMMARY: ${pass} passed, ${fail} failed ===`)
  await mkdir(dirname(TRANSCRIPT), { recursive: true })
  process.exit(await writeTranscript(TRANSCRIPT, lines, fail))
}

main()
