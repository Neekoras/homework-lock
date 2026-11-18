import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { House, Menu, Monitor, Moon, Plus, Repeat2, Settings, Sun } from 'lucide-react'
import type { CanvasStatus, Notebook } from '../api'
import { api } from '../api'
import type { Route } from './route'
import type { ThemeChoice } from './theme'
import { applyTheme, loadTheme } from './theme'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { cn } from '@/lib/utils'

interface ShellCtx {
  notebooks: Notebook[] | null
  reviewToday: number
  canvas: CanvasStatus | null
  refresh: () => void
}

const Ctx = createContext<ShellCtx>({ notebooks: null, reviewToday: 0, canvas: null, refresh: () => undefined })
export const useShell = () => useContext(Ctx)

export function AppShell({ route, children }: { route: Route; children: ReactNode }) {
  const [notebooks, setNotebooks] = useState<Notebook[] | null>(null)
  const [reviewToday, setReviewToday] = useState(0)
  const [menuOpen, setMenuOpen] = useState(false)
  const [canvas, setCanvas] = useState<CanvasStatus | null>(null)

  const refresh = useCallback(() => {
    api.canvas().then(setCanvas, () => setCanvas({ connected: false }))
    api.notebooks().then(setNotebooks, () => setNotebooks([]))
    api.reviewQueue().then((q) => setReviewToday(q.counts.due + q.counts.new), () => undefined)
  }, [])

  // Refresh on every navigation so counts and titles stay current.
  const routeKey = JSON.stringify(route)
  useEffect(() => {
    refresh()
    setMenuOpen(false)
  }, [routeKey, refresh])

  const nav = <SidebarNav route={route} notebooks={notebooks} reviewToday={reviewToday} canvas={canvas} />

  return (
    <Ctx.Provider value={{ notebooks, reviewToday, canvas, refresh }}>
      <div className="flex min-h-dvh">
        <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r lg:flex">{nav}</aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex items-center gap-2 border-b bg-panel/90 px-3 py-2 backdrop-blur lg:hidden">
            <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" aria-label="Open menu">
                  <Menu />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="w-64 bg-panel p-0">
                <SheetTitle className="sr-only">Menu</SheetTitle>
                {nav}
              </SheetContent>
            </Sheet>
            <Wordmark />
          </header>
          <main className="min-w-0 flex-1 p-4 lg:p-6">{children}</main>
        </div>
      </div>
    </Ctx.Provider>
  )
}

/** The name, with a stroke of highlighter: the same mark every citation gets. */
export function Wordmark() {
  return (
    <a href="#/" className="inline-block no-underline" aria-label="Rewind home">
      <span className="inline-block -rotate-2 rounded-[3px_7px_4px_6px] bg-highlight px-1.5 py-0.5 font-heading text-lg leading-none font-bold tracking-tight text-highlight-foreground">
        Rewind
      </span>
    </a>
  )
}

function SidebarNav({
  route,
  notebooks,
  reviewToday,
  canvas,
}: {
  route: Route
  notebooks: Notebook[] | null
  reviewToday: number
  canvas: CanvasStatus | null
}) {
  return (
    <div className="flex h-full flex-col gap-1 p-3">
      <div className="px-2 py-2">
        <Wordmark />
      </div>
      <NavLink href="#/" active={route.page === 'home'} icon={<House />}>
        Home
      </NavLink>
      <NavLink href="#/review" active={route.page === 'review'} icon={<Repeat2 />} count={reviewToday}>
        Review
      </NavLink>
      <NavLink href="#/settings" active={route.page === 'settings'} icon={<Settings />}>
        Settings
      </NavLink>

      <div className="mt-4 flex items-center justify-between px-2 text-xs font-medium text-muted-foreground">
        Your notebooks
        <a href="#/?new=1" aria-label="New notebook" className="rounded p-0.5 hover:bg-muted hover:text-foreground">
          <Plus className="size-3.5" />
        </a>
      </div>
      <nav className="min-h-0 flex-1 overflow-y-auto">
        {notebooks?.map((n) => (
          <a
            key={n.id}
            href={`#/n/${n.id}`}
            className={cn(
              'flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-sm text-muted-foreground no-underline hover:bg-muted hover:text-foreground',
              route.page === 'notebook' && route.id === n.id && 'bg-muted font-medium text-foreground',
            )}
          >
            <span className="truncate">{n.title}</span>
            <span className="font-mono text-xs opacity-70">{n.source_count}</span>
          </a>
        ))}
        {notebooks?.length === 0 && <p className="px-2 py-1.5 text-sm text-muted-foreground">None yet.</p>}
      </nav>
      {canvas?.connected && (
        <a href="#/settings" className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-foreground no-underline hover:bg-muted">
          {canvas.avatar_url ? (
            <img src={canvas.avatar_url} alt="" className="size-6 rounded-full bg-muted object-cover" referrerPolicy="no-referrer" />
          ) : (
            <span className="grid size-6 place-items-center rounded-full bg-foreground text-xs font-semibold text-background">
              {(canvas.short_name ?? '?').slice(0, 1).toUpperCase()}
            </span>
          )}
          <span className="min-w-0">
            <span className="block truncate leading-tight font-medium">{canvas.name}</span>
            <span className="block truncate text-xs leading-tight text-muted-foreground">{canvas.school}</span>
          </span>
        </a>
      )}
      <ThemeToggle />
    </div>
  )
}

function NavLink({
  href,
  active,
  icon,
  count,
  children,
}: {
  href: string
  active: boolean
  icon: ReactNode
  count?: number
  children: ReactNode
}) {
  return (
    <a
      href={href}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm font-medium text-muted-foreground no-underline hover:bg-muted hover:text-foreground [&_svg]:size-4',
        active && 'bg-background text-foreground shadow-xs ring-1 ring-border',
      )}
    >
      {icon}
      <span className="flex-1">{children}</span>
      {!!count && <span className="rounded-md bg-ok-soft px-1.5 py-0.5 font-mono text-xs text-ok">{count}</span>}
    </a>
  )
}

function ThemeToggle() {
  const [theme, setTheme] = useState<ThemeChoice>(loadTheme)
  const options: [ThemeChoice, ReactNode, string][] = [
    ['light', <Sun key="l" />, 'Light'],
    ['system', <Monitor key="s" />, 'Match system'],
    ['dark', <Moon key="d" />, 'Dark'],
  ]
  return (
    <div className="flex gap-1 rounded-lg bg-muted p-1" role="group" aria-label="Theme">
      {options.map(([value, icon, label]) => (
        <button
          key={value}
          type="button"
          aria-label={label}
          aria-pressed={theme === value}
          title={label}
          onClick={() => {
            setTheme(value)
            applyTheme(value)
          }}
          className={cn(
            'grid h-7 flex-1 place-items-center rounded-md text-muted-foreground [&_svg]:size-3.5',
            theme === value && 'bg-background text-foreground shadow-xs',
          )}
        >
          {icon}
        </button>
      ))}
    </div>
  )
}
