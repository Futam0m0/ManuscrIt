/**
 * Windows desktop layer integration (Win32).
 *
 * Isolated on purpose: everything that touches the Windows shell hierarchy lives in
 * this file, so it can be replaced (or mocked on other platforms) without touching
 * the rest of the application.
 *
 * Background
 * ----------
 * On Windows the desktop is owned by the "Progman" top-level window, which sits at
 * the very bottom of the z-order (behind every normal application window). The
 * desktop icons themselves live in a "SHELLDLL_DefView" child that hosts a
 * full-screen "SysListView32". The wallpaper is drawn by a "WorkerW" window.
 *
 * Two placement strategies were investigated for Phase 1:
 *
 *   1. Wallpaper layer ("behind icons") - send Progman the undocumented message
 *      0x052C (on Windows 11 24H2+ with wParam=0xD, lParam=1) to spawn a wallpaper
 *      WorkerW, then SetParent into it. The note renders on the wallpaper *behind*
 *      the icon list.
 *      RESULT: the icon host (SHELLDLL_DefView/SysListView32) covers the whole
 *      desktop and swallows every mouse message, so a window parented behind it is
 *      NOT interactive. This was verified with WindowFromPoint on this machine.
 *
 *   2. Progman child above the icon host (selected default) - SetParent straight to
 *      Progman and raise the note above the icon list with SetWindowPos(HWND_TOP).
 *      The note is still inside the desktop window, so it stays behind every normal
 *      application window and remains on screen when the desktop is shown, but it is
 *      drawn on top of the icon list and therefore receives mouse input.
 *      RESULT: interactive (clicks/drag work) while still behaving like part of the
 *      desktop.
 *
 * The default is strategy 2. Strategy 1 can be re-selected for comparison by setting
 * the environment variable MSN_DESKTOP_LAYER=behind-icons.
 *
 * This module deliberately does NOT use Electron's `alwaysOnTop`, does not touch
 * Explorer processes, and does not use shell hooks.
 */

import koffi from 'koffi'

export type DesktopMode =
  | 'progman-interactive' // default: child of Progman, above the icon host -> clickable
  | 'progman-child-workerw' // 24H2+: wallpaper WorkerW child of Progman (behind icons)
  | 'workerw-classic' // pre-24H2: top-level WorkerW behind the icon host (behind icons)
  | 'defview-host' // diagnostic: parented to the icon host itself
  | 'unsupported-platform'
  | 'failed'

export interface DesktopAttachment {
  attached: boolean
  mode: DesktopMode
  /** Class name of the window we parented to (best effort). */
  host: string | null
  /** Hex handle of the parent, for diagnostics. */
  hostHandle: string | null
  /** True when the note is interactive (not hidden behind the icon list). */
  interactive: boolean
  error?: string
}

// --- Win32 message / style constants ---------------------------------------

const WM_SPAWN_WORKER = 0x052c
const SMTO_NORMAL = 0x0000
const GWL_STYLE = -16
const GWL_EXSTYLE = -20
const WS_CHILD = 0x40000000
const WS_POPUP = 0x80000000
const WS_VISIBLE = 0x10000000
const WS_EX_LAYERED = 0x00080000 // required for Progman children to composite
/**
 * "Never take the keyboard when clicked". Phase 8B removed this from a note window: it is
 * what stopped a real click from giving the note keyboard focus (the click reached the
 * renderer but Windows never made the note active). It is kept here so a stale value written
 * by an earlier build is explicitly cleared when a note is attached (see `attachToDesktop`).
 * The "do not steal focus on show" requirement is met by `showInactive()` instead.
 */
const WS_EX_NOACTIVATE = 0x08000000
const WS_EX_TOOLWINDOW = 0x00000080 // keep out of the taskbar / alt-tab
const SWP_NOMOVE = 0x0002
const SWP_NOSIZE = 0x0001
const SWP_NOZORDER = 0x0004
const SWP_NOACTIVATE = 0x0010
const SWP_FRAMECHANGED = 0x0020
/** HWND_TOP: insert at the top of the (parent's) z-order. */
const HWND_TOP = null
/** Pseudohandle for DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2. */
const DPI_PER_MONITOR_V2 = -4n
const ERROR_INVALID_STATE = 5023

type Handle = bigint | number | null

// --- koffi bindings (lazy) --------------------------------------------------

