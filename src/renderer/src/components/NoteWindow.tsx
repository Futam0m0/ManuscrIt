import type { Editor } from '@tiptap/react'
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent
} from 'react'
import { RESIZE_DIRECTIONS, type NoteState, type ResizeDirection } from '../../../shared/notes'
import { initialsFromStyle } from '../../../shared/illuminatedInitials'
import type { IlluminatedInitialsStyle, TipTapDoc } from '../../../shared/noteFile'
import {
  DEFAULT_PAPER,
  paperClasses,
  paperFromStyle,
  type PaperAppearance
} from '../../../shared/paper'
import { inkFromStyle } from '../../../shared/richText'
import { NoteEditor } from '../editor/NoteEditor'
import { PAPER_TEXTURE_URLS } from '../paperTextures'
import {
  beginPaperSave,
  paperSaveState,
  settlePaperSave,
  type PaperSaveState
} from '../paperAppearance'
import { QuillPalette } from './QuillPalette'

/**
 * A single frameless parchment note.
 *
 * Both dragging and resizing are implemented manually (not with `-webkit-app-region`)
 * because the window is re-parented into the Windows desktop layer and is moved and
 * sized natively by the main process. The renderer only reports pointer deltas over
 * IPC - it never touches Win32 itself.
 *
 * The note never sends its own id either: the main process resolves the note from the
 * sender window. Renaming, moving, resizing and editing therefore cannot be aimed at
 * another note.
 *
 * Since Phase 4 the note's body is a rich-text editor, so *only the heading* drags the
 * window: text selection and the formatting bar must never move the note.
 */
