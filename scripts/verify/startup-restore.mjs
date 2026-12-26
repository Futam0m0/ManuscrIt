#!/usr/bin/env node
/**
 * Automatic note restoration integration harness for Medieval Sticky Notes (Phase 9B2).
 *
 * Phase 9B1 taught the application to launch itself at Windows sign-in. Phase 9B2 makes that
 * launch actually bring the user's notes back. This harness proves the restoration end to end
 * against the *real built application* (`npx electron .`): notes are written straight into the
 * notes folder **before** the app is launched, so the app reads them once, at startup, exactly
 * as it does on a real sign-in - and then the harness checks that the application itself put
 * the eligible notes on the desktop, without being asked to.
 *
 * The two things this harness must not do, because the phase brief forbids them:
 *
 *  - It must not touch the developer's real note files. The whole storage layer is pointed at
 *    a throwaway folder through `MSN_STORAGE_DIR`, so the app reads and writes a private
 *    library the harness seeds from scratch and deletes afterwards. The real
 *    `Documents/Medieval Sticky Notes` library is never opened, seeded, rewritten or removed.
 *  - It must not claim real keyboard input it did not perform. The click and the typing below
 *    are injected into the Windows input queue with `user32!SetCursorPos`, `mouse_event` and
 *    `keybd_event` - the same OS-level path a physical mouse and keyboard use - never the
 *    Chrome DevTools Protocol. CDP is used only to *read back* what the app did. (The harness
 *    declares itself per-monitor-DPI-aware so its screen coordinates are physical pixels,
 *    matching the coordinates the application itself uses for the note windows.)
 *
 *  Section 1 - restoration at startup.
 *    Two notes with `displayOnStartup: true` and one with `false` are seeded before launch.
 *    After a normal (manual) launch, the two eligible notes each have exactly one window on
 *    the desktop, the ineligible note has none, the dashboard is present, and each restored
 *    note keeps the position and size it was saved with.
 *
 *  Section 2 - focus, z-order and the desktop attachment.
 *    Every restored note window is a real `WS_CHILD` of `Progman`, is not `WS_EX_TOPMOST`, and
 *    is kept out of the taskbar - and the ordinary dashboard window sits above `Progman`, so a
 *    normal window necessarily covers the notes.
 *
 *  Section 3 - the restored notes are genuinely interactive (real Windows input).
 *    The dashboard is minimised so a restored note is exposed; the harness clicks the exposed
 *    note with real mouse input and types with real keyboard input, then reads the text back
 *    from the note's editor and from its file on disk.
 *
 *  Section 4 - a Windows sign-in launch restores the notes too.
 *    The application is launched again with the `--startup` argument (how Windows starts it at
 *    sign-in) and the eligible notes are restored exactly as on the manual launch.
 *
 * Usage:
 *   npm run build
 *   node scripts/verify/startup-restore.mjs
 *
 * Notes:
 *  - Windows-only; it throws early on any other platform.
 *  - The harness seeds a private storage folder (via `MSN_STORAGE_DIR`), removes it entirely
 *    once the app has stopped in a `finally` block, and restores any window it minimised; the
 *    user's real note library is never used.
 *  - A full transcript is written to scripts/verify/results/startup-restore.txt.
 */
import os from 'node:os'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { mkdir, rm, stat } from 'node:fs/promises'
import {
  App,
  NOTE_SUFFIX,
  ROOT,
  createReport,
  electronPath,
  readNoteFile,
  seedNoteFile,
  sleep,
  writeTranscript
} from './harness.mjs'

const require = createRequire(import.meta.url)

const PORT = 9342
const USER_DATA_DIR = join(ROOT, '.electron-userdata-startup-restore')
/**
 * The throwaway base directory the app's storage layer is pointed at, so nothing in this run
 * can reach the developer's real `Documents/Medieval Sticky Notes` library.
 */
const STORAGE_DIR = join(ROOT, '.verify-storage-startup-restore')
const TRANSCRIPT = join(ROOT, 'scripts', 'verify', 'results', 'startup-restore.txt')

/* ------------------------------------------------------------ Win32 constants */