interface Win32 {
  FindWindowW: (cls: string | null, win: string | null) => Handle
  FindWindowExW: (
    parent: Handle,
    childAfter: Handle,
    cls: string | null,
    win: string | null
  ) => Handle
  EnumWindows: (cb: (hwnd: Handle) => boolean, lParam: number) => boolean
  GetParent: (hwnd: Handle) => Handle
  SetParent: (child: Handle, newParent: Handle) => Handle
  GetWindowLongPtrW: (hwnd: Handle, index: number) => Handle
  SetWindowLongPtrW: (hwnd: Handle, index: number, value: Handle) => Handle
  SetWindowPos: (
    hwnd: Handle,
    after: Handle,
    x: number,
    y: number,
    cx: number,
    cy: number,
    flags: number
  ) => boolean
  GetWindowRect: (hwnd: Handle, rect: { left: number; top: number; right: number; bottom: number }) => boolean
  ScreenToClient: (hwnd: Handle, point: { x: number; y: number }) => boolean
  SendMessageTimeoutW: (
    hwnd: Handle,
    msg: number,
    wParam: bigint,
    lParam: bigint,
    flags: number,
    timeout: number,
    result: null
  ) => Handle
  IsWindow: (hwnd: Handle) => boolean
  GetLastError: () => number
  SetThreadDpiAwarenessContext: (context: Handle) => Handle
  /** Phase 8B keyboard-focus primitives (see `focusNoteWindow`). */
  GetForegroundWindow: () => Handle
  SetForegroundWindow: (hwnd: Handle) => boolean
  GetFocus: () => Handle
  SetFocus: (hwnd: Handle) => Handle
  GetWindowThreadProcessId: (hwnd: Handle, processIdOut: null) => number
  GetCurrentThreadId: () => number
  AttachThreadInput: (idAttach: number, idAttachTo: number, attach: number) => boolean
}

let win32: Win32 | null = null

function loadWin32(): Win32 {
  if (win32) return win32

  const user32 = koffi.load('user32.dll')
  const kernel32 = koffi.load('kernel32.dll')
  const RECT = koffi.struct('RECT', {
    left: 'long',
    top: 'long',
    right: 'long',
    bottom: 'long'
  })
  const POINT = koffi.struct('POINT', { x: 'long', y: 'long' })
  // A callback prototype is required so koffi accepts a JS function for EnumWindows.
  const EnumWindowsProc = koffi.proto(
    'bool __stdcall EnumWindowsProc(void *hwnd, intptr_t lParam)'
  )

  // RECT/POINT/EnumWindowsProc are referenced so koffi registers them even though
  // only the type names appear inside the signatures below.
  void RECT
  void POINT
  void EnumWindowsProc

  win32 = {
    FindWindowW: user32.func(
      'void *__stdcall FindWindowW(str16 lpClassName, str16 lpWindowName)'
    ),
    FindWindowExW: user32.func(
      'void *__stdcall FindWindowExW(void *hWndParent, void *hWndChildAfter, str16 lpszClass, str16 lpszWindow)'
    ),
    EnumWindows: user32.func(
      'bool __stdcall EnumWindows(EnumWindowsProc *lpEnumFunc, intptr_t lParam)'
    ),
    GetParent: user32.func('void *__stdcall GetParent(void *hWnd)'),
    SetParent: user32.func('void *__stdcall SetParent(void *hWndChild, void *hWndNewParent)'),
    GetWindowLongPtrW: user32.func('intptr_t __stdcall GetWindowLongPtrW(void *hWnd, int nIndex)'),
    SetWindowLongPtrW: user32.func(
      'intptr_t __stdcall SetWindowLongPtrW(void *hWnd, int nIndex, intptr_t dwNewLong)'
    ),
    SetWindowPos: user32.func(
      'bool __stdcall SetWindowPos(void *hWnd, void *hWndInsertAfter, int X, int Y, int cx, int cy, uint32_t uFlags)'
    ),
    GetWindowRect: user32.func(
      'bool __stdcall GetWindowRect(void *hWnd, _Out_ RECT *lpRect)'
    ),
    ScreenToClient: user32.func('bool __stdcall ScreenToClient(void *hWnd, _Inout_ POINT *lpPoint)'),
    SendMessageTimeoutW: user32.func(
      'void *__stdcall SendMessageTimeoutW(void *hWnd, uint32_t Msg, uintptr_t wParam, intptr_t lParam, uint32_t fuFlags, uint32_t uTimeout, _Out_ uintptr_t *lpdwResult)'
    ),
    IsWindow: user32.func('bool __stdcall IsWindow(void *hWnd)'),
    GetLastError: kernel32.func('uint32_t __stdcall GetLastError()'),
    SetThreadDpiAwarenessContext: user32.func(
      'intptr_t __stdcall SetThreadDpiAwarenessContext(intptr_t value)'
    ),
    // Phase 8B keyboard-focus primitives. `GetWindowThreadProcessId` is called with a null
    // process-id out-pointer, which is allowed: only the owning thread id is wanted.
    GetForegroundWindow: user32.func('void *__stdcall GetForegroundWindow()'),
    SetForegroundWindow: user32.func('bool __stdcall SetForegroundWindow(void *hWnd)'),
    GetFocus: user32.func('void *__stdcall GetFocus()'),
    SetFocus: user32.func('void *__stdcall SetFocus(void *hWnd)'),
    GetWindowThreadProcessId: user32.func(
      'uint32_t __stdcall GetWindowThreadProcessId(void *hWnd, _Out_ uint32_t *lpdwProcessId)'
    ),
    GetCurrentThreadId: kernel32.func('uint32_t __stdcall GetCurrentThreadId()'),
    AttachThreadInput: user32.func(
      'bool __stdcall AttachThreadInput(uint32_t idAttach, uint32_t idAttachTo, int fAttach)'
    )
  } as unknown as Win32

  return win32
}

