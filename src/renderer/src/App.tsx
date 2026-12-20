import Dashboard from './components/Dashboard'
import DevPanel from './components/DevPanel'
import NoteWindow from './components/NoteWindow'

/**
 * The renderer bundle hosts three very different windows.
 *
 * A note window is the default. The main process asks for the others with a query, so all
 * three can share one build target without a second HTML entry: `?dashboard=1` is the
 * library (the application's normal startup window since Phase 6B3), and `?panel=1` is the
 * temporary development-control panel.
 */
export default function App() {
  const requested = new URLSearchParams(window.location.search)
  if (requested.has('panel')) return <DevPanel />
  if (requested.has('dashboard')) return <Dashboard />
  return <NoteWindow />
}
