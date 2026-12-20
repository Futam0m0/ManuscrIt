#!/usr/bin/env node
/**
 * Phase 6B3 verification harness for Medieval Sticky Notes (Dashboard / Note Library).
 *
 * Drives the *real* built application (`npx electron .`) through the 26 checks required by
 * Phase 6B3, combining three complementary angles so every single requirement is observed
 * genuinely rather than mocked away:
 *
 *  1. Normal startup (Run 1: `--inspect` only, NO `--remote-debugging-port`, NO `MSN_DEV_PANEL`):
 *     - verifies that normal startup opens *only* the dashboard (no DevPanel, no note windows),
 *     - verifies via Electron + Win32 (`user32.dll` through koffi) that the dashboard is a
 *       normal framed, resizable, minimisable top-level window (NOT attached to Progman),
 *     - verifies singleton behaviour (`activate` focuses the existing window, never duplicates),
 *     - verifies that closing the dashboard with a real native `WM_CLOSE` (the X button)
 *       minimises to the taskbar rather than destroying the window,
 *     - verifies that both `activate` and a real Win32 `SC_RESTORE` (taskbar click) restore
 *       and show the minimised dashboard reliably, and
 *     - verifies that the application stays resident with zero note windows open.
 *
 *  2. Full interactive workflow over CDP (Run 2: `--remote-debugging-port` + `--inspect`):
 *     - verifies the DevPanel remains available alongside the dashboard when diagnostics are
 *       requested,
 *     - drives the *real* Dashboard UI in `?dashboard=1` (typing in `.dash-search__input`,
 *       clicking New note / Open / Bring forward / Close / Delete, reading `.dash-card` DOM),
 *     - verifies ordering by `updatedAt` (including re-ordering after an edit),
 *     - verifies search by title, search past the excerpt, case-insensitivity, no-results
 *       message, and clearing search,
 *     - verifies create, open without duplicate, close preserving file & entry, reopen,
 *     - verifies cancelling deletion (Escape and Enter -> Keep note) and confirming deletion
 *       (explicitly clicking "Delete note") against the real native Windows dialog and disk,
 *     - verifies empty notes render italic "Empty parchment",
 *     - verifies `notes:changed` refreshes automatically, typing does not fire per-keystroke
 *       refreshes, and returning focus to the dashboard refreshes the library,
 *     - verifies resizing the dashboard window causes no horizontal overflow, and
 *     - verifies existing desktop attachment (`progman-interactive`) and note editing still work.
 *
 *  3. Built-bundle renderer scenarios (`scripts/dashboard-render-check.mjs`):
 *     - verifies the two states that cannot be produced in the live app without harming the
 *       user's real library (an empty archive and a failed deletion), plus search debounce
 *       and trailing-whitespace request economy, against the real compiled renderer bundle.
 *
 * Usage:
 *   node scripts/verify-phase6b3.mjs
 *
 * Notes:
 *  - The harness only ever deletes notes it created itself.
 *  - A full transcript is written to scripts/phase6b3-results.txt.
 */

import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import os from 'node:os'

const require = createRequire(import.meta.url)
const electronPath = require('electron')
const koffi = require('koffi')

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CDP_PORT = 9337
const INSPECT_PORT_RUN1 = 9229
const INSPECT_PORT_RUN2 = 9230
const DEBUG_URL = `http://127.0.0.1:${CDP_PORT}`
const TRANSCRIPT = join(ROOT, 'scripts', 'phase6b3-results.txt')
const NOTE_SUFFIX = '.note.json'
const USER_DATA_RUN1 = join(ROOT, '.electron-userdata-phase6b3-run1')
const USER_DATA_RUN2 = join(ROOT, '.electron-userdata-phase6b3-run2')

/** Caption of the native confirmation dialog in `src/main/index.ts`. */
const DELETE_DIALOG_TITLE = 'Delete note'
const VK_ESCAPE = 0x1b
const VK_RETURN = 0x0d
const WM_CLOSE = 0x0010
const WM_SYSCOMMAND = 0x0112
const SC_RESTORE = 0xf120
const BM_CLICK = 0x00f5
const DELETE_BUTTON = 'Delete note'

const GWL_STYLE = -16
const GWL_EXSTYLE = -20
const WS_CAPTION = 0x00c00000n
const WS_CHILD = 0x40000000n
const WS_EX_TOOLWINDOW = 0x00000080n

/* ------------------------------------------------------------------- Win32 probe */

const user32 = koffi.load('user32.dll')
const win32 = {
  GetParent: user32.func('intptr_t __stdcall GetParent(intptr_t hWnd)'),
  GetWindowLongPtrW: user32.func('intptr_t __stdcall GetWindowLongPtrW(intptr_t hWnd, int nIndex)'),
  IsIconic: user32.func('bool __stdcall IsIconic(intptr_t hWnd)'),
  IsWindowVisible: user32.func('bool __stdcall IsWindowVisible(intptr_t hWnd)'),
  PostMessageW: user32.func(
    'bool __stdcall PostMessageW(intptr_t hWnd, uint32_t Msg, uintptr_t wParam, intptr_t lParam)'
  )
}

function inspectWin32Window(hwndDecimal) {
  const hwnd = BigInt(hwndDecimal)
  const parent = BigInt(win32.GetParent(hwnd))
  const style = BigInt.asUintN(64, BigInt(win32.GetWindowLongPtrW(hwnd, GWL_STYLE)))
  const exStyle = BigInt.asUintN(64, BigInt(win32.GetWindowLongPtrW(hwnd, GWL_EXSTYLE)))
  return {
    hwnd: '0x' + hwnd.toString(16),
    parent: '0x' + parent.toString(16),
    isTopLevel: parent === 0n,
    hasCaption: (style & WS_CAPTION) === WS_CAPTION,
    isChild: (style & WS_CHILD) !== 0n,
    isToolWindow: (exStyle & WS_EX_TOOLWINDOW) !== 0n,
    isMinimized: win32.IsIconic(hwnd),
    isVisible: win32.IsWindowVisible(hwnd)
  }
}

/* -------------------------------------------------------------------- reporting */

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

function indent(text) {
  return text
    .split('\n')
    .map((line) => `         ${line}`)
    .join('\n')
}

function withTimeout(promise, ms, fallback) {
  return Promise.race([promise, sleep(ms).then(() => fallback)])
}

/* ------------------------------------------------------------------ filesystem */

