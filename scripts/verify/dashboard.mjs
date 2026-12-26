#!/usr/bin/env node
/**
 * Consolidated Dashboard / note-library integration harness for Medieval Sticky Notes.
 *
 * This one harness replaces the phase-specific dashboard harness (Phase 6B3) with a single
 * run that covers the library window end to end; only the shared scaffolding lives in
 * `harness.mjs`. Every change is made through the application itself - never a mock - and the
 * persisted JSON is read back off disk, so a claim is checked against what the application
 * actually wrote.
 *
 * It drives the *real built application* (`npx electron .`) over the Chrome DevTools
 * Protocol: the dashboard page (the CDP target whose URL contains `dashboard=1`) is talked to
 * through the same `window.libraryApi` bridge the renderer uses. Notes are created, renamed
 * and given content through the app, so the dashboard's own wiring is what is being observed.
 *
 *  Section 1 - the dashboard opens and lists the library.
 *    The dashboard window is up, the read-only `libraryApi` surface is the six expected
 *    members, and the rendered cards are exactly the notes the library lists, newest first.
 *
 *  Section 2 - creating a note from the dashboard opens it.
 *    Clicking "New note" creates exactly one note, shows its desktop window, and lists it as
 *    open on the desktop.
 *
 *  Section 3 - the dashboard only ever receives note summaries.
 *    Each library entry is a `{ meta, excerpt }` summary; the summary carries only the
 *    lightweight `NoteMeta` fields; and neither a note document nor a file path crosses to
 *    the dashboard.
 *
 *  Section 4 - searching filters the list by title and by note text.
 *    A title query and a query for a phrase that lies past the visible excerpt each narrow
 *    the library to the one matching note; the search is case-insensitive; a query that
 *    matches nothing shows the no-results message; and clearing it restores the library.
 *
 *  Section 5 - the `notes:changed` subscription refreshes the list.
 *    A note created and renamed from a *different* surface - the application, not the
 *    dashboard - appears in the dashboard on its own, with no dashboard action at all.
 *
 *  Section 6 - opening and closing a note from the dashboard works.
 *    Closing a card closes only its window and keeps the file and the entry; opening it again
 *    brings the window back and reports the note open on the desktop.
 *
 *  Section 7 - deleting a note asks for native confirmation and removes it when confirmed.
 *    The dashboard's delete wiring is present for the note, an unconfirmed deletion is
 *    refused, and a confirmed deletion removes the note, its file and its dashboard entry.
 *
 *  Section 8 - the "Launch when Windows starts" setting refreshes when the window regains focus
 *    (Phase 9B3 correction). The dashboard is a singleton that minimises rather than closing, so
 *    it reads the Windows login-item state once, at mount. The login item is flipped *outside* the
 *    dashboard (as Task Manager would), and a focus event - exactly what reopening delivers - must
 *    make the switch and its explanatory text follow the actual Windows state.
 *
 * Usage:
 *   npm run build
 *   node scripts/verify/dashboard.mjs
 *
 * Notes:
 *  - The harness only ever deletes notes it created itself, in a `finally` block, and never
 *    asserts a global note count: the notes folder is shared with the user's real notes and
 *    with other harnesses, so every list/search assertion is scoped to a unique token.
 *  - Section 8 is the one place that changes state outside the application: it flips this
 *    application's own `HKCU\...\Run` login item and writes `Settings/preferences.json`. Both are
 *    snapshotted before the section runs and restored exactly in the `finally`, so the user's
 *    real login item and preferences are never left changed.
 *  - A full transcript is written to scripts/verify/results/dashboard.txt.
 */
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import {
  App,
  Cdp,
  NOTE_SUFFIX,
  ROOT,
  createReport,
  electronPath,
  q,
  readNoteFile,
  sleep,
  writeTranscript
} from './harness.mjs'

const PORT = 9340
const USER_DATA_DIR = join(ROOT, '.electron-userdata-dashboard')
const TRANSCRIPT = join(ROOT, 'scripts', 'verify', 'results', 'dashboard.txt')

/** The per-user Windows `Run` key the login item lives in (Section 8). */
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'

