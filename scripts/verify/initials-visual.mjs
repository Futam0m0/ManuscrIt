#!/usr/bin/env node
/**
 * Illuminated-initials visual verification harness.
 *
 * The note-editor harness proves the initials *behave*; this one exists to look at them.
 * It drives the real built application (`npx electron .`) over the Chrome DevTools Protocol
 * and, for each scenario the brief calls out, saves a real screenshot of the note window
 * (`Page.captureScreenshot`) plus the DOM facts that go with it. Every picture written here
 * is genuine pixels of the running application, not a mock-up or an inferred geometry.
 *
 * Everything is driven the way a user would: the quill dropdown is opened with a real press,
 * its colour treatment is picked through the real `<select>`, and its paper material is
 * picked by pressing the real radio button. Nothing is changed by closing and reopening a
 * window, so each shot shows a note that is genuinely live.
 *
 * Covered here:
 *   - the sample letters A/H/E/U/M/S/Z, drawn in all four colour treatments at 60 CSS px;
 *   - a note that opens with leading whitespace and punctuation / quotation marks;
 *   - a note that opens with a number, a symbol or an emoji (which must not illuminate a
 *     later letter);
 *   - several note windows open at once, each drawing its own artwork;
 *   - the gold treatment seen against every parchment material.
 *
 * Usage:
 *   npm run build
 *   node scripts/verify/initials-visual.mjs
 *
 * Screenshots land in scripts/verify/results/initials/; the transcript in
 * scripts/verify/results/initials-visual.txt. The harness only deletes the notes it created
 * itself, in a `finally` block.
 */
import { dirname, join } from 'node:path'
import os from 'node:os'
import { mkdir, writeFile } from 'node:fs/promises'
import { App, ROOT, createReport, electronPath, q, sleep, writeTranscript } from './harness.mjs'
import { DEFAULT_INITIALS, INITIALS_TREATMENTS } from '../../src/shared/illuminatedInitials.ts'
import { PAPER_MATERIALS } from '../../src/shared/paper.ts'

const PORT = 9342
const USER_DATA_DIR = join(ROOT, '.electron-userdata-initials-visual')
const OUT_DIR = join(ROOT, 'scripts', 'verify', 'results', 'initials')
const TRANSCRIPT = join(ROOT, 'scripts', 'verify', 'results', 'initials-visual.txt')

/* The letters the brief asks to be inspected, and a one-line sentence for each so a drop cap
 * floats beside real wrapping text. */
const LETTER_ORDER = ['A', 'H', 'E', 'U', 'M', 'S', 'Z']
const LETTER_SENTENCES = {
  A: 'A humble aqueduct carried water to the abbey.',
  H: 'Hear ye, good reader, and attend to this line.',
  E: 'Each evening the scribes lit a single candle.',
  U: 'Under the oak the old map was unrolled at last.',
  M: 'Many a manuscript was copied by candlelight.',
  S: 'Some secrets sleep in the margins of the page.',
  Z: 'Zeal for the craft outlived the abbey itself.'
}
const LETTER_DOC = {
  type: 'doc',
  content: LETTER_ORDER.map((letter) => ({
    type: 'paragraph',
    content: [{ type: 'text', text: LETTER_SENTENCES[letter] }]
  }))
}

/* Leading whitespace and punctuation must be skipped, but kept in the document. */
const PUNCTUATION_PARAGRAPHS = ['  "Once upon a time"', '\u2014Once upon a time', '(Once upon a time)']
const PUNCTUATION_DOC = {
  type: 'doc',
  content: PUNCTUATION_PARAGRAPHS.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] }))
}

/* A number, a symbol and an emoji each begin a paragraph; none may illuminate a later letter. */
const BLOCKED_PARAGRAPHS = ['123 ABC', '\u2605 Welcome', '\u{1F600} Hello']
const BLOCKED_DOC = {
  type: 'doc',
  content: BLOCKED_PARAGRAPHS.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] }))
}

const paragraph = (text) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })

const QUILL_BUTTON = `document.querySelector('.note__quill')`
const PALETTE_PRESENT = `!!document.querySelector('.quill-palette')`

/* --------------------------------------------------------------------- driving */

/** A real left press-and-release at a viewport point. */
async function pressPoint(cdp, x, y) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 })
  await sleep(180)
}

