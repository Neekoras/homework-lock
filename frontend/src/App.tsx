import { useEffect, useState } from 'react'
import { Library } from './components/Library'
import { ReviewPage } from './components/ReviewPage'
import { SettingsPage } from './components/Settings'
import { SourceView } from './components/SourceView'

type Route = { page: 'library' } | { page: 'source'; id: string } | { page: 'review' } | { page: 'settings' }

function currentRoute(): Route {
  const hash = window.location.hash
  const match = hash.match(/^#\/s\/([\w-]+)/)
  if (match) return { page: 'source', id: match[1] }
  if (hash.startsWith('#/review')) return { page: 'review' }
  if (hash.startsWith('#/settings')) return { page: 'settings' }
  return { page: 'library' }
}

export default function App() {
  const [route, setRoute] = useState<Route>(currentRoute)

  useEffect(() => {
    const onHash = () => setRoute(currentRoute())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  return (
    <div className="app">
      <nav className="topbar">
        <a href="#/" className="brand">
          <span className="brand-mark" aria-hidden>
            ◀◀
          </span>
          Rewind
        </a>
        <span className="tagline">Every note has a receipt.</span>
        <span className="nav-spacer" />
        <a href="#/review" className={`nav-link ${route.page === 'review' ? 'is-active' : ''}`}>
          Review
        </a>
        <a href="#/settings" className={`nav-link ${route.page === 'settings' ? 'is-active' : ''}`}>
          Settings
        </a>
      </nav>
      {route.page === 'source' && <SourceView key={route.id} id={route.id} back={() => (window.location.hash = '#/')} />}
      {route.page === 'review' && <ReviewPage />}
      {route.page === 'settings' && <SettingsPage />}
      {route.page === 'library' && <Library open={(id) => (window.location.hash = `#/s/${id}`)} />}
    </div>
  )
}