async function exists(path) {
  try {
    await stat(path)
    return true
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

/* ------------------------------------------------------ the native confirmation dialog */

const DIALOG_LOOKUP = [
  '$sig = @"',
  'using System;',
  'using System.Text;',
  'using System.Collections.Generic;',
  'using System.Runtime.InteropServices;',
  'public static class MedievalDialog {',
  '  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);',
  '  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);',
  '  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, IntPtr extra);',
  '  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);',
  '  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);',
  '  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc proc, IntPtr lParam);',
  '  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumProc proc, IntPtr lParam);',
  '  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int max);',
  '  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder text, int max);',
  '  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);',
  '  static readonly List<string> Found = new List<string>();',
  '  static readonly List<string> Kids = new List<string>();',
  '  static IntPtr Match = IntPtr.Zero;',
  '  static string Want = "";',
  '  static bool Callback(IntPtr h, IntPtr l) {',
  '    if (!IsWindowVisible(h)) return true;',
  '    var t = new StringBuilder(512); GetWindowText(h, t, 512);',
  '    var c = new StringBuilder(256); GetClassName(h, c, 256);',
  '    if (t.Length > 0) Found.Add(c.ToString() + " | " + t.ToString());',
  '    return true;',
  '  }',
  '  static bool Matcher(IntPtr h, IntPtr l) {',
  '    if (!IsWindowVisible(h)) return true;',
  '    var c = new StringBuilder(256); GetClassName(h, c, 256);',
  '    if (c.ToString() != "#32770") return true;',
  '    var t = new StringBuilder(512); GetWindowText(h, t, 512);',
  '    if (t.ToString() == Want) { Match = h; return false; }',
  '    return true;',
  '  }',
  '  static bool KidCallback(IntPtr h, IntPtr l) {',
  '    var t = new StringBuilder(512); GetWindowText(h, t, 512);',
  '    var c = new StringBuilder(256); GetClassName(h, c, 256);',
  '    Kids.Add(c.ToString() + " | " + t.ToString());',
  '    if (t.ToString() == Want) Match = h;',
  '    return true;',
  '  }',
  '  public static List<string> VisibleTitles() { Found.Clear(); EnumWindows(Callback, IntPtr.Zero); return Found; }',
  '  public static IntPtr FindDialog(string title) { Want = title; Match = IntPtr.Zero; EnumWindows(Matcher, IntPtr.Zero); return Match; }',
  '  public static List<string> Children(IntPtr parent) { Kids.Clear(); EnumChildWindows(parent, KidCallback, IntPtr.Zero); return Kids; }',
  '  public static IntPtr FindChild(IntPtr parent, string text) { Want = text; Match = IntPtr.Zero; EnumChildWindows(parent, KidCallback, IntPtr.Zero); return Match; }',
  '}',
  '"@',
  'Add-Type -TypeDefinition $sig'
]

function dialogWaitLines(title) {
  return [
    `$title = '${title.replace(/'/g, "''")}'`,
    '$deadline = (Get-Date).AddSeconds(12)',
    '$h = [IntPtr]::Zero',
    'while ((Get-Date) -lt $deadline) {',
    '  $h = [MedievalDialog]::FindDialog($title)',
    '  if ($h -ne [IntPtr]::Zero) { break }',
    '  Start-Sleep -Milliseconds 200',
    '}',
    'if ($h -eq [IntPtr]::Zero) {',
    '  Write-Output "NOT_FOUND"',
    '  foreach ($w in [MedievalDialog]::VisibleTitles()) { Write-Output ("WINDOW " + $w) }',
    '  exit 0',
    '}'
  ]
}

function runDialogScript(title, actionLines) {
  const source = [...DIALOG_LOOKUP, ...dialogWaitLines(title), ...actionLines].join('\r\n')
  const scriptPath = join(os.tmpdir(), `medieval-dialog-6b3-${process.pid}.ps1`)
  writeFileSync(scriptPath, source, 'utf8')
  const result = spawnSync(
    'powershell',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
    { encoding: 'utf8' }
  )
  if (result.error) return { status: `ERROR: ${result.error.message}`, lines: [], stderr: '' }
  const lines = (result.stdout ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  return { status: lines[0] ?? '', lines, stderr: result.stderr ?? '' }
}

function reportDialogFailure(label, { status, lines, stderr }) {
  if (status === 'SENT' || status === 'CLOSED' || status === 'CLICKED') return
  if (status === 'NOT_FOUND') {
    log(`  ${label}: the native dialog was never found; visible captions were:`)
    for (const line of lines.slice(1, 25)) log(indent(line))
    return
  }
  log(`  ${label}: dialog helper returned ${JSON.stringify(lines.slice(0, 8))}`)
  if (stderr) log(indent(String(stderr).slice(0, 400)))
}

function pressDialogKey(title, vk) {
  const action =
    vk === 0
      ? [
          `[void][MedievalDialog]::PostMessage($h, ${WM_CLOSE}, [IntPtr]::Zero, [IntPtr]::Zero)`,
          'Write-Output "CLOSED"'
        ]
      : [
          '[void][MedievalDialog]::SetForegroundWindow($h)',
          'Start-Sleep -Milliseconds 300',
          `[MedievalDialog]::keybd_event(${vk}, 0, 0, [IntPtr]::Zero)`,
          'Start-Sleep -Milliseconds 60',
          `[MedievalDialog]::keybd_event(${vk}, 0, 2, [IntPtr]::Zero)`,
          'Write-Output "SENT"'
        ]
  const outcome = runDialogScript(title, action)
  reportDialogFailure('keyboard', outcome)
  return outcome.status
}

function clickDialogButton(title, caption) {
  const text = caption.replace(/'/g, "''")
  const action = [
    `$btn = [MedievalDialog]::FindChild($h, '${text}')`,
    'if ($btn -eq [IntPtr]::Zero) {',
    '  Write-Output "NO_BUTTON"',
    '  foreach ($k in [MedievalDialog]::Children($h)) { Write-Output ("CHILD " + $k) }',
    '  exit 0',
    '}',
    `[void][MedievalDialog]::SendMessage($btn, ${BM_CLICK}, [IntPtr]::Zero, [IntPtr]::Zero)`,
    'Write-Output "CLICKED"'
  ]
  const outcome = runDialogScript(title, action)
  reportDialogFailure('click', outcome)
  return outcome.status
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

async function listJson(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`endpoint returned HTTP ${response.status}`)
  return response.json()
}

async function connectInspector(port, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const targets = await listJson(`http://127.0.0.1:${port}/json/list`)
      const nodeTarget = targets.find((t) => t.webSocketDebuggerUrl)
      if (nodeTarget) return await Cdp.connect(nodeTarget.webSocketDebuggerUrl)
    } catch {
      /* inspector is still starting */
    }
    await sleep(200)
  }
  throw new Error(`node inspector on port ${port} never appeared`)
}

/* ------------------------------------------------------------------ App runners */

function spawnElectron(label, args, envExtra = {}) {
  const env = { ...process.env, ...envExtra }
  delete env.MSN_DEV_PANEL
  Object.assign(env, envExtra)
  const child = spawn(electronPath, args, { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] })
  let exited = false
  child.on('exit', () => {
    exited = true
  })
  child.stdout.on('data', (b) => process.stdout.write(`    [${label}] ${b}`))
  child.stderr.on('data', (b) => {
    const text = String(b)
    if (
      /Unable to map Index file|Gpu Cache Creation failed|Failed to create|Debugger listening on|For help, see:/.test(
        text
      )
    ) {
      return
    }
    process.stdout.write(`    [${label}:err] ${text}`)
  })
  return {
    child,
    isExited: () => exited,
    async stop() {
      const pid = child.pid
      child.kill()
      await sleep(600)
      if (pid) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
      await sleep(400)
    }
  }
}

async function waitForMainWindow(inspector, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const state = await inspector.evaluate(`(() => {
      try {
        const { BrowserWindow } = process.mainModule.require('electron')
        const wins = BrowserWindow.getAllWindows()
        const dash = wins.find((w) => !w.isDestroyed() && w.webContents.getURL().includes('dashboard=1'))
        if (!dash || dash.webContents.isLoading() || !dash.isVisible()) return null
        return wins.map((w) => ({
          id: w.id,
          url: w.webContents.getURL(),
          title: w.getTitle(),
          visible: w.isVisible(),
          minimized: w.isMinimized()
        }))
      } catch {
        return null
      }
    })()`)
    if (state) return state
    await sleep(250)
  }
  throw new Error('the dashboard window never became ready in the main process')
}

