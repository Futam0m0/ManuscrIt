/**
 * Local JSON storage for notes.
 *
 * This module owns *where* and *how* note data is written:
 *
 * ```
 * Documents/Medieval Sticky Notes/
 *   Notes/<uuid>.note.json                     one file per note
 *   Settings/preferences.json                  application preferences
 *   Backups/Deleted/<uuid>.note.json           notes the user deleted (recoverable)
 *   Backups/Versions/<uuid>/<stamp>.note.json  a note's previous contents, before a save
 * ```
 *
 * Two retention features live here (Phase 10A), and both keep the note's UUID and its whole
 * JSON:
 *
 *  - **Deleting** a note moves its file into `Backups/Deleted/` instead of removing it, so a
 *    deleted note can be listed and restored.
 *  - **Saving** over an existing valid note first copies the previous contents into
 *    `Backups/Versions/<uuid>/`, keeping at most {@link MAX_NOTE_BACKUPS} versions. A backup
 *    is best-effort: it can never corrupt or prevent the primary atomic write.
 *
 * It intentionally imports nothing from Electron - the caller supplies the base
 * directory (`app.getPath('documents')` in the main process, a temp folder in tests) -
 * so the entire storage layer can be exercised by plain Node tests.
 *
 * Only `node:*` built-ins are imported, and relative imports are type-only, so this file
 * stays a leaf module that Node can load directly with its TypeScript type stripping.
 */

import {
  access,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  unlink,
  utimes,
  writeFile
} from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { PersistedNote, TipTapDoc, TipTapNode, NoteStyle } from '../../shared/noteFile'
import type { DeletedNote, NoteReport, RestoreNoteResult } from '../../shared/notes'

/** Folder created inside the user's Documents directory. */
export const APP_FOLDER_NAME = 'Medieval Sticky Notes'
/** Suffix of every note file. */
export const NOTE_FILE_SUFFIX = '.note.json'

const NOTES_FOLDER = 'Notes'
const SETTINGS_FOLDER = 'Settings'
const BACKUPS_FOLDER = 'Backups'
/** Deleted notes live here, inside the backups folder but kept separate from the versions. */
const DELETED_FOLDER = 'Deleted'
/** Per-note version history lives here, one sub-folder per note id. */
const VERSIONS_FOLDER = 'Versions'
const PREFERENCES_FILE = 'preferences.json'

/**
 * How many previous versions of a note are kept (Phase 10A).
 *
 * Five is enough to recover a mistake made a few saves ago without letting a long editing
 * session fill the disk, so the oldest versions are pruned once a note exceeds this.
 */
const MAX_NOTE_BACKUPS = 5

export type NoteStoreErrorCode =
  | 'invalid-json'
  | 'invalid-shape'
  | 'duplicate-id'
  | 'unsupported-schema-version'
  | 'unsafe-id'
  | 'read-failed'
  | 'write-failed'
  | 'delete-failed'

/**
 * A non-fatal problem found while loading or saving.
 *
 * Extends the shared {@link NoteReport} shape, so it can be handed straight to the
 * renderer over IPC without any translation.
 */
export interface NoteStoreError extends NoteReport {
  code: NoteStoreErrorCode
}

export interface NoteLoadResult {
  notes: PersistedNote[]
  errors: NoteStoreError[]
}

/** Thrown by `save` / `remove` when the operation could not be completed. */
export class NoteStorageError extends Error {
  readonly code: NoteStoreErrorCode
  readonly file: string

  constructor(code: NoteStoreErrorCode, file: string, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'NoteStorageError'
    this.code = code
    this.file = file
  }
}

export interface NoteStorePaths {
  root: string
  notes: string
  settings: string
  backups: string
  /** `Backups/Deleted/` - notes the user deleted, awaiting restore or permanent removal. */
  deleted: string
  /** `Backups/Versions/` - one sub-folder per note id, holding its previous versions. */
  versions: string
  preferences: string
}

export interface NoteStoreOptions {
  /**
   * Highest `schemaVersion` this build understands. Newer files are reported as
   * `unsupported-schema-version` and left untouched rather than rewritten or dropped.
   */
  maxSchemaVersion?: number
}

