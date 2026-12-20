import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
// The manuscript faces are bundled with the application, so no note ever depends on the
// user having a particular font installed. Each import pulls in the latin subset only.
import '@fontsource/eb-garamond/latin-400.css'
import '@fontsource/eb-garamond/latin-400-italic.css'
import '@fontsource/cormorant-garamond/latin-400.css'
import '@fontsource/cormorant-garamond/latin-400-italic.css'
import '@fontsource/im-fell-english/latin-400.css'
import '@fontsource/im-fell-english/latin-400-italic.css'
import '@fontsource/medievalsharp/latin-400.css'
import './styles/note.css'
import './styles/editor.css'
import './styles/dev.css'
import './styles/dashboard.css'

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
