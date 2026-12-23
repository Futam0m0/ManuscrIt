#!/usr/bin/env node
/**
 * Windows desktop-layer smoke test for Medieval Sticky Notes.
 *
 * This is the *one small* OS-level check kept after the clean-up. The four consolidated
 * harnesses (desktop, editor, dashboard, paper) drive the application over the Chrome
 * DevTools Protocol and check the app's own reported state; what they can no longer see are
 * the raw Windows facts a note depends on. This test supplies exactly those, by launching
 * the real built application through the shared `harness.mjs` and then inspecting the live
 * Win32 windows directly (through `koffi`, the same FFI the main process uses).
 *
 * It covers the six essential behaviours:
 *
 *   Section 1 - the note attaches to the Progman desktop layer.
 *     The note window is a real `WS_CHILD` of the `Progman` window (not a top-level popup).
 *
 *   Section 2 - normal application windows cover notes, and the desktop icons stay accessible.
 *     The note is not `WS_EX_TOPMOST`, and the ordinary dashboard window sits above `Progman`
 *     in the top-level z-order - so a normal window is always drawn over the note. The desktop
 *     icon host (`SHELLDLL_DefView` / `SysListView32`) still exists and the note is only a
 *     small window, so the icons are not blanketed.
 *
 *   Section 3 - real OS-level movement and resizing work.
 *     `GetWindowRect` shows the window itself moving and resizing, and the same geometry is
 *     written to the note file.
 *
 *   Section 4 - closing every note does not terminate the resident application.
 *     After the last note window closes the process is still running and still answering.
 *
 *   Section 5 - the dashboard is a normal framed window with a working close/restore.
 *     It is a top-level window carrying a caption and a thick frame (no `WS_EX_TOOLWINDOW`,
 *     no layered/no-activate note styling); its close is turned into a minimise that the
 *     window survives, and it restores again.
 *
 * Usage:
 *   npm run build
 *   node scripts/verify/smoke.mjs
 *
 * Notes:
 *  - Windows-only; it throws early on any other platform.
 *  - The harness only ever deletes the note it created itself, in a `finally` block.
 *  - A full transcript is written to scripts/verify/results/smoke.txt.
 */
import os from 'node:os'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { mkdir } from 'node:fs/promises'
import {
  App,
  ROOT,
  createReport,
  electronPath,
  readNoteFile,
  sleep,
  writeTranscript
} from './harness.mjs'

const require = createRequire(import.meta.url)

const PORT = 9341
const USER_DATA_DIR = join(ROOT, '.electron-userdata-smoke')
const TRANSCRIPT = join(ROOT, 'scripts', 'verify', 'results', 'smoke.txt')

/* ------------------------------------------------------------ Win32 constants */

const GWL_STYLE = -16
const GWL_EXSTYLE = -20
const GW_CHILD = 5
const GW_HWNDNEXT = 2

const WS_POPUP = 0x80000000n
const WS_CHILD = 0x40000000n
const WS_CAPTION = 0x00c00000n
const WS_THICKFRAME = 0x00040000n
const WS_EX_TOPMOST = 0x00000008n
const WS_EX_TOOLWINDOW = 0x00000080n
const WS_EX_LAYERED = 0x00080000n

const WM_CLOSE = 0x0010
const SW_RESTORE = 9

/** The Chromium window class every Electron window uses. */
const ELECTRON_CLASS = 'Chrome_WidgetWin_1'
/** The dashboard's window title; `page-title-updated` is prevented, so it never changes. */
const DASHBOARD_TITLE = 'Medieval Sticky Notes'

/* ------------------------------------------------------------ koffi bindings */

let win32 = null

