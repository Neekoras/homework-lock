import { useEffect, useState } from 'react'

export type Route =
  | { page: 'home' }
  | { page: 'notebook'; id: string }
  | { page: 'source'; id: string; block: string | null }
  | { page: 'set'; id: string }
  | { page: 'review' }
  | { page: 'settings' }

export function parseRoute(hash: string): Route {
  const [path, query = ''] = hash.replace(/^#/, '').split('?')
  const notebook = path.match(/^\/n\/([\w-]+)/)
  if (notebook) return { page: 'notebook', id: notebook[1] }
  const source = path.match(/^\/s\/([\w-]+)/)
  if (source) return { page: 'source', id: source[1], block: new URLSearchParams(query).get('b') }
  const set = path.match(/^\/set\/([\w-]+)/)
  if (set) return { page: 'set', id: set[1] }
  if (path.startsWith('/review')) return { page: 'review' }
  if (path.startsWith('/settings')) return { page: 'settings' }
  return { page: 'home' }
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash))
  useEffect(() => {
    const onHash = () => setRoute(parseRoute(window.location.hash))
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  return route
}

export const go = (hash: string) => {
  window.location.hash = hash
}
