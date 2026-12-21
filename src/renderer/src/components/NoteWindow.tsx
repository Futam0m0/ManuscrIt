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
import { DEFAULT_PAPER, paperClasses, paperFromStyle } from '../../../shared/paper'
import { inkFromStyle } from '../../../shared/richText'
import { NoteEditor } from '../editor/NoteEditor'
import { stainVars } from '../paperSurface'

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

  // The window is resized natively; mirror the real viewport size so the footer shows
  // the true dimensions and to prove the content reflows with the window.
  useEffect(() => {
    const onResize = (): void => {
      setSize({ width: window.innerWidth, height: window.innerHeight })
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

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

  const attachment = state?.attachment ?? null
  const statusLabel = attachment
    ? attachment.attached
      ? `on desktop (${attachment.mode})${attachment.interactive ? ' - interactive' : ' - behind icons'}`
      : `NOT attached (${attachment.mode})${attachment.error ? ` - ${attachment.error}` : ''}`
    : 'checking desktop layer...'

  /**
   * The paper appearance, read straight from the stored style. There is no separate local
   * choice here (unlike ink and initials): nothing in this phase changes the appearance, and
   * a note with no paper fields reads as the defaults - the look it has always had. The
   * stain anchors are derived from the note id so the ageing pattern is stable and unique.
   */
  const paper = state ? paperFromStyle(state.note.style) : DEFAULT_PAPER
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
              onChange={handleContentChange}
              onInkChange={handleInkChange}
              onInitialsChange={handleInitialsChange}
            />
          ) : (
            <p className="note__hint">Summoning the parchment...</p>
          )}
        </div>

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
