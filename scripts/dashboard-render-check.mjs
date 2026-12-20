#!/usr/bin/env node
/**
 * The dashboard's own rendering, driven against the **built** renderer bundle inside jsdom.
 *
 * Phase 6B3's live harness (`verify-phase6b3.mjs`) drives the real application, but two of
 * the states the dashboard has to draw cannot be reached there without damaging the user's
 * real library: an empty archive, and a deletion that fails. This script renders the actual
 * shipped component with a *fake* bridge, so those states - and the search's debounce and
 * request economy - can be observed for real, deterministically, with no window and no
 * native dialog.
 *
 * It is not a mock of the dashboard: the bundle under test is the file `npm run build`
 * produced, loaded by its real entry point, mounted into a real (jsdom) document. Only the
 * main process is replaced - by `libraryApi` recording every call - which is exactly the
 * boundary the dashboard is designed to talk to.
 *
 * Usage:
 *   node scripts/dashboard-render-check.mjs <scenario>
 *
 * Scenarios: empty, notes, search, create, delete-failure.
 * Prints one line per fact and a final `RESULT {json}` line for the harness to read.
 */

import { createRequire } from 'node:module'
import { readdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const { JSDOM } = require('jsdom')

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const scenario = process.argv[2] ?? 'empty'
const EMPTY_EXCERPT = 'Empty parchment'

function fail(message) {
  console.log(`RESULT ${JSON.stringify({ scenario, error: message })}`)
  process.exit(2)
}

/* ------------------------------------------------------------------ fixtures */

function meta(id, title, open, updatedAt = '2026-01-02T03:04:05.000Z') {
  return {
    id,
    title,
    x: 0,
    y: 0,
    width: 320,
    height: 240,
    displayOnStartup: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt,
    open
  }
}

/** Notes the fake main process holds, in the order the real one would send them. */
const LIBRARY = [
  { meta: meta('note-a', 'The Great Grimoire', true), excerpt: 'Hear ye, hear ye, a long opening line.' },
  { meta: meta('note-b', 'A blank leaf', false), excerpt: EMPTY_EXCERPT },
  { meta: meta('note-c', 'Ledger of oats', false), excerpt: 'oats and ale, written down' }
]

const SCENARIOS = {
  empty: { notes: [], remove: { deleted: false, cancelled: true } },
  notes: { notes: LIBRARY, remove: { deleted: false, cancelled: true } },
  search: { notes: LIBRARY, remove: { deleted: false, cancelled: true } },
  create: { notes: LIBRARY.slice(0, 1), remove: { deleted: false, cancelled: true } },
  'delete-failure': {
    notes: LIBRARY.slice(0, 1),
    remove: { deleted: false, error: 'EPERM: the file is locked' }
  }
}

const chosen = SCENARIOS[scenario]
if (!chosen) fail(`unknown scenario ${JSON.stringify(scenario)}`)

/* --------------------------------------------------------------- the fake main */

const calls = { list: [], create: 0, open: [], close: [], remove: [] }
const listeners = []

/** What the real `notes:list` does: no query is everything, otherwise a folded substring match. */
function listFor(query) {
  const folded = typeof query === 'string' ? query.trim().toLowerCase() : ''
  if (folded.length === 0) return chosen.notes
  return chosen.notes.filter((note) =>
    `${note.meta.title}\n${note.excerpt}`.toLowerCase().includes(folded)
  )
}

const newNote = {
  meta: meta('note-new', 'Parchment 1', true, '2026-02-03T04:05:06.000Z'),
  excerpt: 'Hear ye, hear ye'
}

/* -------------------------------------------------------------------- the page */

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://localhost/?dashboard=1',
  pretendToBeVisual: true
})

const win = dom.window
const doc = win.document

function expose(name, value) {
  Object.defineProperty(globalThis, name, { value, writable: true, configurable: true })
}

expose('window', win)
expose('document', doc)
expose('navigator', win.navigator)
// Only the DOM pieces React needs. Deliberately *not* the timer or microtask globals: jsdom
// implements those by calling the ones it shadows, which would recurse forever.
for (const name of [
  'Node',
  'Element',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLDocument',
  'DocumentFragment',
  'Text',
  'Event',
  'CustomEvent',
  'KeyboardEvent',
  'MouseEvent',
  'InputEvent',
  'MutationObserver',
  'DOMParser',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'ResizeObserver',
  'DOMException',
  'NodeFilter',
  'Selection',
  'Range'
]) {
  if (typeof win[name] !== 'undefined') expose(name, win[name])
}

Object.defineProperty(win, 'libraryApi', {
  value: {
    list: async (query) => {
      calls.list.push(query)
      return listFor(query)
    },
    create: async () => {
      calls.create++
      return newNote.meta
    },
    open: async (id) => {
      calls.open.push(id)
      return null
    },
    close: async (id) => {
      calls.close.push(id)
      return true
    },
    remove: async (id) => {
      calls.remove.push(id)
      return chosen.remove
    },
    onChanged: (listener) => {
      listeners.push(listener)
      return () => {
        const at = listeners.indexOf(listener)
        if (at >= 0) listeners.splice(at, 1)
      }
    }
  },
  writable: true,
  configurable: true
})

const assets = join(ROOT, 'out', 'renderer', 'assets')
let bundle = null
try {
  bundle = (await readdir(assets)).find((name) => name.startsWith('index-') && name.endsWith('.js'))
} catch (error) {
  fail(`the built renderer is missing (${error.message}); run npm run build first`)
}
if (!bundle) fail('the built renderer has no index-*.js bundle; run npm run build first')

