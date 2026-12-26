#!/usr/bin/env node
/**
 * Note-editor integration harness for Medieval Sticky Notes.
 *
 * This one harness replaces the editor aspects of the phase-specific verifiers (Phase 4's
 * rich text, fonts and inks, and Phase 5's illuminated initials) with a single run that
 * covers the whole note-editor feature end to end. Each section below began life as part of
 * one of those harnesses and keeps its assertions; only the shared scaffolding moved into
 * `harness.mjs`.
 *
 * It drives the *real built application* (`npx electron .`) over the Chrome DevTools
 * Protocol, so nothing is mocked: the toolbar is driven by real mouse presses and the editor
 * by real key input, and every claim is checked against the JSON file the app actually wrote.
 *
 *  Section 1 - typing and the inline formatting controls.
 *    A fresh note opens with the seeded parchment text and the whole toolbar; typing replaces
 *    it, and Bold/Italic/Underline/Strikethrough each reach the TipTap document as a real
 *    mark (and are drawn as inline elements).
 *
 *  Section 2 - bullet and numbered lists.
 *    The list controls wrap the paragraph in a `bulletList` and convert it to an
 *    `orderedList`, keeping the words and the inline marks.
 *
 *  Section 3 - fonts.
 *    Every configured typeface is stored on the text as its exact CSS stack (the Georgia
 *    default resets to "no font mark") and is rendered on the text.
 *
 *  Section 4 - ink colours.
 *    The whole-note ink is stored on the note itself and colours the editor; a selection ink
 *    is stored as a `color` mark on the text; the two never disturb each other, and a
 *    selection colour can be removed without changing the note.
 *
 *  Section 5 - illuminated initials.
 *    The modes (off / note / paragraph), the four colour treatments, the three sizes and the
 *    three decorative faces render and persist, on a multi-paragraph note that also holds a
 *    list; a chosen appearance survives closing and reopening.
 *
 *  Section 6 - the whole editor state persists.
 *    A document built through the real controls (text, marks, font, note ink, selection ink
 *    and illuminated initials) is written to the note file and redrawn identically after a
 *    close and reopen.
 *
 * Usage:
 *   npm run build
 *   node scripts/verify/editor.mjs
 *
 * Notes:
 *  - The harness only ever deletes the notes it created itself, in a `finally` block.
 *  - A full transcript is written to scripts/verify/results/editor.txt.
 */
import { dirname, join } from 'node:path'
import os from 'node:os'
import { mkdir } from 'node:fs/promises'
import {
  App,
  ROOT,
  createReport,
  electronPath,
  q,
  readNoteFile,
  sleep,
  writeTranscript
} from './harness.mjs'
import { DEFAULT_FONT_STACK, INK_COLOURS, NOTE_FONTS } from '../../src/shared/richText.ts'
import {
  DEFAULT_INITIALS,
  INITIALS_FACES,
  INITIALS_MODES,
  INITIALS_SIZES,
  INITIALS_TREATMENTS,
  initialsClasses
} from '../../src/shared/illuminatedInitials.ts'

const PORT = 9341
const USER_DATA_DIR = join(ROOT, '.electron-userdata-editor')
const TRANSCRIPT = join(ROOT, 'scripts', 'verify', 'results', 'editor.txt')

/* The vocabulary the assertions compare against. Kept in step with `src/shared/richText.ts`
 * and `src/shared/illuminatedInitials.ts` by importing the small, stable parts of them. */
const MANUSCRIPT_BLUE_HEX = '#23456b'
const VERMILION_HEX = '#9c2b1b'
const MALACHITE_HEX = '#2f5d3a'
const EB_GARAMOND_STACK = "'EB Garamond', Georgia, serif"
/**
 * The text `createNote()` seeds a fresh note with (`DEFAULT_NOTE_TEXT` in
 * `src/main/windows/noteManager.ts`). A brand-new note is deliberately not blank paper, so
 * the checks assert the seed is there rather than expecting an empty document.
 */
const DEFAULT_NOTE_TEXT =
  'Hear ye, hear ye. This parchment lives on the Windows desktop - drag the header to move it, drag an edge to resize it.'

/* A document with two plain paragraphs, an empty one, a list and a closing paragraph. Its
 * first letter is a note's first letter, and every text block gives the per-paragraph mode
 * something to decorate. Seeded through `window.noteApi.setContent`. */