const GWL_STYLE = -16
const GWL_EXSTYLE = -20
const GW_CHILD = 5
const GW_HWNDNEXT = 2
const GA_ROOT = 2

const WS_POPUP = 0x80000000n
const WS_CHILD = 0x40000000n
const WS_EX_TOPMOST = 0x00000008n
const WS_EX_TOOLWINDOW = 0x00000080n

const SW_MINIMIZE = 6
const SW_RESTORE = 9
const MOUSEEVENTF_LEFTDOWN = 2
const MOUSEEVENTF_LEFTUP = 4
const KEYEVENTF_KEYUP = 2

/** The Chromium window class every Electron window uses. */
const ELECTRON_CLASS = 'Chrome_WidgetWin_1'
/** The dashboard's window title; `page-title-updated` is prevented, so it never changes. */
const DASHBOARD_TITLE = 'Medieval Sticky Notes'

/* ------------------------------------------------------------ koffi bindings */

let win32 = null

/** Load the user32 entry points this harness needs - including real input injection. */
function loadWin32() {
  if (win32) return win32
  const koffi = require('koffi')
  const user32 = koffi.load('user32.dll')

  // Named uniquely so the process-level koffi registry never clashes with another harness.
  koffi.struct('SR_RECT', { left: 'long', top: 'long', right: 'long', bottom: 'long' })
  koffi.struct('SR_POINT', { x: 'long', y: 'long' })

  win32 = {
    FindWindowW: user32.func('void *__stdcall FindWindowW(str16 lpClassName, str16 lpWindowName)'),
    FindWindowExW: user32.func(
      'void *__stdcall FindWindowExW(void *hWndParent, void *hWndChildAfter, str16 lpszClass, str16 lpszWindow)'
    ),
    GetParent: user32.func('void *__stdcall GetParent(void *hWnd)'),
    GetWindow: user32.func('void *__stdcall GetWindow(void *hWnd, uint32_t uCmd)'),
    GetTopWindow: user32.func('void *__stdcall GetTopWindow(void *hWnd)'),
    GetWindowLongPtrW: user32.func('intptr_t __stdcall GetWindowLongPtrW(void *hWnd, int nIndex)'),
    GetWindowRect: user32.func('bool __stdcall GetWindowRect(void *hWnd, _Out_ SR_RECT *lpRect)'),
    GetClassNameW: user32.func('int __stdcall GetClassNameW(void *hWnd, char16_t *lpClassName, int nMaxCount)'),
    IsWindow: user32.func('bool __stdcall IsWindow(void *hWnd)'),
    IsIconic: user32.func('bool __stdcall IsIconic(void *hWnd)'),
    ShowWindow: user32.func('bool __stdcall ShowWindow(void *hWnd, int nCmdShow)'),
    GetAncestor: user32.func('void *__stdcall GetAncestor(void *hWnd, uint32_t gaFlags)'),
    WindowFromPoint: user32.func('void *__stdcall WindowFromPoint(SR_POINT pt)'),
    GetForegroundWindow: user32.func('void *__stdcall GetForegroundWindow()'),
    // Real input injection: the cursor and the input queue, exactly as hardware delivers them.
    SetCursorPos: user32.func('bool __stdcall SetCursorPos(int X, int Y)'),
    mouse_event: user32.func(
      'void __stdcall mouse_event(uint32_t dwFlags, int32_t dx, int32_t dy, uint32_t dwData, uintptr_t dwExtraInfo)'
    ),
    keybd_event: user32.func(
      'void __stdcall keybd_event(uint8_t bVk, uint8_t bScan, uint32_t dwFlags, uintptr_t dwExtraInfo)'
    ),
    // Making the *harness* process DPI-aware is what keeps its screen coordinates in physical
    // pixels. Without it an unaware process has every coordinate it passes scaled a second
    // time, and a click aimed at the note's editing area lands near the note's bottom edge.
    SetProcessDpiAwarenessContext: user32.func(
      'bool __stdcall SetProcessDpiAwarenessContext(void *value)'
    ),
    SetProcessDPIAware: user32.func('bool __stdcall SetProcessDPIAware()')
  }
  return win32
}

