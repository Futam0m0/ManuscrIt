import type { NoteState, ResizeDirection } from '../../../shared/notes'

/** Shape of the bridge exposed by `src/preload/index.ts`. */
export interface NoteApi {
  getState: () => Promise<NoteState | null>
  close: () => void
  moveBy: (dx: number, dy: number) => void
  resizeStart: (direction: ResizeDirection) => void
  resizeMove: (direction: ResizeDirection, dx: number, dy: number) => void
  resizeEnd: () => void
  createNote: () => void
  onState: (listener: (state: NoteState) => void) => void
}

declare global {
  interface Window {
    noteApi: NoteApi
  }
}