export default function NoteWindow() {
  const [state, setState] = useState<NoteState | null>(null)

  /** Title being typed. `null` means "show whatever is stored". */
  const [draftTitle, setDraftTitle] = useState<string | null>(null)
  /**
   * The whole-note ink the user has just chosen. The main process stores it but does not
   * echo a note state back on every edit, so the choice is kept here until the next push.
   */
  const [inkChoice, setInkChoice] = useState<string | null>(null)
  /**
   * The illuminated-initial settings the user has just chosen, for the same reason: the
   * choice is stored on the note but no state is echoed back for every edit.
   */
  const [initialsChoice, setInitialsChoice] = useState<IlluminatedInitialsStyle | null>(null)
  /**
   * The paper appearance the user has just chosen. The main process stores the material and
   * deliberately never pushes a note state back (see `setNotePaper`), so without a local copy
   * a change would not show until the note was closed and reopened. It previews the choice
   * immediately; a save the renderer can see fail - an IPC rejection or `{ ok: false }` - puts
   * the material back to the last one the main process *accepted* (`paperSaved` below). Only
   * the material can be chosen any more (Phase 7D5); the appearance still carries the note's
   * legacy edge and details through untouched, so the paper layer keeps its stored classes.
   */
  const [paperChoice, setPaperChoice] = useState<PaperAppearance | null>(null)
  /** Whether the quill dropdown (the writing-settings palette) is showing. */
  const [paletteOpen, setPaletteOpen] = useState(false)
  /**
   * The Display on Startup setting the user has just chosen. The main process stores it and
   * pushes the updated note state, but keeping the choice here too makes the toggle respond on
   * the same frame it is pressed - the same reason ink and initials keep a local copy.
   */
  const [startupChoice, setStartupChoice] = useState<boolean | null>(null)
  /**
   * The editor instance, handed up by `NoteEditor`, so the quill dropdown's selection-ink
   * controls can drive it. The dropdown is a child of `.note` - not of the editor's body - so
   * the instance has to travel up here.
   */
  const [editor, setEditor] = useState<Editor | null>(null)
  /** The problem the last paper save reported, if it failed. */
  const [paperError, setPaperError] = useState<string | null>(null)
  /**
   * What the paper panel knows the main process has accepted: the last accepted material, the
   * save ids that tell a stale reply from a current one, and which saves are still in flight.
   *
   * A resolved `noteApi.setPaper()` means the main process took the material into its in-memory
   * state - not that it reached the disk; an asynchronous disk-write failure is recorded by the
   * main process's own write queue and never returned through `setPaper()`. The main process never
   * echoes a note state back, so this is the only record of what it holds and `paperChoice` above is
   * merely a preview of it. It matters because a failure the renderer does receive has to go back to
   * the last material that was accepted - which is not the same thing as the material the note
   * opened with once a save has been accepted; and because a save accepted late has to bring the
   * preview into line with it.
   */
  const paperSaved = useRef<PaperSaveState>(paperSaveState(DEFAULT_PAPER.material))

  const dragOrigin = useRef<{ x: number; y: number } | null>(null)
  const resizeOrigin = useRef<{
    direction: ResizeDirection
    x: number
    y: number
    pointerId: number
  } | null>(null)

  useEffect(() => {
    let active = true
    window.noteApi
      .getState()
      .then((value) => {
        if (active && value) setState(value)
      })
      .catch(() => undefined)
    window.noteApi.onState((value) => {
      if (active) setState(value)
    })
    return () => {
      active = false
    }
  }, [])

  // The material a note opens with is the first one known to have been accepted (it is what the
  // stored style reads as). Seeding `paperSaved` from it is what lets a failed save fall back to the
  // last accepted material instead of to this one. Once a save has been started the note is not
  // read again, so a later push cannot undo what the user has since chosen.
  useEffect(() => {
    if (!state || paperSaved.current.latest > 0) return
    paperSaved.current = paperSaveState(paperFromStyle(state.note.style).material)
  }, [state])

  // The quill dropdown closes on a press outside it, or on Escape. It is a child of `.note`
  // and its controls (and the quill button that opens it) keep their own pointer-downs to
  // themselves, so a press that reaches the document is by definition outside the palette.
  // Closing the palette only hides the palette - the note itself is untouched, so it stays
  // editable throughout.
  useEffect(() => {
    if (!paletteOpen) return
    const close = (): void => setPaletteOpen(false)
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close()
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [paletteOpen])

  // --- keyboard focus on a real press (Phase 8B) -----------------------------
  // A note lives inside the Windows desktop window (`Progman`), so the OS does not activate it
  // when it is clicked and real keystrokes would be lost even though the click reaches the
  // renderer. The main process restores the keyboard focus with the proven Win32 sequence on
  // hearing `noteApi.focus()`. This is the *capture* phase so the press still counts when a
  // child - the title field, the writing-settings palette, a resize handle - stops the event
  // from bubbling. It is sent on pointer-down only, never on show or open, so opening a note
  // never steals focus and interacting with another window never reaches here at all.
  const handleNotePointerDown = useCallback(() => {
    window.noteApi.focus()
  }, [])

  // --- dragging (the heading only) -------------------------------------------
  // The heading owns these handlers and nothing else does. A pointer-down on the text or
  // the formatting bar must place a caret or press a button, never start a window drag.
  // The title field and the two header buttons stop propagation of their own pointer-down
  // so that editing the title does not move the note either.

  const handlePointerDown = useCallback((event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    dragOrigin.current = { x: event.screenX, y: event.screenY }
    event.currentTarget.setPointerCapture(event.pointerId)
  }, [])

  const handlePointerMove = useCallback((event: PointerEvent<HTMLDivElement>) => {
    const origin = dragOrigin.current
    if (!origin) return
    const dx = event.screenX - origin.x
    const dy = event.screenY - origin.y
    if (dx === 0 && dy === 0) return
    dragOrigin.current = { x: event.screenX, y: event.screenY }
    window.noteApi.moveBy(dx, dy)
  }, [])

  const stopDrag = useCallback((event: PointerEvent<HTMLDivElement>) => {
    dragOrigin.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }, [])

  // --- resizing (eight edge / corner handles) --------------------------------

  const handleResizeDown = useCallback(
    (direction: ResizeDirection) => (event: PointerEvent<HTMLDivElement>) => {
      event.stopPropagation()
      if (event.button !== 0) return
      resizeOrigin.current = {
        direction,
        x: event.screenX,
        y: event.screenY,
        pointerId: event.pointerId
      }
      event.currentTarget.setPointerCapture(event.pointerId)
      window.noteApi.resizeStart(direction)
    },
    []
  )

  const handleResizeMove = useCallback((event: PointerEvent<HTMLDivElement>) => {
    const origin = resizeOrigin.current
    if (!origin) return
    window.noteApi.resizeMove(origin.direction, event.screenX - origin.x, event.screenY - origin.y)
  }, [])

  const handleResizeUp = useCallback((event: PointerEvent<HTMLDivElement>) => {
    const origin = resizeOrigin.current
    if (!origin) return
    resizeOrigin.current = null
    window.noteApi.resizeEnd()
    if (event.currentTarget.hasPointerCapture(origin.pointerId)) {
      event.currentTarget.releasePointerCapture(origin.pointerId)
    }
  }, [])

  // --- controls --------------------------------------------------------------

  const handleClose = useCallback(() => {
    window.noteApi.close()
  }, [])

  const handleCreateNote = useCallback(() => {
    window.noteApi.createNote()
  }, [])

  /**
   * Flip this note's Display on Startup setting. The value is previewed immediately and the
   * existing `note:set-display-on-startup` setter persists it; the main process also pushes the
   * updated state back. Only if the setter refuses the change (it answers `null`) is the
   * preview put back, so the toggle never shows a setting the main process is not holding.
   */
  const handleToggleStartup = useCallback(() => {
    const previous = startupChoice ?? state?.note.displayOnStartup ?? true
    const next = !previous
    setStartupChoice(next)
    void window.noteApi
      .setDisplayOnStartup(next)
      .then((meta) => {
        if (!meta) setStartupChoice(previous)
      })
      .catch(() => setStartupChoice(previous))
  }, [startupChoice, state])

  const storedTitle = state?.note.title ?? ''
  const titleValue = draftTitle ?? storedTitle
  /** What the header toggle shows: the local choice, else what the note stores. */
  const displayOnStartup = startupChoice ?? state?.note.displayOnStartup ?? true

  /** Send the typed title to the main process; a rename never changes the note's id. */
  const commitTitle = useCallback(() => {
    if (draftTitle === null) return
    const next = draftTitle.trim()
    if (next === storedTitle || next.length === 0) {
      setDraftTitle(null)
      return
    }
    void window.noteApi
      .rename(next)
      .then(() => setDraftTitle(null))
      .catch(() => setDraftTitle(null))
  }, [draftTitle, storedTitle])

  // --- content and ink -------------------------------------------------------

  /**
   * Every document change goes to the main process, which debounces it and writes it
   * through the Phase 3 autosave queue. The renderer never touches a file.
   */
  const handleContentChange = useCallback((next: TipTapDoc) => {
    window.noteApi.setContent(next)
  }, [])

  /**
   * Keep the editor instance the editor hands up. The quill dropdown needs it for its
   * selection-ink controls, but the dropdown is a child of `.note` rather than of the
   * editor's body, so the instance is parked here.
   */
  const handleEditorReady = useCallback((instance: Editor | null) => {
    setEditor(instance)
  }, [])

  /**
   * The whole-note ink is kept locally as well as sent: the main process stores it but
   * does not echo a note state back for every edit, so the choice has to survive here.
   */
  const handleInkChange = useCallback((ink: string) => {
    setInkChoice(ink)
    window.noteApi.setInk(ink)
  }, [])

  /**
   * Likewise the illuminated initial: it is stored on the note (`style.illuminatedInitials`)
   * and only ever changes how the first letter is drawn, never the text itself.
   */
  const handleInitialsChange = useCallback((next: IlluminatedInitialsStyle) => {
    setInitialsChoice(next)
    window.noteApi.setInitials(next)
  }, [])

  /**
   * A new paper appearance: preview it here and save its material through the existing `setPaper`
   * IPC.
   *
   * Since Phase 7D3 the material is the only axis the note persists, so only `next.material` is
   * sent - the main process writes `style.paperMaterial` and leaves the note's legacy edge and
   * detail fields exactly as they are. Only the material can be chosen any more (Phase 7D5), but
   * the whole appearance is still previewed locally: the one it carries keeps the note's stored
   * edge and details, which the paper layer still names in its classes (they no longer paint).
   *
   * The save is not awaited before the preview: the note repaints from `paperChoice` on this render,
   * so a change is visible immediately and never needs the note re-opening. The reply is then folded
   * into `paperSaved`, which decides what a failure rolls the material back to, which replies are
   * still relevant, and whether the preview has to catch up to a material the main process accepted
   * late. A reply only ever means the main process *accepted* the material, or that the IPC itself
   * failed - the disk write that follows is the main process's own queue, with no queue here and no
   * way for a disk-write failure to reach this handler.
   */
  const handlePaperChange = useCallback((next: PaperAppearance) => {
    const { state: started, request } = beginPaperSave(paperSaved.current)
    paperSaved.current = started

    setPaperChoice(next)
    setPaperError(null)

    const settle = (failure: string | null): void => {
      // Read at reply time, not at request time: a newer save may have been started - or even
      // acknowledged - while this one was in flight, and where this reply fits among them is
      // exactly what decides whether it still counts.
      const outcome = settlePaperSave(paperSaved.current, request, next.material, failure)
      paperSaved.current = outcome.state
      // The save did not reach the main process: put the material back to the last one it accepted -
      // which is the one an earlier successful save left there, not necessarily the one the note
      // opened with - and say why, so the palette never shows a material the main process is not
      // holding.
      if (outcome.error !== null) setPaperError(outcome.error)
      // A reply only ever moves the material: the edge and the details are previewed locally and are
      // not persisted, so they are never rolled back. `null` means "leave the material alone" - a
      // save the user has already moved past; otherwise the preview catches up to (or falls back to)
      // the accepted material, keeping the edge and details currently on screen.
      if (outcome.preview !== null) {
        const material = outcome.preview
        setPaperChoice((current) => (current ? { ...current, material } : current))
      }
    }

    void window.noteApi
      .setPaper(next.material)
      .then((result) => {
        settle(result.ok ? null : result.error ?? 'Could not save the paper appearance.')
      })
      .catch((error: unknown) => {
        settle(error instanceof Error ? error.message : 'Could not save the paper appearance.')
      })
  }, [])

  /**
   * The paper appearance on screen: the choice just made, else the one stored on the note.
   *
   * The main process stores the appearance but deliberately never echoes a note state back
   * (see `setNotePaper`), so the local `paperChoice` is what makes a change visible at once -
   * exactly why ink and initials keep their own local choice. A note with no paper fields of
   * its own reads as the defaults (the look it has always had) and an unknown stored value
   * falls back the same way, both through `paperFromStyle`.
   *
   * The material's bundled WebP is applied inline because Vite fingerprints the asset URL, so
   * it cannot live in the stylesheet. The sheet covers the whole window (`cover`, `center`,
   * `no-repeat`), and only the material is rendered - the edge and detail classes the shared
   * helper still emits carry no rules any more.
   */
  const storedPaper = state ? paperFromStyle(state.note.style) : DEFAULT_PAPER
  const paper = paperChoice ?? storedPaper
  const paperStyle: CSSProperties = {
    backgroundImage: `url("${PAPER_TEXTURE_URLS[paper.material]}")`
  }

  return (
    <div className="stage">
      <div className="note" onPointerDownCapture={handleNotePointerDown}>
        <div
          className={`note__paper ${paperClasses(paper)}`}
          style={paperStyle}
          aria-hidden="true"
        />
        <div
          className="note__header"
          title="Drag the heading to move - drag an edge or corner to resize"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={stopDrag}
          onPointerCancel={stopDrag}
        >
          <input
            className="note__title"
            value={titleValue}
            aria-label="Note title"
            title="Note title - edits are saved automatically"
            spellCheck={false}
            onPointerDown={(event) => event.stopPropagation()}
            onChange={(event) => setDraftTitle(event.target.value)}
            onBlur={commitTitle}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.currentTarget.blur()
              } else if (event.key === 'Escape') {
                setDraftTitle(null)
                event.currentTarget.blur()
              }
            }}
          />
          <div className="note__header-actions">
            {/* Display on Startup: whether this note is put back on the desktop the next time
                the application starts. It is a toggle, so it presses in when the note is shown
                at startup and dims when it is not; the setting is stored on the note itself and
                saved the moment it changes. Like every other header button its pointer-down is
                stopped so pressing it can never start a window drag. */}
            <button
              className={`note__startup${displayOnStartup ? ' is-active' : ''}`}
              type="button"
              aria-pressed={displayOnStartup}
              aria-label="Display on startup"
              title={
                displayOnStartup
                  ? 'Shown on the desktop when the app starts - click to hide it at startup'
                  : 'Hidden at startup - click to show it when the app starts'
              }
              onPointerDown={(event) => event.stopPropagation()}
              onClick={handleToggleStartup}
            >
              &#9728;
            </button>
            {/* The quill: it opens the floating writing-settings palette (ink, illuminated
                initials, paper material). The dropdown itself is rendered below as a child of
                `.note`, so this button only toggles it. Its pointer-down is stopped for the
                same reason the palette's is: the palette closes on any press it can see, so
                without this the press would close it and the click would open it again. */}
            <button
              className={`note__quill${paletteOpen ? ' is-active' : ''}`}
              type="button"
              aria-label="Writing settings"
              aria-expanded={paletteOpen}
              aria-haspopup="dialog"
              title="Writing settings - ink, illuminated initials and paper material"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => setPaletteOpen((open) => !open)}
            >
              &#10087;
            </button>
            <button
              className="note__action"
              type="button"
              title="New note (temporary development control)"
              aria-label="Create another note"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={handleCreateNote}
            >
              +
            </button>
            <button
              className="note__close"
              type="button"
              aria-label="Close note"
              title="Close note (keeps its file)"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={handleClose}
            >
              &#215;
            </button>
          </div>
        </div>

        <div className="note__body">
          {state ? (
            <NoteEditor
              doc={state.note.content}
              inkColour={inkChoice ?? inkFromStyle(state.note.style)}
              initials={initialsChoice ?? initialsFromStyle(state.note.style)}
              onChange={handleContentChange}
              onEditorReady={handleEditorReady}
            />
          ) : (
            <p className="note__hint">Summoning the parchment...</p>
          )}
        </div>

        {/* A child of `.note`, never of the editor's body: `.note__body` clips its overflow,
            so the palette is bounded by the note's own box instead - it can never leave the
            note, reach past the transparent window, or be cut off. It is anchored below the
            quill button in the heading (`note.css`) and scrolls internally when a note is too
            small to show it whole. */}
        {paletteOpen && state && editor ? (
          <QuillPalette
            editor={editor}
            inkColour={inkChoice ?? inkFromStyle(state.note.style)}
            initials={initialsChoice ?? initialsFromStyle(state.note.style)}
            appearance={paper}
            error={paperError}
            onInkChange={handleInkChange}
            onInitialsChange={handleInitialsChange}
            onPaperChange={handlePaperChange}
          />
        ) : null}

        {RESIZE_DIRECTIONS.map((direction) => (
          <div
            key={direction}
            className={`note__handle note__handle--${direction}`}
            role="presentation"
            onPointerDown={handleResizeDown(direction)}
            onPointerMove={handleResizeMove}
            onPointerUp={handleResizeUp}
            onPointerCancel={handleResizeUp}
          />
        ))}
      </div>
    </div>
  )
}
