/**
 * In-memory note registry + autosave.
 *
 * This is the single source of truth for every note the application knows about, whether
 * or not that note currently has a desktop window. That distinction matters from Phase 3
 * on: **loading a note into memory is not the same as displaying it on the desktop.**
 *
 * Responsibilities:
 *
 *  - Load every stored note once, at startup, and keep it in memory.
 *  - Hand out notes by id, and create/update/remove them.
 *  - Persist changes through a debounced, serialised write queue, so a drag or resize
 *    never triggers a write per mouse movement and an older snapshot can never overwrite
 *    a newer one.
 *  - Report every problem it meets (a corrupt file, an unwritable folder) instead of
 *    dropping data or crashing.
 *
 * All file access goes through {@link NoteStore}, which is confined to the application's
 * storage folder; the renderer can only ever refer to a note by its id.
 */

import { randomUUID } from 'node:crypto'
import {
  applyNotePatch,
  createNoteRecord,
  type NotePatch,
  type NoteStyle,
  type PersistedNote,
  type TipTapDoc
} from '../../shared/noteFile'
import { NoteStorageError, type NoteStore, type NoteStoreError } from './noteStore'
import type { DeletedNote, RestoreNoteResult } from '../../shared/notes'
import { createWriteQueue, type WriteQueue } from './writeQueue'

/** Keep the diagnostics lists bounded: they are shown to a human, not aggregated. */
const MAX_REPORTED_ERRORS = 50

export interface NoteRepositoryOptions {
  /** Debounce window for autosave, in milliseconds. */
  autosaveDelayMs?: number
  /** Id generator. Injected so tests can be deterministic. */
  newId?: () => string
  /** Clock. Injected so tests can be deterministic. */
  now?: () => string
}

/** The values a caller may supply when creating a note. */
export interface NewNoteInit {
  title?: string
  content?: TipTapDoc
  x?: number
  y?: number
  width?: number
  height?: number
  displayOnStartup?: boolean
  /**
   * Reserved customization fields to store with a *new* note (the illuminated-initial
   * settings are seeded this way). Updates go through {@link NoteRepository.update}, and a
   * note without a style is perfectly valid - every reader falls back to the defaults.
   */
  style?: NoteStyle
}

export interface NoteRepository {
  /** Problems found while reading the notes folder at startup (never fatal). */
  readonly loadErrors: readonly NoteStoreError[]
  /** Problems found while saving (never fatal; the note stays in memory). */
  readonly saveErrors: readonly NoteStoreError[]
  /** Load every stored note into memory. Safe to call once, at startup. */
  init(): Promise<void>
  /** Every known note, open or not. */
  all(): PersistedNote[]
  get(id: string): PersistedNote | undefined
  has(id: string): boolean
  /** Create a note, register it and write it to disk immediately. */
  create(init?: NewNoteInit): PersistedNote
  /** Apply a change, refresh `updatedAt` and schedule a debounced save. */
  update(id: string, patch: NotePatch): PersistedNote | null
  /** Refresh `updatedAt` after a direct change (e.g. a native move or resize). */
  touch(id: string): PersistedNote | null
  /** Write one note's latest state right now, skipping the debounce delay. */
  persist(id: string): Promise<void>
  /** Write every pending change; used when the application is quitting. */
  flush(): Promise<void>
  /** Move a note into the Deleted area (recoverable) and drop it from the registry. */
  remove(id: string): Promise<void>
  /** Every note held in the Deleted area, newest deletion first. */
  listDeleted(): Promise<DeletedNote[]>
  /** Move a deleted note back into the active library, and register it again. */
  restoreDeleted(id: string): Promise<RestoreNoteResult>
  /** Permanently remove a note from the Deleted area. */
  purgeDeleted(id: string): Promise<void>
}