// --- helpers ----------------------------------------------------------------

function toBig(h: Handle): bigint {
  if (h === null) return 0n
  return typeof h === 'bigint' ? h : BigInt(h)
}

function isNull(h: Handle): boolean {
  return toBig(h) === 0n
}

function hex(h: Handle): string {
  return '0x' + toBig(h).toString(16)
}

/** Decode the HWND pointer out of an Electron `getNativeWindowHandle()` buffer. */
function bufferToHwnd(handle: Buffer): bigint {
  return process.arch === 'ia32' ? BigInt(handle.readUInt32LE(0)) : handle.readBigUInt64LE(0)
}

function isSupported(): boolean {
  return process.platform === 'win32'
}

// --- desktop hierarchy discovery -------------------------------------------

interface DesktopHost {
  host: Handle
  mode: DesktopMode
  hostClass: string
  /** Whether the note must be raised above the desktop icon list to be clickable. */
  raiseAboveIcons: boolean
}

/** Ask Explorer to create the wallpaper WorkerW layer (strategy 1). */
function spawnWallpaperLayer(progman: Handle): void {
  const api = loadWin32()
  // 24H2+ requires wParam = 0xD, lParam = 1; the classic (0, 0) form is kept as a
  // fallback for older builds where it still works.
  api.SendMessageTimeoutW(progman, WM_SPAWN_WORKER, 0xdn, 1n, SMTO_NORMAL, 1000, null)
  api.SendMessageTimeoutW(progman, WM_SPAWN_WORKER, 0n, 0n, SMTO_NORMAL, 1000, null)
}

/** Top-level window that contains the desktop icon list (SHELLDLL_DefView). */
function findDefViewHost(): Handle {
  const api = loadWin32()
  let found: Handle = null
  api.EnumWindows((hwnd) => {
    const defView = api.FindWindowExW(hwnd, null, 'SHELLDLL_DefView', null)
    if (!isNull(defView)) {
      found = hwnd
      return false // stop enumerating
    }
    return true
  }, 0)
  return found
}

/**
 * Locate the wallpaper host for strategy 1 ("behind icons"), handling both the
 * classic and the Windows 11 24H2+ desktop layouts.
 */
