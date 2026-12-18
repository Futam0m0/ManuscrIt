export interface DesktopAttachment {
  attached: boolean
  mode: string
  host: string | null
  hostHandle: string | null
  interactive: boolean
  error?: string
}

export interface NoteApi {
  close: () => void
  moveBy: (dx: number, dy: number) => void
  getAttachment: () => Promise<DesktopAttachment | null>
  onAttachment: (listener: (attachment: DesktopAttachment) => void) => void
}

declare global {
  interface Window {
    noteApi: NoteApi
  }
}