/**
 * Declare this harness per-monitor-DPI-aware, so `SetCursorPos`, `WindowFromPoint` and
 * `GetWindowRect` all speak the same physical-pixel coordinate space the note windows use.
 * Falls back to the Vista-era API on a system without the newer entry point.
 */
function declareDpiAware() {
  const api = loadWin32()
  // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 is the pseudo-handle (-4).
  try {
    if (api.SetProcessDpiAwarenessContext(-4n)) return 'per-monitor-v2'
  } catch {
    /* the newer context may be unsupported on this build */
  }
  try {
    if (api.SetProcessDPIAware()) return 'system'
  } catch {
    /* nothing more to try */
  }
  return 'none'
}

/* ------------------------------------------------------------ native helpers */

const big = (h) => (h === null ? 0n : typeof h === 'bigint' ? h : BigInt(h))
const isNull = (h) => big(h) === 0n
const sameHandle = (a, b) => big(a) === big(b)
const hex = (h) => `0x${big(h).toString(16)}`

/** The window class name of a handle, via GetClassNameW. */
function className(hwnd) {
  const buffer = new Uint16Array(256)
  const length = loadWin32().GetClassNameW(hwnd, buffer, buffer.length)
  return length > 0 ? String.fromCharCode(...buffer.subarray(0, length)) : ''
}

/** The screen-space rectangle of a window, or null if Win32 refuses. */
function rectOf(hwnd) {
  const rect = { left: 0, top: 0, right: 0, bottom: 0 }
  return loadWin32().GetWindowRect(hwnd, rect) ? rect : null
}

const styleOf = (hwnd) => big(loadWin32().GetWindowLongPtrW(hwnd, GWL_STYLE))
const exStyleOf = (hwnd) => big(loadWin32().GetWindowLongPtrW(hwnd, GWL_EXSTYLE))

/** Direct child windows of a window, in z-order. */
function childWindows(hwnd) {
  const api = loadWin32()
  const found = []
  let child = api.GetWindow(hwnd, GW_CHILD)
  while (!isNull(child)) {
    found.push(child)
    child = api.GetWindow(child, GW_HWNDNEXT)
  }
  return found
}

/** Every top-level window, top of the z-order first. */
function topLevelWindows() {
  const api = loadWin32()
  const found = []
  let window = api.GetTopWindow(null)
  while (!isNull(window)) {
    found.push(window)
    window = api.GetWindow(window, GW_HWNDNEXT)
  }
  return found
}

/** The Electron note windows parented straight into the Progman desktop layer. */
function progmanNoteWindows(progman) {
  return isNull(progman) ? [] : childWindows(progman).filter((h) => className(h) === ELECTRON_CLASS)
}

/**
 * Whether a window belongs to an Electron window, i.e. `hwnd` is a `Chrome_WidgetWin_1` or a
 * descendant of one. `WindowFromPoint` returns the *deepest* window under the cursor - for a
 * BrowserWindow that is its `Chrome_RenderWidgetHostHWND` child - so ownership is decided by
 * walking up the parent chain rather than by the class of the leaf alone.
 */
function belongsToElectronWindow(hwnd) {
  const api = loadWin32()
  let current = hwnd
  for (let depth = 0; depth < 10 && !isNull(current); depth++) {
    if (className(current) === ELECTRON_CLASS) return true
    current = api.GetParent(current)
  }
  return false
}

/**
 * Minimise every ordinary window that covers a screen point, until the point belongs to the
 * desktop layer, and record the handles so they can be put back.
 *
 * A restored note lives inside `Progman` - the bottom of the stack - so any ordinary window
 * over that point would swallow a real click. This "exposes" the note the way a user would,
 * by minimising what is in the way; nothing is closed, and every window is restored afterwards.
 */
async function exposePoint(x, y, record) {
  const api = loadWin32()
  const progman = api.FindWindowW('Progman', null)
  for (let attempt = 0; attempt < 10; attempt++) {
    const at = api.WindowFromPoint({ x, y })
    if (isNull(at)) return null
    const root = api.GetAncestor(at, GA_ROOT)
    // A window whose top-level ancestor is Progman is the desktop layer - the note is exposed.
    if (isNull(root) || sameHandle(root, progman)) return at
    api.ShowWindow(root, SW_MINIMIZE)
    record.push(root)
    await sleep(300)
  }
  return loadWin32().WindowFromPoint({ x, y })
}

