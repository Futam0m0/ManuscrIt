/**
 * Note window manager (Electron main process).
 *
 * Owns the lifecycle of every note *window*: creating a `BrowserWindow` per note, tracking
 * its id, moving and resizing it natively, and closing it again.
 *
 * From Phase 3 the note *data* lives in the {@link NoteRepository}, not here. That is what
 * makes the two operations distinct:
 *
 *  - **Closing** a note only closes its window. Its file and its registry entry survive,
 *    so it can be reopened later.
 *  - **Deleting** a note moves its file into the Deleted area and drops its registry entry,
 *    so it leaves the library but can still be listed and restored (Phase 10A).
 *
 * No Win32 details live here - this module only speaks in CSS pixels and delegates the
 * desktop-layer work to `desktopIntegration.ts`. The renderer never talks to Win32 either;
 * it only sends pointer deltas over the preload bridge.
 */

import { BrowserWindow, screen } from 'electron'
import { join } from 'node:path'
import {
  attachToDesktop,
  focusNoteWindow,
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
  type DeletedNote,
  type NoteState,
  type PersistedNote,
  type ResizeDirection,
  type RestoreNoteResult,
  type SetPaperResult
} from '../../shared/notes'
import { docFromText, type NoteMeta, type TipTapDoc } from '../../shared/noteFile'
import { DEFAULT_INITIALS, withInitials } from '../../shared/illuminatedInitials'
import { withInk } from '../../shared/richText'
import { paperFromStyle, withPaperMaterial } from '../../shared/paper'
import { computeResizedBounds, type Bounds } from '../../shared/resize'
import type { LibraryNote } from '../../shared/library'
import { listLibrary, searchLibrary } from '../library/noteLibrary'
import { isSafeNoteId } from '../storage/noteStore'
import type { NoteRepository } from '../storage/noteRepository'

/** Text a brand-new note starts with, so a fresh parchment is not just blank paper. */
const DEFAULT_NOTE_TEXT =
  'Hear ye, hear ye. This parchment lives on the Windows desktop - drag the header to move it, drag an edge to resize it.'

interface ResizeSession {
  direction: ResizeDirection
  /** The window rectangle when the drag started (physical pixels). */
  origin: Bounds
  /** Physical pixels per CSS pixel at the time the drag started. */
  scale: number
}

interface ManagedNote {
  /** The note this window shows; the data itself lives in the repository. */
  noteId: string
  window: BrowserWindow
  attachment: DesktopAttachment | null
  resize: ResizeSession | null
}

/** Windows that are currently open, keyed by note id. A subset of the repository. */
const windows = new Map<string, ManagedNote>()
/** How many notes have been created, used to cascade new windows. */
let cascadeIndex = 0
let repository: NoteRepository | null = null

const changeListeners = new Set<() => void>()

/** Supply the note registry. Called once, from the main process, before any note is made. */
export function setNoteRepository(next: NoteRepository | null): void {
  repository = next
}

/** Subscribe to registry changes (a note opened, closed, renamed or deleted). */
export function onNotesChanged(listener: () => void): void {
  changeListeners.add(listener)
}

function notifyChanged(): void {
  for (const listener of changeListeners) listener()
}

function requireRepository(): NoteRepository {
  if (!repository) throw new Error('the note repository has not been initialised yet')
  return repository
}

/** Physical pixels per CSS pixel for the display the pointer is currently on. */
function activeScaleFactor(): number {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  return display.scaleFactor || 1
}

function hwndOf(entry: ManagedNote): Buffer {
  return Buffer.from(entry.window.getNativeWindowHandle())
}

function findEntryByWindow(window: BrowserWindow | null): ManagedNote | undefined {
  if (!window) return undefined
  for (const entry of windows.values()) {
    if (entry.window === window) return entry
  }
  return undefined
}

function metaFor(note: PersistedNote): NoteMeta {
  return {
    id: note.id,
    title: note.title,
    x: note.x,
    y: note.y,
    width: note.width,
    height: note.height,
    displayOnStartup: note.displayOnStartup,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    open: windows.has(note.id)
  }
}

/**
 * Re-read the window's real Win32 rectangle and record it on the note, so the stored
 * position and size never drift from what is actually on screen. The write itself is
 * debounced by the repository, so dragging does not touch the disk on every movement.
 */