/* ----------------------------------------------------------- Dashboard DOM helpers */

/** Read every rendered note card on the real Dashboard page. */
async function readDashboardDom(dashCdp) {
  return dashCdp.evaluate(`(() => {
    const cards = [...document.querySelectorAll('.dash-card')].map((card) => {
      const title = card.querySelector('.dash-card__title')?.textContent ?? null
      const state = card.querySelector('.dash-card__state')?.textContent ?? null
      const excerptEl = card.querySelector('.dash-card__excerpt')
      const em = excerptEl?.querySelector('em') ?? null
      const emStyle = em ? getComputedStyle(em).fontStyle : null
      const actions = [...card.querySelectorAll('.dash-card__actions button')].map((b) => ({
        text: b.textContent,
        aria: b.getAttribute('aria-label')
      }))
      return {
        title,
        state,
        excerpt: excerptEl?.textContent ?? null,
        excerptItalic: !!em && emStyle === 'italic',
        excerptEmptyClass: excerptEl?.classList.contains('dash-card__excerpt--empty') ?? false,
        actions
      }
    })
    const noResults = document.querySelector('.dashboard__status--muted')?.textContent ?? null
    const notice = document.querySelector('.dash-notice--error .dash-notice__text')?.textContent ?? null
    const busy = document.querySelector('.dashboard__toolbar .dash-button--primary')?.disabled ?? false
    return {
      title: document.querySelector('.dashboard__title')?.textContent ?? null,
      cards,
      noResults,
      notice,
      busy,
      overflowX: document.documentElement.scrollWidth > window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth
    }
  })()`)
}

/** Type into the Dashboard's search input the way a real user does (React-compatible). */
async function typeSearch(dashCdp, text) {
  await dashCdp.evaluate(`(() => {
    const input = document.querySelector('.dash-search__input')
    if (!input) throw new Error('search input not found')
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(input, ${JSON.stringify(text)})
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return input.value
  })()`)
}

async function clickByAria(dashCdp, ariaLabel) {
  const clicked = await dashCdp.evaluate(`(() => {
    const btn = [...document.querySelectorAll('button')].find(
      (b) => b.getAttribute('aria-label') === ${JSON.stringify(ariaLabel)}
    )
    if (!btn) return null
    btn.click()
    return btn.textContent
  })()`)
  if (clicked === null) throw new Error(`no button with aria-label=${JSON.stringify(ariaLabel)}`)
  return clicked
}

async function waitUntilNotBusy(dashCdp, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const busy = await dashCdp.evaluate(
      `document.querySelector('.dashboard__toolbar .dash-button--primary')?.disabled ?? false`
    )
    if (!busy) return true
    await sleep(150)
  }
  return false
}

async function listNoteWindows(extraCdps) {
  const targets = await listJson(`${DEBUG_URL}/json/list`)
  const pages = targets.filter(
    (t) =>
      t.type === 'page' &&
      t.url.includes('index.html') &&
      !t.url.includes('panel=1') &&
      !t.url.includes('dashboard=1')
  )
  const found = []
  for (const target of pages) {
    const cdp = await Cdp.connect(target.webSocketDebuggerUrl)
    extraCdps.push(cdp)
    const state = await cdp.evaluate(`window.noteApi.getState()`)
    if (state?.note?.id) found.push({ id: state.note.id, state, cdp })
  }
  return found
}

function isSortedNewestFirst(notes) {
  for (let i = 1; i < notes.length; i++) {
    const previous = notes[i - 1].meta
    const current = notes[i].meta
    if (previous.updatedAt < current.updatedAt) return false
    if (previous.updatedAt === current.updatedAt && previous.id > current.id) return false
  }
  return true
}

/** Run one scenario of `scripts/dashboard-render-check.mjs` and return its parsed RESULT object. */
function runRenderScenario(scenario) {
  const result = spawnSync(process.execPath, [join(ROOT, 'scripts', 'dashboard-render-check.mjs'), scenario], {
    cwd: ROOT,
    encoding: 'utf8'
  })
  const line = (result.stdout ?? '')
    .split(/\r?\n/)
    .find((l) => l.startsWith('RESULT '))
  if (!line) {
    throw new Error(
      `dashboard-render-check (${scenario}) produced no RESULT line (exit=${result.status}): ${result.stderr}`
    )
  }
  return JSON.parse(line.slice('RESULT '.length))
}

/* ---------------------------------------------------------------- the checklist */