try {
  await import(pathToFileURL(join(assets, bundle)).href)
} catch (error) {
  fail(`the built bundle could not be loaded: ${error && error.message}`)
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

/** Let React commit, effects run, and the debounce and IPC settle. */
async function settle(ms = 400) {
  await sleep(ms)
}

await settle()

/* ------------------------------------------------------------------ reading it */

function cards() {
  return [...doc.querySelectorAll('.dash-card')].map((card) => ({
    title: card.querySelector('.dash-card__title')?.textContent ?? null,
    state: card.querySelector('.dash-card__state')?.textContent ?? null,
    excerpt: card.querySelector('.dash-card__excerpt')?.textContent ?? null,
    excerptItalic: !!card.querySelector('.dash-card__excerpt em'),
    excerptEmptyClass: card.querySelector('.dash-card__excerpt')?.classList.contains('dash-card__excerpt--empty') ?? false,
    actions: [...card.querySelectorAll('.dash-card__actions button')].map((b) => b.textContent)
  }))
}

function surface() {
  const empty = doc.querySelector('.dash-empty')
  const noResults = doc.querySelector('.dashboard__status--muted')
  const notice = doc.querySelector('.dash-notice--error')
  return {
    cards: cards(),
    empty: empty
      ? {
          heading: doc.querySelector('.dash-empty__heading')?.textContent ?? null,
          texts: [...doc.querySelectorAll('.dash-empty__text')].map((p) => p.textContent ?? ''),
          action: doc.querySelector('.dash-empty button')?.textContent ?? null
        }
      : null,
    noResults: noResults ? noResults.textContent : null,
    notice: notice
      ? {
          text: notice.querySelector('.dash-notice__text')?.textContent ?? null,
          actions: [...notice.querySelectorAll('button')].map((b) => b.textContent)
        }
      : null,
    hasSearch: !!doc.querySelector('.dash-search__input'),
    title: doc.querySelector('.dashboard__title')?.textContent ?? null
  }
}

/**
 * Type into the search box the way a person does.
 *
 * React reads the input's value through a tracker, so setting `value` directly would be
 * invisible to it; going through the native setter and dispatching a real `input` event is
 * what a keystroke does as far as React is concerned.
 */
function type(text) {
  const input = doc.querySelector('.dash-search__input')
  if (!input) throw new Error('the search box is not on the page')
  const setter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set
  setter.call(input, text)
  input.dispatchEvent(new win.Event('input', { bubbles: true }))
}

function click(selector, matcher) {
  const candidates = [...doc.querySelectorAll(selector)]
  const found = matcher ? candidates.find(matcher) : candidates[0]
  if (!found) throw new Error(`no element matches ${selector}`)
  found.click()
  return found.textContent
}

const report = { scenario, bundle }

/* ------------------------------------------------------------------ scenarios */

if (scenario === 'empty') {
  report.mount = surface()
  report.listCalls = [...calls.list]
} else if (scenario === 'notes') {
  report.mount = surface()
  report.listCalls = [...calls.list]
} else if (scenario === 'search') {
  report.mount = { cardCount: cards().length, listCalls: [...calls.list] }
  const beforeTyping = calls.list.length

  // Five keystrokes in a row, as a person typing a word produces them.
  for (const value of ['G', 'Gr', 'Gri', 'Grim', 'Grimo']) {
    type(value)
    await sleep(30)
  }
  await settle()
  report.afterTyping = { surface: surface(), newListCalls: calls.list.slice(beforeTyping) }

  // Trailing spaces mean the same search: no further request should be made.
  const beforeSpaces = calls.list.length
  type('Grimo   ')
  await settle()
  report.trailingSpacesAddedCalls = calls.list.length - beforeSpaces

  // An upper-case query that matches nothing.
  const beforeMiss = calls.list.length
  type('ZEPHYR')
  await settle()
  report.afterMiss = { surface: surface(), newListCalls: calls.list.slice(beforeMiss) }

  // Clearing the box restores the whole library.
  const beforeClear = calls.list.length
  type('')
  await settle()
  report.afterClear = { surface: surface(), newListCalls: calls.list.slice(beforeClear) }

  // The main process's change notification.
  const beforeNotify = calls.list.length
  for (const listener of listeners) listener()
  await settle()
  report.notify = { listeners: listeners.length, newListCalls: calls.list.slice(beforeNotify) }

  // Regaining focus (the approved backstop).
  const beforeFocus = calls.list.length
  win.dispatchEvent(new win.Event('focus'))
  await settle()
  report.focus = { newListCalls: calls.list.slice(beforeFocus) }

  report.listCalls = [...calls.list]
} else if (scenario === 'create') {
  report.mount = { cardCount: cards().length }
  const beforeList = calls.list.length
  report.clicked = click('.dashboard__toolbar .dash-button--primary')
  await settle()
  report.afterCreate = {
    created: calls.create,
    opened: [...calls.open],
    extraListCalls: calls.list.length - beforeList,
    cardCount: cards().length
  }
  report.listCalls = [...calls.list]
} else if (scenario === 'delete-failure') {
  report.mount = surface()
  report.clicked = click('.dash-card .dash-button--danger')
  await settle()
  report.afterDelete = {
    removed: [...calls.remove],
    surface: surface(),
    cardCount: cards().length
  }
}

console.log('RESULT ' + JSON.stringify(report))
process.exit(0)