export function createNoteRepository(
  store: NoteStore,
  options: NoteRepositoryOptions = {}
): NoteRepository {
  const newId = options.newId ?? ((): string => `note-${randomUUID()}`)
  const now = options.now ?? ((): string => new Date().toISOString())

  const notes = new Map<string, PersistedNote>()
  const loadErrors: NoteStoreError[] = []
  const saveErrors: NoteStoreError[] = []

  function report(list: NoteStoreError[], error: NoteStoreError): void {
    if (list.length < MAX_REPORTED_ERRORS) list.push(error)
  }

  function describe(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
  }

  const queue: WriteQueue = createWriteQueue({
    delayMs: options.autosaveDelayMs ?? 400,
    write: async (id) => {
      // Read the state at write time, not when the write was queued: the last write in a
      // burst is therefore guaranteed to carry the newest data.
      const note = notes.get(id)
      if (!note) return // the note was deleted (or never existed) before this ran
      await store.save(note)
    },
    onError: (id, error) => {
      const storage = error instanceof NoteStorageError ? error : null
      report(saveErrors, {
        code: storage?.code ?? 'write-failed',
        file: storage?.file ?? id,
        message: `could not save note "${id}": ${describe(error)}`
      })
    }
  })

  async function init(): Promise<void> {
    const result = await store.loadAll()
    for (const note of result.notes) notes.set(note.id, note)
    for (const error of result.errors) report(loadErrors, error)
  }

  function create(initValues: NewNoteInit = {}): PersistedNote {
    const note = createNoteRecord({
      id: newId(),
      title: initValues.title,
      content: initValues.content,
      x: initValues.x,
      y: initValues.y,
      width: initValues.width,
      height: initValues.height,
      displayOnStartup: initValues.displayOnStartup,
      style: initValues.style,
      now: now()
    })
    notes.set(note.id, note)
    // Creating a note is a discrete action, so write it straight away rather than waiting
    // for the debounce; if the write fails it is reported through `saveErrors`.
    void queue.writeNow(note.id)
    return note
  }

  function update(id: string, patch: NotePatch): PersistedNote | null {
    const current = notes.get(id)
    if (!current) return null
    const next = applyNotePatch(current, patch, now())
    notes.set(id, next)
    queue.schedule(id)
    return next
  }

  async function remove(id: string): Promise<void> {
    // Stop a debounced write, then let any write already in flight finish, so it cannot
    // re-create the file after we move it out of the library.
    queue.cancel(id)
    await queue.settled(id)

    const note = notes.get(id)
    if (!note) {
      // Still clean up a stray file, but deleting a missing file is not an error.
      await store.remove(id)
      return
    }

    // Drop it from the registry *before* touching the disk: any write queued from here on
    // finds no note and becomes a no-op.
    notes.delete(id)
    try {
      await store.remove(id)
    } catch (error) {
      // The file is still on disk, so put the note back to keep memory and disk in step.
      notes.set(id, note)
      const storage = error instanceof NoteStorageError ? error : null
      report(saveErrors, {
        code: storage?.code ?? 'delete-failed',
        file: storage?.file ?? id,
        message: `could not move note "${id}" to Deleted: ${describe(error)}`
      })
      throw error
    }
  }

  /** Every note in the Deleted area, read straight from the store (it holds no live state). */
  async function listDeleted(): Promise<DeletedNote[]> {
    return store.listDeleted()
  }

  /**
   * Restore a deleted note and put it back in the registry.
   *
   * Two guards keep an id unique: an id that is already active in memory is refused before the
   * disk is touched, and the store itself refuses to overwrite a file that already exists in the
   * notes folder. Only once the file is back in place is the note loaded and registered, so the
   * dashboard and the desktop can see it immediately.
   */
  async function restoreDeleted(id: string): Promise<RestoreNoteResult> {
    if (notes.has(id)) {
      return { restored: false, error: 'a note with that id is already in the library' }
    }

    const result = await store.restoreDeleted(id)
    if (!result.restored) return result

    try {
      const note = await store.load(id)
      if (note) notes.set(id, note)
    } catch (error) {
      report(saveErrors, {
        code: 'read-failed',
        file: id,
        message: `restored note "${id}" but could not load it into memory: ${describe(error)}`
      })
    }
    // No write is scheduled: the file was just moved back unchanged, so memory and disk
    // already agree and a save would only rewrite identical bytes.
    return { restored: true }
  }

  /** Permanently remove a note from the Deleted area. */
  async function purgeDeleted(id: string): Promise<void> {
    await store.purgeDeleted(id)
  }

  return {
    loadErrors,
    saveErrors,
    init,
    all: () => [...notes.values()],
    get: (id) => notes.get(id),
    has: (id) => notes.has(id),
    create,
    update,
    touch: (id) => update(id, {}),
    persist: (id) => queue.writeNow(id),
    flush: () => queue.flushAll(),
    remove,
    listDeleted,
    restoreDeleted,
    purgeDeleted
  }
}