/** Hit-test then press an element's centre, so an unreachable control cannot pass by luck. */
async function pressElement(cdp, elementExpression, label) {
  const probe = await cdp.evaluate(`(() => {
    const el = ${elementExpression}
    if (!el) return { missing: true }
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const r = el.getBoundingClientRect()
    const x = Math.round(r.left + r.width / 2)
    const y = Math.round(r.top + r.height / 2)
    const top = document.elementFromPoint(x, y)
    return { x, y, hit: !!(top && (top === el || el.contains(top))), blockedBy: top ? top.className || top.tagName : null }
  })()`)
  if (probe.missing) throw new Error(`no element for ${label}`)
  if (!probe.hit) throw new Error(`a press on ${label} would not land on it (blocked by ${probe.blockedBy})`)
  await pressPoint(cdp, probe.x, probe.y)
}

/** Open the quill writing-settings dropdown with a real press. */
async function openPalette(cdp) {
  if (await cdp.evaluate(PALETTE_PRESENT)) return
  await pressElement(cdp, QUILL_BUTTON, 'the quill "Writing settings" button')
  await sleep(200)
}

/** Close the dropdown with a real Escape, so a screenshot shows only the note. */
async function closePalette(cdp) {
  if (!(await cdp.evaluate(PALETTE_PRESENT))) return
  await cdp.send('Input.dispatchKeyEvent', {
    type: 'rawKeyDown',
    key: 'Escape',
    code: 'Escape',
    windowsVirtualKeyCode: 27,
    nativeVirtualKeyCode: 27
  })
  await cdp.send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: 'Escape',
    code: 'Escape',
    windowsVirtualKeyCode: 27,
    nativeVirtualKeyCode: 27
  })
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

/* --------------------------------------------------------------------- helpers */

/** Wait for the editor to mount. */
async function waitForEditor(cdp, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await cdp.evaluate(`!!document.querySelector('.note-editor__content')`)) return true
    await sleep(200)
  }
  return false
}

/** Let a change settle in the main process, then flush its pending write to disk. */
async function persist(app) {
  await sleep(250)
  await app.settle()
}

/**
 * Create a note and seed its document and its initials through the note's own bridge, then
 * reopen once so the editor paints from what was actually persisted. Returns the metadata and
 * the live window; every later change is made live, without another reopen.
 */
async function openNote(app, doc, initials, grow = null) {
  const meta = await app.createNote()
  let note = await app.openNoteWindow(meta.id)
  await waitForEditor(note.cdp)
  await note.cdp.evaluate(`window.noteApi.setContent(${q(doc)})`)
  await note.cdp.evaluate(`window.noteApi.setInitials(${q(initials)})`)
  await persist(app)
  note = await app.reopenNote(meta.id)
  await waitForEditor(note.cdp)
  if (grow) await resize(note.cdp, grow.dx, grow.dy)
  return { meta, note }
}

/** Grow a note window by dragging its south-east corner, then report the new viewport. */
async function resize(cdp, dx, dy) {
  await cdp.evaluate(
    `(() => { window.noteApi.resizeStart('se'); window.noteApi.resizeMove('se', ${dx}, ${dy}); window.noteApi.resizeEnd(); return true })()`
  )
  await sleep(450)
  return cdp.evaluate(`({ w: window.innerWidth, h: window.innerHeight })`)
}

/** Save the note window's own rendered pixels to results/initials/<name>.png. */
async function capture(cdp, name) {
  await cdp.send('Page.enable')
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
  if (shot?.data) await writeFile(join(OUT_DIR, `${name}.png`), Buffer.from(shot.data, 'base64'))
  return shot?.data?.length ?? 0
}

/** Every illuminated initial the window is drawing, with the facts worth checking. */
function initialsNow(cdp) {
  return cdp.evaluate(`(() => {
    const imgs = [...document.querySelectorAll('.note-editor__content img.illuminated-initial')]
    return imgs.map((el) => ({
      letter: el.getAttribute('data-initial'),
      treatment: [...el.classList].find((c) => c.startsWith('illuminated-initial--')) ?? null,
      file: (el.getAttribute('src') || '').split('/').pop(),
      loaded: el.complete === true && el.naturalWidth > 0,
      height: Math.round(el.getBoundingClientRect().height)
    }))
  })()`)
}

const editorText = (cdp) => cdp.evaluate(`document.querySelector('.note-editor__content')?.textContent ?? null`)

/** Pick a colour treatment through the palette's own select, then close the dropdown. */
async function chooseTreatment(cdp, id) {
  await openPalette(cdp)
  await chooseOption(cdp, 'select[aria-label="Initial colour treatment"]', id)
  await sleep(350)
  await closePalette(cdp)
}

/** Pick a paper material by pressing its radio button, then close the dropdown. */
async function chooseMaterial(cdp, option) {
  await openPalette(cdp)
  await pressElement(
    cdp,
    `document.querySelector('[role="radiogroup"][aria-label="Paper material"] button[title=${q(`${option.label} paper`)}]')`,
    `the "${option.label}" paper`
  )
  await sleep(450)
  await closePalette(cdp)
}