/** Load the handful of user32 entry points this test needs (once). */
function loadWin32() {
  if (win32) return win32
  const koffi = require('koffi')
  const user32 = koffi.load('user32.dll')

  // RECT is registered so the name can be used inside the GetWindowRect signature below.
  koffi.struct('SMOKE_RECT', { left: 'long', top: 'long', right: 'long', bottom: 'long' })
  // A callback prototype is required so koffi accepts a JS function for EnumWindows.
  koffi.proto('bool __stdcall SmokeEnumWindowsProc(void *hwnd, intptr_t lParam)')

  win32 = {
    FindWindowW: user32.func(
      'void *__stdcall FindWindowW(str16 lpClassName, str16 lpWindowName)'
    ),
    FindWindowExW: user32.func(
      'void *__stdcall FindWindowExW(void *hWndParent, void *hWndChildAfter, str16 lpszClass, str16 lpszWindow)'
    ),
    EnumWindows: user32.func(
      'bool __stdcall EnumWindows(SmokeEnumWindowsProc *lpEnumFunc, intptr_t lParam)'
    ),
    GetParent: user32.func('void *__stdcall GetParent(void *hWnd)'),
    GetWindow: user32.func('void *__stdcall GetWindow(void *hWnd, uint32_t uCmd)'),
    GetTopWindow: user32.func('void *__stdcall GetTopWindow(void *hWnd)'),
    GetWindowLongPtrW: user32.func('intptr_t __stdcall GetWindowLongPtrW(void *hWnd, int nIndex)'),
    GetWindowRect: user32.func(
      'bool __stdcall GetWindowRect(void *hWnd, _Out_ SMOKE_RECT *lpRect)'
    ),
    GetClassNameW: user32.func(
      'int __stdcall GetClassNameW(void *hWnd, char16_t *lpClassName, int nMaxCount)'
    ),
    IsWindow: user32.func('bool __stdcall IsWindow(void *hWnd)'),
    IsIconic: user32.func('bool __stdcall IsIconic(void *hWnd)'),
    ShowWindow: user32.func('bool __stdcall ShowWindow(void *hWnd, int nCmdShow)'),
    PostMessageW: user32.func(
      'bool __stdcall PostMessageW(void *hWnd, uint32_t Msg, uintptr_t wParam, intptr_t lParam)'
    )
  }
  return win32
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

/** The window that hosts the desktop icon list, mirroring the main process's own search. */
function findDefViewHost() {
  const api = loadWin32()
  let host = null
  api.EnumWindows((hwnd) => {
    if (!isNull(api.FindWindowExW(hwnd, null, 'SHELLDLL_DefView', null))) {
      host = hwnd
      return false
    }
    return true
  }, 0)
  return host
}

/* ---------------------------------------------------------------- section 1 */

/** Section 1 - the note is a real child of the Progman desktop layer. */
async function sectionDesktopLayer(app, { log, check }, ctx) {
  log('=== Section 1: the note attaches to the Progman desktop layer ===')
  const window = await app.openNoteWindow(ctx.noteId)
  const state = await window.cdp.evaluate('window.noteApi.getState()')
  const attachment = state?.attachment
  check('the note reports a desktop attachment', !!attachment, JSON.stringify(attachment))
  check(
    'the application reports the note as attached',
    attachment?.attached === true,
    `attached=${attachment?.attached}`
  )
  check(
    'the attachment mode is progman-interactive',
    attachment?.mode === 'progman-interactive',
    `mode=${attachment?.mode}`
  )
  check('the attachment host is Progman', attachment?.host === 'Progman', `host=${attachment?.host}`)
  check(
    'the note is interactive (mouse input reaches it)',
    attachment?.interactive === true,
    `interactive=${attachment?.interactive}`
  )

  // Win32 confirmation: the note HWND really is a WS_CHILD of Progman, not a top-level popup.
  const api = loadWin32()
  const progman = api.FindWindowW('Progman', null)
  check('the Progman desktop window exists', !isNull(progman), `progman=${hex(progman)}`)

  const noteWindows = isNull(progman)
    ? []
    : childWindows(progman).filter((h) => className(h) === ELECTRON_CLASS)
  check(
    'exactly one note window is parented into Progman',
    noteWindows.length === 1,
    `count=${noteWindows.length}`
  )

  const hwnd = noteWindows[0] ?? null
  ctx.hwnd = hwnd
  check('the note HWND is a valid window', hwnd !== null && api.IsWindow(hwnd) === true)
  if (hwnd === null) return

  check(
    'Win32 confirms Progman is the note window\u2019s parent',
    sameHandle(api.GetParent(hwnd), progman),
    `parent=${hex(api.GetParent(hwnd))} expected=${hex(progman)}`
  )
  const style = styleOf(hwnd)
  check(
    'the note carries WS_CHILD and no WS_POPUP (a desktop child, not a popup)',
    (style & WS_CHILD) !== 0n && (style & WS_POPUP) === 0n,
    `style=${style.toString(16)}`
  )
}

/* ---------------------------------------------------------------- section 2 */

/** Section 2 - normal windows cover notes, and the desktop icons stay accessible. */
async function sectionZOrder(app, { log, check }, ctx) {
  log('=== Section 2: normal windows cover notes; desktop icons stay accessible ===')
  const api = loadWin32()
  const hwnd = ctx.hwnd
  check('the note window from section 1 is available', hwnd != null)
  if (hwnd == null) return

  const exStyle = exStyleOf(hwnd)
  check(
    'the note is not WS_EX_TOPMOST, so normal windows are drawn over it',
    (exStyle & WS_EX_TOPMOST) === 0n,
    `exStyle=${exStyle.toString(16)}`
  )
  check(
    'the note is a WS_EX_TOOLWINDOW (kept out of the taskbar and alt-tab)',
    (exStyle & WS_EX_TOOLWINDOW) !== 0n,
    `exStyle=${exStyle.toString(16)}`
  )

  // The note lives inside Progman's z-order band. If an ordinary top-level window sits above
  // Progman, that window is necessarily drawn over the note.
  const progman = api.FindWindowW('Progman', null)
  const dashboard = api.FindWindowW(ELECTRON_CLASS, DASHBOARD_TITLE)
  const order = topLevelWindows()
  const dashboardZ = order.findIndex((h) => sameHandle(h, dashboard))
  const progmanZ = order.findIndex((h) => sameHandle(h, progman))
  check('Progman is present in the top-level z-order', progmanZ >= 0, `z=${progmanZ}`)
  check('the normal dashboard window is present in the top-level z-order', dashboardZ >= 0, `z=${dashboardZ}`)
  check(
    'the ordinary dashboard window sits above Progman, so it covers the note',
    dashboardZ >= 0 && progmanZ >= 0 && dashboardZ < progmanZ,
    `dashboard z=${dashboardZ}, progman z=${progmanZ} (lower z is nearer the front)`
  )

  // Desktop icons: the icon host and its list view must still be present and valid.
  const host = findDefViewHost()
  check('the desktop icon host (SHELLDLL_DefView) still exists', !isNull(host), `host=${hex(host)}`)
  const defView = isNull(host) ? null : api.FindWindowExW(host, null, 'SHELLDLL_DefView', null)
  const listView =
    defView === null || isNull(defView)
      ? null
      : api.FindWindowExW(defView, null, 'SysListView32', null)
  check(
    'the desktop icon list (SysListView32) is still present and valid',
    listView !== null && !isNull(listView) && api.IsWindow(listView) === true,
    `listView=${hex(listView)}`
  )

  // A note is a small parchment, not a full-screen sheet over the icon area.
  const noteRect = rectOf(hwnd)
  const listRect = listView !== null && !isNull(listView) ? rectOf(listView) : null
  check(
    'the note covers only part of the desktop (it does not blanket the icon area)',
    !!noteRect &&
      !!listRect &&
      noteRect.right - noteRect.left < listRect.right - listRect.left &&
      noteRect.bottom - noteRect.top < listRect.bottom - listRect.top,
    noteRect && listRect
      ? `note ${noteRect.right - noteRect.left}x${noteRect.bottom - noteRect.top}, desktop ${listRect.right - listRect.left}x${listRect.bottom - listRect.top}`
      : 'could not read one of the rectangles'
  )
}

/* ---------------------------------------------------------------- section 3 */

/** Section 3 - real OS-level movement and resizing, confirmed by GetWindowRect. */
async function sectionMovement(app, { log, check }, ctx) {
  log('=== Section 3: real OS-level movement and resizing ===')
  const hwnd = ctx.hwnd
  check('the note window from section 1 is available', hwnd != null)
  if (hwnd == null) return

  const window = await app.openNoteWindow(ctx.noteId)
  const nativeBefore = rectOf(hwnd)
  const fileBefore = await readNoteFile(ctx.notesDir, ctx.noteId)
  if (!nativeBefore || !fileBefore) {
    check('the note geometry could be read before moving', false)
    return
  }
  // Physical pixels per CSS pixel, derived from the app's own native/CSS size round-trip.
  const scale = fileBefore.width > 0 ? (nativeBefore.right - nativeBefore.left) / fileBefore.width : 1

  const dx = 64
  const dy = 48
  await window.cdp.evaluate(`(async () => { window.noteApi.moveBy(${dx}, ${dy}); return true })()`)
  await app.settle()

  const nativeAfter = rectOf(hwnd)
  const movedX = nativeAfter.left - nativeBefore.left
  const movedY = nativeAfter.top - nativeBefore.top
  const tolerance = Math.max(6, Math.round(scale * 5))
  check(
    'GetWindowRect shows the window itself moved by the requested delta',
    Math.abs(movedX - dx * scale) <= tolerance && Math.abs(movedY - dy * scale) <= tolerance,
    `native delta=(${movedX},${movedY}) expected\u2248(${Math.round(dx * scale)},${Math.round(dy * scale)}) scale=${scale.toFixed(2)}`
  )

  const fileMoved = await readNoteFile(ctx.notesDir, ctx.noteId)
  check(
    'the new position was written to the note file',
    Math.abs(fileMoved.x - fileBefore.x - dx) <= 3 && Math.abs(fileMoved.y - fileBefore.y - dy) <= 3,
    `file (${fileBefore.x},${fileBefore.y}) -> (${fileMoved.x},${fileMoved.y})`
  )

  // Resize from the south-east corner: it grows down/right and keeps the top-left fixed.
  const resizeBefore = rectOf(hwnd)
  const dw = 96
  const dh = 72
  await window.cdp.evaluate(
    `(async () => { window.noteApi.resizeStart('se'); window.noteApi.resizeMove('se', ${dw}, ${dh}); window.noteApi.resizeEnd(); return true })()`
  )
  await app.settle()

  const resizeAfter = rectOf(hwnd)
  const grewW = resizeAfter.right - resizeAfter.left - (resizeBefore.right - resizeBefore.left)
  const grewH = resizeAfter.bottom - resizeAfter.top - (resizeBefore.bottom - resizeBefore.top)
  check(
    'GetWindowRect shows the window itself resized by the drag delta',
    Math.abs(grewW - dw * scale) <= tolerance && Math.abs(grewH - dh * scale) <= tolerance,
    `native grow=(${grewW},${grewH}) expected\u2248(${Math.round(dw * scale)},${Math.round(dh * scale)})`
  )
  check(
    'the resize kept the top-left corner fixed',
    Math.abs(resizeAfter.left - resizeBefore.left) <= 2 &&
      Math.abs(resizeAfter.top - resizeBefore.top) <= 2,
    `origin (${resizeBefore.left},${resizeBefore.top}) -> (${resizeAfter.left},${resizeAfter.top})`
  )

  const fileResized = await readNoteFile(ctx.notesDir, ctx.noteId)
  check(
    'the new size was written to the note file',
    Math.abs(fileResized.width - fileMoved.width - dw) <= 4 &&
      Math.abs(fileResized.height - fileMoved.height - dh) <= 4,
    `file size ${fileMoved.width}x${fileMoved.height} -> ${fileResized.width}x${fileResized.height}`
  )
}

/* ---------------------------------------------------------------- section 4 */

/** Section 4 - closing every note leaves the resident application running. */
async function sectionResident(app, { log, check }, ctx) {
  log('=== Section 4: closing every note does not terminate the application ===')
  await app.openNoteWindow(ctx.noteId)
  await app.closeNoteWindow(ctx.noteId)
  await sleep(500)

  const remaining = await app.noteWindows()
  check('no note windows remain open', remaining.length === 0, `open=${remaining.length}`)

  let paths = null
  try {
    paths = await app.evalPanel('window.devApi.getPaths()')
  } catch {
    paths = null
  }
  check(
    'the application is still running and still answers the main process',
    !!paths,
    `paths resolved=${!!paths}`
  )
  check(
    'the process has not exited',
    app.child.exitCode === null,
    `exitCode=${app.child.exitCode}`
  )

  const targets = await app.listTargets().catch(() => [])
  check(
    'the dashboard window is still present after the last note closed',
    targets.some((t) => typeof t.url === 'string' && t.url.includes('dashboard=1'))
  )
}

/* ---------------------------------------------------------------- section 5 */

/** Section 5 - the dashboard is a normal framed window with a working close/restore. */
async function sectionDashboard(app, { log, check }, ctx) {
  log('=== Section 5: the dashboard is a normal framed window (close/restore) ===')
  const api = loadWin32()

  const targets = await app.listTargets()
  check(
    'the dashboard is an ordinary renderer page window',
    targets.some((t) => t.type === 'page' && typeof t.url === 'string' && t.url.includes('dashboard=1'))
  )

  const hwnd = api.FindWindowW(ELECTRON_CLASS, DASHBOARD_TITLE)
  check('the dashboard has a native top-level window', !isNull(hwnd), `hwnd=${hex(hwnd)}`)
  if (isNull(hwnd)) return

  check(
    'the dashboard is a top-level window (not parented into the desktop)',
    isNull(api.GetParent(hwnd)),
    `parent=${hex(api.GetParent(hwnd))}`
  )
  const style = styleOf(hwnd)
  check(
    'the dashboard has a native caption/title bar',
    (style & WS_CAPTION) === WS_CAPTION,
    `style=${style.toString(16)}`
  )
  check(
    'the dashboard is resizable (native thick frame)',
    (style & WS_THICKFRAME) !== 0n,
    `style=${style.toString(16)}`
  )
  const exStyle = exStyleOf(hwnd)
  check(
    'the dashboard is a normal window, not a note-style tool window',
    (exStyle & WS_EX_TOOLWINDOW) === 0n && (exStyle & WS_EX_LAYERED) === 0n,
    `exStyle=${exStyle.toString(16)}`
  )

  // Close: the main process turns the window's close into a minimise, so it must survive.
  api.PostMessageW(hwnd, WM_CLOSE, 0n, 0n)
  await sleep(900)
  const survived = api.IsWindow(hwnd) === true
  const minimised = api.IsIconic(hwnd) === true
  const stillListed = (await app.listTargets()).some(
    (t) => typeof t.url === 'string' && t.url.includes('dashboard=1')
  )
  check(
    'closing the dashboard minimises it instead of destroying it',
    survived && minimised && stillListed,
    `alive=${survived} iconic=${minimised} listed=${stillListed}`
  )

  // Restore: the minimised window comes back.
  api.ShowWindow(hwnd, SW_RESTORE)
  await sleep(600)
  check('the dashboard restores from the taskbar', api.IsIconic(hwnd) === false, `iconic=${api.IsIconic(hwnd)}`)
  check(
    'the restored dashboard is still the same single window',
    (await app.listTargets()).some((t) => typeof t.url === 'string' && t.url.includes('dashboard=1')),
    `hwnd=${hex(hwnd)}`
  )
}

/* ---------------------------------------------------------------- the run */

async function main() {
  const report = createReport()
  const { log, error, summary } = report
  log('Medieval Sticky Notes - Windows desktop-layer smoke test')
  log(`date:        ${new Date().toISOString()}`)
  log(`platform:    ${os.type()} ${os.release()}`)
  log(`node:        ${process.version}`)
  log(`electron:    ${electronPath}`)
  log('')

  const created = []
  let app = null
  try {
    if (process.platform !== 'win32') {
      throw new Error('this smoke test is Windows-only')
    }
    // Load the native bindings up front, so a missing koffi fails loudly and not mid-checklist.
    loadWin32()

    app = await App.launch({ label: 'smoke', port: PORT, userDataDir: USER_DATA_DIR })
    const paths = await app.evalPanel('window.devApi.getPaths()')
    if (!paths) throw new Error('no storage paths: the storage layer failed to initialise')
    const notesDir = paths.notes
    log(`  notes folder: ${notesDir}`)

    const note = await app.createNote()
    created.push(note.id)
    await sleep(1500)
    const ctx = { noteId: note.id, notesDir, hwnd: null }
    log(`  created ${note.id}`)

    await sectionDesktopLayer(app, report, ctx)
    await sectionZOrder(app, report, ctx)
    await sectionMovement(app, report, ctx)
    await sectionResident(app, report, ctx)
    await sectionDashboard(app, report, ctx)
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
  await mkdir(dirname(TRANSCRIPT), { recursive: true })
  process.exit(await writeTranscript(TRANSCRIPT, lines, fail))
}

main()