export interface NoteStore {
  readonly paths: NoteStorePaths
  /** Create the folder structure (and a default preferences file) if it is missing. */
  ensureLayout(): Promise<void>
  /** Absolute path of a note's JSON file. Throws for ids that could escape the folder. */
  notePath(id: string): string
  /** Read `Settings/preferences.json`, reporting a corrupt file instead of hiding it. */
  readPreferences(): Promise<{ preferences: Record<string, unknown>; error?: NoteStoreError }>
  writePreferences(values: Record<string, unknown>): Promise<void>
  /** File names of every stored note, sorted. */
  listNoteIds(): Promise<string[]>
  /** Parse and validate every stored note. Corrupt files are reported, never discarded. */
  loadAll(): Promise<NoteLoadResult>
  /** Parse and validate a single stored note. */
  load(id: string): Promise<PersistedNote | null>
  /** Atomically write a note, first preserving the previous version (bounded history). */
  save(note: PersistedNote): Promise<void>
  /**
   * Move a note's file into `Backups/Deleted/` (recoverable deletion, Phase 10A).
   *
   * The file keeps its UUID and its whole JSON. Deleting a missing file is not an error.
   */
  remove(id: string): Promise<void>
  /**
   * Every note held in the Deleted area, newest deletion first.
   *
   * A file that cannot be read as a note is still listed - so it can be seen and removed -
   * but reported as not restorable, rather than hiding the notes around it.
   */
  listDeleted(): Promise<DeletedNote[]>
  /** Move a deleted note back into the active library, refusing to overwrite an existing note. */
  restoreDeleted(id: string): Promise<RestoreNoteResult>
  /** Permanently remove a note from the Deleted area. Deleting a missing file is not an error. */
  purgeDeleted(id: string): Promise<void>
}

/** Ids are file names, so only a conservative character set is allowed. */
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

/**
 * True when `value` can safely be used as a note id and therefore as a file name.
 *
 * Exported so IPC handlers can reject a bad id before it ever reaches the filesystem.
 */
export function isSafeNoteId(value: unknown): value is string {
  return typeof value === 'string' && !value.includes('..') && SAFE_ID.test(value)
}

function assertSafeId(id: unknown): asserts id is string {
  if (!isSafeNoteId(id)) {
    throw new NoteStorageError(
      'unsafe-id',
      typeof id === 'string' ? id : String(id),
      `refusing to use ${JSON.stringify(id)} as a note id / file name`
    )
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value))
}