/* ------------------------------------------------------------ seeded notes */

/** A unique suffix so this run's notes can never collide with a real note. */
const RUN = Date.now().toString(36)
const ID_A = `phase9b2-${RUN}-a`
const ID_B = `phase9b2-${RUN}-b`
const ID_HIDDEN = `phase9b2-${RUN}-hidden`

const GEOM_A = { x: 24, y: 24, width: 380, height: 320 }
const GEOM_B = { x: 440, y: 24, width: 320, height: 240 }
const GEOM_HIDDEN = { x: 800, y: 24, width: 240, height: 180 }

/** A complete, valid stored note, written exactly as the app writes one (mirrors `legacyNote`). */
function seededNote(id, displayOnStartup, geometry, text) {
  return {
    id,
    schemaVersion: 1,
    title: `Restore test ${id}`,
    content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] },
    x: geometry.x,
    y: geometry.y,
    width: geometry.width,
    height: geometry.height,
    displayOnStartup,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    style: { paperMaterial: 'aged-parchment' }
  }
}

/** The text each seeded note starts with, so an empty vs typed document is easy to tell apart. */
const TEXT_A = 'Restored note A prompt.'
const TEXT_B = 'Restored note B prompt.'
const TEXT_HIDDEN = 'Hidden note prompt.'

/* ------------------------------------------------------------ small helpers */

async function exists(path) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

/** Flatten a TipTap document back to text (the same reduction the other harnesses use). */
function docText(node) {
  if (!node || typeof node !== 'object') return ''
  if (typeof node.text === 'string') return node.text
  if (!Array.isArray(node.content)) return ''
  return node.content.map(docText).join('')
}

/** Count how many open windows each note id has, so duplicates are impossible to miss. */
function countById(windows) {
  const counts = new Map()
  for (const window of windows) counts.set(window.id, (counts.get(window.id) ?? 0) + 1)
  return counts
}

/** `noteWindows()`, but a window whose page is still loading is treated as "not there yet". */
async function safeNoteWindows(app) {
  try {
    return await app.noteWindows()
  } catch {
    return []
  }
}

/**
 * Wait until the application has opened a window for each of `ids`, then return the note
 * windows. Restoration happens during startup, so this simply waits for it to land.
 */
async function waitForRestored(app, ids, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs
  let windows = []
  while (Date.now() < deadline) {
    windows = await safeNoteWindows(app)
    const found = new Set(windows.map((w) => w.id))
    if (ids.every((id) => found.has(id))) return windows
    await sleep(400)
  }
  return windows
}

/** A note window's persisted geometry, as the application reports it. */
async function noteGeometry(window) {
  const state = await window.cdp.evaluate('window.noteApi.getState()')
  const note = state?.note ?? null
  return note ? { x: note.x, y: note.y, width: note.width, height: note.height } : null
}

const geometryEquals = (a, b, tolerance = 2) =>
  !!a &&
  !!b &&
  ['x', 'y', 'width', 'height'].every((k) => Math.abs(a[k] - b[k]) <= tolerance)

/** Type an ASCII identifier with real keyboard input: one `keybd_event` per key, down then up. */
async function typeWithRealKeyboard(text) {
  const api = loadWin32()
  const vkFor = (ch) => {
    const code = ch.charCodeAt(0)
    if (ch >= 'a' && ch <= 'z') return 0x41 + (code - 97)
    if (ch >= '0' && ch <= '9') return 0x30 + (code - 48)
    throw new Error(`typeWithRealKeyboard only types a-z and 0-9, not ${JSON.stringify(ch)}`)
  }
  for (const ch of text) {
    const vk = vkFor(ch)
    api.keybd_event(vk, 0, 0, 0n)
    await sleep(30)
    api.keybd_event(vk, 0, KEYEVENTF_KEYUP, 0n)
    await sleep(30)
  }
}

