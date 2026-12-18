import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react'
import type { DesktopAttachment } from '../types/global'

/**
 * A single frameless parchment note.
 *
 * Dragging is implemented manually (not with `-webkit-app-region: drag`) because the
 * window is re-parented into the Windows desktop layer and is moved natively by the
 * main process. The renderer only reports pointer deltas over IPC.
 */
export default function NoteWindow() {
  const [attachment, setAttachment] = useState<DesktopAttachment | null>(null)
  const [interactions, setInteractions] = useState(0)
  const dragOrigin = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    let active = true
    window.noteApi
      .getAttachment()
      .then((value) => {
        if (active && value) setAttachment(value)
      })
      .catch(() => undefined)
    window.noteApi.onAttachment((value) => {
      if (active) setAttachment(value)
    })
    return () => {
      active = false
    }
  }, [])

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

  const handleClose = useCallback(() => {
    window.noteApi.close()
  }, [])

  const statusLabel = attachment
    ? attachment.attached
      ? `on desktop (${attachment.mode})${attachment.interactive ? ' - interactive' : ' - behind icons'}`
      : `NOT attached (${attachment.mode})${attachment.error ? ` - ${attachment.error}` : ''}`
    : 'checking desktop layer...'

  return (
    <div className="stage">
      <div
        className="note"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={stopDrag}
        onPointerCancel={stopDrag}
      >
        <div className="note__header">
          <span className="note__title">Parchment</span>
          <button
            className="note__close"
            type="button"
            aria-label="Close note"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={handleClose}
          >
            &#215;
          </button>
        </div>
        <div className="note__body">
          <p>Hear ye, hear ye.</p>
          <p>
            This parchment lives on the Windows desktop &mdash; pinned to it, behind
            ordinary windows, and still yours to drag or close.
          </p>
        </div>
        <div className="note__footer">
          <span>{statusLabel}</span>
          <span>interactions: {interactions}</span>
        </div>
      </div>
    </div>
  )
}