/* --------------------------------------------------------------------- sections */

/** Section 1 - the sample letters, drawn in every colour treatment. */
async function sectionLetters(app, report, created) {
  const { log, check } = report
  log('')
  log('=== Section 1: the sample letters, in all four treatments ===')
  const { meta, note } = await openNote(app, LETTER_DOC, { ...DEFAULT_INITIALS, mode: 'paragraph' }, {
    dx: 220,
    dy: 430
  })
  created.push(meta.id)
  const size = await note.cdp.evaluate(`({ w: window.innerWidth, h: window.innerHeight })`)
  log(`  created id=${meta.id}; note viewport after growing: ${size.w}x${size.h}`)

  for (const treatment of INITIALS_TREATMENTS) {
    await chooseTreatment(note.cdp, treatment.id)
    const drawn = await initialsNow(note.cdp)
    check(
      `the seven sample letters are illuminated in the "${treatment.label}" treatment`,
      drawn.length === 7 && JSON.stringify(drawn.map((d) => d.letter)) === JSON.stringify(LETTER_ORDER),
      `letters=${JSON.stringify(drawn.map((d) => d.letter))}`
    )
    check(
      `every "${treatment.label}" initial resolved its own artwork`,
      drawn.length > 0 &&
        drawn.every(
          (d) => d.loaded && d.treatment === `illuminated-initial--${treatment.id}` && String(d.file).includes(`-${treatment.id}`)
        ),
      `files=${JSON.stringify(drawn.map((d) => d.file))}`
    )
    check(
      `every "${treatment.label}" initial is drawn at 60 CSS px`,
      drawn.length > 0 && drawn.every((d) => d.height === 60),
      `heights=${JSON.stringify(drawn.map((d) => d.height))}`
    )
    const bytes = await capture(note.cdp, `letters-${treatment.id}`)
    check(`a screenshot of the "${treatment.label}" letters was saved`, bytes > 0, `base64 chars=${bytes}`)
  }
}

/** Section 2 - a note that opens with whitespace, punctuation or quotation marks. */
async function sectionPunctuation(app, report, created) {
  const { log, check } = report
  log('')
  log('=== Section 2: leading whitespace and punctuation ===')
  const { meta, note } = await openNote(app, PUNCTUATION_DOC, { ...DEFAULT_INITIALS, mode: 'paragraph' })
  created.push(meta.id)
  const drawn = await initialsNow(note.cdp)
  check(
    'each punctuation-led paragraph still illuminates its first real letter (O)',
    JSON.stringify(drawn.map((d) => d.letter)) === JSON.stringify(['O', 'O', 'O']),
    `letters=${JSON.stringify(drawn.map((d) => d.letter))}`
  )
  const text = await editorText(note.cdp)
  check(
    'the leading whitespace, dash and brackets were kept, not stripped',
    Boolean(text?.includes('"Once') && text?.includes('\u2014Once') && text?.includes('(Once')),
    `text=${q(text)}`
  )
  const bytes = await capture(note.cdp, 'punctuation')
  check('a screenshot of the punctuation-led note was saved', bytes > 0, `base64 chars=${bytes}`)
}

/** Section 3 - a note that opens with a number, a symbol or an emoji. */
async function sectionBlocked(app, report, created) {
  const { log, check } = report
  log('')
  log('=== Section 3: a note that opens with a number, symbol or emoji ===')
  const { meta, note } = await openNote(app, BLOCKED_DOC, { ...DEFAULT_INITIALS, mode: 'paragraph', treatment: 'gold' })
  created.push(meta.id)
  const drawn = await initialsNow(note.cdp)
  check(
    'no later letter is illuminated when the first real character is not a letter',
    drawn.length === 0,
    `count=${drawn.length} letters=${JSON.stringify(drawn.map((d) => d.letter))}`
  )
  const text = await editorText(note.cdp)
  check(
    'the number, star and emoji were kept untouched',
    Boolean(text?.includes('123 ABC') && text?.includes('\u2605 Welcome') && text?.includes('\u{1F600} Hello')),
    `text=${q(text)}`
  )
  const bytes = await capture(note.cdp, 'blocked')
  check('a screenshot of the blocked note was saved', bytes > 0, `base64 chars=${bytes}`)

  // The same document in whole-note mode must also draw nothing (its first letter is "1").
  await openPalette(note.cdp)
  await chooseOption(note.cdp, 'select[aria-label="Illuminated initial"]', 'note')
  await sleep(350)
  await closePalette(note.cdp)
  check('whole-note mode draws nothing here either', (await initialsNow(note.cdp)).length === 0)
}

