/**
 * Local JSON storage for notes.
 *
 * This module owns *where* and *how* note data is written:
 *
 * ```
 * Documents/Medieval Sticky Notes/
 *   Notes/<uuid>.note.json     one file per note
 *   Settings/preferences.json  application preferences
 *   Backups/                   reserved for later phases
 * ```
 *
 * It intentionally imports nothing from Electron - the caller supplies the base
 * directory (`app.getPath('documents')` in the main process, a temp folder in tests) -
 * so the entire storage layer can be exercised by plain Node tests.
 *
 * Only `node:*` built-ins are imported, and relative imports are type-only, so this file
 * stays a leaf module that Node can load directly with its TypeScript type stripping.
 */

import { mkdir, open, readdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { PersistedNote, TipTapDoc, TipTapNode, NoteStyle } from '../../shared/noteFile'
import type { NoteReport } from '../../shared/notes'

/** Folder created inside the user's Documents directory. */
export const APP_FOLDER_NAME = 'Medieval Sticky Notes'
/** Suffix of every note file. */
export const NOTE_FILE_SUFFIX = '.note.json'

const NOTES_FOLDER = 'Notes'
const SETTINGS_FOLDER = 'Settings'
const BACKUPS_FOLDER = 'Backups'
const PREFERENCES_FILE = 'preferences.json'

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
  /** Atomically write a note. */
  save(note: PersistedNote): Promise<void>
  /** Permanently delete a note's file. Deleting a missing file is not an error. */
  remove(id: string): Promise<void>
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
      try {
        await ensureLayout()
        await writeFileAtomic(file, `${JSON.stringify(note, null, 2)}\n`)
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
    remove: async (id: string) => {
      const file = notePath(id)
      try {
        await rm(file, { force: true })
      } catch (error) {
        throw new NoteStorageError(
          'delete-failed',
          file,
          `could not delete the note file: ${describe(error)}`,
          { cause: error }
        )
      }
    },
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