/* ---------------------------------------------------------------- section 1 */

/** Section 1 - the eligible notes are restored at startup, with their saved geometry. */
async function sectionRestoration(app, { log, check }, ctx, label) {
  log(`=== Section 1: restoration at ${label} startup ===`)

  const windows = await waitForRestored(app, [ID_A, ID_B])
  const counts = countById(windows)

  check(
    `the note marked Display on Startup (${ID_A}) was restored without being asked`,
    counts.get(ID_A) === 1,
    `windows for it: ${counts.get(ID_A) ?? 0}`
  )
  check(
    `the second eligible note (${ID_B}) was restored too`,
    counts.get(ID_B) === 1,
    `windows for it: ${counts.get(ID_B) ?? 0}`
  )
  check(
    `the note with displayOnStartup false (${ID_HIDDEN}) was not restored`,
    !counts.has(ID_HIDDEN),
    `windows for it: ${counts.get(ID_HIDDEN) ?? 0}`
  )
  check(
    'no note was restored twice (every id has at most one window)',
    [...counts.values()].every((n) => n === 1),
    [...counts.entries()].map(([id, n]) => `${id}:${n}`).join(', ')
  )

  // The dashboard must be present, and the app must have reconciled the registry correctly.
  const targets = await app.listTargets()
  check(
    'the dashboard appeared after startup',
    targets.some((t) => typeof t.url === 'string' && t.url.includes('dashboard=1'))
  )

  const metas = await app.evalPanel('window.devApi.listNotes()')
  const metaById = new Map((metas ?? []).map((m) => [m.id, m]))
  check(
    'the registry shows both eligible notes as open and the hidden note as closed',
    metaById.get(ID_A)?.open === true &&
      metaById.get(ID_B)?.open === true &&
      metaById.get(ID_HIDDEN)?.open === false,
    `A.open=${metaById.get(ID_A)?.open} B.open=${metaById.get(ID_B)?.open} hidden.open=${metaById.get(ID_HIDDEN)?.open}`
  )
  check(
    'the persisted displayOnStartup values were left exactly as saved',
    metaById.get(ID_A)?.displayOnStartup === true &&
      metaById.get(ID_B)?.displayOnStartup === true &&
      metaById.get(ID_HIDDEN)?.displayOnStartup === false,
    `A=${metaById.get(ID_A)?.displayOnStartup} B=${metaById.get(ID_B)?.displayOnStartup} hidden=${metaById.get(ID_HIDDEN)?.displayOnStartup}`
  )

  // Saved geometry: each restored window reports the position and size it was seeded with.
  const winA = windows.find((w) => w.id === ID_A)
  const winB = windows.find((w) => w.id === ID_B)
  const geomA = winA ? await noteGeometry(winA) : null
  const geomB = winB ? await noteGeometry(winB) : null
  check(
    'the first restored note kept its saved position and dimensions',
    geometryEquals(geomA, GEOM_A),
    `saved ${JSON.stringify(GEOM_A)} vs restored ${JSON.stringify(geomA)}`
  )
  check(
    'the second restored note kept its saved position and dimensions',
    geometryEquals(geomB, GEOM_B),
    `saved ${JSON.stringify(GEOM_B)} vs restored ${JSON.stringify(geomB)}`
  )

  // And the file on disk still carries the seeded values - restoration changed nothing.
  const fileA = await readNoteFile(ctx.notesDir, ID_A)
  check(
    'the restored note file still carries its saved geometry and Display on Startup',
    fileA?.displayOnStartup === true &&
      Math.abs(fileA?.x - GEOM_A.x) <= 2 &&
      Math.abs(fileA?.y - GEOM_A.y) <= 2 &&
      Math.abs(fileA?.width - GEOM_A.width) <= 2 &&
      Math.abs(fileA?.height - GEOM_A.height) <= 2,
    `displayOnStartup=${fileA?.displayOnStartup} geom=${JSON.stringify({ x: fileA?.x, y: fileA?.y, width: fileA?.width, height: fileA?.height })}`
  )
}

/* ---------------------------------------------------------------- section 2 */

