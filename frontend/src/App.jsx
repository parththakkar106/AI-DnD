import { useEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { api } from './api'
import { AuthModal, ToastHost } from './components'
import Embers from './Embers.jsx'

const navClass = ({ isActive }) => `navlink${isActive ? ' active' : ''}`

export default function App() {
  // null until /auth/me resolves; in local mode multi_user=false hides all auth UI.
  const [me, setMe] = useState(null)
  const [authMode, setAuthMode] = useState(null) // 'register' | 'login' | null
  const [navOpen, setNavOpen] = useState(false) // mobile hamburger menu
  const location = useLocation()
  const navigate = useNavigate()
  const lastPath = useRef(null)
  // The old onrender.com host redirects here with ?from=render. Read it once,
  // then drop it from the URL so a bookmark taken now is the clean link.
  const [movedNotice, setMovedNotice] = useState(
    () => new URLSearchParams(location.search).get('from') === 'render'
  )

  useEffect(() => {
    api.getMe().then(setMe).catch(() => {})
  }, [])

  // Link tags (?ref=reddit-dnd, utm_source=...) are read by the pageview
  // effect below on the first view, then dropped like ?from=render so a link
  // someone copies from the address bar does not credit the same source again.
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const tags = ['ref', ...[...params.keys()].filter((k) => k.startsWith('utm_'))]
    const strip = tags.filter((k) => params.has(k))
    if (params.get('from') === 'render') strip.push('from')
    if (strip.length === 0) return
    strip.forEach((k) => params.delete(k))
    const query = params.toString()
    navigate({ pathname: location.pathname, search: query ? `?${query}` : '' }, { replace: true })
  }, [location.search, location.pathname, navigate])

  // One pageview per route the reader actually lands on. Guarded on the path
  // rather than fired on every render: StrictMode runs effects twice in dev,
  // and a re-render for unrelated state is not a new page.
  useEffect(() => {
    if (lastPath.current === location.pathname) return
    const first = lastPath.current === null
    lastPath.current = location.pathname
    // document.referrer survives client-side navigation, so it is only honest
    // on the first view — after that this was our own page, not a referral.
    const params = new URLSearchParams(location.search)
    api.trackPageview(location.pathname, {
      referrer: first ? document.referrer : '',
      ref: first ? (params.get('ref') || params.get('utm_source') || '') : '',
      first,
    })
  }, [location.pathname])

  const onAuthed = (newMe, mode) => {
    setAuthMode(null)
    if (mode === 'login') {
      // Different user now — reload so every page refetches its scoped data.
      window.location.reload()
    } else {
      setMe(newMe) // register upgrades the same user in place; data unchanged
    }
  }

  const logout = async () => {
    try { await api.logout() } catch { /* already logged out */ }
    window.location.reload()
  }

  return (
    <ToastHost>
      <Embers />
      <nav className="topnav">
        <span className="brand">⚔ AI D&D</span>
        <button
          className="nav-hamburger"
          aria-label="Menu"
          aria-expanded={navOpen}
          onClick={() => setNavOpen((o) => !o)}
        >
          {navOpen ? '✕' : '☰'}
        </button>
        <div className={`nav-links${navOpen ? ' open' : ''}`} onClick={() => setNavOpen(false)}>
          <NavLink to="/" end className={navClass}>
            Home
          </NavLink>
          <NavLink to="/adventures" className={navClass}>
            Adventures
          </NavLink>
          <NavLink to="/scenarios" className={navClass}>
            Scenarios
          </NavLink>
          <NavLink to="/scripts" className={navClass}>
            Scripts
          </NavLink>
          <NavLink to="/settings" className={navClass}>
            Settings
          </NavLink>
          <NavLink to="/guide" className={navClass}>
            Detailed Guide
          </NavLink>
          <NavLink to="/feedback" className={navClass}>
            Feedback
          </NavLink>
          {/* Power-user tooling, not part of the game — hidden for everyone else. */}
          {me?.power_user && (
            <NavLink to="/chat" className={navClass}>
              AI Chat
            </NavLink>
          )}
          {/* Owner only: the site's own traffic, on its own allowlist. */}
          {me?.analytics && (
            <NavLink to="/analytics" className={navClass}>
              Visitors
            </NavLink>
          )}
          {me?.multi_user && (
            <div className="nav-account">
              {me.is_guest ? (
                <>
                  <span className="guest-nudge"
                    title={me.guest_retention_days
                      ? `Guest adventures are deleted after ${me.guest_retention_days} days without a visit.`
                      : undefined}>
                    Playing as guest — sign up to keep your adventures
                  </span>
                  <button onClick={() => setAuthMode('login')}>Log in</button>
                  <button className="primary" onClick={() => setAuthMode('register')}>Sign up</button>
                </>
              ) : (
                <>
                  <span className="account-email" title={me.email}>{me.email}</span>
                  <button onClick={logout}>Log out</button>
                </>
              )}
            </div>
          )}
        </div>
      </nav>
      {movedNotice && (
        <div className="demo-banner moved-banner" role="status">
          <span>
            <strong>AI D&D has a new home: {window.location.host}.</strong>{' '}
            Bookmark this page. The old onrender.com link will stop working in the future.
          </span>
          <button onClick={() => setMovedNotice(false)} aria-label="Dismiss">✕</button>
        </div>
      )}
      <Outlet context={{ me, setMe }} />
      {authMode && (
        <AuthModal mode={authMode} onClose={() => setAuthMode(null)} onAuthed={onAuthed}
          retentionDays={me?.guest_retention_days}
          accountTurns={me?.demo?.enabled ? me.demo.account_turns_per_day : null} />
      )}
    </ToastHost>
  )
}