function syncFromNative(entry: ManagedNote): void {
  const rect = getBoundsNative(hwndOf(entry))
  if (!rect) return
  const scale = activeScaleFactor()
  requireRepository().update(entry.noteId, {
    x: Math.round(rect.left / scale),
    y: Math.round(rect.top / scale),
    width: Math.round((rect.right - rect.left) / scale),
    height: Math.round((rect.bottom - rect.top) / scale)
  })
}

function toState(entry: ManagedNote): NoteState | null {
  const note = requireRepository().get(entry.noteId)
  return note ? { note, attachment: entry.attachment } : null
}

/**
 * Force the window's real Win32 rectangle back to the stored geometry.
 *
 * Re-parenting into the desktop changes the window's Win32 styles (WS_POPUP -> WS_CHILD,
 * plus the extended styles), and Windows re-computes the non-client frame while doing so:
 * the window comes back a few pixels wider than it was created. Because the stored size is
 * read back from Win32, that nudge would otherwise be written to disk and grow the note on
 * every open/close cycle. Re-applying the stored rectangle here makes the round-trip stable.
 */
function reassertBounds(entry: ManagedNote): void {
  const note = requireRepository().get(entry.noteId)
  if (!note) return
  const scale = activeScaleFactor()
  setBoundsNative(
    hwndOf(entry),
    Math.round(note.x * scale),
    Math.round(note.y * scale),
    Math.round(note.width * scale),
    Math.round(note.height * scale)
  )
}

/** Push the current note data to its renderer. */
function pushState(entry: ManagedNote): void {
  if (entry.window.isDestroyed()) return
  const state = toState(entry)
  if (state) entry.window.webContents.send('note:state', state)
}

/**
 * Open a desktop window for a note that already exists in the registry.
 *
 * Loading a note into memory and showing it on the desktop are deliberately separate; this
 * is the "show it" half, used by the temporary development controls (and, later, by
 * startup restoration).
 */
