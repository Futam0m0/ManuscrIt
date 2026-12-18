import { app, BrowserWindow, ipcMain, Menu, screen } from 'electron'
import { join } from 'node:path'
import {
  attachToDesktop,
  moveByNative,
  type DesktopAttachment
} from './windows/desktopIntegration'

const NOTE_WIDTH = 320
const NOTE_HEIGHT = 240

let noteWindow: BrowserWindow | null = null
let attachment: DesktopAttachment | null = null
/** Physical pixels per CSS pixel for the display hosting the note (for dragging). */
let scaleFactor = 1

function hardenWebContents(): void {
  // Follow Electron's security checklist: the renderer must never navigate away or
  // open extra windows; it may only talk to the main process through the preload API.
  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', (event) => event.preventDefault())
  })
}

function createNoteWindow(): void {
  const display = screen.getPrimaryDisplay()
  const { x, y, width, height } = display.workArea
  scaleFactor = display.scaleFactor

  const win = new BrowserWindow({
    width: NOTE_WIDTH,
    height: NOTE_HEIGHT,
    x: Math.round(x + width * 0.2),
    y: Math.round(y + height * 0.2),
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    title: 'Medieval Sticky Note',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  })

  win.setMenu(null)

  win.once('ready-to-show', () => {
    if (win.isDestroyed()) return
    // Move the window into the Windows desktop layer, then reveal it without
    // stealing focus from whatever the user is doing.
    attachment = attachToDesktop(Buffer.from(win.getNativeWindowHandle()))
    win.webContents.send('note:attachment', attachment)
    win.showInactive()
    console.log('[medieval-sticky-notes] desktop attachment:', attachment)
  })

  win.on('closed', () => {
    noteWindow = null
  })

  noteWindow = win

  const devServerUrl = process.env['ELECTRON_RENDERER_URL']
  if (devServerUrl) {
    void win.loadURL(devServerUrl)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function registerIpc(): void {
  ipcMain.on('note:close', () => {
    noteWindow?.close()
  })

  ipcMain.on('note:move-by', (_event, delta: { dx: number; dy: number }) => {
    if (!noteWindow || noteWindow.isDestroyed()) return
    // Renderer deltas are CSS pixels; Win32 works in physical pixels.
    const dx = Math.round(delta.dx * scaleFactor)
    const dy = Math.round(delta.dy * scaleFactor)
    if (dx === 0 && dy === 0) return
    moveByNative(Buffer.from(noteWindow.getNativeWindowHandle()), dx, dy)
  })

  ipcMain.handle('note:get-attachment', () => attachment)
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null)
  hardenWebContents()
  registerIpc()
  createNoteWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createNoteWindow()
  })
})

app.on('window-all-closed', () => {
  app.quit()
})
