/**
 * Note window manager (Electron main process).
 *
 * Owns the lifecycle of every note: creating a `BrowserWindow` per note, tracking its
 * id, keeping the in-memory {@link NoteData} model in sync with the real Win32
 * rectangle, and routing moves / resizes to `desktopIntegration.ts`.
 *
 * No Win32 details live here - this module only speaks in CSS pixels and delegates the
 * desktop-layer work. The renderer never talks to Win32 either; it only sends pointer
 * deltas over the preload bridge.
 */

import { BrowserWindow, screen } from 'electron'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import {
  attachToDesktop,
  getBoundsNative,
  moveByNative,
  setBoundsNative,
  type DesktopAttachment
} from './desktopIntegration'
import {
  DEFAULT_NOTE_SIZE,
  NOTE_CASCADE_STEP,
  NOTE_LIMITS,
  RESIZE_DIRECTIONS,
  type NoteData,
  type NoteState,
  type ResizeDirection
} from '../../shared/notes'
import { computeResizedBounds, type Bounds } from '../../shared/resize'

interface ResizeSession {
  direction: ResizeDirection
  /** The window rectangle when the drag started (physical pixels). */
  origin: Bounds
  /** Physical pixels per CSS pixel at the time the drag started. */
  scale: number
}

interface ManagedNote {
  note: NoteData
  window: BrowserWindow
  attachment: DesktopAttachment | null
  resize: ResizeSession | null
}

const notes = new Map<string, ManagedNote>()
/** How many notes have been created, used to cascade new windows. */
let cascadeIndex = 0

/** Physical pixels per CSS pixel for the display the pointer is currently on. */
function activeScaleFactor(): number {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  return display.scaleFactor || 1
}

function hwndOf(entry: ManagedNote): Buffer {
  return Buffer.from(entry.window.getNativeWindowHandle())
}

/**
 * Re-read the window's real Win32 rectangle so the in-memory model never drifts from
 * what is actually on screen after a natively applied move or resize.
 */
function syncFromNative(entry: ManagedNote): void {
  const rect = getBoundsNative(hwndOf(entry))
  if (!rect) return
  const scale = activeScaleFactor()
  entry.note.x = Math.round(rect.left / scale)
  entry.note.y = Math.round(rect.top / scale)
  entry.note.width = Math.round((rect.right - rect.left) / scale)
  entry.note.height = Math.round((rect.bottom - rect.top) / scale)
}

function toState(entry: ManagedNote): NoteState {
  return { note: { ...entry.note }, attachment: entry.attachment }
}

function findEntryByWindow(window: BrowserWindow | null): ManagedNote | undefined {
  if (!window) return undefined
  for (const entry of notes.values()) {
    if (entry.window === window) return entry
  }
  return undefined
}

/** Validate an untrusted value coming over IPC as a resize direction. */
export function isResizeDirection(value: unknown): value is ResizeDirection {
  return typeof value === 'string' && (RESIZE_DIRECTIONS as readonly string[]).includes(value)
}

/**
 * Create a note window and attach it to the Windows desktop layer.
 *
 * New notes cascade down-right from the top-left work-area anchor so consecutive notes
 * never stack exactly on top of each other.
 */