/* ----------------------------------------------------------- reading helpers */

/** Whether a path exists on disk. */
async function exists(path) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

/** Whether a CDP target is the dashboard page. */
function isDashboardTarget(target) {
  return target.type === 'page' && target.url.includes('dashboard=1')
}

/** Wait for the dashboard page to appear on CDP, then connect to it. */
async function connectDashboard(app, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const target = (await app.listTargets()).find(isDashboardTarget)
      if (target) return await Cdp.connect(target.webSocketDebuggerUrl)
    } catch {
      /* the app is still starting */
    }
    await sleep(250)
  }
  throw new Error('the dashboard page never appeared on CDP')
}

/** A snapshot of everything the dashboard is currently drawing. */
function readDashboard(cdp) {
  return cdp.evaluate(`(() => {
    // Scoped to the library region on purpose: the Deleted Notes area (Phase 10A) draws its own
    // cards with their own status message, and must not be mistaken for a library card or for
    // the library's "no results" message.
    const cards = [...document.querySelectorAll('.dashboard__library .dash-card')].map((card) => {
      const excerptEl = card.querySelector('.dash-card__excerpt')
      return {
        title: card.querySelector('.dash-card__title')?.textContent ?? null,
        state: card.querySelector('.dash-card__state')?.textContent ?? null,
        excerpt: excerptEl?.textContent ?? null,
        actions: [...card.querySelectorAll('.dash-card__actions button')].map((b) => b.getAttribute('aria-label'))
      }
    })
    return {
      mounted: !!document.querySelector('.dashboard'),
      title: document.querySelector('.dashboard__title')?.textContent ?? null,
      cards,
      noResults: document.querySelector('.dashboard__library .dashboard__status--muted')?.textContent ?? null,
      notice: document.querySelector('.dash-notice--error .dash-notice__text')?.textContent ?? null,
      busy: document.querySelector('.dashboard__toolbar .dash-button--primary')?.disabled ?? false
    }
  })()`)
}

/** Type into the dashboard's search box the way a real user does (React-compatible). */
async function typeSearch(cdp, text) {
  await cdp.evaluate(`(() => {
    const input = document.querySelector('.dash-search__input')
    if (!input) throw new Error('search input not found')
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(input, ${q(text)})
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return input.value
  })()`)
}

/** Click the dashboard button with the given accessible name. */
async function clickByAria(cdp, ariaLabel) {
  const clicked = await cdp.evaluate(`(() => {
    const btn = [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === ${q(ariaLabel)})
    if (!btn) return null
    btn.click()
    return btn.textContent
  })()`)
  if (clicked === null) throw new Error(`no button with aria-label=${q(ariaLabel)}`)
  return clicked
}

/** Wait for the dashboard's toolbar (its busy flag) to settle. */
async function waitUntilNotBusy(cdp, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const busy = await cdp.evaluate(
      `document.querySelector('.dashboard__toolbar .dash-button--primary')?.disabled ?? false`
    )
    if (!busy) return true
    await sleep(150)
  }
  return false
}

/**
 * Wait until the rendered cards converge on `expectedTitles`.
 *
 * The dashboard re-reads the library on a short debounce, so right after a search or an
 * external change the DOM is briefly the *previous* result. Polling for the expected cards
 * (rather than sleeping a fixed time) means a slow render can never be mistaken for a wrong
 * result. When nothing is expected, the no-results message must also have appeared.
 */
async function waitForLibrary(cdp, expectedTitles, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs
  let dom = await readDashboard(cdp)
  while (Date.now() < deadline) {
    const titles = dom.cards.map((c) => c.title)
    const matches =
      titles.length === expectedTitles.length && titles.every((t, i) => t === expectedTitles[i])
    if (matches && (expectedTitles.length > 0 || dom.noResults !== null)) return dom
    await sleep(150)
    dom = await readDashboard(cdp)
  }
  return dom
}

/** Type a query and wait until the dashboard renders exactly the notes the library returns. */
async function searchAndSettle(cdp, query) {
  await typeSearch(cdp, query)
  const expected = await cdp.evaluate(`window.libraryApi.list(${q(query)})`)
  return waitForLibrary(
    cdp,
    expected.map((n) => n.meta.title)
  )
}

