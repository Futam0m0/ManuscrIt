/**
 * The dashboard window: the application's one ordinary window.
 *
 * Every other window here is unusual. A note is a frameless, transparent parchment that is
 * attached to the Windows desktop, and the development panel is a temporary testing aid.
 * The dashboard is the opposite: a normal, framed, resizable window with a native Windows
 * title bar, listed on the taskbar, showing the user's library of notes.
 *
 * It is a singleton. `openDashboard()` focuses the window that already exists rather than
 * building a second one, so the `activate` event, a taskbar click and a menu action can
 * never produce two libraries.
 *
 * Its close button minimises rather than destroys (see the `close` handler). The application
 * is deliberately resident - Phase 2 made it stay alive after the last note closes - so the
 * dashboard is a *view* of the library, not the process's lifetime. The X hides it to the
 * taskbar; the taskbar button (which arrives as `activate`) brings it back.
 *
 * Deliberately absent: `attachToDesktop`, `alwaysOnTop`, `skipTaskbar`, `frame: false` and
 * `transparent: true`. Those belong to note windows; none of them may leak into the
 * dashboard, which has to behave like an ordinary application window.
 */
import { BrowserWindow } from 'electron'
import { join } from 'node:path'

/** The single dashboard window, or `null` when there is none. */
let dashboard: BrowserWindow | null = null

/**
 * True once the application is definitely quitting.
 *
 * The `close` handler below turns the X into "minimise", which is right for someone tidying
 * their screen but wrong during shutdown, when the window really must close. The main process
 * calls {@link releaseDashboard} on `before-quit`, before its final `app.quit()`.
 */
let allowClose = false

/** The query string that selects the dashboard inside the shared renderer bundle. */
export const DASHBOARD_QUERY = 'dashboard=1'

/** Whether a usable dashboard window currently exists. */
export function isDashboardOpen(): boolean {
  return dashboard !== null && !dashboard.isDestroyed()
}

/** How {@link openDashboard} should present the window. */
export interface OpenDashboardOptions {
  /**
   * Whether the dashboard may take focus. Defaults to `true`, which preserves the behaviour a
   * manual launch, a taskbar click and a second launch have always had.
   *
   * A Windows sign-in launch passes `false`, so the library opens for the user to find without
   * pulling the keyboard away from whatever they were already doing (Phase 9B1).
   */
  focus?: boolean
}

/**
 * Show the dashboard, creating it the first time.
 *
 * When the window already exists it is restored from the taskbar and focused, which makes
 * this function double as the `activate` handler and as "bring the library to the front".
 * Calling it when the dashboard is already focused is harmless.
 *
 * With `focus: false` the window is shown *inactively* instead: it appears without being
 * activated, whether it is being created or was already open. That is the sign-in path.
 */
export function openDashboard(options: OpenDashboardOptions = {}): void {
  const focus = options.focus ?? true

  if (isDashboardOpen()) {
    const existing = dashboard as BrowserWindow
    if (existing.isMinimized()) existing.restore()
    if (focus) {
      existing.show()
      existing.focus()
    } else {
      existing.showInactive()
    }
    return
  }

  const window = new BrowserWindow({
    width: 1000,
    height: 720,
    // Small enough to be usable on a modest screen, large enough that the grid of notes
    // still reads. The layout itself has no fixed columns, so the window can be dragged
    // much smaller without anything overflowing.
    minWidth: 620,
    minHeight: 460,
    title: 'Medieval Sticky Notes',
    // Parchment-coloured so the first paint is already the right colour, and never a white
    // flash. The renderer paints its own background on top of this.
    backgroundColor: '#e9d8ac',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  window.setMenu(null)
  window.on('page-title-updated', (event) => event.preventDefault())
  window.once('ready-to-show', () => {
    if (focus) window.show()
    else window.showInactive()
  })

  // The native X minimises instead of closing: the app stays resident and the taskbar button
  // - which arrives at the main process as `activate` - restores and focuses the window.
  window.on('close', (event) => {
    if (allowClose) return
    event.preventDefault()
    window.minimize()
  })

  window.on('closed', () => {
    dashboard = null
  })

  const devServerUrl = process.env['ELECTRON_RENDERER_URL']
  if (devServerUrl) {
    void window.loadURL(`${devServerUrl}?${DASHBOARD_QUERY}`)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'), {
      query: { dashboard: '1' }
    })
  }

  dashboard = window
}

/**
 * Let the dashboard close for real. Called once the application is certainly quitting, so a
 * shutdown is not turned into a minimise forever.
 */
export function releaseDashboard(): void {
  allowClose = true
}