/** Section 2 - focus/z-order: restored notes are desktop children that ordinary windows cover. */
async function sectionDesktopLayer(app, { log, check }, ctx) {
  log('=== Section 2: desktop attachment, z-order and no always-on-top ===')
  const api = loadWin32()
  const progman = api.FindWindowW('Progman', null)
  check('the Progman desktop window exists', !isNull(progman), `progman=${hex(progman)}`)
  if (isNull(progman)) return

  const notes = progmanNoteWindows(progman)
  ctx.exposedHwnds = notes
  check(
    'at least the two restored notes are parented into Progman',
    notes.length >= 2,
    `count=${notes.length}`
  )

  let allChild = true
  let noneTopmost = true
  let allTool = true
  for (const hwnd of notes) {
    const style = styleOf(hwnd)
    const exStyle = exStyleOf(hwnd)
    if ((style & WS_CHILD) === 0n || (style & WS_POPUP) !== 0n) allChild = false
    if ((exStyle & WS_EX_TOPMOST) !== 0n) noneTopmost = false
    if ((exStyle & WS_EX_TOOLWINDOW) === 0n) allTool = false
  }
  check(
    'every restored note is a WS_CHILD desktop window, not a top-level popup',
    allChild,
    `windows=${notes.length}`
  )
  check(
    'no restored note is WS_EX_TOPMOST',
    noneTopmost,
    `windows=${notes.length}`
  )
  check(
    'every restored note is a WS_EX_TOOLWINDOW (kept out of the taskbar and alt-tab)',
    allTool,
    `windows=${notes.length}`
  )

  // An ordinary top-level window above Progman is necessarily drawn over the notes.
  const dashboard = api.FindWindowW(ELECTRON_CLASS, DASHBOARD_TITLE)
  const order = topLevelWindows()
  const dashboardZ = order.findIndex((h) => sameHandle(h, dashboard))
  const progmanZ = order.findIndex((h) => sameHandle(h, progman))
  check('the dashboard is present in the top-level z-order', dashboardZ >= 0, `z=${dashboardZ}`)
  check('Progman is present in the top-level z-order', progmanZ >= 0, `z=${progmanZ}`)
  check(
    'the ordinary dashboard window sits above Progman, so a normal window covers the notes',
    dashboardZ >= 0 && progmanZ >= 0 && dashboardZ < progmanZ,
    `dashboard z=${dashboardZ}, progman z=${progmanZ} (lower z is nearer the front)`
  )
}

/* ---------------------------------------------------------------- section 3 */