/** Section 4 - several note windows open at once, each drawing its own artwork. */
async function sectionManyNotes(app, report, created) {
  const { log, check } = report
  log('')
  log('=== Section 4: several notes open at once ===')
  const gold = await openNote(app, paragraph('Gilded letters gleam on the page.'), {
    ...DEFAULT_INITIALS,
    mode: 'note',
    treatment: 'gold'
  })
  created.push(gold.meta.id)
  const red = await openNote(app, paragraph('Red rubric marks the opening word.'), {
    ...DEFAULT_INITIALS,
    mode: 'note',
    treatment: 'red-gold'
  })
  created.push(red.meta.id)

  const open = await app.noteWindows()
  const ids = open.map((w) => w.id)
  check(
    'both note windows are open at the same time',
    ids.includes(gold.meta.id) && ids.includes(red.meta.id),
    `open=${JSON.stringify(ids)}`
  )
  const goldDrawn = await initialsNow(gold.note.cdp)
  const redDrawn = await initialsNow(red.note.cdp)
  check(
    'each open note draws its own letter, with no cross-talk',
    goldDrawn.length === 1 &&
      goldDrawn[0].letter === 'G' &&
      String(goldDrawn[0].file).includes('-gold') &&
      redDrawn.length === 1 &&
      redDrawn[0].letter === 'R' &&
      String(redDrawn[0].file).includes('-red-gold'),
    `gold=${JSON.stringify(goldDrawn)} red=${JSON.stringify(redDrawn)}`
  )
  const goldBytes = await capture(gold.note.cdp, 'many-notes-gold')
  const redBytes = await capture(red.note.cdp, 'many-notes-red-gold')
  check('both open notes were screenshotted', goldBytes > 0 && redBytes > 0, `gold=${goldBytes} red=${redBytes}`)
}

/** Section 5 - the gold treatment seen against every parchment material. */
async function sectionPapers(app, report, created) {
  const { log, check } = report
  log('')
  log('=== Section 5: the gold treatment against each parchment material ===')
  const { meta, note } = await openNote(app, paragraph('Gold on parchment, seen against each material in turn.'), {
    ...DEFAULT_INITIALS,
    mode: 'note',
    treatment: 'gold'
  })
  created.push(meta.id)

  for (const material of PAPER_MATERIALS) {
    await chooseMaterial(note.cdp, material)
    const drawn = await initialsNow(note.cdp)
    check(
      `the gold initial still draws on "${material.label}"`,
      drawn.length === 1 && drawn[0].loaded === true && drawn[0].height === 60,
      `drawn=${JSON.stringify(drawn)}`
    )
    const bytes = await capture(note.cdp, `paper-${material.id}`)
    check(`a screenshot of the gold initial on "${material.label}" was saved`, bytes > 0, `base64 chars=${bytes}`)
  }
}

/* -------------------------------------------------------------------------- the run */

async function main() {
  const report = createReport()
  const { log, check, error, summary } = report
  log('ManuscrIt - illuminated-initials visual verification harness')
  log(`date:        ${new Date().toISOString()}`)
  log(`platform:    ${os.type()} ${os.release()}`)
  log(`node:        ${process.version}`)
  log(`electron:    ${electronPath}`)

  await mkdir(dirname(TRANSCRIPT), { recursive: true })
  await mkdir(OUT_DIR, { recursive: true })

  const created = []
  let app = null

  try {
    app = await App.launch({ label: 'initials-visual', port: PORT, userDataDir: USER_DATA_DIR })
    const paths = await app.evalPanel('window.devApi.getPaths()')
    if (!paths) throw new Error('no storage paths: the storage layer failed to initialise')
    log(`  notes folder: ${paths.notes}`)
    log(`  screenshots:  ${OUT_DIR}`)

    await sectionLetters(app, report, created)
    await sectionPunctuation(app, report, created)
    await sectionBlocked(app, report, created)
    await sectionManyNotes(app, report, created)
    await sectionPapers(app, report, created)
  } catch (err) {
    error(err)
  } finally {
    if (app) {
      await app.cleanup(created, log)
      await app.dispose()
    } else {
      log('')
      log('Cleanup skipped: the app or panel was already unavailable.')
    }
  }

  const { pass, fail, lines } = summary()
  log('')
  log(`=== SUMMARY: ${pass} passed, ${fail} failed ===`)
  process.exit(await writeTranscript(TRANSCRIPT, lines, fail))
}

main()
