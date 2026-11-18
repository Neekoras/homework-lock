import { useEffect, useState } from 'react'
import { Library } from './components/Library'
import { SourceView } from './components/SourceView'

function currentRoute(): string | null {
  const match = window.location.hash.match(/^#\/s\/([\w-]+)/)
  return match ? match[1] : null
}

export default function App() {
  const [sourceId, setSourceId] = useState<string | null>(currentRoute)

  useEffect(() => {
    const onHash = () => setSourceId(currentRoute())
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
      </nav>
      {sourceId ? (
        <SourceView key={sourceId} id={sourceId} back={() => (window.location.hash = '#/')} />
      ) : (
        <Library open={(id) => (window.location.hash = `#/s/${id}`)} />
      )}
    </div>
  )
}