async function main() {
  log('Medieval Sticky Notes - Phase 6B3 verification harness (Dashboard / Note Library)')
  log(`date:        ${new Date().toISOString()}`)
  log(`platform:    ${os.type()} ${os.release()} (${os.version ? os.version() : 'n/a'})`)
  log(`node:        ${process.version}`)
  log(`electron:    ${electronPath}`)
  log('')

  /* ============================================================================
     RUN 1: Normal startup & window lifecycle (no --remote-debugging-port, no DevPanel)
     ============================================================================ */
  let run1 = null
  let inspect1 = null
  try {
    log('=== Part 1: Normal startup, window chrome, singleton, X-minimise, taskbar restore & residency ===')
    await mkdir(USER_DATA_RUN1, { recursive: true })
    run1 = spawnElectron('run1', [
      '.',
      `--user-data-dir=${USER_DATA_RUN1}`,
      `--inspect=${INSPECT_PORT_RUN1}`
    ])
    inspect1 = await connectInspector(INSPECT_PORT_RUN1)
    const startupWindows = await waitForMainWindow(inspect1)
    // Give any stray secondary window a beat to appear if one were wrongly created.
    await sleep(600)
    const windowsAfterSettle = await inspect1.evaluate(`(() => {
      const { BrowserWindow, screen } = process.mainModule.require('electron')
      const display = screen.getPrimaryDisplay()
      return {
        display: {
          scaleFactor: display.scaleFactor,
          dpi: Math.round(display.scaleFactor * 96),
          size: display.size
        },
        windows: BrowserWindow.getAllWindows().map((w) => {
          const buf = w.getNativeWindowHandle()
          const hwnd = process.arch === 'ia32' ? BigInt(buf.readUInt32LE(0)) : buf.readBigUInt64LE(0)
          return {
            id: w.id,
            url: w.webContents.getURL(),
            title: w.getTitle(),
            visible: w.isVisible(),
            minimized: w.isMinimized(),
            focused: w.isFocused(),
            resizable: w.isResizable(),
            minimizable: w.isMinimizable(),
            alwaysOnTop: w.isAlwaysOnTop(),
            destroyed: w.isDestroyed(),
            bounds: w.getBounds(),
            hwnd: hwnd.toString()
          }
        })
      }
    })()`)

    log(
      `  display:     ${windowsAfterSettle.display.size.width}x${windowsAfterSettle.display.size.height} @ ${Math.round(windowsAfterSettle.display.scaleFactor * 100)}% (${windowsAfterSettle.display.dpi} DPI)`
    )

    const dash = windowsAfterSettle.windows.find((w) => w.url.includes('dashboard=1'))
    const panel = windowsAfterSettle.windows.find((w) => w.url.includes('panel=1'))
    const notesOnStart = windowsAfterSettle.windows.filter(
      (w) => !w.url.includes('dashboard=1') && !w.url.includes('panel=1')
    )

    // Checks 1, 2, 3, 7, 8 (normal startup side)
    check(
      '1. Normal startup opens the dashboard',
      !!dash && dash.visible && startupWindows.length >= 1,
      dash ? `id=${dash.id} url=${dash.url}` : 'no dashboard window'
    )
    check(
      'Normal startup does not open the DevPanel by default',
      !panel,
      `windows=${windowsAfterSettle.windows.length}`
    )
    check(
      'Normal startup does not auto-open saved note windows',
      notesOnStart.length === 0,
      `noteWindows=${notesOnStart.length}`
    )

    const native = inspectWin32Window(dash.hwnd)
    check(
      '2. Dashboard is a normal framed window, not attached to the Windows desktop',
      dash.resizable &&
        dash.minimizable &&
        !dash.alwaysOnTop &&
        dash.title === 'Medieval Sticky Notes' &&
        native.isTopLevel &&
        native.hasCaption &&
        !native.isChild &&
        !native.isToolWindow,
      JSON.stringify({
        title: dash.title,
        resizable: dash.resizable,
        alwaysOnTop: dash.alwaysOnTop,
        ...native
      })
    )
    check(
      '3. Only one dashboard instance exists',
      windowsAfterSettle.windows.filter((w) => w.url.includes('dashboard=1')).length === 1,
      `count=${windowsAfterSettle.windows.length}`
    )

    // Check 4: Reopening/focusing does not create a duplicate
    const afterActivate = await inspect1.evaluate(`(() => {
      const { app, BrowserWindow } = process.mainModule.require('electron')
      app.emit('activate')
      app.emit('activate')
      const wins = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed())
      return {
        count: wins.length,
        ids: wins.map((w) => w.id),
        focused: wins[0]?.isFocused() ?? false,
        visible: wins[0]?.isVisible() ?? false
      }
    })()`)
    check(
      '4. Reopening/focusing the dashboard (activate) does not create a duplicate',
      afterActivate.count === 1 && afterActivate.ids[0] === dash.id && afterActivate.visible,
      JSON.stringify(afterActivate)
    )

    // Check 5: Native close X (WM_CLOSE) minimises rather than destroys
    win32.PostMessageW(BigInt(dash.hwnd), WM_CLOSE, 0n, 0n)
    await sleep(600)
    const afterClose = await inspect1.evaluate(`(() => {
      const { BrowserWindow } = process.mainModule.require('electron')
      const wins = BrowserWindow.getAllWindows()
      const w = wins[0]
      return {
        count: wins.length,
        id: w ? w.id : null,
        destroyed: w ? w.isDestroyed() : true,
        minimized: w ? w.isMinimized() : false
      }
    })()`)
    const nativeAfterClose = inspectWin32Window(dash.hwnd)
    check(
      '5. Dashboard close X (WM_CLOSE) minimises to taskbar rather than destroying',
      !run1.isExited() &&
        afterClose.count === 1 &&
        afterClose.id === dash.id &&
        !afterClose.destroyed &&
        afterClose.minimized &&
        nativeAfterClose.isMinimized,
      JSON.stringify({ electron: afterClose, win32Minimized: nativeAfterClose.isMinimized })
    )

    // Check 6a: Taskbar activation (`activate`) restores & focuses the minimised dashboard
    const afterActivateRestore = await inspect1.evaluate(`(async () => {
      const { app, BrowserWindow } = process.mainModule.require('electron')
      app.emit('activate')
      await new Promise((r) => setTimeout(r, 400))
      const wins = BrowserWindow.getAllWindows()
      const w = wins[0]
      return {
        count: wins.length,
        id: w?.id ?? null,
        minimized: w?.isMinimized() ?? true,
        visible: w?.isVisible() ?? false,
        focused: w?.isFocused() ?? false,
        destroyed: w?.isDestroyed() ?? true
      }
    })()`)
    check(
      '6a. Restoring minimised dashboard via activate restores and focuses it without duplicating',
      afterActivateRestore.count === 1 &&
        afterActivateRestore.id === dash.id &&
        !afterActivateRestore.minimized &&
        afterActivateRestore.visible &&
        !afterActivateRestore.destroyed,
      JSON.stringify(afterActivateRestore)
    )

    // Check 6b: Native Win32 taskbar restore (WM_CLOSE -> WM_SYSCOMMAND SC_RESTORE)
    win32.PostMessageW(BigInt(dash.hwnd), WM_CLOSE, 0n, 0n)
    await sleep(500)
    const minimizedAgain = inspectWin32Window(dash.hwnd).isMinimized
    win32.PostMessageW(BigInt(dash.hwnd), WM_SYSCOMMAND, BigInt(SC_RESTORE), 0n)
    await sleep(600)
    const afterTaskbarRestore = await inspect1.evaluate(`(() => {
      const { BrowserWindow } = process.mainModule.require('electron')
      const w = BrowserWindow.getAllWindows()[0]
      return {
        count: BrowserWindow.getAllWindows().length,
        id: w?.id ?? null,
        minimized: w?.isMinimized() ?? true,
        visible: w?.isVisible() ?? false
      }
    })()`)
    const nativeRestored = inspectWin32Window(dash.hwnd)
    check(
      '6b. Native taskbar restore (SC_RESTORE) reliably restores the minimised dashboard',
      minimizedAgain &&
        afterTaskbarRestore.count === 1 &&
        afterTaskbarRestore.id === dash.id &&
        !afterTaskbarRestore.minimized &&
        afterTaskbarRestore.visible &&
        !nativeRestored.isMinimized,
      JSON.stringify({ minimizedAgain, electron: afterTaskbarRestore, win32Minimized: nativeRestored.isMinimized })
    )

    // Check 7 (normal startup with 0 note windows)
    check(
      '7. Application remains resident with zero note windows open',
      !run1.isExited() && afterTaskbarRestore.count === 1,
      `exited=${run1.isExited()}`
    )
  } finally {
    inspect1?.close()
    if (run1) await run1.stop()
    await rm(USER_DATA_RUN1, { recursive: true, force: true }).catch(() => {})
  }

  /* ============================================================================
     RUN 2: Full interactive dashboard workflow over CDP (+ inspector for focus/resize)
     ============================================================================ */
  let run2 = null
  let inspect2 = null
  let dashCdp = null
  let panelCdp = null
  const extraCdps = []
  const created = []
  let notesDir = null
  let initialFiles = []

  try {
    log('')
    log('=== Part 2: DevPanel availability, library display, search, CRUD, updates & desktop notes ===')
    await mkdir(USER_DATA_RUN2, { recursive: true })
    run2 = spawnElectron('run2', [
      '.',
      `--user-data-dir=${USER_DATA_RUN2}`,
      `--remote-debugging-port=${CDP_PORT}`,
      '--remote-allow-origins=*',
      `--inspect=${INSPECT_PORT_RUN2}`
    ])

    inspect2 = await connectInspector(INSPECT_PORT_RUN2)
    await waitForMainWindow(inspect2)

    // Wait for both ?dashboard=1 and ?panel=1 pages to appear over CDP
    const deadline = Date.now() + 30000
    let dashTarget = null
    let panelTarget = null
    while (Date.now() < deadline) {
      try {
        const targets = await listJson(`${DEBUG_URL}/json/list`)
        dashTarget = targets.find((t) => t.type === 'page' && t.url.includes('dashboard=1'))
        panelTarget = targets.find((t) => t.type === 'page' && t.url.includes('panel=1'))
        if (dashTarget && panelTarget) break
      } catch {
        /* still starting */
      }
      await sleep(250)
    }
    if (!dashTarget) throw new Error('the dashboard page never appeared on CDP')
    if (!panelTarget) throw new Error('the DevPanel page never appeared on CDP')

    dashCdp = await Cdp.connect(dashTarget.webSocketDebuggerUrl)
    panelCdp = await Cdp.connect(panelTarget.webSocketDebuggerUrl)

    // Wait for the dashboard's initial notes:list debounce to settle
    await sleep(600)

    // Check 8: Existing DevPanel remains available
    const paths = await panelCdp.evaluate('window.devApi.getPaths()')
    const devKeys = await panelCdp.evaluate('Object.keys(window.devApi).sort().join(",")')
    check(
      '8. Existing DevPanel remains available for diagnostics alongside the dashboard',
      !!panelTarget &&
        !!paths?.notes &&
        devKeys === 'closeNote,createNote,deleteNote,flush,getPaths,getReports,listNotes,openNote',
      `notesDir=${paths?.notes}`
    )
    if (!paths?.notes) throw new Error('storage paths unavailable')
    notesDir = paths.notes
    initialFiles = await noteIdsOnDisk(notesDir)

    // Check 9 & 10 (initial library): existing notes appear in dashboard, ordered newest first
    const initialList = await dashCdp.evaluate('window.libraryApi.list("")')
    const initialDom = await readDashboardDom(dashCdp)
    check(
      '9. Existing saved notes appear in the dashboard immediately after startup',
      initialDom.title === 'Medieval Sticky Notes' &&
        initialDom.cards.length === initialList.length &&
        initialList.every((n, i) => initialDom.cards[i]?.title === n.meta.title),
      `onDisk=${initialFiles.length} listed=${initialList.length} rendered=${initialDom.cards.length}`
    )
    check(
      '10a. Initial library notes are ordered by updatedAt descending',
      isSortedNewestFirst(initialList) &&
        initialList.every((n, i) => initialDom.cards[i]?.title === n.meta.title),
      initialList.map((n) => `${n.meta.title} (${n.meta.updatedAt})`).join(' | ')
    )
    check(
      'Dashboard fits default window width without horizontal overflow',
      !initialDom.overflowX,
      `scrollWidth=${initialDom.scrollWidth} innerWidth=${initialDom.innerWidth}`
    )

    // Check 15: Creating a note from the Dashboard creates and opens *exactly one* note
    log('')
    log('=== Creating notes from the Dashboard ===')
    const idsBeforeCreate = new Set(initialList.map((n) => n.meta.id))
    const windowsBeforeCreate = await listNoteWindows(extraCdps)
    await clickByAria(dashCdp, 'Create a new note')
    await waitUntilNotBusy(dashCdp)
    await sleep(900)
    await panelCdp.evaluate('window.devApi.flush()')
    await sleep(300)

    const listAfter1 = await dashCdp.evaluate('window.libraryApi.list("")')
    const newlyCreated1 = listAfter1.filter((n) => !idsBeforeCreate.has(n.meta.id))
    const windowsAfter1 = await listNoteWindows(extraCdps)
    const domAfter1 = await readDashboardDom(dashCdp)
    const note1 = newlyCreated1[0]?.meta ?? null
    if (note1) created.push(note1.id)

    check(
      '15. Creating a note from the dashboard creates and opens exactly one note',
      newlyCreated1.length === 1 &&
        windowsAfter1.length === windowsBeforeCreate.length + 1 &&
        windowsAfter1.some((w) => w.id === note1?.id) &&
        (await exists(join(notesDir, `${note1?.id}${NOTE_SUFFIX}`))) &&
        domAfter1.cards[0]?.title === note1?.title &&
        domAfter1.cards[0]?.state === 'Open on the desktop',
      note1 ? `id=${note1.id} title="${note1.title}" state="${domAfter1.cards[0]?.state}"` : 'no note created'
    )

    // Check 26: Existing desktop attachment & note interaction still work on dashboard-created note
    const note1Win = windowsAfter1.find((w) => w.id === note1?.id)
    check(
      '26a. Newly created note is attached to the Windows desktop (progman-interactive)',
      note1Win?.state?.attachment?.attached === true &&
        note1Win?.state?.attachment?.mode === 'progman-interactive' &&
        note1Win?.state?.attachment?.interactive === true &&
        note1Win?.state?.attachment?.host === 'Progman',
      JSON.stringify(note1Win?.state?.attachment)
    )

    // Create two more notes (so we have 3 harness-owned notes for ordering, search, empty & delete)
    await sleep(500)
    await clickByAria(dashCdp, 'Create a new note')
    await waitUntilNotBusy(dashCdp)
    await sleep(700)
    const listAfter2 = await dashCdp.evaluate('window.libraryApi.list("")')
    const note2 = listAfter2.find((n) => !idsBeforeCreate.has(n.meta.id) && !created.includes(n.meta.id))?.meta
    if (note2) created.push(note2.id)

    await sleep(500)
    await clickByAria(dashCdp, 'Create a new note')
    await waitUntilNotBusy(dashCdp)
    await sleep(700)
    const listAfter3 = await dashCdp.evaluate('window.libraryApi.list("")')
    const note3 = listAfter3.find((n) => !idsBeforeCreate.has(n.meta.id) && !created.includes(n.meta.id))?.meta
    if (note3) created.push(note3.id)

    check('Three distinct harness notes exist for the remaining checks', created.length === 3, created.join(', '))
    const [titleTargetId, contentTargetId, deleteTargetId] = created

    // Give each of the three harness notes a unique title so DOM assertions are unambiguous
    const allWins = await listNoteWindows(extraCdps)
    const titleWin = allWins.find((w) => w.id === titleTargetId)
    const contentWin = allWins.find((w) => w.id === contentTargetId)
    const deleteWin = allWins.find((w) => w.id === deleteTargetId)

    const stamp = Date.now()
    const titleToken = `Grimoire${stamp}`
    const contentTitle = `Scroll${stamp}`
    const deleteTitle = `Ephemera${stamp}`

    // Rename note 2 & note 3 first, then note 1 LAST so note 1 (which was oldest) becomes newest!
    await contentWin.cdp.evaluate(`window.noteApi.rename(${JSON.stringify(contentTitle)})`)
    await sleep(250)
    await deleteWin.cdp.evaluate(`window.noteApi.rename(${JSON.stringify(deleteTitle)})`)
    await sleep(250)
    await titleWin.cdp.evaluate(`window.noteApi.rename(${JSON.stringify(titleToken)})`)
    await sleep(700)

    // Check 10b & 24: `notes:changed` refreshed the dashboard automatically and re-ordered newest first
    const domAfterRename = await readDashboardDom(dashCdp)
    const listAfterRename = await dashCdp.evaluate('window.libraryApi.list("")')
    check(
      '24. notes:changed refreshes the dashboard automatically when notes change outside it',
      domAfterRename.cards.some((c) => c.title === titleToken) &&
        domAfterRename.cards.some((c) => c.title === contentTitle) &&
        domAfterRename.cards.some((c) => c.title === deleteTitle),
      `top3=${domAfterRename.cards.slice(0, 3).map((c) => c.title).join(', ')}`
    )
    check(
      '10b. Notes re-order by updatedAt descending (most recently updated moves to top)',
      isSortedNewestFirst(listAfterRename) &&
        domAfterRename.cards[0]?.title === titleToken &&
        domAfterRename.cards[1]?.title === deleteTitle &&
        domAfterRename.cards[2]?.title === contentTitle,
      `renderedTop3=${domAfterRename.cards.slice(0, 3).map((c) => c.title).join(' > ')}`
    )

    // Write long text into contentTargetId so a unique phrase lies far past the 160-char excerpt
    log('')
    log('=== Search (titles, full content beyond excerpt, case-insensitive, clear) ===')
    const hiddenPhrase = `zephyr${stamp}`
    const longDoc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: `${'filler words '.repeat(30)}a hidden ${hiddenPhrase} in the margin` }]
        }
      ]
    }
    await contentWin.cdp.evaluate(`window.noteApi.setContent(${JSON.stringify(longDoc)})`)
    await sleep(400)
    await panelCdp.evaluate('window.devApi.flush()')
    await sleep(400)

    // Verify 26b: editing + autosaving persisted the rich-text content to disk
    const savedContentFile = await readNoteFile(notesDir, contentTargetId)
    check(
      '26b. Note editing and autosave persist the rich-text document to disk',
      JSON.stringify(savedContentFile.content).includes(hiddenPhrase),
      `title="${savedContentFile.title}"`
    )

    // Check 11: Search matches titles through the Dashboard UI
    await typeSearch(dashCdp, titleToken)
    await sleep(450)
    const domByTitle = await readDashboardDom(dashCdp)
    check(
      '11. Search matches note titles in the dashboard',
      domByTitle.cards.length === 1 && domByTitle.cards[0].title === titleToken,
      `matches=${domByTitle.cards.map((c) => c.title).join(', ')}`
    )

    // Check 12: Search matches content beyond the visible excerpt
    await typeSearch(dashCdp, hiddenPhrase)
    await sleep(450)
    const domByContent = await readDashboardDom(dashCdp)
    check(
      '12. Search matches note content beyond the visible excerpt',
      domByContent.cards.length === 1 &&
        domByContent.cards[0].title === contentTitle &&
        !domByContent.cards[0].excerpt.includes(hiddenPhrase) &&
        domByContent.cards[0].excerpt.endsWith('\u2026'),
      `title="${domByContent.cards[0]?.title}" excerpt="${domByContent.cards[0]?.excerpt}"`
    )

    // Check 13: Search is case-insensitive (both title and content) + clear empty-results message
    await typeSearch(dashCdp, hiddenPhrase.toUpperCase())
    await sleep(450)
    const domUpperContent = await readDashboardDom(dashCdp)
    await typeSearch(dashCdp, titleToken.toUpperCase())
    await sleep(450)
    const domUpperTitle = await readDashboardDom(dashCdp)
    await typeSearch(dashCdp, `NoSuchManuscript${stamp}`)
    await sleep(450)
    const domMiss = await readDashboardDom(dashCdp)
    check(
      '13. Search is case-insensitive and shows a clear message when nothing matches',
      domUpperContent.cards.length === 1 &&
        domUpperContent.cards[0].title === contentTitle &&
        domUpperTitle.cards.length === 1 &&
        domUpperTitle.cards[0].title === titleToken &&
        domMiss.cards.length === 0 &&
        typeof domMiss.noResults === 'string' &&
        domMiss.noResults.includes(`NoSuchManuscript${stamp}`),
      `noResults=${JSON.stringify(domMiss.noResults)}`
    )

    // Check 14: Clearing search restores the complete library
    await typeSearch(dashCdp, '')
    await sleep(450)
    const domCleared = await readDashboardDom(dashCdp)
    const fullCount = (await dashCdp.evaluate('window.libraryApi.list("")')).length
    check(
      '14. Clearing search restores the full library',
      domCleared.cards.length === fullCount && domCleared.noResults === null,
      `cards=${domCleared.cards.length} full=${fullCount}`
    )

    // Check 16: Opening an already-open note does not create a duplicate
    log('')
    log('=== Open, Close, Reopen, and App Residency ===')
    await clickByAria(dashCdp, `Bring "${contentTitle}" to the front`)
    await waitUntilNotBusy(dashCdp)
    await sleep(600)
    const winsForContent = (await listNoteWindows(extraCdps)).filter((w) => w.id === contentTargetId)
    check(
      '16. Opening an already-open note does not create a duplicate window',
      winsForContent.length === 1,
      `windows=${winsForContent.length}`
    )

    // Check 17: Closing a note preserves its saved file and library entry, and dashboard stays open
    const fileBeforeClose = await readNoteFile(notesDir, contentTargetId)
    await clickByAria(dashCdp, `Close "${contentTitle}"`)
    await waitUntilNotBusy(dashCdp)
    await sleep(700)
    const winsAfterClose = await listNoteWindows(extraCdps)
    const domAfterClose = await readDashboardDom(dashCdp)
    const closedCard = domAfterClose.cards.find((c) => c.title === contentTitle)
    const fileAfterClose = await readNoteFile(notesDir, contentTargetId)
    check(
      '17. Closing a note closes only its window, preserves file & entry, updates status text, and keeps dashboard open',
      !winsAfterClose.some((w) => w.id === contentTargetId) &&
        (await exists(join(notesDir, `${contentTargetId}${NOTE_SUFFIX}`))) &&
        JSON.stringify(fileAfterClose.content) === JSON.stringify(fileBeforeClose.content) &&
        closedCard?.state === 'Closed' &&
        closedCard.actions.some((a) => a.text === 'Open') &&
        !closedCard.actions.some((a) => a.text === 'Close') &&
        domAfterClose.title === 'Medieval Sticky Notes',
      JSON.stringify({
        state: closedCard?.state,
        actions: closedCard?.actions.map((a) => a.text)
      })
    )

    // Check 18: Reopening a closed note works
    await clickByAria(dashCdp, `Open "${contentTitle}"`)
    await waitUntilNotBusy(dashCdp)
    await sleep(900)
    const winsAfterReopen = await listNoteWindows(extraCdps)
    const domAfterReopen = await readDashboardDom(dashCdp)
    const reopenedCard = domAfterReopen.cards.find((c) => c.title === contentTitle)
    check(
      '18. Reopening a closed note opens its desktop window and updates status to Open on the desktop',
      winsAfterReopen.filter((w) => w.id === contentTargetId).length === 1 &&
        reopenedCard?.state === 'Open on the desktop' &&
        reopenedCard.actions.some((a) => a.text === 'Close'),
      JSON.stringify({
        state: reopenedCard?.state,
        actions: reopenedCard?.actions.map((a) => a.text)
      })
    )

    // Check 22 & 25: Empty note displays italic "Empty parchment", AND returning focus refreshes
    // the library after content edits (which intentionally do NOT broadcast notes:changed).
    log('')
    log('=== Empty-note preview and focus-backstop refresh ===')
    // Move focus to DevPanel first so focusing the Dashboard afterwards is a genuine focus transition
    await inspect2.evaluate(`(() => {
      const { BrowserWindow } = process.mainModule.require('electron')
      const panel = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('panel=1'))
      panel?.focus()
      return !!panel
    })()`)
    await sleep(250)

    const emptyDoc = { type: 'doc', content: [{ type: 'paragraph' }] }
    const reopenedWin = winsAfterReopen.find((w) => w.id === contentTargetId)
    await reopenedWin.cdp.evaluate(`window.noteApi.setContent(${JSON.stringify(emptyDoc)})`)
    await sleep(600)

    // Before focusing the dashboard, typing/content edits must NOT have pushed a live refresh
    const domBeforeFocus = await readDashboardDom(dashCdp)
    const cardBeforeFocus = domBeforeFocus.cards.find((c) => c.title === contentTitle)
    const stayedStaleBeforeFocus = cardBeforeFocus?.excerpt !== 'Empty parchment'

    // Now return focus to the Dashboard window (genuine main-process focus -> renderer window focus)
    await inspect2.evaluate(`(() => {
      const { BrowserWindow } = process.mainModule.require('electron')
      const dash = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('dashboard=1'))
      dash?.focus()
      return dash?.isFocused() ?? false
    })()`)
    await sleep(600)

    const domAfterFocus = await readDashboardDom(dashCdp)
    const cardAfterFocus = domAfterFocus.cards.find((c) => c.title === contentTitle)
    check(
      '25. Returning focus to the dashboard refreshes the library (and content edits do not poll/spam)',
      stayedStaleBeforeFocus && cardAfterFocus?.excerpt === 'Empty parchment',
      `beforeFocus="${cardBeforeFocus?.excerpt}" -> afterFocus="${cardAfterFocus?.excerpt}"`
    )
    check(
      '22. Empty notes display italic "Empty parchment"',
      cardAfterFocus?.excerpt === 'Empty parchment' &&
        cardAfterFocus?.excerptItalic === true &&
        cardAfterFocus?.excerptEmptyClass === true,
      JSON.stringify({
        excerpt: cardAfterFocus?.excerpt,
        italic: cardAfterFocus?.excerptItalic,
        emptyClass: cardAfterFocus?.excerptEmptyClass
      })
    )

    // Check 19 & 20: Deletion through Dashboard UI + native confirmation dialog
    log('')
    log('=== Deletion through the Dashboard UI and native confirmation dialog ===')
    const filesBeforeCancel = await noteIdsOnDisk(notesDir)
    await clickByAria(dashCdp, `Delete "${deleteTitle}"`)
    const escStatus = pressDialogKey(DELETE_DIALOG_TITLE, VK_ESCAPE)
    await waitUntilNotBusy(dashCdp)
    await sleep(500)
    const domAfterCancel = await readDashboardDom(dashCdp)
    check(
      '19a. Cancelling deletion with Escape preserves the note, file, and dashboard entry with no error',
      escStatus === 'SENT' &&
        (await exists(join(notesDir, `${deleteTargetId}${NOTE_SUFFIX}`))) &&
        JSON.stringify(await noteIdsOnDisk(notesDir)) === JSON.stringify(filesBeforeCancel) &&
        domAfterCancel.cards.some((c) => c.title === deleteTitle) &&
        domAfterCancel.notice === null,
      `dialog=${escStatus} notice=${JSON.stringify(domAfterCancel.notice)}`
    )

    await clickByAria(dashCdp, `Delete "${deleteTitle}"`)
    const enterStatus = pressDialogKey(DELETE_DIALOG_TITLE, VK_RETURN)
    await waitUntilNotBusy(dashCdp)
    await sleep(500)
    const domAfterEnter = await readDashboardDom(dashCdp)
    check(
      '19b. Pressing Enter defaults to Keep note and preserves the note and its file',
      enterStatus === 'SENT' &&
        (await exists(join(notesDir, `${deleteTargetId}${NOTE_SUFFIX}`))) &&
        domAfterEnter.cards.some((c) => c.title === deleteTitle) &&
        domAfterEnter.notice === null,
      `dialog=${enterStatus}`
    )

    const filesBeforeDelete = await noteIdsOnDisk(notesDir)
    await clickByAria(dashCdp, `Delete "${deleteTitle}"`)
    const confirmStatus = clickDialogButton(DELETE_DIALOG_TITLE, DELETE_BUTTON)
    await waitUntilNotBusy(dashCdp)
    await sleep(700)
    const filesAfterDelete = await noteIdsOnDisk(notesDir)
    const domAfterDelete = await readDashboardDom(dashCdp)
    check(
      '20. Confirming deletion removes the intended note, its file, and its dashboard entry',
      confirmStatus === 'CLICKED' &&
        !filesAfterDelete.includes(deleteTargetId) &&
        filesBeforeDelete.filter((id) => id !== deleteTargetId).every((id) => filesAfterDelete.includes(id)) &&
        !domAfterDelete.cards.some((c) => c.title === deleteTitle) &&
        domAfterDelete.notice === null,
      `dialog=${confirmStatus} files=${filesAfterDelete.length} (was ${filesBeforeDelete.length})`
    )

    // Verify closing ALL note windows keeps the app resident and dashboard usable
    await clickByAria(dashCdp, `Close "${titleToken}"`)
    await waitUntilNotBusy(dashCdp)
    await clickByAria(dashCdp, `Close "${contentTitle}"`)
    await waitUntilNotBusy(dashCdp)
    await sleep(600)
    const openNotesNow = await listNoteWindows(extraCdps)
    const listWhileAllClosed = await dashCdp.evaluate('window.libraryApi.list("")')
    check(
      '7b. Closing all note windows leaves the app resident and the dashboard responsive',
      !run2.isExited() && openNotesNow.length === 0 && Array.isArray(listWhileAllClosed),
      `openNotes=${openNotesNow.length} libraryCount=${listWhileAllClosed.length}`
    )

    // Verify resizing the dashboard down to compact Windows window size produces no horizontal overflow
    await inspect2.evaluate(`(() => {
      const { BrowserWindow } = process.mainModule.require('electron')
      const dash = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('dashboard=1'))
      dash?.setSize(640, 500)
      return dash?.getBounds()
    })()`)
    await sleep(400)
    const domCompact = await readDashboardDom(dashCdp)
    check(
      'Resizing dashboard to compact dimensions (640x500) keeps content accessible with no horizontal overflow',
      !domCompact.overflowX && domCompact.cards.length === listWhileAllClosed.length,
      `scrollWidth=${domCompact.scrollWidth} innerWidth=${domCompact.innerWidth}`
    )

    // Cleanup all harness-created notes
    log('')
    log('=== Cleanup: remove the notes this harness created ===')
    for (const id of created) {
      try {
        await panelCdp.evaluate(`window.devApi.deleteNote(${JSON.stringify(id)}, true)`)
      } catch {
        /* already deleted */
      }
    }
    await sleep(600)
    const finalFiles = await noteIdsOnDisk(notesDir)
    check(
      'Every note this harness created was cleaned up',
      created.every((id) => !finalFiles.includes(id)),
      `files=${finalFiles.length} (was ${initialFiles.length} at the start)`
    )
  } catch (error) {
    fail++
    log('')
    log(`=== HARNESS ERROR (Part 2): ${error instanceof Error ? error.stack : String(error)} ===`)
  } finally {
    // Safety net: if anything above threw before the explicit cleanup ran, still try to remove
    // every note this harness created. Failures (including "already deleted") are ignored, and
    // only IDs the harness itself recorded in `created` are ever touched.
    if (panelCdp) {
      for (const id of created) {
        try {
          await panelCdp.evaluate(`window.devApi.deleteNote(${JSON.stringify(id)}, true)`)
        } catch {
          /* already deleted, or the page is gone */
        }
      }
    }
    for (const cdp of extraCdps) cdp.close()
    dashCdp?.close()
    panelCdp?.close()
    inspect2?.close()
    if (run2) await run2.stop()
    await rm(USER_DATA_RUN2, { recursive: true, force: true }).catch(() => {})
  }

  /* ============================================================================
     PART 3: Built-bundle states that cannot be provoked without altering user data
     ============================================================================ */
  try {
    log('')
    log('=== Part 3: Built-bundle rendering checks (empty library, deletion failure, debounce) ===')
    const emptyRes = runRenderScenario('empty')
    check(
      '23. Empty library displays the designed medieval empty state with a Create Note action',
      emptyRes.mount?.cards?.length === 0 &&
        emptyRes.mount?.empty?.heading === 'The archive is empty' &&
        emptyRes.mount?.empty?.texts?.length >= 2 &&
        emptyRes.mount?.empty?.action === 'Create your first note',
      JSON.stringify(emptyRes.mount?.empty)
    )

    const failureRes = runRenderScenario('delete-failure')
    check(
      '21. Deletion errors are displayed clearly with retry/dismiss and the note remains listed',
      failureRes.afterDelete?.cardCount === 1 &&
        typeof failureRes.afterDelete?.surface?.notice?.text === 'string' &&
        failureRes.afterDelete.surface.notice.text.includes('EPERM: the file is locked') &&
        failureRes.afterDelete.surface.notice.actions.includes('Try again') &&
        failureRes.afterDelete.surface.notice.actions.includes('Dismiss'),
      JSON.stringify(failureRes.afterDelete?.surface?.notice)
    )

    const searchRes = runRenderScenario('search')
    check(
      'Search debounces rapid typing into one request and ignores trailing whitespace',
      JSON.stringify(searchRes.afterTyping?.newListCalls) === JSON.stringify(['grimo']) &&
        searchRes.trailingSpacesAddedCalls === 0 &&
        searchRes.notify?.listeners === 1 &&
        searchRes.notify?.newListCalls?.length === 1 &&
        searchRes.focus?.newListCalls?.length === 1,
      JSON.stringify({
        afterTyping: searchRes.afterTyping?.newListCalls,
        trailingSpacesAddedCalls: searchRes.trailingSpacesAddedCalls,
        notify: searchRes.notify,
        focus: searchRes.focus
      })
    )
  } catch (error) {
    fail++
    log('')
    log(`=== HARNESS ERROR (Part 3): ${error instanceof Error ? error.stack : String(error)} ===`)
  }

  log('')
  log(`=== SUMMARY: ${pass} passed, ${fail} failed ===`)
  await writeFile(TRANSCRIPT, `${output.join('\n')}\n`, 'utf8')
  process.exit(fail === 0 ? 0 : 1)
}

main()
