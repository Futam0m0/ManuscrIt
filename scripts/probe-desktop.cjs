/**
 * Standalone investigation tool for the Windows desktop shell hierarchy.
 *
 * It does not need Electron: it drives user32.dll directly through koffi and prints
 * the desktop window tree before and after Explorer is asked to split the desktop.
 * Run it with:  npm run probe
 *
 * The output is the raw evidence behind the "Windows desktop hierarchy" section of
 * PHASE1_REPORT.md.
 */
const os = require('node:os')
const koffi = require('koffi')

const user32 = koffi.load('user32.dll')

const EnumWindowsProc = koffi.proto('bool __stdcall EnumWindowsProc(void *hwnd, intptr_t lParam)')

const FindWindowW = user32.func('void *__stdcall FindWindowW(str16 cls, str16 win)')
const FindWindowExW = user32.func(
  'void *__stdcall FindWindowExW(void *parent, void *childAfter, str16 cls, str16 win)'
)
const EnumWindows = user32.func('bool __stdcall EnumWindows(EnumWindowsProc *cb, intptr_t lParam)')
const GetParent = user32.func('void *__stdcall GetParent(void *hwnd)')
const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(void *hwnd)')
const GetClassNameW = user32.func('int __stdcall GetClassNameW(void *hwnd, char16_t *buf, int max)')
const SendMessageTimeoutW = user32.func(
  'void *__stdcall SendMessageTimeoutW(void *hwnd, uint32_t msg, uintptr_t wParam, intptr_t lParam, uint32_t flags, uint32_t timeout, uintptr_t *result)'
)

const WINDOW_CLASS_BUFFER = 256

function isNull(handle) {
  return handle === null || (typeof handle === 'bigint' ? handle === 0n : handle === 0)
}

function hex(handle) {
  if (isNull(handle)) return '0x0'
  return '0x' + (typeof handle === 'bigint' ? handle : BigInt(handle)).toString(16)
}

function className(handle) {
  if (isNull(handle)) return '(null)'
  const buffer = Buffer.alloc(WINDOW_CLASS_BUFFER * 2)
  const length = GetClassNameW(handle, buffer, WINDOW_CLASS_BUFFER)
  if (length <= 0) return '(unknown)'
  return buffer.toString('utf16le', 0, length * 2)
}

function topLevelWindows() {
  const rows = []
  EnumWindows((hwnd) => {
    rows.push({
      hwnd,
      cls: className(hwnd),
      visible: IsWindowVisible(hwnd),
      defView: FindWindowExW(hwnd, null, 'SHELLDLL_DefView', null)
    })
    return true
  }, 0)
  return rows
}

function dumpDesktopTree(label) {
  console.log(`\n=== ${label} ===`)
  const progman = FindWindowW('Progman', null)
  console.log(`Progman            : ${hex(progman)}`)

  console.log('Progman children   :')
  let child = FindWindowExW(progman, null, null, null)
  if (isNull(child)) console.log('  (none)')
  while (!isNull(child)) {
    console.log(`  - ${className(child)} ${hex(child)}`)
    child = FindWindowExW(progman, child, null, null)
  }

  console.log('Top-level window classes of interest:')
  for (const row of topLevelWindows()) {
    if (row.cls !== 'Progman' && row.cls !== 'WorkerW') continue
    const hasIcons = !isNull(row.defView)
    console.log(
      `  - ${row.cls.padEnd(10)} ${hex(row.hwnd)}  visible=${row.visible ? 'yes' : 'no'}` +
        `  contains SHELLDLL_DefView=${hasIcons ? 'YES (icon host)' : 'no'}`
    )
  }

  const defView = FindWindowExW(progman, null, 'SHELLDLL_DefView', null)
  const anyDefView =
    !isNull(defView) ||
    topLevelWindows().some((row) => !isNull(row.defView))
  const defViewParent = isNull(defView) ? null : GetParent(defView)
  console.log(`SHELLDLL_DefView found inside Progman: ${isNull(defView) ? 'no' : 'yes'}`)
  if (!isNull(defViewParent)) {
    console.log(`  -> its parent class: ${className(defViewParent)} ${hex(defViewParent)}`)
  }
  console.log(`SHELLDLL_DefView reachable at all   : ${anyDefView ? 'yes' : 'no'}`)
}

function requestWallpaperLayer() {
  const progman = FindWindowW('Progman', null)
  if (isNull(progman)) {
    console.log('Progman not found - is Explorer running?')
    return
  }
  console.log('\nSending 0x052C to Progman ...')
  console.log('  wParam=0xD lParam=1 (Windows 11 24H2+ form)')
  SendMessageTimeoutW(progman, 0x052c, 0xdn, 1n, 0x0000, 1000, null)
  console.log('  wParam=0x0 lParam=0 (classic form)')
  SendMessageTimeoutW(progman, 0x052c, 0n, 0n, 0x0000, 1000, null)
}

console.log('Medieval Sticky Notes - desktop hierarchy probe')
console.log(`Platform : ${process.platform} ${os.arch()}   (node ${process.version})`)
console.log(`OS kernel: ${os.release()}`)
console.log(`OS build : ${os.version ? os.version() : 'n/a'}`)

dumpDesktopTree('BEFORE 0x052C')
requestWallpaperLayer()
dumpDesktopTree('AFTER 0x052C')
console.log('\nDone.')