export function createNote(overrides: Partial<NoteData> = {}): NoteData {
  const area = screen.getPrimaryDisplay().workArea
  const step = cascadeIndex++
  const baseX = Math.round(area.x + area.width * 0.2)
  const baseY = Math.round(area.y + area.height * 0.2)

  const note: NoteData = {
    id: `note-${randomUUID()}`,
    title: overrides.title ?? `Parchment ${step + 1}`,
    content:
      overrides.content ??
      'Hear ye, hear ye. This parchment lives on the Windows desktop - drag the header to move it, drag an edge to resize it.',
    x: overrides.x ?? baseX + (step % 8) * NOTE_CASCADE_STEP.x,
    y: overrides.y ?? baseY + (step % 8) * NOTE_CASCADE_STEP.y,
    width: overrides.width ?? DEFAULT_NOTE_SIZE.width,
    height: overrides.height ?? DEFAULT_NOTE_SIZE.height
  }

  const window = new BrowserWindow({
    width: note.width,
    height: note.height,
    x: note.x,
    y: note.y,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false, // custom resizing is done over IPC; the native frame stays off
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    title: note.title,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  })

  window.setMenu(null)

  const entry: ManagedNote = { note, window, attachment: null, resize: null }
  notes.set(note.id, entry)

  window.once('ready-to-show', () => {
    if (window.isDestroyed()) return
    // Move the window into the Windows desktop layer, then reveal it without stealing
    // focus from whatever the user is doing.
    entry.attachment = attachToDesktop(hwndOf(entry))
    syncFromNative(entry)
    window.webContents.send('note:state', toState(entry))
    window.showInactive()
    console.log(`[medieval-sticky-notes] ${note.id} attachment:`, entry.attachment)
  })

  window.on('closed', () => {
    notes.delete(note.id)
    console.log(`[medieval-sticky-notes] closed ${note.id} (${notes.size} note(s) left)`)
  })

  const devServerUrl = process.env['ELECTRON_RENDERER_URL']
  if (devServerUrl) {
    void window.loadURL(devServerUrl)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return note
}

/** The note id that owns a given window, or null when the window is not a note. */
export function noteIdForWindow(window: BrowserWindow | null): string | null {
  return findEntryByWindow(window)?.note.id ?? null
}

/** Full renderer state for a note (its data plus its desktop-attachment result). */
export function getState(noteId: string): NoteState | null {
  const entry = notes.get(noteId)
  return entry ? toState(entry) : null
}

/** Close a single note. Other notes are unaffected. */
export function closeNote(noteId: string): void {
  const entry = notes.get(noteId)
  if (!entry) return
  if (entry.window.isDestroyed()) {
    notes.delete(noteId)
    return
  }
  entry.window.close()
}

/** Move a note by a CSS-pixel delta. */
export function moveNoteBy(noteId: string, dx: number, dy: number): void {
  const entry = notes.get(noteId)
  if (!entry || entry.window.isDestroyed()) return

  const scale = activeScaleFactor()
  const px = Math.round(dx * scale)
  const py = Math.round(dy * scale)
  if (px === 0 && py === 0) return

  moveByNative(hwndOf(entry), px, py)
  syncFromNative(entry)
}

/** Capture the note's rectangle at the start of a resize drag. */
export function beginResize(noteId: string, direction: ResizeDirection): void {
  const entry = notes.get(noteId)
  if (!entry || entry.window.isDestroyed()) return

  const rect = getBoundsNative(hwndOf(entry))
  if (!rect) return

  entry.resize = { direction, origin: { ...rect }, scale: activeScaleFactor() }
}

/**
 * Apply a resize drag. `dx` / `dy` are the total pointer movement since the drag
 * started (CSS pixels); the new rectangle is computed from the captured origin and
 * clamped to the shared min/max limits before being pushed to Win32.
 */
export function applyResize(
  noteId: string,
  direction: ResizeDirection,
  dx: number,
  dy: number
): void {
  const entry = notes.get(noteId)
  if (!entry || entry.window.isDestroyed()) return

  const session = entry.resize
  if (!session || session.direction !== direction) return

  const scale = session.scale
  const limits = {
    minWidth: Math.round(NOTE_LIMITS.minWidth * scale),
    minHeight: Math.round(NOTE_LIMITS.minHeight * scale),
    maxWidth: Math.round(NOTE_LIMITS.maxWidth * scale),
    maxHeight: Math.round(NOTE_LIMITS.maxHeight * scale)
  }

  const bounds = computeResizedBounds(
    session.origin,
    direction,
    Math.round(dx * scale),
    Math.round(dy * scale),
    limits
  )

  setBoundsNative(
    hwndOf(entry),
    bounds.left,
    bounds.top,
    bounds.right - bounds.left,
    bounds.bottom - bounds.top
  )

  syncFromNative(entry)
}

/** Finish a resize drag. */
export function endResize(noteId: string): void {
  const entry = notes.get(noteId)
  if (entry) entry.resize = null
}

/** Number of currently open notes. */
export function noteCount(): number {
  return notes.size
}