/** Wait until a card with `title` appears (used for the notes:changed refresh). */
async function waitForTitle(cdp, title, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs
  let dom = await readDashboard(cdp)
  while (Date.now() < deadline && !dom.cards.some((c) => c.title === title)) {
    await sleep(150)
    dom = await readDashboard(cdp)
  }
  return dom
}

/** Wait until the card named `title` reports the given state (used for close/open). */
async function waitForCardState(cdp, title, state, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs
  let dom = await readDashboard(cdp)
  while (Date.now() < deadline) {
    if (dom.cards.some((c) => c.title === title && c.state === state)) return dom
    await sleep(150)
    dom = await readDashboard(cdp)
  }
  return dom
}

/** Whether the library is ordered newest first (ties broken by id). */
function isSortedNewestFirst(notes) {
  for (let i = 1; i < notes.length; i++) {
    const prev = notes[i - 1].meta
    const cur = notes[i].meta
    if (prev.updatedAt < cur.updatedAt) return false
    if (prev.updatedAt === cur.updatedAt && prev.id > cur.id) return false
  }
  return true
}

/** Rename a note through its own window, then let the change settle. */
async function renameNote(app, id, title) {
  const win = await app.openNoteWindow(id)
  await win.cdp.evaluate(`window.noteApi.rename(${q(title)})`)
  await sleep(250)
  await app.settle()
}

/** A long document whose only unique word sits far past the 160-character excerpt. */
function longDoc(phrase) {
  return {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [{ type: 'text', text: `${'filler words '.repeat(30)}a hidden ${phrase} in the margin` }]
      }
    ]
  }
}

/* --------------------------------------------- Windows login-item helpers (Section 8) */

/** Raw `reg query` output for the per-user `Run` key (empty when it cannot be read). */
function readRunKey() {
  try {
    return execFileSync('reg', ['query', RUN_KEY], { encoding: 'utf8' })
  } catch {
    return ''
  }
}

/**
 * This application's own `Run` entry, or null.
 *
 * A bare `--startup` substring is not enough: unrelated entries contain it (for example
 * `GoogleDriveFS.exe" --startup_mode`). An entry counts only when its value points at the project
 * root and carries `--startup` as a distinct, whitespace-delimited token.
 */
function findLoginEntry(text) {
  for (const line of text.split(/\r?\n/)) {
    const marker = line.indexOf('REG_SZ')
    if (marker === -1) continue
    const name = line.slice(0, marker).trim()
    const data = line.slice(marker + 'REG_SZ'.length).trim()
    const lower = data.toLowerCase()
    if (lower.includes(ROOT.toLowerCase()) && /(^|\s)--startup(\s|$)/.test(lower)) {
      return { name, data }
    }
  }
  return null
}

/** Create (or overwrite) a `Run` entry with the given name and command line. */
function addLoginEntry(entry) {
  execFileSync('reg', ['add', RUN_KEY, '/v', entry.name, '/t', 'REG_SZ', '/d', entry.data, '/f'])
}

/** Remove a `Run` entry by name; a missing entry is not an error. */
function deleteLoginEntry(name) {
  try {
    execFileSync('reg', ['delete', RUN_KEY, '/v', name, '/f'])
  } catch {
    /* the entry was already absent */
  }
}

/** The startup switch and its explanatory text, as the dashboard is currently drawing them. */
function readStartupSwitch(cdp) {
  return cdp.evaluate(`(() => {
    const sw = document.querySelector('.dash-switch')
    return {
      rendered: !!sw,
      checked: sw?.getAttribute('aria-checked') ?? null,
      hint: document.querySelector('.dash-setting__hint')?.textContent ?? null
    }
  })()`)
}

/** Wait until the login item reports `enabled` - the state Windows actually reports. */
async function waitForLoginItem(cdp, enabled, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const state = await cdp.evaluate('window.startupApi.getState()')
    if (state?.enabled === enabled) return state
    await sleep(150)
  }
  return cdp.evaluate('window.startupApi.getState()')
}