const SEED_DOC = {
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
const SEED_TEXT = 'Hear yeoatsaleBye now'

/* ---------------------------------------------------------- stored-document helpers */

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

/** Every mark type on the first text node, sorted. */
function markTypesOf(doc) {
  return (allTextNodes(doc)[0]?.marks ?? []).map((mark) => mark.type).sort()
}

/** The `textStyle` attributes of the first text node, or `{}`. */
function textStyleOf(doc) {
  const mark = (allTextNodes(doc)[0]?.marks ?? []).find((entry) => entry.type === 'textStyle')
  return mark?.attrs ?? {}
}

/** CSS pixels as `rgb(r, g, b)`, for comparing a computed colour with a hex value. */
function hexToRgb(hex) {
  const value = hex.replace('#', '')
  return `rgb(${parseInt(value.slice(0, 2), 16)}, ${parseInt(value.slice(2, 4), 16)}, ${parseInt(value.slice(4, 6), 16)})`
}

/* ------------------------------------------------------ note-window driving helpers */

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
 * Press an element the way a user has to reach it: scroll it into view inside the formatting
 * bar (which wraps and scrolls rather than overflowing), then press its centre with a real
 * mouse press. The press is hit-tested first and throws if it would land on something else,
 * so a control that is genuinely unreachable can never be mistaken for a pass.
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
      blockedBy: top ? top.className || top.tagName : null
    }
  })()`)
  if (probe.missing) throw new Error(`no element for ${label}`)
  if (!probe.hit) throw new Error(`a press on ${label} would not land on it (blocked by ${probe.blockedBy})`)
  await pressPoint(cdp, probe.x, probe.y)
}

/** Press a toolbar button by its accessible name. */
const pressButton = (cdp, label) =>
  pressElement(cdp, `document.querySelector('button[aria-label=${q(label)}]')`, `the "${label}" button`)

/** Press an element by a CSS selector. */
const pressSelector = (cdp, selector, label) =>
  pressElement(cdp, `document.querySelector(${q(selector)})`, label)

/** A real key press with no modifiers (Escape, Enter). */
async function pressKey(cdp, key, code, vk) {
  await cdp.send('Input.dispatchKeyEvent', {
    type: 'rawKeyDown',
    key,
    code,
    windowsVirtualKeyCode: vk,
    nativeVirtualKeyCode: vk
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

/* The quill button in the heading opens the writing-settings dropdown; everything secondary
 * (the inks, the illuminated initials and the paper material) lives in that dropdown, not in
 * the basic formatting bar. Since Phase 7D5 the bar carries only bold/italic/underline/strike,
 * the two list toggles and the font list. */
const QUILL_BUTTON = `document.querySelector('.note__quill')`
const PALETTE_PRESENT = `!!document.querySelector('.quill-palette')`

/** Open the quill dropdown the way a user does - a real press on its button. */
async function openPalette(cdp) {
  if (await cdp.evaluate(PALETTE_PRESENT)) return
  await pressElement(cdp, QUILL_BUTTON, 'the quill "Writing settings" button')
  await sleep(160)
}

/** Close the quill dropdown with a real Escape press, if it is open. */
async function closePalette(cdp) {
  if (!(await cdp.evaluate(PALETTE_PRESENT))) return
  await pressKey(cdp, 'Escape', 'Escape', 27)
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

/** Wait for the editor to mount (it is created after the first paint). */
async function waitForEditor(cdp, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await cdp.evaluate(`!!document.querySelector('.note-editor__content')`)) return true
    await sleep(200)
  }
  return false
}

/** What the editor is rendering, and the whole-note ink in force. */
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
      spans: [...content.querySelectorAll('span')].map((span) => ({
        style: span.getAttribute('style') ?? '',
        classes: span.className,
        family: getComputedStyle(span).fontFamily,
        color: getComputedStyle(span).color
      })),
      contentFontFamily: getComputedStyle(content).fontFamily,
      noteColour: shell ? getComputedStyle(shell).color : null
    }
  })()`)
}

