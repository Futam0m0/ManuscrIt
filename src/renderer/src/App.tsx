import DevPanel from './components/DevPanel'
import NoteWindow from './components/NoteWindow'

/**
 * The renderer bundle hosts two very different windows.
 *
 * A note window is the default. The temporary development-control panel is requested by
 * the main process with a `?panel=1` query, so both can share one build target without a
 * second HTML entry.
 */
export default function App() {
  const isDevPanel = new URLSearchParams(window.location.search).has('panel')
  return isDevPanel ? <DevPanel /> : <NoteWindow />
}
