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
import { stainVars } from '../paperSurface'
import {
  beginPaperSave,
  paperSaveState,
  settlePaperSave,
  type PaperSaveState
} from '../paperAppearance'
import { PaperAppearancePopover } from './PaperAppearancePopover'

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
  const [interactions, setInteractions] = useState(0)
  const [size, setSize] = useState({ width: window.innerWidth, height: window.innerHeight })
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
   * The paper appearance the user has just chosen. The main process stores it and
   * deliberately never pushes a note state back (see `setNotePaper`), so without a local copy
   * a change would not show until the note was closed and reopened. It previews the choice
   * immediately; a save the renderer can see fail - an IPC rejection or `{ ok: false }` - puts
   * it back to the last appearance the main process *accepted* (`paperSaved` below).
   */
  const [paperChoice, setPaperChoice] = useState<PaperAppearance | null>(null)
  /** Whether the paper-appearance panel is showing. */
  const [paperOpen, setPaperOpen] = useState(false)
  /** The problem the last paper save reported, if it failed. */
  const [paperError, setPaperError] = useState<string | null>(null)
  /**
   * What the paper panel knows the main process has accepted: the last accepted appearance, the
   * save ids that tell a stale reply from a current one, and which saves are still in flight.
   *
   * A resolved `noteApi.setPaper()` means the main process took the appearance into its in-memory
   * state - not that it reached the disk; an asynchronous disk-write failure is recorded by the
   * main process's own write queue and never returned through `setPaper()`. The main process never
   * echoes a note state back, so this is the only record of what it holds and `paperChoice` above is
   * merely a preview of it. It matters because a failure the renderer does receive has to go back to
   * the last appearance that was accepted - which is not the same thing as the appearance the note
   * opened with once a save has been accepted; and because a save accepted late has to bring the
   * preview into line with it.
   */
  const paperSaved = useRef<PaperSaveState>(paperSaveState(DEFAULT_PAPER))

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

  // The appearance a note opens with is the first one known to have been accepted (it is what the
  // stored style reads as). Seeding `paperSaved` from it is what lets a failed save fall back to the
  // last accepted appearance instead of to this one. Once a save has been started the note is not
  // read again, so a later push cannot undo what the user has since chosen.
  useEffect(() => {
    if (!state || paperSaved.current.latest > 0) return
    paperSaved.current = paperSaveState(paperFromStyle(state.note.style))
  }, [state])

  // The window is resized natively; mirror the real viewport size so the footer shows
  // the true dimensions and to prove the content reflows with the window.
  useEffect(() => {
    const onResize = (): void => {
      setSize({ width: window.innerWidth, height: window.innerHeight })
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // The panel closes on a press outside it, or on Escape. It is a child of `.note` and its
  // controls (and the toolbar button that opens it) keep their own pointer-downs to
  // themselves, so a press that reaches the document is by definition outside the panel.
  // Closing the panel only hides the panel - the note itself is untouched.
  useEffect(() => {
    if (!paperOpen) return
    const close = (): void => setPaperOpen(false)
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close()
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [paperOpen])

  // --- dragging (the heading only) -------------------------------------------
  // The heading owns these handlers and nothing else does. A pointer-down on the text or
  // the formatting bar must place a caret or press a button, never start a window drag.
  // The title field and the two header buttons stop propagation of their own pointer-down
  // so that editing the title does not move the note either.

  const handlePointerDown = useCallback((event: PointerEvent<HTMLDivElement>) => {
    // Counted so interactivity can be verified from a screenshot during testing.
    setInteractions((count) => count + 1)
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

  const storedTitle = state?.note.title ?? ''
  const titleValue = draftTitle ?? storedTitle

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

  const displayOnStartup = state?.note.displayOnStartup ?? true
  const handleToggleStartup = useCallback(() => {
    void window.noteApi.setDisplayOnStartup(!displayOnStartup)
  }, [displayOnStartup])

  // --- content and ink -------------------------------------------------------

  /**
   * Every document change goes to the main process, which debounces it and writes it
   * through the Phase 3 autosave queue. The renderer never touches a file.
   */
  const handleContentChange = useCallback((next: TipTapDoc) => {
    window.noteApi.setContent(next)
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
   * A new, complete paper appearance: preview it here and save it through the existing
   * `setPaper` IPC.
   *
   * Every change sends the **whole** appearance (`{ material, edge, details }`). `withPaper()`
   * normalises whatever it is given, so a partial payload would silently reset every field it
   * left out - a material change would clear the edge and all five details.
   *
   * The save is not awaited before the preview: the note repaints from `paperChoice` on this
   * render, so a change is visible immediately and never needs the note re-opening. The reply is
   * then folded into `paperSaved`, which decides what a failure rolls back to, which replies are
   * still relevant, and whether the preview has to catch up to a save the main process accepted
   * late. A reply only ever means the main process *accepted* the appearance, or that the IPC
   * itself failed - the disk write that follows is the main process's own queue, with no queue
   * here and no way for a disk-write failure to reach this handler.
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
      const outcome = settlePaperSave(paperSaved.current, request, next, failure)
      paperSaved.current = outcome.state
      // The save did not reach the main process: put the preview back to the last appearance it
      // accepted - which is the one an earlier successful save left there, not necessarily the one
      // the note opened with - and say why, so the panel never shows an appearance the main process
      // is not holding.
      if (outcome.error !== null) setPaperError(outcome.error)
      // A save that the main process accepted while the user had already moved past it leaves the
      // preview alone; one that turns out to be the newest accepted appearance brings the preview
      // back to it.
      if (outcome.preview !== null) setPaperChoice(outcome.preview)
    }

    void window.noteApi
      .setPaper(next)
      .then((result) => {
        settle(result.ok ? null : result.error ?? 'Could not save the paper appearance.')
      })
      .catch((error: unknown) => {
        settle(error instanceof Error ? error.message : 'Could not save the paper appearance.')
      })
  }, [])

  const attachment = state?.attachment ?? null
  const statusLabel = attachment
    ? attachment.attached
      ? `on desktop (${attachment.mode})${attachment.interactive ? ' - interactive' : ' - behind icons'}`
      : `NOT attached (${attachment.mode})${attachment.error ? ` - ${attachment.error}` : ''}`
    : 'checking desktop layer...'

  /**
   * The paper appearance on screen: the choice just made, else the one stored on the note.
   *
   * The main process stores the appearance but deliberately never echoes a note state back
   * (see `setNotePaper`), so the local `paperChoice` is what makes a change visible at once -
   * exactly why ink and initials keep their own local choice. A note with no paper fields of
   * its own reads as the defaults (the look it has always had) and an unknown stored value
   * falls back the same way, both through `paperFromStyle`. The stain anchors are derived
   * from the note id so the ageing pattern is stable and unique.
   */
  const storedPaper = state ? paperFromStyle(state.note.style) : DEFAULT_PAPER
  const paper = paperChoice ?? storedPaper
  const paperStainStyle = stainVars(state?.note.id ?? '') as CSSProperties

  return (
    <div className="stage">
      <div className="note">
        <div
          className={`note__paper ${paperClasses(paper)}`}
          style={paperStainStyle}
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
              paperOpen={paperOpen}
              onTogglePaper={() => setPaperOpen((open) => !open)}
              onChange={handleContentChange}
              onInkChange={handleInkChange}
              onInitialsChange={handleInitialsChange}
            />
          ) : (
            <p className="note__hint">Summoning the parchment...</p>
          )}
        </div>

        {/* A child of `.note`, never of the toolbar: the toolbar sits inside `.note__body`,
            which clips its overflow, so the panel is bounded by the note's own box instead. */}
        {paperOpen ? (
          <PaperAppearancePopover
            appearance={paper}
            error={paperError}
            onChange={handlePaperChange}
          />
        ) : null}

        <div className="note__footer">
          <span>{statusLabel}</span>
          <button
            className="note__startup"
            type="button"
            title="Whether a later phase should show this note when the app starts"
            aria-label="Toggle display on startup"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={handleToggleStartup}
          >
            startup: {displayOnStartup ? 'on' : 'off'}
          </button>
          <span>
            {size.width}&times;{size.height} &middot; interactions: {interactions}
            {state ? ` · saved ${new Date(state.note.updatedAt).toLocaleTimeString()}` : ''}
          </span>
        </div>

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