function resolveWallpaperHost(progman: Handle): DesktopHost {
  const api = loadWin32()
  const defViewHost = findDefViewHost()

  if (!isNull(defViewHost)) {
    const hostIsProgman = toBig(defViewHost) === toBig(progman)
    if (!hostIsProgman) {
      // Classic layout: the icon host is its own top-level WorkerW. The wallpaper
      // layer is the next top-level WorkerW in z-order.
      const worker = api.FindWindowExW(null, defViewHost, 'WorkerW', null)
      if (!isNull(worker)) {
        return { host: worker, mode: 'workerw-classic', hostClass: 'WorkerW', raiseAboveIcons: false }
      }
      return { host: defViewHost, mode: 'defview-host', hostClass: 'DefView-host', raiseAboveIcons: false }
    }
    // 24H2+: the icons live inside Progman. The wallpaper layer is a WorkerW child
    // of Progman, below the icons.
    const worker = api.FindWindowExW(progman, null, 'WorkerW', null)
    if (!isNull(worker)) {
      return {
        host: worker,
        mode: 'progman-child-workerw',
        hostClass: 'WorkerW',
        raiseAboveIcons: false
      }
    }
  }

  // No wallpaper layer found (unusual). Fall back to Progman itself.
  return { host: progman, mode: 'progman-interactive', hostClass: 'Progman', raiseAboveIcons: true }
}

/** The selected strategy: interactive (default) or behind the icons. */
function resolveDesktopHost(progman: Handle): DesktopHost {
  const layer = process.env['MSN_DESKTOP_LAYER']

  if (layer === 'behind-icons') {
    spawnWallpaperLayer(progman)
    return resolveWallpaperHost(progman)
  }

  // Default: a Progman child raised above the icon list, so the note is clickable
  // while still living inside the desktop window (behind every normal window).
  return {
    host: progman,
    mode: 'progman-interactive',
    hostClass: 'Progman',
    raiseAboveIcons: true
  }
}

// --- public API -------------------------------------------------------------

/**
 * Re-parent an Electron window's HWND into the Windows desktop so it renders on the
 * desktop and stays behind normal application windows, while remaining interactive.
 *
 * @param nativeHandle buffer returned by `BrowserWindow.getNativeWindowHandle()`
 */