/** Wait until the drawn switch reports `checked` (the state the dashboard is showing). */
async function waitForSwitch(cdp, checked, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs
  let dom = await readStartupSwitch(cdp)
  while (Date.now() < deadline) {
    if (dom.checked === checked) return dom
    await sleep(150)
    dom = await readStartupSwitch(cdp)
  }
  return dom
}

/** Whether the hint describes the application starting when the user signs in. */
function hintDescribesSignIn(hint) {
  return typeof hint === 'string' && hint.toLowerCase().includes('starts when you sign in')
}

/** What Section 8 changed outside the application, so it can be put back exactly. */
let loginItemBefore = null
let preferencesSnapshot = null

/**
 * Restore the Windows login item and `Settings/preferences.json` to how they were before
 * Section 8. Pure registry/file work, so it runs even when the dashboard is already gone.
 */
async function restoreStartupEnvironment(log) {
  if (preferencesSnapshot) {
    try {
      if (preferencesSnapshot.bytes === null) {
        await rm(preferencesSnapshot.path, { force: true })
      } else {
        await writeFile(preferencesSnapshot.path, preferencesSnapshot.bytes)
      }
    } catch (err) {
      log(`WARNING: could not restore ${preferencesSnapshot.path}: ${err}`)
    }
    preferencesSnapshot = null
  }
  try {
    const now = findLoginEntry(readRunKey())
    if (loginItemBefore && !now) addLoginEntry(loginItemBefore)
    else if (!loginItemBefore && now) deleteLoginEntry(now.name)
  } catch (err) {
    log(`WARNING: could not restore the Windows login item: ${err}`)
  }
  loginItemBefore = null
}

/* ------------------------------------------------------------------- the run */

