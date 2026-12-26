import React from 'react'
import ReactDOM from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import App from './App.jsx'
import Home from './pages/Home.jsx'
import Adventures from './pages/Adventures.jsx'
import Scenarios from './pages/Scenarios.jsx'
import ScenarioSummary from './pages/ScenarioSummary.jsx'
import ScenarioEditor from './pages/ScenarioEditor.jsx'
import Play from './pages/Play'
import Scripts from './pages/Scripts.jsx'
import Settings from './pages/Settings.jsx'
import Chat from './pages/Chat.jsx'
import Feedback from './pages/Feedback.jsx'
import { trackKeyboardInset } from './keyboard.js'
import './index.css'

trackKeyboardInset()

// Loads a page's module on first visit. The script editor carries CodeMirror
// and the analytics page is owner only, so bundling them up front made every
// player download both before the first screen could render.
const lazyPage = (load) => async () => ({ Component: (await load()).default })

// A deploy replaces the chunk files, so a tab opened before it asks for a chunk
// name that no longer exists and the import fails. Reload once to fetch the
// new index.html and its chunk names.
// shortcut: one reload per tab session. A second deploy in the same session
// shows the router's error page; clear the flag on a successful load if that
// matters.
window.addEventListener('vite:preloadError', (event) => {
  if (sessionStorage.getItem('aidnd.chunkReload')) return
  sessionStorage.setItem('aidnd.chunkReload', '1')
  event.preventDefault()
  window.location.reload()
})

const router = createBrowserRouter([
  {
    path: '/',
    element: <App />,
    children: [
      { index: true, element: <Home /> },
      { path: 'adventures', element: <Adventures /> },
      { path: 'scenarios', element: <Scenarios /> },
      { path: 'scenarios/:id', element: <ScenarioSummary /> },
      { path: 'scenarios/:id/edit', element: <ScenarioEditor /> },
      { path: 'play/:id', element: <Play /> },
      { path: 'scripts', element: <Scripts /> },
      { path: 'scripts/:id', lazy: lazyPage(() => import('./pages/ScriptEditor.jsx')) },
      { path: 'settings', element: <Settings /> },
      { path: 'guide/:topic?', lazy: lazyPage(() => import('./pages/Guide')) },
      { path: 'feedback', element: <Feedback /> },
      // Power users only — the page redirects home and the API 404s otherwise.
      { path: 'chat', element: <Chat /> },
      // Owner only, by a separate allowlist; same redirect-and-404 treatment.
      { path: 'analytics', lazy: lazyPage(() => import('./pages/Analytics.jsx')) },
    ],
  },
])

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <RouterProvider router={router} />
  </React.StrictMode>,
)