/** Section 3 - real Windows mouse and keyboard input into an exposed restored note. */
async function sectionRealInput(app, { log, check }, ctx) {
  log('=== Section 3: real Windows mouse + keyboard into an exposed restored note ===')
  const api = loadWin32()

  const windows = await safeNoteWindows(app)
  const target = windows.find((w) => w.id === ID_A)
  check('the restored note to type into is open', !!target)
  if (!target) return

  // Expose the note: minimise the dashboard (and anything else) that covers its point.
  const restoredWindows = []
  const dashboard = api.FindWindowW(ELECTRON_CLASS, DASHBOARD_TITLE)
  if (!isNull(dashboard) && api.IsIconic(dashboard) === false) {
    api.ShowWindow(dashboard, SW_MINIMIZE)
    restoredWindows.push(dashboard)
    await sleep(500)
  }

  // Compute the physical pixel at the middle of the note's writing area, from the app's own
  // geometry (CSS pixels) and the display scale the renderer reports. The harness is DPI
  // aware, so this physical point is the point the note really occupies on screen.
  const geom = await noteGeometry(target)
  const dpr = await target.cdp.evaluate('window.devicePixelRatio')
  check('the note reports a usable geometry and scale', !!geom && dpr > 0, `geom=${JSON.stringify(geom)} dpr=${dpr}`)
  if (!geom) return
  const px = Math.round((geom.x + geom.width * 0.5) * dpr)
  const py = Math.round((geom.y + geom.height * 0.45) * dpr)

  await exposePoint(px, py, restoredWindows)
  await sleep(300)

  // The point must belong to an Electron window (the note), not the desktop icon list that
  // shares Progman as its parent. This is what proves the restored note is genuinely exposed
  // and clickable, rather than the harness clicking through to something behind it.
  const at = loadWin32().WindowFromPoint({ x: px, y: py })
  check(
    'the point the harness clicks belongs to the restored note window (not the icon list)',
    belongsToElectronWindow(at),
    `window at (${px},${py}) is ${className(at) || 'unknown'} (${hex(at)}), an Electron window: ${belongsToElectronWindow(at)}`
  )

  // A real click: move the cursor, press and release the left button.
  api.SetCursorPos(px, py)
  await sleep(120)
  api.mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0n)
  await sleep(60)
  api.mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, 0n)
  await sleep(500)

  // The click must have reached the note's editor (Phase 8B gives the note the keyboard).
  const active = await target.cdp.evaluate(
    `(() => { const a = document.activeElement; return a ? { tag: a.tagName, cls: String(a.className || ''), editable: !!a.isContentEditable } : null })()`
  )
  check(
    'the real click focused the restored note\u2019s editor',
    !!active && (active.editable === true || /note-editor|ProseMirror/.test(active.cls)),
    JSON.stringify(active)
  )

  // Real keyboard input: type an identifier one key press at a time.
  const TOKEN = `restored${RUN}`
  await typeWithRealKeyboard(TOKEN)
  await sleep(600)
  await app.settle()

  const editorText = await target.cdp.evaluate(
    `(() => { const el = document.querySelector('.note-editor__content'); return el ? el.textContent : null })()`
  )
  check(
    'the typed text appears in the note\u2019s editor',
    typeof editorText === 'string' && editorText.includes(TOKEN),
    `editor="${typeof editorText === 'string' ? editorText.slice(0, 120) : editorText}" (expected to contain "${TOKEN}")`
  )

  const file = await readNoteFile(ctx.notesDir, ID_A)
  check(
    'the typed text was persisted to the restored note\u2019s file',
    docText(file?.content).includes(TOKEN),
    `file text="${docText(file?.content).slice(0, 120)}"`
  )

  // Put the windows this harness minimised back the way it found them.
  log('')
  log('--- restoring the windows this section minimised ---')
  for (const hwnd of restoredWindows) {
    if (api.IsWindow(hwnd) === true) api.ShowWindow(hwnd, SW_RESTORE)
  }
  log(`Restored ${restoredWindows.length} window(s) to their former state.`)
}

/* ---------------------------------------------------------------- the run */