export function attachToDesktop(nativeHandle: Buffer): DesktopAttachment {
  if (!isSupported()) {
    return {
      attached: false,
      mode: 'unsupported-platform',
      host: null,
      hostHandle: null,
      interactive: false,
      error: `desktop layer integration is Windows-only (running on ${process.platform})`
    }
  }

  try {
    const api = loadWin32()
    const hwnd = bufferToHwnd(nativeHandle)

    const progman = api.FindWindowW('Progman', null)
    if (isNull(progman)) {
      throw new Error('Progman window not found (is Explorer running?)')
    }

    const target = resolveDesktopHost(progman)

    if (!api.IsWindow(target.host)) {
      throw new Error('resolved desktop host is no longer a valid window')
    }

    // Electron creates the window as a top-level popup. Win32 will not accept it as
    // a child until the style actually says so, so drop WS_POPUP and add WS_CHILD
    // (keeping WS_VISIBLE) before re-parenting. Running the thread as per-monitor
    // DPI aware keeps the coordinates we compute later consistent on scaled displays.
    api.SetThreadDpiAwarenessContext(DPI_PER_MONITOR_V2)

    const style = toBig(api.GetWindowLongPtrW(hwnd, GWL_STYLE))
    api.SetWindowLongPtrW(
      hwnd,
      GWL_STYLE,
      (style & ~BigInt(WS_POPUP)) | BigInt(WS_CHILD) | BigInt(WS_VISIBLE)
    )

    // A child of Progman only composites on 24H2+ if it is layered, and it should never
    // appear in the taskbar (WS_EX_TOOLWINDOW). It is deliberately *not* WS_EX_NOACTIVATE:
    // that style is exactly what stopped a real click from giving the note the keyboard
    // (Phase 8A2), so it is cleared rather than set, and a stale value from an earlier build
    // is removed too. Showing a note still must not steal focus - that is `showInactive()`'s
    // job now, not a permanently non-activatable window's.
    const exStyle = toBig(api.GetWindowLongPtrW(hwnd, GWL_EXSTYLE))
    api.SetWindowLongPtrW(
      hwnd,
      GWL_EXSTYLE,
      (exStyle & ~BigInt(WS_EX_NOACTIVATE)) | BigInt(WS_EX_LAYERED) | BigInt(WS_EX_TOOLWINDOW)
    )

    api.SetParent(hwnd, target.host)
    const setParentError = api.GetLastError()

    // SetParent keeps the window's screen rectangle; confirm the parent took effect.
    const actualParent = api.GetParent(hwnd)
    const attached = toBig(actualParent) === toBig(target.host)

    if (!attached) {
      return {
        attached: false,
        mode: 'failed',
        host: target.hostClass,
        hostHandle: hex(target.host),
        interactive: false,
        error:
          setParentError !== 0
            ? `SetParent failed (GetLastError=${setParentError}${
                setParentError === ERROR_INVALID_STATE ? ' ERROR_INVALID_STATE' : ''
              })`
            : 'SetParent did not reparent the window'
      }
    }

    // For the interactive strategy, raise the note above the desktop icon list.
    // Because the parent is Progman (the bottom-most top-level window) this keeps the
    // note behind every normal application window while making it clickable. For the
    // "behind icons" strategy, leave the z-order untouched.
    const flags =
      SWP_NOMOVE |
      SWP_NOSIZE |
      SWP_NOACTIVATE |
      SWP_FRAMECHANGED |
      (target.raiseAboveIcons ? 0 : SWP_NOZORDER)
    api.SetWindowPos(hwnd, target.raiseAboveIcons ? HWND_TOP : null, 0, 0, 0, 0, flags)

    return {
      attached: true,
      mode: target.mode,
      host: target.hostClass,
      hostHandle: hex(target.host),
      interactive: target.raiseAboveIcons
    }
  } catch (error) {
    return {
      attached: false,
      mode: 'failed',
      host: null,
      hostHandle: null,
      interactive: false,
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

/**
 * Move an attached window by a screen-space delta.
 *
 * Once a window is a child of the desktop, `SetWindowPos` interprets coordinates
 * relative to its parent, so the screen-space delta has to be converted with
 * `ScreenToClient` first.
 */
export function moveByNative(nativeHandle: Buffer, dx: number, dy: number): void {
  if (!isSupported()) return
  const api = loadWin32()
  const hwnd = bufferToHwnd(nativeHandle)

  const rect = { left: 0, top: 0, right: 0, bottom: 0 }
  if (!api.GetWindowRect(hwnd, rect)) return

  let x = rect.left + dx
  let y = rect.top + dy

  const parent = api.GetParent(hwnd)
  if (!isNull(parent)) {
    const point = { x, y }
    api.ScreenToClient(parent, point)
    x = point.x
    y = point.y
  }

  api.SetWindowPos(hwnd, null, x, y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE)
}

/** Screen-space rectangle, in physical pixels, as reported by Win32. */
export interface NativeBounds {
  left: number
  top: number
  right: number
  bottom: number
}

/**
 * Read a window's real rectangle straight from Win32.
 *
 * Used as the authoritative source during a resize drag and to keep the in-memory
 * note model in sync, since the note lives in the desktop layer and Electron's own
 * cached bounds are not reliable for a `Progman` child.
 *
 * @param nativeHandle buffer returned by `BrowserWindow.getNativeWindowHandle()`
 */
export function getBoundsNative(nativeHandle: Buffer): NativeBounds | null {
  if (!isSupported()) return null
  const api = loadWin32()
  const hwnd = bufferToHwnd(nativeHandle)

  const rect = { left: 0, top: 0, right: 0, bottom: 0 }
  if (!api.GetWindowRect(hwnd, rect)) return null
  return rect
}

/**
 * Set a window's position and size in screen-space physical pixels.
 *
 * Like {@link moveByNative}, the coordinates are converted to the parent's client
 * space first, because a desktop-layer note is a child of `Progman` and
 * `SetWindowPos` interprets `X`/`Y` relative to the parent.
 *
 * @param nativeHandle buffer returned by `BrowserWindow.getNativeWindowHandle()`
 */
export function setBoundsNative(
  nativeHandle: Buffer,
  x: number,
  y: number,
  width: number,
  height: number
): void {
  if (!isSupported()) return
  const api = loadWin32()
  const hwnd = bufferToHwnd(nativeHandle)

  let px = Math.round(x)
  let py = Math.round(y)

  const parent = api.GetParent(hwnd)
  if (!isNull(parent)) {
    const point = { x: px, y: py }
    api.ScreenToClient(parent, point)
    px = point.x
    py = point.y
  }

  api.SetWindowPos(hwnd, null, px, py, Math.round(width), Math.round(height), SWP_NOZORDER | SWP_NOACTIVATE)
}

/** What {@link focusNoteWindow} managed to do, for logging and diagnostics. */
export interface FocusResult {
  /** True when the note's GUI thread now owns the keyboard focus. */
  focused: boolean
  /** Hex handle of the foreground window after the attempt (for diagnostics). */
  foreground: string | null
  error?: string
}

/**
 * Give a note the keyboard, in response to a genuine click on it (Phase 8B).
 *
 * Why this is needed
 * ------------------
 * A note is a `WS_CHILD` of `Progman`. When the user clicks it, `WindowFromPoint` routes the
 * mouse message to the note (so the renderer really receives the click), but the note lives
 * *inside* the desktop window, so the click does not activate the note: with the old
 * `WS_EX_NOACTIVATE` style it activated nothing at all, and even without it Windows would
 * activate `Progman` (the desktop). Windows delivers real keystrokes to the **foreground /
 * active** window only, so although the click reached the note, nothing the user typed ever
 * did. Phase 8A2 proved that explicitly focusing the note - while it stays a `Progman` child -
 * is what makes typing work (`SetForegroundWindow` + `SetFocus`), and that un-parenting the
 * note is *not* required.
 *
 * The restriction this works around
 * ---------------------------------
 * `SetForegroundWindow` normally fails unless the calling process already owns the foreground.
 * The documented way to lift that is `AttachThreadInput`: joining our input queue to the
 * foreground window's thread for the duration of the call lets `SetForegroundWindow` and
 * `SetFocus` succeed. The attachment is undone immediately afterwards, so the two threads are
 * never left coupled. Nothing here changes the note's parent, its z-order or its styles, so the
 * note stays a desktop child, behind normal windows, and never becomes always-on-top.
 *
 * This is only ever called in response to a real pointer-down inside an exposed note (see the
 * `note:focus` IPC), never on show/open, so opening a note cannot steal focus.
 *
 * @param nativeHandle buffer returned by `BrowserWindow.getNativeWindowHandle()`
 */
export function focusNoteWindow(nativeHandle: Buffer): FocusResult {
  if (!isSupported()) return { focused: false, foreground: null }

  // Both are needed by the `finally` below, so they are declared before the `try`: our queue
  // must be separated again on every path once it has been joined.
  let api: Win32 | null = null
  let currentThread = 0
  let attachedThread = 0

  try {
    api = loadWin32()
    const hwnd = bufferToHwnd(nativeHandle)
    if (isNull(hwnd) || !api.IsWindow(hwnd)) {
      return { focused: false, foreground: null, error: 'the note window is gone' }
    }

    currentThread = api.GetCurrentThreadId()
    const foregroundBefore = api.GetForegroundWindow()

    // Join the foreground thread's input queue (if it is a different one) so the two calls
    // below are allowed to move the foreground and the keyboard focus to the note. Only when
    // this actually succeeds is `attachedThread` set, so the `finally` below detaches exactly
    // the thread it joined and never a thread that was not joined.
    if (!isNull(foregroundBefore)) {
      const foregroundThread = api.GetWindowThreadProcessId(foregroundBefore, null)
      if (foregroundThread !== 0 && foregroundThread !== currentThread) {
        if (api.AttachThreadInput(foregroundThread, currentThread, 1)) attachedThread = foregroundThread
      }
    }

    api.SetForegroundWindow(hwnd)
    api.SetFocus(hwnd)
    // Read the focus while the queues are still joined; afterwards our queue is on its own
    // again and `GetFocus` would report that queue's (empty) focus instead.
    const focused = api.GetFocus()

    // `SetForegroundWindow`/`SetFocus` were only *called*; `GetFocus` is the definitive check
    // that the note actually holds the keyboard. A call that did not take effect is a failure,
    // not a success, and is reported as such.
    const foreground = hex(api.GetForegroundWindow())
    return toBig(focused) === toBig(hwnd)
      ? { focused: true, foreground }
      : {
          focused: false,
          foreground,
          error: 'the note did not take the keyboard focus'
        }
  } catch (error) {
    return {
      focused: false,
      foreground: null,
      error: error instanceof Error ? error.message : String(error)
    }
  } finally {
    // Re-separate the queues whenever they were joined, even if one of the focus calls above
    // threw, so the two threads are never left attached.
    if (api && attachedThread !== 0) api.AttachThreadInput(attachedThread, currentThread, 0)
  }
}