/** The text-style spans the editor renders, excluding the illuminated-initial decoration. */
function textSpans(snapshot) {
  return (snapshot?.spans ?? []).filter(
    (span) => !String(span.classes).includes('illuminated-initial')
  )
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
      bullet: !!document.querySelector('.format-toolbar__group[aria-label="List"] button[aria-label="Bullet list"]'),
      ordered: !!document.querySelector('.format-toolbar__group[aria-label="List"] button[aria-label="Numbered list"]'),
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

/** Let a change settle in the main process, then flush its pending write to disk. */
async function persist(app) {
  await sleep(250)
  await app.settle()
}

/* --------------------------------------------------- section 1: typing + inline marks */

/** Section 1 - typing into a note and the inline formatting controls (Phase 4). */
async function sectionTyping(app, report, created, ctx) {
  const { log, check } = report
  log('=== Section 1: typing and the inline formatting controls ===')
  const meta = await app.createNote()
  created.push(meta.id)
  ctx.noteA = meta.id
  log(`  created id=${meta.id}`)
  const note = await app.openNoteWindow(meta.id)
  check('the note has an editor to drive', await waitForEditor(note.cdp), `id=${meta.id}`)

  const seed = await editorSnapshot(note.cdp)
  check('the note renders a rich-text editor', !!seed, JSON.stringify(seed))
  check('the editor is editable', seed?.editable === 'true', `contenteditable=${seed?.editable}`)
  check(
    'a brand-new note opens with the seeded parchment text',
    (seed?.text ?? '').includes(DEFAULT_NOTE_TEXT),
    `text=${q(seed?.text ?? '')}`
  )

  // The inks and the selection swatches now live in the quill dropdown, so it is opened for
  // the snapshot; the basic bar (bold/italic/underline/strike, lists, font) is always present.
  await openPalette(note.cdp)
  const bar = await toolbarSnapshot(note.cdp)
  check('the formatting toolbar is present', bar?.present === true)
  check('toolbar has Bold', bar?.bold === true)
  check('toolbar has Italic', bar?.italic === true)
  check('toolbar has Underline', bar?.underline === true)
  check('toolbar has Strikethrough', bar?.strike === true)
  check('toolbar has a bullet-list control', bar?.bullet === true)
  check('toolbar has a numbered-list control', bar?.ordered === true)
  check(
    'the font list offers every bundled manuscript face plus the Georgia default',
    JSON.stringify(bar?.fonts) === JSON.stringify(NOTE_FONTS.map((font) => font.id)),
    `fonts=${JSON.stringify(bar?.fonts)}`
  )
  check(
    'the whole-note ink list offers the eight named inks',
    JSON.stringify(bar?.inks) === JSON.stringify(INK_COLOURS.map((ink) => ink.hex)),
    `inks=${JSON.stringify(bar?.inks)}`
  )
  check('there are eight selection-ink swatches', bar?.swatches === 8, `swatches=${bar?.swatches}`)
  check('there is a "return to note ink" swatch', bar?.clear === true)
  await closePalette(note.cdp)

  log('')
  log('--- typing replaces the seed ---')
  check('the editor can be focused for typing', (await focusEditor(note.cdp)) === true)
  await selectAll(note.cdp)
  await typeText(note.cdp, 'Hear ye')
  await persist(app)
  let file = await readNoteFile(ctx.notesDir, meta.id)
  check('the typed words reached the note file', textOf(file.content) === 'Hear ye', `text=${q(textOf(file.content))}`)
  check(
    'the saved content is structured TipTap JSON, not an HTML string',
    file.content?.type === 'doc' && Array.isArray(file.content.content),
    `content.type=${file.content?.type}`
  )
  check('typing alone adds no marks', markTypesOf(file.content).length === 0, `marks=${JSON.stringify(markTypesOf(file.content))}`)

  log('')
  log('--- the four inline marks ---')
  const markSteps = [
    ['Bold', 'bold'],
    ['Italic', 'italic'],
    ['Underline', 'underline'],
    ['Strikethrough', 'strike']
  ]
  for (const [label, mark] of markSteps) {
    await selectAll(note.cdp)
    await pressButton(note.cdp, label)
    await persist(app)
    file = await readNoteFile(ctx.notesDir, meta.id)
    check(
      `${label} pressed on the selection is stored as a "${mark}" mark`,
      markTypesOf(file.content).includes(mark),
      `marks=${JSON.stringify(markTypesOf(file.content))}`
    )
  }
  check(
    'all four inline marks are kept together',
    JSON.stringify(markTypesOf(file.content)) === JSON.stringify(['bold', 'italic', 'strike', 'underline']),
    `marks=${JSON.stringify(markTypesOf(file.content))}`
  )

  const dom = await editorSnapshot(note.cdp)
  check(
    'the editor really renders the marks as inline elements',
    (dom?.strong ?? 0) >= 1 && (dom?.em ?? 0) >= 1 && (dom?.u ?? 0) >= 1 && (dom?.s ?? 0) >= 1,
    `strong=${dom?.strong} em=${dom?.em} u=${dom?.u} s=${dom?.s}`
  )
  const active = await toolbarSnapshot(note.cdp)
  check(
    'the toolbar reports the active marks',
    ['Bold', 'Italic', 'Underline', 'Strikethrough'].every((label) => (active?.pressed ?? []).includes(label)),
    `pressed=${JSON.stringify(active?.pressed)}`
  )
}

/* ----------------------------------------------------------------- section 2: lists */

/** Section 2 - bullet and numbered lists (Phase 4). */
async function sectionLists(app, report, created, ctx) {
  const { log, check } = report
  log('')
  log('=== Section 2: bullet and numbered lists ===')
  const note = await app.openNoteWindow(ctx.noteA)

  await selectAll(note.cdp)
  await pressButton(note.cdp, 'Bullet list')
  await persist(app)
  let file = await readNoteFile(ctx.notesDir, ctx.noteA)
  check(
    'the bullet-list control wraps the paragraph in a bulletList',
    allTypes(file.content).has('bulletList') && allTypes(file.content).has('listItem'),
    `types=${JSON.stringify([...allTypes(file.content)])}`
  )
  check('the words survive being listed', textOf(file.content) === 'Hear ye', `text=${q(textOf(file.content))}`)
  const withBullet = await editorSnapshot(note.cdp)
  check('the editor renders a real bullet list', (withBullet?.ul ?? 0) >= 1 && (withBullet?.li ?? 0) >= 1, `ul=${withBullet?.ul} li=${withBullet?.li}`)

  await selectAll(note.cdp)
  await pressButton(note.cdp, 'Numbered list')
  await persist(app)
  file = await readNoteFile(ctx.notesDir, ctx.noteA)
  check(
    'the numbered-list control converts it to an orderedList',
    allTypes(file.content).has('orderedList') && !allTypes(file.content).has('bulletList'),
    `types=${JSON.stringify([...allTypes(file.content)])}`
  )
  check('the inline marks survived the list conversion', markTypesOf(file.content).includes('bold'))
  const withOrdered = await editorSnapshot(note.cdp)
  check('the editor renders a real numbered list', (withOrdered?.ol ?? 0) >= 1 && (withOrdered?.li ?? 0) >= 1, `ol=${withOrdered?.ol} li=${withOrdered?.li}`)
}

/* ----------------------------------------------------------------- section 3: fonts */

/** Section 3 - every configured typeface is actually applied (Phase 4). */
async function sectionFonts(app, report, created, ctx) {
  const { log, check } = report
  log('')
  log('=== Section 3: the configured typefaces are actually applied ===')
  const note = await app.openNoteWindow(ctx.noteA)

  for (const font of NOTE_FONTS) {
    await selectAll(note.cdp)
    const chosen = await chooseOption(note.cdp, 'select[aria-label="Font family"]', font.id)
    check(`the font list accepted "${font.label}"`, chosen === font.id, `value=${chosen}`)
    await persist(app)
    const file = await readNoteFile(ctx.notesDir, ctx.noteA)
    const family = textStyleOf(file.content).fontFamily
    if (font.stack === DEFAULT_FONT_STACK) {
      check(
        'the readable default is stored as "no font mark"',
        !family || family === DEFAULT_FONT_STACK,
        `fontFamily=${q(String(family))}`
      )
    } else {
      check(`"${font.label}" is stored on the text as its exact CSS stack`, family === font.stack, `fontFamily=${q(String(family))}`)
    }
    const dom = await editorSnapshot(note.cdp)
    const spans = textSpans(dom)
    const needle = font.stack.split(',')[0].replace(/['"]/g, '').trim()
    if (font.stack === DEFAULT_FONT_STACK) {
      check(
        'the readable default is drawn with no decorative face on the text',
        spans.length === 0,
        `spans=${JSON.stringify(spans)}`
      )
    } else {
      check(
        `the editor renders "${font.label}" on the text`,
        spans.some((span) => span.family.includes(needle)),
        `spans=${JSON.stringify(spans)}`
      )
    }
  }

  // Re-apply a deterministic decorative font for the sections that follow.
  await selectAll(note.cdp)
  await chooseOption(note.cdp, 'select[aria-label="Font family"]', 'eb-garamond')
  await persist(app)
  const file = await readNoteFile(ctx.notesDir, ctx.noteA)
  check('changing the font kept the bold mark', markTypesOf(file.content).includes('bold'))
  check(
    'the chosen font is EB Garamond on disk',
    textStyleOf(file.content).fontFamily === EB_GARAMOND_STACK,
    `fontFamily=${q(String(textStyleOf(file.content).fontFamily))}`
  )
}

/* ------------------------------------------------------------------- section 4: ink */

/** Section 4 - the whole-note ink and the selection ink are independent (Phase 4). */
async function sectionInk(app, report, created, ctx) {
  const { log, check } = report
  log('')
  log('=== Section 4: whole-note ink and selection ink are independent ===')
  const note = await app.openNoteWindow(ctx.noteA)

  // Both inks live in the quill dropdown; the whole-note list and the selection swatches are
  // driven there. It stays open until the section ends (a change never closes it).
  await openPalette(note.cdp)
  const noteInk = await chooseOption(note.cdp, 'select[aria-label="Whole-note ink colour"]', MANUSCRIPT_BLUE_HEX)
  check('the note-ink list accepted the choice', noteInk === MANUSCRIPT_BLUE_HEX, `value=${noteInk}`)
  await persist(app)
  let file = await readNoteFile(ctx.notesDir, ctx.noteA)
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
  check('the text still carries no colour mark of its own', !textStyleOf(file.content).color, `color=${q(String(textStyleOf(file.content).color))}`)
  const dom = await editorSnapshot(note.cdp)
  check(
    'the editor inherits the chosen whole-note ink',
    dom?.noteColour === hexToRgb(MANUSCRIPT_BLUE_HEX),
    `colour=${dom?.noteColour} (expected ${hexToRgb(MANUSCRIPT_BLUE_HEX)})`
  )

  log('')
  log('--- the selection ink ---')
  await focusEditor(note.cdp)
  await selectAll(note.cdp)
  await pressButton(note.cdp, 'Selection ink: Vermilion red')
  await persist(app)
  file = await readNoteFile(ctx.notesDir, ctx.noteA)
  check(
    'the selection ink is stored as a colour mark on the text',
    textStyleOf(file.content).color === VERMILION_HEX,
    `color=${q(String(textStyleOf(file.content).color))}`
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
  const dom2 = await editorSnapshot(note.cdp)
  const coloured = textSpans(dom2)
  check(
    'the editor paints the selected text with its own colour',
    coloured.some((span) => span.color === hexToRgb(VERMILION_HEX)),
    `spans=${JSON.stringify(coloured)}`
  )

  log('')
  log('--- a selection colour can be removed without changing the note ---')
  await focusEditor(note.cdp)
  await selectAll(note.cdp)
  await pressSelector(note.cdp, '.format-toolbar__swatch--clear', 'the "return to note ink" swatch')
  await persist(app)
  file = await readNoteFile(ctx.notesDir, ctx.noteA)
  check('the selection colour mark is gone', !textStyleOf(file.content).color, `attrs=${JSON.stringify(textStyleOf(file.content))}`)
  check('the whole-note ink is untouched', file.style?.inkColour === MANUSCRIPT_BLUE_HEX)
  check('the font is untouched', textStyleOf(file.content).fontFamily === EB_GARAMOND_STACK)
  await closePalette(note.cdp)
}

/* -------------------------------------------------------------- section 5: initials */

/** Section 5 - illuminated initials: modes, treatments, sizes and faces (Phase 5). */
async function sectionInitials(app, report, created, ctx) {
  const { log, check } = report
  log('')
  log('=== Section 5: illuminated initials ===')
  const meta = await app.createNote()
  created.push(meta.id)
  ctx.noteB = meta.id
  log(`  created id=${meta.id}`)
  let note = await app.openNoteWindow(meta.id)
  check('the second note has an editor to drive', await waitForEditor(note.cdp), `id=${meta.id}`)

  // Seed a multi-paragraph document (with a list) through the note's own bridge, then
  // reopen so the editor reads it.
  await note.cdp.evaluate(`window.noteApi.setContent(${q(SEED_DOC)})`)
  await persist(app)
  note = await app.reopenNote(meta.id)
  await waitForEditor(note.cdp)
  const seeded = await editorSnapshot(note.cdp)
  check('the seeded multi-paragraph document is what the editor renders', seeded?.text === SEED_TEXT, `text=${q(seeded?.text)}`)

  log('')
  log('--- the controls, and the default settings ---')
  // The illuminated-initial controls live in the quill dropdown now; it is opened here and
  // stays open for the whole section (a change never closes it).
  await openPalette(note.cdp)
  const controls = await initialsControls(note.cdp)
  check('the toolbar has an illuminated-initial group', controls?.group === true)
  check(
    'the three modes are offered',
    JSON.stringify(controls?.modeOptions) === JSON.stringify(INITIALS_MODES.map((option) => option.id)),
    `modes=${JSON.stringify(controls?.modeOptions)}`
  )
  check(
    'the four colour treatments are offered',
    JSON.stringify(controls?.treatmentOptions) === JSON.stringify(INITIALS_TREATMENTS.map((option) => option.id)),
    `treatments=${JSON.stringify(controls?.treatmentOptions)}`
  )
  check(
    'the three size presets are offered',
    JSON.stringify(controls?.sizeOptions) === JSON.stringify(INITIALS_SIZES.map((option) => option.id)),
    `sizes=${JSON.stringify(controls?.sizeOptions)}`
  )
  check(
    'the decorative faces are the bundled manuscript fonts',
    JSON.stringify(controls?.faceOptions) === JSON.stringify(INITIALS_FACES.map((option) => option.id)),
    `faces=${JSON.stringify(controls?.faceOptions)}`
  )
  check('a preview of the initial is shown', controls?.preview === true)
  check(
    'the controls show the default settings',
    controls?.mode === DEFAULT_INITIALS.mode &&
      controls?.treatment === DEFAULT_INITIALS.treatment &&
      controls?.size === DEFAULT_INITIALS.size &&
      controls?.face === DEFAULT_INITIALS.face,
    `mode=${controls?.mode} treatment=${controls?.treatment} size=${controls?.size} face=${controls?.face}`
  )
  check('the initials controls are not inside the heading drag surface', controls?.inHeader === false)

  let drawn = await initialSnapshot(note.cdp)
  check('the default mode draws exactly one illuminated initial', drawn?.length === 1, `count=${drawn?.length}`)
  check('the initial is the note\u2019s first letter', drawn?.[0]?.letter === 'H', `letter=${q(drawn?.[0]?.letter)}`)
  check(
    'the initial carries its treatment, size and face classes',
    drawn?.[0]?.classes === initialsClasses(DEFAULT_INITIALS).split(' ').sort().join(' '),
    `classes=${q(drawn?.[0]?.classes)}`
  )
  check(
    'the drawn text is the paragraph \u2013 the letter was never duplicated',
    seeded?.text === SEED_TEXT,
    `rendered=${q(seeded?.text)}`
  )
  check(
    'the initial is an ordinary inline run, so the caret can sit before, in and after it',
    drawn?.[0]?.display === 'inline',
    `display=${drawn?.[0]?.display}`
  )
  await persist(app)
  let file = await readNoteFile(ctx.notesDir, meta.id)
  check(
    'the note stored the illuminated-initial settings in style.illuminatedInitials',
    JSON.stringify(file.style?.illuminatedInitials) === JSON.stringify(DEFAULT_INITIALS),
    `style=${JSON.stringify(file.style)}`
  )
  check('the seeded text was untouched by the settings', textOf(file.content) === SEED_TEXT)

  log('')
  log('--- the three modes ---')
  await chooseOption(note.cdp, 'select[aria-label="Illuminated initial"]', 'off')
  await sleep(400)
  drawn = await initialSnapshot(note.cdp)
  check('mode "off" draws no initial at all', drawn?.length === 0, `count=${drawn?.length}`)
  check('the appearance controls are hidden while it is off', (await initialsControls(note.cdp))?.treatment === null)
  check('mode "off" left the text alone', (await editorSnapshot(note.cdp))?.text === SEED_TEXT)
  await persist(app)
  file = await readNoteFile(ctx.notesDir, meta.id)
  check(
    'mode "off" was stored without touching the text',
    file.style?.illuminatedInitials?.mode === 'off' && textOf(file.content) === SEED_TEXT,
    `style=${JSON.stringify(file.style)}`
  )

  await chooseOption(note.cdp, 'select[aria-label="Illuminated initial"]', 'note')
  await sleep(400)
  drawn = await initialSnapshot(note.cdp)
  check('mode "note" draws exactly one initial, however long the note is', drawn?.length === 1, `count=${drawn?.length}`)
  check('and it is the note\u2019s first letter', drawn?.[0]?.letter === 'H', `letter=${q(drawn?.[0]?.letter)}`)
  check('the appearance controls came back', (await initialsControls(note.cdp))?.treatment === DEFAULT_INITIALS.treatment)

  await chooseOption(note.cdp, 'select[aria-label="Illuminated initial"]', 'paragraph')
  await sleep(450)
  drawn = await initialSnapshot(note.cdp)
  check(
    'mode "paragraph" draws one initial per text block, lists included',
    JSON.stringify(drawn?.map((entry) => entry.letter)) === JSON.stringify(['H', 'o', 'a', 'B']),
    `letters=${JSON.stringify(drawn?.map((entry) => entry.letter))}`
  )
  check('the empty paragraph produced no broken decoration', !drawn?.some((entry) => entry.letter === ''))
  check('the paragraph mode left the text alone', (await editorSnapshot(note.cdp))?.text === SEED_TEXT)
  await persist(app)
  file = await readNoteFile(ctx.notesDir, meta.id)
  check(
    'the paragraph mode is stored on the note',
    file.style?.illuminatedInitials?.mode === 'paragraph',
    `style=${JSON.stringify(file.style)}`
  )
  check('the whole document text is unchanged on disk', textOf(file.content) === SEED_TEXT)
  check(
    'the list is still structurally valid TipTap JSON',
    allTypes(file.content).has('bulletList') && allTypes(file.content).has('listItem'),
    `types=${JSON.stringify([...allTypes(file.content)])}`
  )

  log('')
  log('--- the four colour treatments ---')
  await chooseOption(note.cdp, 'select[aria-label="Illuminated initial"]', 'note')
  await sleep(300)
  for (const treatment of INITIALS_TREATMENTS) {
    await chooseOption(note.cdp, 'select[aria-label="Initial colour treatment"]', treatment.id)
    await sleep(350)
    const one = (await initialSnapshot(note.cdp))?.[0]
    check(
      `the "${treatment.label}" treatment paints the letter and its rule`,
      one?.classes.includes(`illuminated-initial--${treatment.id}`) &&
        one?.colour === hexToRgb(treatment.colour) &&
        one?.borderColour === hexToRgb(treatment.accent),
      `colour=${one?.colour} border=${one?.borderColour}`
    )
    check(`the "${treatment.label}" treatment left the text alone`, (await editorSnapshot(note.cdp))?.text === SEED_TEXT)
    await persist(app)
    file = await readNoteFile(ctx.notesDir, meta.id)
    check(
      `the "${treatment.label}" treatment is stored on the note, not in the text`,
      file.style?.illuminatedInitials?.treatment === treatment.id && textOf(file.content) === SEED_TEXT,
      `treatment=${file.style?.illuminatedInitials?.treatment}`
    )
  }

  log('')
  log('--- the size presets ---')
  const sizesSeen = {}
  for (const size of INITIALS_SIZES) {
    await chooseOption(note.cdp, 'select[aria-label="Initial size"]', size.id)
    await sleep(350)
    const one = (await initialSnapshot(note.cdp))?.[0]
    sizesSeen[size.id] = one?.fontSize
    check(
      `the "${size.label}" size is applied and drawn larger than the body text`,
      one?.classes.includes(`illuminated-initial--${size.id}`) && (one?.fontSize ?? 0) > 16,
      `fontSize=${one?.fontSize}px classes=${q(one?.classes)}`
    )
  }
  check(
    'the three sizes really are ordered small < medium < large',
    sizesSeen.small < sizesSeen.medium && sizesSeen.medium < sizesSeen.large,
    `small=${sizesSeen.small} medium=${sizesSeen.medium} large=${sizesSeen.large}`
  )
  await chooseOption(note.cdp, 'select[aria-label="Initial size"]', 'medium')
  await sleep(300)

  log('')
  log('--- the decorative faces ---')
  for (const face of INITIALS_FACES) {
    await chooseOption(note.cdp, 'select[aria-label="Initial lettering"]', face.id)
    await sleep(350)
    const one = (await initialSnapshot(note.cdp))?.[0]
    check(
      `the "${face.label}" lettering is applied`,
      one?.classes.includes(`illuminated-initial--${face.id}`) && (one?.fontFamily ?? '').includes(face.label),
      `fontFamily=${q(one?.fontFamily)}`
    )
    check(`the "${face.label}" lettering left the text alone`, (await editorSnapshot(note.cdp))?.text === SEED_TEXT)
    await persist(app)
    file = await readNoteFile(ctx.notesDir, meta.id)
    check(
      `the "${face.label}" lettering is stored on the note`,
      file.style?.illuminatedInitials?.face === face.id,
      `face=${file.style?.illuminatedInitials?.face}`
    )
  }

  log('')
  log('--- a chosen appearance survives closing and reopening ---')
  await chooseOption(note.cdp, 'select[aria-label="Initial colour treatment"]', 'blue-gold')
  await sleep(250)
  await chooseOption(note.cdp, 'select[aria-label="Initial size"]', 'large')
  await sleep(250)
  await chooseOption(note.cdp, 'select[aria-label="Initial lettering"]', 'im-fell-english')
  await sleep(400)
  await persist(app)
  file = await readNoteFile(ctx.notesDir, meta.id)
  check(
    'the chosen appearance is stored on the note',
    JSON.stringify(file.style?.illuminatedInitials) ===
      JSON.stringify({ mode: 'note', treatment: 'blue-gold', size: 'large', face: 'im-fell-english' }),
    `illuminatedInitials=${JSON.stringify(file.style?.illuminatedInitials)}`
  )
  check('choosing an appearance never changed the text', textOf(file.content) === SEED_TEXT)

  const reopened = await app.reopenNote(meta.id)
  await waitForEditor(reopened.cdp)
  await openPalette(reopened.cdp)
  const reopenedControls = await initialsControls(reopened.cdp)
  check(
    'the toolbar reopened showing the chosen settings',
    reopenedControls?.mode === 'note' &&
      reopenedControls?.treatment === 'blue-gold' &&
      reopenedControls?.size === 'large' &&
      reopenedControls?.face === 'im-fell-english',
    `mode=${reopenedControls?.mode} treatment=${reopenedControls?.treatment} size=${reopenedControls?.size} face=${reopenedControls?.face}`
  )
  const reopenedDrawn = await initialSnapshot(reopened.cdp)
  check(
    'the initial is redrawn with the chosen appearance',
    reopenedDrawn?.length === 1 &&
      reopenedDrawn[0].letter === 'H' &&
      reopenedDrawn[0].colour === hexToRgb(MANUSCRIPT_BLUE_HEX) &&
      reopenedDrawn[0].fontFamily.includes('IM Fell English'),
    `initial=${JSON.stringify(reopenedDrawn?.[0])}`
  )
  check('the text survived the reopen unchanged', (await editorSnapshot(reopened.cdp))?.text === SEED_TEXT, `rendered=${q((await editorSnapshot(reopened.cdp))?.text)}`)
}

/* --------------------------------------------------------- section 6: full persistence */

/** Section 6 - the whole editor state persists and survives close + reopen. */
async function sectionPersistence(app, report, created, ctx) {
  const { log, check } = report
  log('')
  log('=== Section 6: the whole editor state persists and survives close + reopen ===')
  const meta = await app.createNote()
  created.push(meta.id)
  ctx.noteC = meta.id
  log(`  created id=${meta.id}`)
  const note = await app.openNoteWindow(meta.id)
  await waitForEditor(note.cdp)

  log('--- build one document through the real controls ---')
  await focusEditor(note.cdp)
  await selectAll(note.cdp)
  await typeText(note.cdp, 'Hear ye')
  await selectAll(note.cdp)
  await pressButton(note.cdp, 'Bold')
  await selectAll(note.cdp)
  await pressButton(note.cdp, 'Italic')
  await selectAll(note.cdp)
  await chooseOption(note.cdp, 'select[aria-label="Font family"]', 'eb-garamond')
  await openPalette(note.cdp)
  await chooseOption(note.cdp, 'select[aria-label="Whole-note ink colour"]', MANUSCRIPT_BLUE_HEX)
  await focusEditor(note.cdp)
  await selectAll(note.cdp)
  await pressButton(note.cdp, 'Selection ink: Malachite green')
  await chooseOption(note.cdp, 'select[aria-label="Illuminated initial"]', 'note')
  await sleep(250)
  await chooseOption(note.cdp, 'select[aria-label="Initial colour treatment"]', 'green-gold')
  await sleep(200)
  await chooseOption(note.cdp, 'select[aria-label="Initial size"]', 'large')
  await sleep(200)
  await chooseOption(note.cdp, 'select[aria-label="Initial lettering"]', 'cormorant-garamond')
  await persist(app)

  const beforeFile = await readNoteFile(ctx.notesDir, meta.id)
  check('the typed words are on disk', textOf(beforeFile.content) === 'Hear ye', `text=${q(textOf(beforeFile.content))}`)
  check(
    'the bold and italic marks are on disk',
    markTypesOf(beforeFile.content).includes('bold') && markTypesOf(beforeFile.content).includes('italic'),
    `marks=${JSON.stringify(markTypesOf(beforeFile.content))}`
  )
  check(
    'the chosen font is on disk',
    textStyleOf(beforeFile.content).fontFamily === EB_GARAMOND_STACK,
    `fontFamily=${q(String(textStyleOf(beforeFile.content).fontFamily))}`
  )
  check(
    'the selection colour is on disk',
    textStyleOf(beforeFile.content).color === MALACHITE_HEX,
    `color=${q(String(textStyleOf(beforeFile.content).color))}`
  )
  check('the whole-note ink is on disk', beforeFile.style?.inkColour === MANUSCRIPT_BLUE_HEX, `style=${JSON.stringify(beforeFile.style)}`)
  check(
    'the illuminated-initial settings are on disk',
    JSON.stringify(beforeFile.style?.illuminatedInitials) ===
      JSON.stringify({ mode: 'note', treatment: 'green-gold', size: 'large', face: 'cormorant-garamond' }),
    `illuminatedInitials=${JSON.stringify(beforeFile.style?.illuminatedInitials)}`
  )

  log('')
  log('--- close and reopen ---')
  await app.closeNoteWindow(meta.id)
  check('the note window is gone', !(await app.noteWindows()).some((window) => window.id === meta.id))
  const afterClose = await readNoteFile(ctx.notesDir, meta.id)
  check('the note file survived the close', textOf(afterClose.content) === 'Hear ye')

  const reopened = await app.openNoteWindow(meta.id)
  await waitForEditor(reopened.cdp)
  const dom = await editorSnapshot(reopened.cdp)
  const markSpans = textSpans(dom)
  check('the reopened note shows its words', (dom?.text ?? '').includes('Hear ye'), `text=${q(dom?.text)}`)
  check('the reopened note renders the bold mark', (dom?.strong ?? 0) >= 1, `strong=${dom?.strong}`)
  check('the reopened note renders the italic mark', (dom?.em ?? 0) >= 1, `em=${dom?.em}`)
  check(
    'the reopened note renders the chosen font',
    markSpans.some((span) => span.family.includes('EB Garamond')),
    `spans=${JSON.stringify(markSpans)}`
  )
  check(
    'the reopened note renders the selection colour',
    markSpans.some((span) => span.color === hexToRgb(MALACHITE_HEX)),
    `spans=${JSON.stringify(markSpans)}`
  )
  check(
    'the whole-note ink survived the reopen',
    dom?.noteColour === hexToRgb(MANUSCRIPT_BLUE_HEX),
    `colour=${dom?.noteColour} (expected ${hexToRgb(MANUSCRIPT_BLUE_HEX)})`
  )
  const ini = await initialSnapshot(reopened.cdp)
  check(
    'the illuminated initial reopened with the chosen appearance',
    ini?.length === 1 &&
      ini[0].letter === 'H' &&
      ini[0].classes.includes('illuminated-initial--green-gold') &&
      ini[0].classes.includes('illuminated-initial--large') &&
      ini[0].fontFamily.includes('Cormorant Garamond'),
    `initial=${JSON.stringify(ini?.[0])}`
  )
  const bar = await toolbarSnapshot(reopened.cdp)
  check(
    'the toolbar reopened with the marks shown as active',
    ['Bold', 'Italic'].every((label) => (bar?.pressed ?? []).includes(label)),
    `pressed=${JSON.stringify(bar?.pressed)}`
  )

  const afterFile = await readNoteFile(ctx.notesDir, meta.id)
  check(
    'the saved document is unchanged by the close and reopen',
    JSON.stringify(afterFile.content) === JSON.stringify(beforeFile.content),
    `text=${q(textOf(afterFile.content))}`
  )
  check(
    'the saved style is unchanged by the close and reopen',
    JSON.stringify(afterFile.style) === JSON.stringify(beforeFile.style),
    `style=${JSON.stringify(afterFile.style)}`
  )
}

/* -------------------------------------------------------------------------- the run */

async function main() {
  const report = createReport()
  const { log, check, error, summary } = report
  log('Medieval Sticky Notes - note-editor integration harness (typing, formatting, ink, fonts, initials)')
  log(`date:        ${new Date().toISOString()}`)
  log(`platform:    ${os.type()} ${os.release()}`)
  log(`node:        ${process.version}`)
  log(`electron:    ${electronPath}`)
  log('')

  await mkdir(dirname(TRANSCRIPT), { recursive: true })

  const created = []
  const ctx = { notesDir: null, noteA: null, noteB: null, noteC: null }
  let app = null

  try {
    app = await App.launch({ label: 'editor', port: PORT, userDataDir: USER_DATA_DIR })
    const paths = await app.evalPanel('window.devApi.getPaths()')
    if (!paths) throw new Error('no storage paths: the storage layer failed to initialise')
    ctx.notesDir = paths.notes
    log(`  notes folder: ${ctx.notesDir}`)

    await sectionTyping(app, report, created, ctx)
    await sectionLists(app, report, created, ctx)
    await sectionFonts(app, report, created, ctx)
    await sectionInk(app, report, created, ctx)
    await sectionInitials(app, report, created, ctx)
    await sectionPersistence(app, report, created, ctx)

    log('')
    log('=== Final check: nothing was reported as a storage failure ===')
    const reports = await app.evalPanel('window.devApi.getReports()')
    log(`  load errors: ${JSON.stringify(reports.loadErrors)}`)
    log(`  save errors: ${JSON.stringify(reports.saveErrors)}`)
    check('no save failures were reported', reports.saveErrors.length === 0, JSON.stringify(reports.saveErrors))
    check('no load failures were reported', reports.loadErrors.length === 0, JSON.stringify(reports.loadErrors))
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
  process.exit(await writeTranscript(TRANSCRIPT, lines, fail))
}

main()