function openWindowFor(note: PersistedNote): void {
  if (windows.has(note.id)) return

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

  const entry: ManagedNote = { noteId: note.id, window, attachment: null, resize: null }
  windows.set(note.id, entry)

  window.once('ready-to-show', () => {
    if (window.isDestroyed()) return
    // Move the window into the Windows desktop layer, then reveal it without stealing
    // focus from whatever the user is doing.
    entry.attachment = attachToDesktop(hwndOf(entry))
    reassertBounds(entry)
    syncFromNative(entry)
    pushState(entry)
    window.showInactive()
    console.log(`[medieval-sticky-notes] ${note.id} attachment:`, entry.attachment)
  })

  window.on('closed', () => {
    windows.delete(note.id)
    console.log(`[medieval-sticky-notes] closed window for ${note.id} (${windows.size} open)`)
    notifyChanged()
  })

  const devServerUrl = process.env['ELECTRON_RENDERER_URL']
  if (devServerUrl) {
    void window.loadURL(devServerUrl)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

/**
 * Create a brand-new note: register it, write it to disk, and show it on the desktop.
 *
 * New notes cascade down-right from the top-left work-area anchor so consecutive notes
 * never stack exactly on top of each other.
 */
export function createNote(options: { title?: string; content?: string } = {}): NoteMeta {
  const repo = requireRepository()
  const area = screen.getPrimaryDisplay().workArea
  const step = cascadeIndex++
  const baseX = Math.round(area.x + area.width * 0.2)
  const baseY = Math.round(area.y + area.height * 0.2)

  const note = repo.create({
    title: options.title ?? `Parchment ${step + 1}`,
    content: docFromText(options.content ?? DEFAULT_NOTE_TEXT),
    x: baseX + (step % 8) * NOTE_CASCADE_STEP.x,
    y: baseY + (step % 8) * NOTE_CASCADE_STEP.y,
    width: DEFAULT_NOTE_SIZE.width,
    height: DEFAULT_NOTE_SIZE.height,
    // A brand-new note starts with the illuminated initial already on - "first letter of
    // note" - so the manuscript look is the default the user meets, and it is stored with
    // the note so the choice survives a restart.
    style: withInitials(undefined, DEFAULT_INITIALS)
  })

  openWindowFor(note)
  notifyChanged()
  return metaFor(note)
}

/** Show an already-stored note on the desktop again. Returns null for an unknown id. */
export function openNote(id: string): NoteMeta | null {
  const note = requireRepository().get(id)
  if (!note) return null
  openWindowFor(note)
  notifyChanged()
  return metaFor(note)
}

/** The note id that owns a given window, or null when the window is not a note. */
export function noteIdForWindow(window: BrowserWindow | null): string | null {
  return findEntryByWindow(window)?.noteId ?? null
}

/** Full renderer state for a note (its data plus its desktop-attachment result). */
export function getState(noteId: string): NoteState | null {
  const entry = windows.get(noteId)
  return entry ? toState(entry) : null
}

/** Metadata for one note, including whether it is currently on the desktop. */
export function noteMeta(noteId: string): NoteMeta | null {
  const note = repository?.get(noteId)
  return note ? metaFor(note) : null
}

/**
 * Give one note the keyboard, in response to a real click on it (Phase 8B).
 *
 * A desktop note is a child of `Progman`, so a click does not activate it and real keystrokes
 * are lost; this hands the note to the proven Win32 focus sequence in `desktopIntegration.ts`.
 * It is only ever called from the `note:focus` IPC, which the renderer sends on a genuine
 * pointer-down inside the note - never on open or show - so it cannot steal focus by itself.
 */
export function focusNote(noteId: string): void {
  const entry = windows.get(noteId)
  if (!entry || entry.window.isDestroyed()) return
  focusNoteWindow(hwndOf(entry))
}

/** Metadata for every known note, open or not. */
export function listNotes(): NoteMeta[] {
  return repository ? repository.all().map(metaFor) : []
}

/**
 * The library as the dashboard sees it: every note in the registry, each previewed and the
 * whole set ordered newest first.
 *
 * Reads the repository, so a note that is only in memory is listed just like one that has a
 * window - the dashboard shows the library, not the desktop. A blank query returns the whole
 * library; anything else is matched case-insensitively against the title and the *full* note
 * text (see `src/main/library/noteLibrary.ts`).
 */
export function libraryNotes(query: string): LibraryNote[] {
  if (!repository) return []
  const notes = repository.all()
  return query.trim().length > 0
    ? searchLibrary(notes, query, metaFor)
    : listLibrary(notes, metaFor)
}

/**
 * Close a note's window only.
 *
 * The note file and its registry entry are kept, so the note can be reopened later: that
 * is the difference between closing and deleting.
 */
export function closeNote(noteId: string): void {
  // Make sure a move or resize done just before closing is not left pending.
  if (repository) void repository.persist(noteId)

  const entry = windows.get(noteId)
  if (!entry) return
  if (entry.window.isDestroyed()) {
    windows.delete(noteId)
    notifyChanged()
    return
  }
  entry.window.close()
}

/**
 * Close the window (if open) and move the note's file into the Deleted area.
 *
 * Deleting is recoverable from Phase 10A: the file is kept in `Backups/Deleted/` so it can be
 * listed and restored, and the note is dropped from the registry so it leaves the library.
 */
export async function deleteNote(noteId: string): Promise<void> {
  const entry = windows.get(noteId)
  if (entry && !entry.window.isDestroyed()) entry.window.close()
  windows.delete(noteId)
  await requireRepository().remove(noteId)
  notifyChanged()
}

/** Every note held in the Deleted area, newest deletion first. */
export function listDeletedNotes(): Promise<DeletedNote[]> {
  return requireRepository().listDeleted()
}

/**
 * Restore a deleted note into the active library.
 *
 * The repository refuses an id that is already active, so a restore can never duplicate an id
 * or overwrite a live note. On success the note is registered again and a change is announced
 * so the dashboard and the library agree.
 */
export async function restoreDeletedNote(id: string): Promise<RestoreNoteResult> {
  const result = await requireRepository().restoreDeleted(id)
  if (result.restored) notifyChanged()
  return result
}

/** Permanently remove a note from the Deleted area, then announce the change. */
export async function purgeDeletedNote(id: string): Promise<void> {
  await requireRepository().purgeDeleted(id)
  notifyChanged()
}

/** Rename a note. A rename never changes its id, so it can never collide with another note. */
export function renameNote(noteId: string, title: string): NoteMeta | null {
  const next = requireRepository().update(noteId, { title })
  if (!next) return null
  const entry = windows.get(noteId)
  if (entry && !entry.window.isDestroyed()) {
    entry.window.setTitle(title)
    pushState(entry)
  }
  notifyChanged()
  return metaFor(next)
}

/** Change whether a later phase should show this note when the application starts. */
export function setDisplayOnStartup(noteId: string, value: boolean): NoteMeta | null {
  const next = requireRepository().update(noteId, { displayOnStartup: value })
  if (!next) return null
  const entry = windows.get(noteId)
  if (entry && !entry.window.isDestroyed()) pushState(entry)
  notifyChanged()
  return metaFor(next)
}

/**
 * Store a note's rich-text document. The write goes through the repository's debounced
 * queue, so typing does not touch the disk on every keystroke.
 *
 * No state is pushed back to the renderer: it already holds exactly this document, and
 * echoing it would replace the editor's content and throw the caret away mid-sentence.
 */
export function setNoteContent(noteId: string, content: TipTapDoc): void {
  requireRepository().update(noteId, { content })
}

/**
 * Change a note's whole-note default ink.
 *
 * Only `style.inkColour` moves: the colours stored inside the document, on individual runs
 * of text, are part of the content and are left exactly as they are. Likewise this never
 * rewrites any text, so it cannot disturb what the user has typed.
 */
export function setNoteInk(noteId: string, ink: string): void {
  const repo = requireRepository()
  const current = repo.get(noteId)
  if (!current) return
  repo.update(noteId, { style: withInk(current.style, ink) })
  notifyChanged()
}

/**
 * Change a note's illuminated-initial settings.
 *
 * Only `style.illuminatedInitials` moves. The decoration is drawn by the editor from these
 * settings, so the document - and every character in it - is left untouched; a note that
 * has never been configured simply keeps the defaults.
 */
export function setNoteInitials(noteId: string, initials: unknown): void {
  const repo = requireRepository()
  const current = repo.get(noteId)
  if (!current) return
  repo.update(noteId, { style: withInitials(current.style, initials) })
  notifyChanged()
}

/**
 * Change a note's paper material.
 *
 * Only `style.paperMaterial` ever moves. The legacy `style.paperEdge` and `style.paperDetails`
 * a note may already carry are left exactly as they are - they are neither rewritten nor
 * normalised - so a note written by an earlier phase keeps them untouched. The material arrives
 * over IPC and is therefore untrusted, so it is normalised by the shared helper first: an
 * unknown or malformed value falls back to the approved default rather than being written
 * through. `withPaperMaterial` spreads the rest of the style, so the ink, the font, the
 * illuminated initials, the pinning and any future style field are carried over untouched,
 * exactly as the ink and illuminated-initial setters do.
 *
 * The write goes through the repository's debounced autosave queue, so the note's in-memory
 * state and its file stay in step without a second persistence path. Nothing is pushed back
 * to the renderer for the same reason the ink and illuminated-initial setters stay silent:
 * the caller already holds the value it just chose, and echoing it would fight the renderer.
 *
 * Only the *accepted material* is returned - never the note, its document or its file. An
 * unusable id is refused before the registry is touched, and an id with no note is reported as
 * a failure rather than throwing.
 */
export function setNotePaper(noteId: string, material: unknown): SetPaperResult {
  if (!isSafeNoteId(noteId)) return { ok: false, error: 'not a valid note id' }
  const repo = requireRepository()
  const current = repo.get(noteId)
  if (!current) return { ok: false, error: 'no such note' }

  const next = repo.update(noteId, { style: withPaperMaterial(current.style, material) })
  if (!next) return { ok: false, error: 'no such note' }

  notifyChanged()
  return { ok: true, paper: paperFromStyle(next.style).material }
}

/** Write every pending change. Used when the application is quitting. */
export function flushPending(): Promise<void> {
  return repository ? repository.flush() : Promise.resolve()
}

/** Move a note by a CSS-pixel delta. */
export function moveNoteBy(noteId: string, dx: number, dy: number): void {
  const entry = windows.get(noteId)
  if (!entry || entry.window.isDestroyed()) return

  const scale = activeScaleFactor()
  const px = Math.round(dx * scale)
  const py = Math.round(dy * scale)
  if (px === 0 && py === 0) return

  moveByNative(hwndOf(entry), px, py)
  syncFromNative(entry)
}

/** Validate an untrusted value coming over IPC as a resize direction. */
export function isResizeDirection(value: unknown): value is ResizeDirection {
  return typeof value === 'string' && (RESIZE_DIRECTIONS as readonly string[]).includes(value)
}

/** Capture the note's rectangle at the start of a resize drag. */
export function beginResize(noteId: string, direction: ResizeDirection): void {
  const entry = windows.get(noteId)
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
  const entry = windows.get(noteId)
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
  const entry = windows.get(noteId)
  if (entry) entry.resize = null
}

/** Number of note windows currently open. */
export function noteCount(): number {
  return windows.size
}