function describe(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

function isMissingFile(error: unknown): boolean {
  return isRecord(error) && error['code'] === 'ENOENT'
}

/**
 * Validate one parsed JSON value as a stored note.
 *
 * Returns `null` (never a partially-filled object) so a corrupt file can be reported and
 * skipped without affecting the notes around it.
 */
export function parseStoredNote(raw: unknown): PersistedNote | null {
  if (!isRecord(raw)) return null

  const {
    id,
    schemaVersion,
    title,
    content,
    x,
    y,
    width,
    height,
    displayOnStartup,
    createdAt,
    updatedAt,
    style
  } = raw

  if (typeof id !== 'string' || !SAFE_ID.test(id) || id.includes('..')) return null
  if (!isFiniteNumber(schemaVersion) || schemaVersion < 1 || !Number.isInteger(schemaVersion)) {
    return null
  }
  if (typeof title !== 'string') return null
  if (!isRecord(content) || content['type'] !== 'doc') return null
  if (!isFiniteNumber(x) || !isFiniteNumber(y)) return null
  if (!isFiniteNumber(width) || !isFiniteNumber(height)) return null
  if (typeof displayOnStartup !== 'boolean') return null
  if (!isTimestamp(createdAt) || !isTimestamp(updatedAt)) return null
  if (style !== undefined && !isRecord(style)) return null

  const note: PersistedNote = {
    id,
    schemaVersion,
    title,
    content: content as unknown as TipTapDoc,
    x,
    y,
    width,
    height,
    displayOnStartup,
    createdAt,
    updatedAt
  }

  // Only add the key when the file actually has one, so a note that round-trips through
  // the store is indistinguishable from the note that was written.
  if (style !== undefined) note.style = style as NoteStyle

  return note
}

/**
 * Write `data` to `targetPath` atomically.
 *
 * 1. Write a sibling temporary file (same volume, so step 3 is a real rename).
 * 2. Flush the file handle so the bytes are on disk before it is published.
 * 3. `rename` over the original - atomic on NTFS and POSIX, so a reader either sees the
 *    complete previous file or the complete new one, never a half-written mix.
 * 4. Remove the temporary file if anything failed.
 */
export async function writeFileAtomic(targetPath: string, data: string): Promise<void> {
  const directory = dirname(targetPath)
  const tempPath = `${targetPath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
  let handle: FileHandle | null = null

  try {
    await mkdir(directory, { recursive: true })
    handle = await open(tempPath, 'w')
    await handle.writeFile(data, 'utf8')
    await handle.sync()
    await handle.close()
    handle = null
    await rename(tempPath, targetPath)
  } catch (error) {
    if (handle) {
      try {
        await handle.close()
      } catch {
        /* the original error is the useful one */
      }
    }
    try {
      await unlink(tempPath)
    } catch {
      /* the temporary file may not exist; nothing to clean up */
    }
    throw error
  }
}

/**
 * Create the storage layer for a base directory (normally the user's Documents folder).
 */
export function createNoteStore(baseDir: string, options: NoteStoreOptions = {}): NoteStore {
  const maxSchemaVersion = options.maxSchemaVersion ?? Number.MAX_SAFE_INTEGER
  const root = join(baseDir, APP_FOLDER_NAME)
  const paths: NoteStorePaths = {
    root,
    notes: join(root, NOTES_FOLDER),
    settings: join(root, SETTINGS_FOLDER),
    backups: join(root, BACKUPS_FOLDER),
    deleted: join(root, BACKUPS_FOLDER, DELETED_FOLDER),
    versions: join(root, BACKUPS_FOLDER, VERSIONS_FOLDER),
    preferences: join(root, SETTINGS_FOLDER, PREFERENCES_FILE)
  }

  let layoutReady = false

  function notePath(id: string): string {
    assertSafeId(id)
    const path = join(paths.notes, `${id}${NOTE_FILE_SUFFIX}`)
    // Belt and braces: the id regex already excludes separators and "..".
    if (!path.startsWith(paths.notes + sep)) {
      throw new NoteStorageError('unsafe-id', id, 'resolved note path escaped the notes folder')
    }
    return path
  }

  async function removeStaleTempFiles(): Promise<void> {
    try {
      const names = await readdir(paths.notes)
      await Promise.all(
        names
          .filter((name) => name.endsWith('.tmp'))
          .map((name) => rm(join(paths.notes, name), { force: true }))
      )
    } catch {
      /* best effort: a leftover temp file is harmless, it is never read as a note */
    }
  }

  async function ensureLayout(): Promise<void> {
    if (layoutReady) return
    await mkdir(paths.notes, { recursive: true })
    await mkdir(paths.settings, { recursive: true })
    await mkdir(paths.backups, { recursive: true })
    await mkdir(paths.deleted, { recursive: true })
    await mkdir(paths.versions, { recursive: true })
    await removeStaleTempFiles()
    try {
      // "wx" fails when the file already exists, so this never clobbers user settings.
      await writeFile(paths.preferences, `${JSON.stringify({ schemaVersion: 1 }, null, 2)}\n`, {
        encoding: 'utf8',
        flag: 'wx'
      })
    } catch (error) {
      // "wx" fails with EEXIST when preferences.json already exists, which is the normal
      // case on every launch after the first: the user's file must be kept, not replaced.
      if (!(isRecord(error) && error['code'] === 'EEXIST')) throw error
    }
    layoutReady = true
  }

  async function loadAll(): Promise<NoteLoadResult> {
    const notes: PersistedNote[] = []
    const errors: NoteStoreError[] = []

    await ensureLayout()

    let names: string[]
    try {
      names = (await readdir(paths.notes)).sort()
    } catch (error) {
      errors.push({
        code: 'read-failed',
        file: paths.notes,
        message: `could not list the notes folder: ${describe(error)}`
      })
      return { notes, errors }
    }

    const seen = new Set<string>()

    for (const name of names) {
      if (!name.endsWith(NOTE_FILE_SUFFIX)) continue
      const file = join(paths.notes, name)
      const stem = name.slice(0, -NOTE_FILE_SUFFIX.length)

      let raw: string
      try {
        raw = await readFile(file, 'utf8')
      } catch (error) {
        errors.push({
          code: 'read-failed',
          file,
          message: `could not read the file: ${describe(error)}`
        })
        continue
      }

      let parsed: unknown
      try {
        parsed = JSON.parse(raw)
      } catch (error) {
        errors.push({
          code: 'invalid-json',
          file,
          message: `not valid JSON: ${describe(error)}`
        })
        continue
      }

      const note = parseStoredNote(parsed)
      if (!note) {
        errors.push({
          code: 'invalid-shape',
          file,
          message: 'does not match the note schema'
        })
        continue
      }

      if (note.id !== stem) {
        errors.push({
          code: 'invalid-shape',
          file,
          message: `its id "${note.id}" does not match the file name`
        })
        continue
      }

      if (note.schemaVersion > maxSchemaVersion) {
        errors.push({
          code: 'unsupported-schema-version',
          file,
          message: `schemaVersion ${note.schemaVersion} is newer than this build understands (${maxSchemaVersion})`
        })
        continue
      }

      if (seen.has(note.id)) {
        errors.push({
          code: 'duplicate-id',
          file,
          message: `another file already claims the id "${note.id}"`
        })
        continue
      }

      seen.add(note.id)
      notes.push(note)
    }

    return { notes, errors }
  }

  /** Absolute path of a note's file inside `Backups/Deleted/`. Refuses unsafe ids. */
  function deletedPath(id: string): string {
    assertSafeId(id)
    const path = join(paths.deleted, `${id}${NOTE_FILE_SUFFIX}`)
    if (!path.startsWith(paths.deleted + sep)) {
      throw new NoteStorageError('unsafe-id', id, 'resolved deleted-note path escaped the Deleted folder')
    }
    return path
  }

  /** A filesystem-safe, sortable stamp for a backup file name (`:` and `.` are not allowed). */
  function backupStamp(): string {
    return new Date().toISOString().replace(/[:.]/g, '-')
  }

  /** Keep only the newest {@link MAX_NOTE_BACKUPS} versions in a note's version folder. */
  async function pruneVersions(directory: string): Promise<void> {
    const names = (await readdir(directory)).filter((name) => name.endsWith(NOTE_FILE_SUFFIX)).sort()
    const excess = names.slice(0, Math.max(0, names.length - MAX_NOTE_BACKUPS))
    await Promise.all(excess.map((name) => rm(join(directory, name), { force: true })))
  }

  /**
   * Preserve a note's previous contents before it is replaced (Phase 10A).
   *
   * Only an existing file that really is a valid note is worth keeping, and an identical write
   * (the autosave queue can redeliver one) adds nothing to the history, so neither produces a
   * backup. The whole routine is best-effort: it swallows every failure, so a backup can never
   * corrupt or prevent the primary atomic save that follows it.
   */
  async function preservePreviousVersion(file: string, id: string, nextData: string): Promise<void> {
    try {
      let previous: string
      try {
        previous = await readFile(file, 'utf8')
      } catch {
        return // there is no existing file yet - nothing to preserve
      }
      if (previous === nextData) return // a redundant write, not a new version

      let valid = false
      try {
        const parsed = parseStoredNote(JSON.parse(previous))
        valid = parsed !== null && parsed.id === id
      } catch {
        valid = false
      }
      if (!valid) return // an unreadable file is not a version of this note

      const directory = join(paths.versions, id)
      await mkdir(directory, { recursive: true })
      await writeFileAtomic(join(directory, `${backupStamp()}${NOTE_FILE_SUFFIX}`), previous)
      await pruneVersions(directory)
    } catch {
      /* a backup is best-effort: never let it reach - or damage - the primary save */
    }
  }

  /** Move a note's file into `Backups/Deleted/`, preserving its UUID and its whole JSON. */
  async function moveToDeleted(id: string): Promise<void> {
    const source = notePath(id)
    const destination = deletedPath(id)
    try {
      await rename(source, destination)
    } catch (error) {
      if (isMissingFile(error)) return // deleting a missing note is not an error
      throw new NoteStorageError(
        'delete-failed',
        source,
        `could not move the note to Deleted: ${describe(error)}`,
        { cause: error }
      )
    }
    // Stamp the file with the deletion time so the Deleted area can show when it happened.
    try {
      const now = new Date()
      await utimes(destination, now, now)
    } catch {
      /* best effort: the note is already safe in Deleted */
    }
  }

  /** List every note in the Deleted area, newest deletion first. Corrupt files are still listed. */
  async function listDeleted(): Promise<DeletedNote[]> {
    await ensureLayout()

    let names: string[]
    try {
      names = await readdir(paths.deleted)
    } catch {
      return []
    }

    const items: DeletedNote[] = []

    for (const name of names) {
      if (!name.endsWith(NOTE_FILE_SUFFIX)) continue
      const file = join(paths.deleted, name)
      const stem = name.slice(0, -NOTE_FILE_SUFFIX.length)

      // A deletion time is cosmetic; an unreadable one must never hide the item.
      let deletedAt = new Date(0).toISOString()
      try {
        deletedAt = (await stat(file)).mtime.toISOString()
      } catch {
        /* keep the fallback */
      }

      let note: PersistedNote | null = null
      let error: string | undefined
      try {
        const parsed = parseStoredNote(JSON.parse(await readFile(file, 'utf8')))
        if (parsed && parsed.id === stem) {
          note = parsed
        } else if (parsed) {
          error = `its id "${parsed.id}" does not match the file name`
        } else {
          error = 'not a readable note'
        }
      } catch (problem) {
        error = `not a readable note: ${describe(problem)}`
      }

      const item: DeletedNote = {
        id: stem,
        title: note ? note.title : stem,
        deletedAt,
        restorable: note !== null
      }
      if (error !== undefined) item.error = error
      items.push(item)
    }

    return items.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt) || a.id.localeCompare(b.id))
  }

  /**
   * Move a deleted note back into the active library.
   *
   * Refuses to overwrite a note that is already active, and refuses a file that cannot be read
   * as a note, so a restore can neither duplicate an id nor destroy a live note.
   */
  async function restoreDeleted(id: string): Promise<RestoreNoteResult> {
    await ensureLayout()

    let destination: string
    try {
      destination = notePath(id)
    } catch (problem) {
      return { restored: false, error: describe(problem) }
    }

    const source = deletedPath(id)

    let raw: string
    try {
      raw = await readFile(source, 'utf8')
    } catch {
      return { restored: false, error: 'there is no deleted note with that id' }
    }

    let note: PersistedNote | null = null
    try {
      note = parseStoredNote(JSON.parse(raw))
    } catch {
      note = null
    }
    if (!note || note.id !== id) {
      return { restored: false, error: 'the stored file is not a readable note and cannot be restored' }
    }

    // An id must never be duplicated: refuse rather than overwrite a note that is already there.
    try {
      await access(destination)
      return { restored: false, error: 'a note with that id is already in the library' }
    } catch {
      /* the destination is free - good */
    }

    try {
      await rename(source, destination)
    } catch (problem) {
      return { restored: false, error: `could not restore the note: ${describe(problem)}` }
    }

    return { restored: true }
  }

  /** Permanently remove a note from the Deleted area. */
  async function purgeDeleted(id: string): Promise<void> {
    const file = deletedPath(id)
    try {
      await rm(file, { force: true })
    } catch (problem) {
      throw new NoteStorageError(
        'delete-failed',
        file,
        `could not permanently delete the note: ${describe(problem)}`,
        { cause: problem }
      )
    }
  }

  return {
    paths,
    ensureLayout,
    notePath,
    listNoteIds: async () => {
      await ensureLayout()
      try {
        const names = await readdir(paths.notes)
        return names
          .filter((name) => name.endsWith(NOTE_FILE_SUFFIX))
          .map((name) => name.slice(0, -NOTE_FILE_SUFFIX.length))
          .sort()
      } catch {
        return []
      }
    },
    loadAll,
    load: async (id: string) => {
      const file = notePath(id)
      let raw: string
      try {
        raw = await readFile(file, 'utf8')
      } catch {
        return null
      }
      try {
        const note = parseStoredNote(JSON.parse(raw))
        return note && note.id === id ? note : null
      } catch {
        return null
      }
    },
    save: async (note: PersistedNote) => {
      const file = notePath(note.id)
      const data = `${JSON.stringify(note, null, 2)}\n`
      try {
        await ensureLayout()
        // Preserve the previous contents first. This never throws (it swallows every failure),
        // so it can neither corrupt nor prevent the atomic write that follows it.
        await preservePreviousVersion(file, note.id, data)
        await writeFileAtomic(file, data)
      } catch (error) {
        if (error instanceof NoteStorageError) throw error
        throw new NoteStorageError(
          'write-failed',
          file,
          `could not write the note: ${describe(error)}`,
          { cause: error }
        )
      }
    },
    remove: moveToDeleted,
    listDeleted,
    restoreDeleted,
    purgeDeleted,
    readPreferences: async () => {
      await ensureLayout()
      try {
        const raw = await readFile(paths.preferences, 'utf8')
        const parsed: unknown = JSON.parse(raw)
        if (!isRecord(parsed)) {
          return {
            preferences: {},
            error: {
              code: 'invalid-shape',
              file: paths.preferences,
              message: 'preferences are not a JSON object; using defaults'
            }
          }
        }
        return { preferences: parsed }
      } catch (error) {
        if (isMissingFile(error)) return { preferences: {} }
        return {
          preferences: {},
          error: {
            code: 'invalid-json',
            file: paths.preferences,
            message: `could not read preferences: ${describe(error)}`
          }
        }
      }
    },
    writePreferences: async (values: Record<string, unknown>) => {
      try {
        await ensureLayout()
        await writeFileAtomic(paths.preferences, `${JSON.stringify(values, null, 2)}\n`)
      } catch (error) {
        throw new NoteStorageError(
          'write-failed',
          paths.preferences,
          `could not write preferences: ${describe(error)}`,
          { cause: error }
        )
      }
    }
  }
}

/** Re-exported so callers can talk about node shapes without importing the shared types. */
export type { PersistedNote, TipTapDoc, TipTapNode, NoteStyle }