async function main() {
  const report = createReport()
  const { log, check, error, summary } = report
  log('Medieval Sticky Notes - automatic note restoration harness (Phase 9B2)')
  log(`date:        ${new Date().toISOString()}`)
  log(`platform:    ${os.type()} ${os.release()}`)
  log(`node:        ${process.version}`)
  log(`electron:    ${electronPath}`)
  log('')

  let app = null
  let notesDir = null
  const seeded = []
  // Every launch this harness makes is given the throwaway storage base, so the real
  // Documents library is never opened, seeded, rewritten or deleted by this run.
  const env = { MSN_STORAGE_DIR: STORAGE_DIR }

  try {
    if (process.platform !== 'win32') {
      throw new Error('this harness is Windows-only (it injects real Win32 input)')
    }
    const dpi = declareDpiAware()
    log(`  dpi awareness: ${dpi} (screen coordinates are physical pixels)`)

    // Find the notes folder with a short probe launch. The seeded files must exist *before* the
    // run that reads them starts, because the app loads every note exactly once, at startup.
    const probe = await App.launch({ label: 'probe', port: PORT, userDataDir: USER_DATA_DIR, env })
    const probePaths = await probe.evalPanel('window.devApi.getPaths()')
    if (!probePaths) throw new Error('no storage paths: the storage layer failed to initialise')
    notesDir = probePaths.notes
    await probe.dispose()
    const ctx = { notesDir }
    log(`  notes folder: ${notesDir}`)

    // Safety: the storage layer must be the throwaway folder, never the real library. If the
    // redirect did not take effect the harness stops before it writes a single file.
    if (!notesDir.toLowerCase().startsWith(STORAGE_DIR.toLowerCase())) {
      throw new Error(`refusing to run: storage is ${notesDir}, not the isolated ${STORAGE_DIR}`)
    }
    log(`  isolated storage: ${STORAGE_DIR} (the real Documents library is untouched)`)

    // Safety: never overwrite an existing file. The ids are unique to this run, so a clash means
    // something is wrong and the harness stops rather than clobbering a note that is not ours.
    for (const id of [ID_A, ID_B, ID_HIDDEN]) {
      if (await exists(join(notesDir, `${id}${NOTE_SUFFIX}`))) {
        throw new Error(`refusing to seed: a note file already exists for ${id}`)
      }
    }

    await seedNoteFile(notesDir, seededNote(ID_A, true, GEOM_A, TEXT_A))
    await seedNoteFile(notesDir, seededNote(ID_B, true, GEOM_B, TEXT_B))
    await seedNoteFile(notesDir, seededNote(ID_HIDDEN, false, GEOM_HIDDEN, TEXT_HIDDEN))
    seeded.push(ID_A, ID_B, ID_HIDDEN)
    log(`  seeded: ${ID_A} (show), ${ID_B} (show), ${ID_HIDDEN} (hidden)`)
    log('')

    // ---- Section 1-3: a normal manual launch -----------------------------------------------
    app = await App.launch({ label: 'manual', port: PORT, userDataDir: USER_DATA_DIR, env })
    const paths = await app.evalPanel('window.devApi.getPaths()')
    if (!paths) throw new Error('no storage paths: the storage layer failed to initialise')
    ctx.notesDir = paths.notes
    await sectionRestoration(app, report, ctx, 'manual')
    await sectionDesktopLayer(app, report, ctx)
    await sectionRealInput(app, report, ctx)
    await app.dispose()
    app = null

    // ---- Section 4: a Windows sign-in launch (--startup) ------------------------------------
    log('')
    log('=== Section 4: a Windows sign-in launch restores the notes too ===')
    app = await App.launch({ label: 'signin', port: PORT, userDataDir: USER_DATA_DIR, args: ['--startup'], env })
    const signinWindows = await waitForRestored(app, [ID_A, ID_B])
    const signinCounts = countById(signinWindows)
    check(
      'the eligible notes are restored on a sign-in (--startup) launch as well',
      signinCounts.get(ID_A) === 1 && signinCounts.get(ID_B) === 1 && !signinCounts.has(ID_HIDDEN),
      `A=${signinCounts.get(ID_A) ?? 0} B=${signinCounts.get(ID_B) ?? 0} hidden=${signinCounts.get(ID_HIDDEN) ?? 0}`
    )
    const signinTargets = await app.listTargets()
    check(
      'the dashboard is present on the sign-in launch',
      signinTargets.some((t) => typeof t.url === 'string' && t.url.includes('dashboard=1'))
    )
    const fg = loadWin32().GetForegroundWindow()
    log(
      `  (informational) foreground window after the sign-in launch: ${hex(fg)} ` +
        `(the sign-in launch shows the dashboard without taking the keyboard)`
    )
  } catch (err) {
    error(err)
  } finally {
    if (app) await app.dispose()
    // Remove the whole throwaway storage folder, after the app has stopped so it cannot rewrite
    // anything on the way out. The real Documents note library was never used, so there is
    // nothing of the user's to restore or protect here.
    log('')
    log('=== Cleanup: remove the throwaway verification storage ===')
    if (seeded.length > 0) log(`Seeded notes: ${seeded.join(', ')}.`)
    await rm(STORAGE_DIR, { recursive: true, force: true }).catch(() => {})
    log(`Removed ${STORAGE_DIR} (the real Documents note library was never touched).`)
  }

  const { pass, fail, lines } = summary()
  log('')
  log(`=== SUMMARY: ${pass} passed, ${fail} failed ===`)
  await mkdir(dirname(TRANSCRIPT), { recursive: true })
  process.exit(await writeTranscript(TRANSCRIPT, lines, fail))
}

main()