async function main() {
  const report = createReport()
  const { log, check, error, summary } = report
  log('Medieval Sticky Notes - dashboard / note-library integration harness')
  log(`date:        ${new Date().toISOString()}`)
  log(`platform:    ${os.type()} ${os.release()}`)
  log(`node:        ${process.version}`)
  log(`electron:    ${electronPath}`)
  log('')

  const created = []
  let app = null
  let dash = null
  let notesDir = null

  try {
    app = await App.launch({ label: 'dashboard', port: PORT, userDataDir: USER_DATA_DIR })
    const paths = await app.evalPanel('window.devApi.getPaths()')
    if (!paths?.notes) throw new Error('no storage paths: the storage layer failed to initialise')
    notesDir = paths.notes
    log(`  notes folder: ${notesDir}`)

    dash = await connectDashboard(app)
    /** Absolute path of a note's file on disk. */
    const noteFile = (id) => join(notesDir, `${id}${NOTE_SUFFIX}`)
    await sleep(600) // let the dashboard's first listing debounce settle

    /* ------------------------------------------------------------------ Section 1 */
    log('=== Section 1: the dashboard window opens and lists the library ===')
    const initialDom = await readDashboard(dash)
    check(
      'the dashboard window is open and draws the library',
      initialDom.mounted === true && initialDom.title === 'Medieval Sticky Notes',
      `mounted=${initialDom.mounted} title=${q(initialDom.title)}`
    )
    const apiKeys = await dash.evaluate('Object.keys(window.libraryApi).sort().join(",")')
    check(
      'the dashboard exposes only the read-only library surface',
      apiKeys === 'close,create,list,listDeleted,onChanged,open,purgeDeleted,remove,restoreDeleted',
      apiKeys
    )
    const initialList = await dash.evaluate('window.libraryApi.list("")')
    const domAfterList = await readDashboard(dash)
    check(
      'the library lists every note and the dashboard draws exactly those cards, newest first',
      Array.isArray(initialList) &&
        domAfterList.cards.length === initialList.length &&
        initialList.every((n, i) => domAfterList.cards[i]?.title === n.meta.title) &&
        isSortedNewestFirst(initialList),
      `listed=${initialList.length} rendered=${domAfterList.cards.length}`
    )

    /* ------------------------------------------------------------------ Section 2 */
    log('')
    log('=== Section 2: creating a note from the dashboard opens it ===')
    const idsBeforeCreate = new Set(
      (await dash.evaluate('window.libraryApi.list("")')).map((n) => n.meta.id)
    )
    await clickByAria(dash, 'Create a new note')
    await waitUntilNotBusy(dash)
    await sleep(900)
    await app.settle()
    const listAfterCreate = await dash.evaluate('window.libraryApi.list("")')
    const freshlyCreated = listAfterCreate.filter((n) => !idsBeforeCreate.has(n.meta.id))
    const note1 = freshlyCreated[0]?.meta ?? null
    if (note1) created.push(note1.id)
    const windowsAfterCreate = await app.noteWindows()
    check(
      'creating a note from the dashboard creates exactly one note and opens its window',
      freshlyCreated.length === 1 &&
        !!note1 &&
        windowsAfterCreate.some((w) => w.id === note1.id) &&
        (await exists(noteFile(note1.id))),
      note1 ? `id=${note1.id} title=${q(note1.title)}` : 'no note created'
    )
    const domAfterCreate = await readDashboard(dash)
    const createdCard = domAfterCreate.cards.find((c) => c.title === note1?.title)
    check(
      'the new note is listed as open on the desktop',
      !!createdCard && createdCard.state === 'Open on the desktop',
      JSON.stringify({ title: createdCard?.title, state: createdCard?.state })
    )

    /* ------------------------------------------------------------------ Section 3 */
    log('')
    log('=== Section 3: the dashboard only ever receives note summaries ===')
    const summaryShape = await dash.evaluate(`(async () => {
      const list = await window.libraryApi.list("")
      const opened = ${note1 ? `await window.libraryApi.open(${q(note1.id)})` : 'null'}
      return {
        entryKeys: list.length ? Object.keys(list[0]).sort() : null,
        metaKeys: list.length ? Object.keys(list[0].meta).sort() : null,
        openedKeys: opened ? Object.keys(opened).sort() : null,
        serialized: JSON.stringify(list)
      }
    })()`)
    check(
      'each library entry is a { meta, excerpt } summary and nothing more',
      JSON.stringify(summaryShape.entryKeys) === JSON.stringify(['excerpt', 'meta']),
      JSON.stringify(summaryShape.entryKeys)
    )
    check(
      'the note summary carries only the lightweight NoteMeta fields',
      JSON.stringify(summaryShape.metaKeys) ===
        JSON.stringify([
          'createdAt',
          'displayOnStartup',
          'height',
          'id',
          'open',
          'title',
          'updatedAt',
          'width',
          'x',
          'y'
        ]),
      JSON.stringify(summaryShape.metaKeys)
    )
    check(
      'opening a note returns its summary, never the note document',
      summaryShape.openedKeys !== null &&
        !summaryShape.openedKeys.includes('content') &&
        !summaryShape.openedKeys.includes('schemaVersion'),
      JSON.stringify(summaryShape.openedKeys)
    )
    // A Windows path serialises with doubled backslashes, so compare both sides with a single
    // separator rather than checking a raw backslash substring.
    const flatSummary = summaryShape.serialized.replace(/\\\\/g, '/')
    check(
      'no note document and no file path cross to the dashboard',
      !summaryShape.serialized.includes('"content"') &&
        !summaryShape.serialized.includes(NOTE_SUFFIX) &&
        !flatSummary.includes(notesDir.replace(/\\/g, '/')),
      `serialized characters=${summaryShape.serialized.length}`
    )

    /* ------------------------------------------------------------------ Section 4 */
    log('')
    log('=== Section 4: searching filters the list by title and by note text ===')
    const note2 = (await app.createNote()).id
    created.push(note2)
    await sleep(700)
    const note3 = (await app.createNote()).id
    created.push(note3)
    await sleep(700)

    const stamp = Date.now()
    const titleToken = `Grimoire${stamp}`
    const contentTitle = `Scroll${stamp}`
    const deleteTitle = `Ephemera${stamp}`
    const hiddenPhrase = `zephyr${stamp}`

    // Give each harness note a unique, searchable title so no assertion can be confused by
    // the user's real notes (or another harness running at the same time).
    await renameNote(app, note1.id, titleToken)
    await renameNote(app, note2, contentTitle)
    await renameNote(app, note3, deleteTitle)

    // Write content whose matching word lies far past the excerpt the card can show.
    const contentWindow = await app.openNoteWindow(note2)
    await contentWindow.cdp.evaluate(`window.noteApi.setContent(${q(longDoc(hiddenPhrase))})`)
    await app.settle()

    const domByTitle = await searchAndSettle(dash, titleToken)
    const listByTitle = await dash.evaluate(`window.libraryApi.list(${q(titleToken)})`)
    check(
      'searching by title narrows the library to the matching note',
      domByTitle.cards.length === 1 &&
        domByTitle.cards[0].title === titleToken &&
        listByTitle.length === 1,
      `cards=${domByTitle.cards.map((c) => c.title).join(', ')}`
    )

    const domByText = await searchAndSettle(dash, hiddenPhrase)
    check(
      'searching by note text finds a phrase beyond the visible excerpt',
      domByText.cards.length === 1 &&
        domByText.cards[0].title === contentTitle &&
        !domByText.cards[0].excerpt.includes(hiddenPhrase) &&
        domByText.cards[0].excerpt.endsWith('\u2026'),
      `title=${q(domByText.cards[0]?.title)} excerpt=${q(domByText.cards[0]?.excerpt)}`
    )

    // An upper-case title must still match - and must narrow a *different* result set than the
    // previous query, so the refresh really has to happen rather than reusing a stale card.
    const domUpper = await searchAndSettle(dash, titleToken.toUpperCase())
    check(
      'the search is case-insensitive',
      domUpper.cards.length === 1 && domUpper.cards[0].title === titleToken,
      `cards=${domUpper.cards.map((c) => c.title).join(', ')}`
    )

    const domNone = await searchAndSettle(dash, `NoSuchManuscript${stamp}`)
    check(
      'a query that matches nothing shows the no-results message and no cards',
      domNone.cards.length === 0 &&
        typeof domNone.noResults === 'string' &&
        domNone.noResults.includes(`NoSuchManuscript${stamp}`),
      q(domNone.noResults)
    )

    const domCleared = await searchAndSettle(dash, '')
    const listCleared = await dash.evaluate('window.libraryApi.list("")')
    check(
      'clearing the search restores the whole library',
      domCleared.cards.length === listCleared.length && domCleared.noResults === null,
      `cards=${domCleared.cards.length} full=${listCleared.length}`
    )

    /* ------------------------------------------------------------------ Section 5 */
    log('')
    log('=== Section 5: the notes:changed subscription refreshes the list ===')
    const onChangedType = await dash.evaluate('typeof window.libraryApi.onChanged')
    const unsubscribeType = await dash.evaluate(
      `(() => { const off = window.libraryApi.onChanged(() => {}); const t = typeof off; if (t === 'function') off(); return t })()`
    )
    check(
      'the dashboard can subscribe to library changes and unsubscribe',
      onChangedType === 'function' && unsubscribeType === 'function',
      `onChanged=${onChangedType} unsubscribe=${unsubscribeType}`
    )

    const changeToken = `Chronicle${stamp}`
    const external = await app.createNote() // a change from the application, not the dashboard
    created.push(external.id)
    await sleep(300)
    await renameNote(app, external.id, changeToken)
    await sleep(1000)
    const domAfterExternal = await readDashboard(dash)
    check(
      'a note changed outside the dashboard appears in it with no dashboard action',
      domAfterExternal.cards.some((c) => c.title === changeToken),
      `top=${domAfterExternal.cards.slice(0, 3).map((c) => c.title).join(', ')}`
    )

    /* ------------------------------------------------------------------ Section 6 */
    log('')
    log('=== Section 6: opening and closing a note from the dashboard works ===')
    const fileBeforeClose = await readNoteFile(notesDir, note2)
    await clickByAria(dash, `Close "${contentTitle}"`)
    await waitUntilNotBusy(dash)
    await sleep(700)
    const windowsAfterClose = await app.noteWindows()
    const domAfterClose = await readDashboard(dash)
    const fileAfterClose = await readNoteFile(notesDir, note2)
    const closedCard = domAfterClose.cards.find((c) => c.title === contentTitle)
    check(
      'closing a note closes only its window and keeps its file and entry',
      !windowsAfterClose.some((w) => w.id === note2) &&
        (await exists(noteFile(note2))) &&
        JSON.stringify(fileAfterClose.content) === JSON.stringify(fileBeforeClose.content) &&
        closedCard?.state === 'Closed' &&
        closedCard.actions.includes(`Open "${contentTitle}"`),
      JSON.stringify({ state: closedCard?.state, actions: closedCard?.actions })
    )

    await clickByAria(dash, `Open "${contentTitle}"`)
    await waitUntilNotBusy(dash)
    await sleep(900)
    const windowsAfterOpen = await app.noteWindows()
    const domAfterOpen = await readDashboard(dash)
    const openCard = domAfterOpen.cards.find((c) => c.title === contentTitle)
    check(
      'opening a note from the dashboard shows its window again and reports it open',
      windowsAfterOpen.some((w) => w.id === note2) &&
        openCard?.state === 'Open on the desktop' &&
        openCard.actions.includes(`Close "${contentTitle}"`),
      JSON.stringify({ state: openCard?.state, actions: openCard?.actions })
    )

    /* ------------------------------------------------------------------ Section 7 */
    log('')
    log('=== Section 7: deleting a note asks for native confirmation and removes it when confirmed ===')
    // The dashboard's only delete path is `libraryApi.remove`, which the main process always
    // confirms with a native Windows modal. That modal cannot be dismissed from CDP without
    // leaving a blocking dialog behind, so - exactly as phase 6B3 did - we (a) assert the
    // dashboard's delete wiring is present for this note, and (b) verify the confirmation path
    // through the trusted `devApi.deleteNote` surface: an unconfirmed delete is refused, and a
    // confirmed one removes the note and its file.
    const domForDelete = await readDashboard(dash)
    const deleteCard = domForDelete.cards.find((c) => c.title === deleteTitle)
    check(
      'the dashboard exposes a Delete action wired to this note',
      !!deleteCard && deleteCard.actions.includes(`Delete "${deleteTitle}"`),
      JSON.stringify(deleteCard?.actions)
    )

    const refused = await app.evalPanel(`window.devApi.deleteNote(${q(note3)}, false)`)
    check(
      'an unconfirmed deletion is refused and the note is kept',
      refused?.deleted === false &&
        typeof refused?.error === 'string' &&
        (await exists(noteFile(note3))) &&
        (await dash.evaluate(`window.libraryApi.list(${q(deleteTitle)})`)).length === 1,
      JSON.stringify(refused)
    )

    const confirmed = await app.evalPanel(`window.devApi.deleteNote(${q(note3)}, true)`)
    await sleep(700)
    const domAfterDelete = await readDashboard(dash)
    const listedAfterDelete = await dash.evaluate('window.libraryApi.listDeleted()')
    const deletedFile = join(paths.deleted, `${note3}${NOTE_SUFFIX}`)
    const detail = {
      confirmed: confirmed?.deleted === true,
      goneFromNotes: !(await exists(noteFile(note3))),
      presentInDeleted: await exists(deletedFile),
      absentFromLibraryList: (await dash.evaluate(`window.libraryApi.list(${q(deleteTitle)})`)).length === 0,
      absentFromDashboard: !domAfterDelete.cards.some((c) => c.title === deleteTitle),
      shownInDeletedList: listedAfterDelete.some((item) => item.id === note3)
    }
    check(
      'a confirmed deletion moves the note out of the library and into Deleted Notes',
      Object.values(detail).every(Boolean),
      JSON.stringify(detail)
    )

    // Restoring needs no native dialog, so the real dashboard bridge can drive it directly.
    // The moved file must come back to the notes folder and leave Deleted Notes behind.
    const restored = await dash.evaluate(`window.libraryApi.restoreDeleted(${q(note3)})`)
    await sleep(700)
    const domAfterRestore = await readDashboard(dash)
    const listedAfterRestore = await dash.evaluate('window.libraryApi.listDeleted()')
    check(
      'a restored note returns to the library and leaves Deleted Notes',
      restored?.restored === true &&
        (await exists(noteFile(note3))) &&
        !(await exists(deletedFile)) &&
        (await dash.evaluate(`window.libraryApi.list(${q(deleteTitle)})`)).length === 1 &&
        domAfterRestore.cards.some((c) => c.title === deleteTitle) &&
        !listedAfterRestore.some((item) => item.id === note3),
      JSON.stringify(restored)
    )

    /* ------------------------------------------------------------------ Section 8 */
    log('')
    log('=== Section 8: the startup setting refreshes when the window regains focus ===')
    // Snapshot everything this section touches outside the application - the real `Run` entry
    // and `Settings/preferences.json` - so the `finally` can put both back exactly.
    loginItemBefore = findLoginEntry(readRunKey())
    preferencesSnapshot = {
      path: paths.preferences,
      bytes: await readFile(paths.preferences).catch(() => null)
    }

    const startupState = await dash.evaluate('window.startupApi.getState()')
    check(
      'the dashboard reads the effective Windows startup state',
      startupState !== null &&
        startupState.supported === true &&
        typeof startupState.enabled === 'boolean',
      JSON.stringify(startupState)
    )

    // Give the switch a defined starting point - Windows starting the app at sign-in - reached
    // through the UI, so the switch is drawn from a real read rather than from our belief.
    const beforeSwitch = await readStartupSwitch(dash)
    if (beforeSwitch.checked !== 'true') {
      await dash.evaluate(`document.querySelector('.dash-switch').click()`)
    }
    const enabledSwitch = await waitForSwitch(dash, 'true')
    await waitForLoginItem(dash, true)
    check(
      'the switch shows the login item enabled and says it starts when you sign in',
      enabledSwitch.checked === 'true' && hintDescribesSignIn(enabledSwitch.hint),
      JSON.stringify(enabledSwitch)
    )

    // Flip the login item *outside* the dashboard, exactly as Task Manager would: remove the
    // `Run` entry the application registered.
    const registered = findLoginEntry(readRunKey())
    if (!registered) throw new Error('the dashboard never registered a login item to remove')
    deleteLoginEntry(registered.name)
    const effectiveAfterExternal = await waitForLoginItem(dash, false)
    check(
      'removing the login item outside the app makes Windows report it off',
      effectiveAfterExternal !== null && effectiveAfterExternal.enabled === false,
      JSON.stringify(effectiveAfterExternal)
    )

    // The reason the fix exists: until the window regains focus the switch is stale, because the
    // dashboard read the state once, at mount, and - being a singleton - never remounts.
    const staleSwitch = await readStartupSwitch(dash)
    check(
      'the switch stays stale until the window regains focus',
      staleSwitch.checked === 'true',
      JSON.stringify(staleSwitch)
    )

    // Regaining focus is exactly what reopening the minimised dashboard delivers.
    await dash.evaluate(`window.dispatchEvent(new Event('focus'))`)
    const refreshedSwitch = await waitForSwitch(dash, 'false')
    check(
      'a focus event reloads the startup state and turns the switch off',
      refreshedSwitch.checked === 'false',
      JSON.stringify(refreshedSwitch)
    )
    check(
      'the explanatory text follows the newly returned effective state',
      typeof refreshedSwitch.hint === 'string' && !hintDescribesSignIn(refreshedSwitch.hint),
      q(refreshedSwitch.hint)
    )
  } catch (err) {
    error(err)
  } finally {
    dash?.close()
    // Put the outside world back - this application's Windows `Run` entry and
    // `Settings/preferences.json` - before the app is disposed. Disposal deletes the throwaway
    // profile the storage folder lives in, and the app writes no preferences of its own while
    // quitting (the mirror is only written on launch and when the switch is changed).
    await restoreStartupEnvironment(log)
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
  await mkdir(dirname(TRANSCRIPT), { recursive: true })
  process.exit(await writeTranscript(TRANSCRIPT, lines, fail))
}

main()
