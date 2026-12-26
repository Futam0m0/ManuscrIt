/**
 * Startup note restoration (Phase 9B2).
 *
 * Phase 9B1 made the application able to launch itself at Windows sign-in. This module is the
 * second half of that promise: when the process starts - by hand, or from the login item with
 * `--startup` - every saved note the user asked to see is put back on the desktop.
 *
 * The rules this module exists to enforce:
 *
 *  - **The decision belongs to the note, not to the login item.** A note is restored when its
 *    persisted `displayOnStartup` is exactly `true`. The global Windows login-item preference
 *    decides only whether Windows *launches the application*; it never decides which notes
 *    appear once it has (see {@link planStartup}).
 *  - **One bad note is not a bad startup.** Each note is restored inside its own `try`/`catch`:
 *    a failure is reported against that note's id and the remaining notes still restore.
 *    Nothing is deleted, rewritten or re-configured to "recover" from a failure - a note file
 *    is the user's data, and the repository already isolates a corrupt file through its
 *    `loadErrors`.
 *  - **Restoring twice must not show a note twice.** A note this restorer has already restored
 *    is skipped by a later call, so no call can open a second window for it. (The note-window
 *    manager's own `openWindowFor` guard is the second line of defence, not the only one.)
 *
 * Like the other `startup/` modules this one is **Electron-free and storage-free**: it is
 * handed the saved-note source and the "open this note" operation, so the orchestration can be
 * exercised by plain unit tests with injected fakes - never against a launched application or
 * the user's real note library.
 */

/** The least a saved note must expose for {@link createStartupRestorer} to judge it. */
export interface RestorableNote {
  id: string
  displayOnStartup: boolean
}

/** The saved-note source this module reads: the note repository's `all()`. */
export interface NoteSource {
  all(): readonly RestorableNote[]
}

/**
 * Show one saved note on the desktop; the note manager's `openNote(id)`.
 *
 * Restoration is a command, not a query: it succeeds when it does not throw. The operation is
 * deliberately *not* told how to build a window - it must go through the one existing
 * note-window pathway, so the desktop attachment, the saved geometry and the non-activating
 * reveal behave exactly as they do when the user opens a note from the library.
 */
export type OpenNote = (id: string) => void

/** Where restoration reports what it did; narrowed so tests can pass a spy instead of console. */
export interface RestoreLogger {
  log(message: string): void
  error(message: string): void
}

/** One note that could not be restored, with the reason. */
export interface RestoreFailure {
  id: string
  error: string
}

/** What one {@link StartupRestorer.restore} call did. */
export interface RestoreSummary {
  /** Whether storage was ready, so restoration was attempted at all. */
  ran: boolean
  /** Ids of the saved notes whose `displayOnStartup` is `true`. */
  eligible: string[]
  /** Ids whose window this call opened. */
  restored: string[]
  /** Eligible ids this call left alone because an earlier call had already restored them. */
  skipped: string[]
  /** Eligible ids that failed, each with its error message. */
  failed: RestoreFailure[]
}

export interface StartupRestorer {
  /**
   * Restore every eligible note that is not already restored.
   *
   * Safe to call more than once: a note already restored by this restorer is reported as
   * `skipped` and its window is never opened a second time.
   */
  restore(): RestoreSummary
}

/** How a restorer is built. The source is a getter so "not yet loaded" is expressible. */
export interface StartupRestorerDeps {
  /** The saved-note source, or `null` while storage has not been initialised. */
  source: () => NoteSource | null
  open: OpenNote
  logger?: RestoreLogger
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Build the startup restorer.
 *
 * The `source` getter is asked once per {@link StartupRestorer.restore} call. Returning `null`
 * - storage not initialised, or its initialisation failed - is not an error: restoration is
 * simply not attempted, because there is nothing trustworthy to restore *from*.
 */
export function createStartupRestorer(deps: StartupRestorerDeps): StartupRestorer {
  const logger = deps.logger ?? console
  // Ids this restorer has already put on the desktop. A repeat call skips them, so no call can
  // ever open a second window for the same note.
  const restored = new Set<string>()

  return {
    restore(): RestoreSummary {
      const source = deps.source()
      if (!source) {
        logger.log('[medieval-sticky-notes] startup: storage is not ready, no notes restored')
        return { ran: false, eligible: [], restored: [], skipped: [], failed: [] }
      }

      const eligible = source.all().filter((note) => note.displayOnStartup === true)
      const summary: RestoreSummary = {
        ran: true,
        eligible: eligible.map((note) => note.id),
        restored: [],
        skipped: [],
        failed: []
      }

      for (const note of eligible) {
        if (restored.has(note.id)) {
          summary.skipped.push(note.id)
          continue
        }
        try {
          deps.open(note.id)
          restored.add(note.id)
          summary.restored.push(note.id)
        } catch (error) {
          // One note's failure is that note's alone: it is reported against its id and the
          // loop carries on. The note is left exactly as it was - not deleted, not re-saved,
          // and its `displayOnStartup` is never touched.
          const message = describe(error)
          summary.failed.push({ id: note.id, error: message })
          logger.error(`[medieval-sticky-notes] could not restore note ${note.id}: ${message}`)
        }
      }

      logger.log(
        `[medieval-sticky-notes] startup: restored ${summary.restored.length} of ` +
          `${summary.eligible.length} note(s) marked "Display on Startup"`
      )
      return summary
    }
  }
}

/** The high-level decisions the startup sequence makes from the way the process was launched. */
export interface StartupPlan {
  /**
   * Whether to restore the notes marked "Display on Startup".
   *
   * Always `true`. It is an explicit field rather than an implicit action so the invariant is
   * stated - and tested - instead of merely assumed: the login-item preference decided whether
   * *Windows launched the application*; it has no say over which notes appear once it has.
   */
  restoreNotes: boolean
  /**
   * Whether the dashboard may take the keyboard. A manual launch focuses it; a Windows
   * sign-in launch (`--startup`) shows it without pulling focus from the user (Phase 9B1).
   */
  focusDashboard: boolean
}

/** Decide what startup does, given how the process was launched. */
export function planStartup(launchedAtLogin: boolean): StartupPlan {
  return {
    restoreNotes: true,
    focusDashboard: !launchedAtLogin
  }
}
