import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Circle, CircleAlert, CircleCheck, FileText, Globe, Mic, NotebookPen, Plus, RefreshCw, Video } from 'lucide-react'
import type { CanvasDashboard, CanvasItem, CanvasStatus, Notebook, SourceKind, TodayTask } from '../api'
import { api } from '../api'
import { ConnectCanvasDialog } from '../components/ConnectCanvasDialog'
import { TaskRow } from '../components/StudyPlan'
import { useShell } from '../shell/AppShell'
import { go } from '../shell/route'
import EmptyState from '@/components/arc/empty-state/empty-state'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

export const KIND_ICONS: Record<SourceKind, typeof Video> = {
  youtube: Video,
  file: Mic,
  pdf: FileText,
  web: Globe,
  text: NotebookPen,
}

export function Home() {
  const { notebooks, reviewToday, canvas, refresh } = useShell()
  const [creating, setCreating] = useState(() => window.location.hash.includes('new=1'))
  const [connecting, setConnecting] = useState(false)
  const [work, setWork] = useState<CanvasDashboard | null>(null)
  const [workError, setWorkError] = useState<string | null>(null)
  const [loadingWork, setLoadingWork] = useState(false)
  const [todayTasks, setTodayTasks] = useState<TodayTask[]>([])

  const loadToday = useCallback(() => {
    api.planToday().then(setTodayTasks, () => undefined)
  }, [])
  useEffect(loadToday, [loadToday])

  useEffect(() => {
    const onHash = () => window.location.hash.includes('new=1') && setCreating(true)
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const loadWork = useCallback((force = false) => {
    setLoadingWork(true)
    api
      .canvasDashboard(force)
      .then(
        (d) => {
          setWork(d)
          setWorkError(null)
        },
        (e: Error) => setWorkError(e.message),
      )
      .finally(() => setLoadingWork(false))
  }, [])

  useEffect(() => {
    if (canvas?.connected) loadWork()
    else setWork(null)
  }, [canvas?.connected, loadWork])

  const open = work?.items.filter((i) => i.status !== 'done') ?? []
  const missing = open.filter((i) => groupOf(i) === 'Overdue').length
  const thisWeek = open.filter((i) => ['Today', 'Tomorrow', 'This week'].includes(groupOf(i))).length

  const tests = work?.items.filter((i) => i.is_test) ?? []
  const homework = work?.items.filter((i) => !i.is_test) ?? []

  const prepFor = async (item: CanvasItem) => {
    if (item.prep_notebook_id) return go(`#/n/${item.prep_notebook_id}`)
    const nb = await api.prepNotebook(item)
    refresh()
    go(`#/n/${nb.id}`)
  }

  const studyFor = async (courseId: string | null, courseName: string | null, notebookId: string | null) => {
    if (notebookId) return go(`#/n/${notebookId}`)
    const nb = await api.createNotebook(courseName ?? 'New notebook', courseId ?? undefined)
    refresh()
    go(`#/n/${nb.id}`)
  }

  return (
    <div className="mx-auto w-full max-w-5xl space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-heading text-3xl font-semibold tracking-tight">
            {canvas?.connected ? `Hello, ${firstName(canvas)}` : 'Hello'}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {canvas?.connected && work
              ? summary(missing, thisWeek, reviewToday)
              : reviewToday > 0
                ? `${reviewToday} cards to review today.`
                : 'Everything you need to study, in one place.'}
          </p>
        </div>
        <Button onClick={() => setCreating(true)}>
          <Plus /> New notebook
        </Button>
      </header>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="space-y-4">
          {todayTasks.length > 0 && (
            <WorkCard title="Do today" hint="Small steps from your study plans. Click one to start it.">
              <ul className="p-1.5">
                {todayTasks.map((t) => (
                  <TaskRow
                    key={`${t.notebook_id}:${t.id}`}
                    task={t}
                    today={new Date().toLocaleDateString('en-CA')}
                    label={t.notebook_title}
                    showDay={t.overdue}
                    onToggle={(task) => void api.setTaskDone(t.notebook_id, task.id, !task.done).then(loadToday)}
                    onAction={() => go(`#/n/${t.notebook_id}`)}
                  />
                ))}
              </ul>
            </WorkCard>
          )}
          {!canvas ? (
            <WorkCard title="Tests and quizzes">
              <div className="space-y-2 p-4">
                <Skeleton className="h-10" />
                <Skeleton className="h-10" />
              </div>
            </WorkCard>
          ) : !canvas.connected ? (
            <WorkCard title="Tests and homework">
              <div className="space-y-3 p-5">
                <p className="text-sm">
                  Connect Canvas to see every test, quiz and assignment here. Click a test to open a study space for it.
                </p>
                <Button onClick={() => setConnecting(true)}>Connect Canvas</Button>
              </div>
            </WorkCard>
          ) : workError ? (
            <WorkCard title="Tests and homework">
              <div className="space-y-2 p-5">
                <p className="text-sm text-bad">{workError}</p>
                <Button variant="outline" size="sm" onClick={() => loadWork(true)}>
                  Try again
                </Button>
              </div>
            </WorkCard>
          ) : !work ? (
            <WorkCard title="Tests and quizzes">
              <div className="space-y-2 p-4">
                <Skeleton className="h-10" />
                <Skeleton className="h-10" />
                <Skeleton className="h-10" />
              </div>
            </WorkCard>
          ) : (
            <>
              <WorkCard
                title="Tests and quizzes"
                hint="Open one to gather your material and practice for it."
                action={
                  <Button variant="ghost" size="sm" disabled={loadingWork} onClick={() => loadWork(true)}>
                    <RefreshCw className={loadingWork ? 'animate-spin' : ''} /> Refresh
                  </Button>
                }
              >
                {tests.length === 0 ? (
                  <p className="p-5 text-sm text-muted-foreground">No tests or quizzes in the next four weeks.</p>
                ) : (
                  <WorkList items={tests} actionLabel={(i) => (i.prep_notebook_id ? 'Open prep' : 'Prep')} primary onAction={(i) => void prepFor(i)} />
                )}
              </WorkCard>
              <WorkCard title="Homework">
                {homework.length === 0 ? (
                  <p className="p-5 text-sm text-muted-foreground">No homework due in the next four weeks.</p>
                ) : (
                  <WorkList
                    items={homework}
                    actionLabel={() => 'Study'}
                    onAction={(i) => void studyFor(i.course_id, i.course, i.notebook_id)}
                  />
                )}
              </WorkCard>
            </>
          )}
        </div>

        <aside className="space-y-4">
          <a
            href="#/review"
            className="block rounded-xl border bg-background p-4 text-foreground no-underline transition-colors hover:border-foreground/40"
          >
            <div className="text-sm text-muted-foreground">Review today</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-3xl font-medium">{reviewToday}</span>
              <span className="text-sm text-muted-foreground">{reviewToday === 1 ? 'card' : 'cards'}</span>
            </div>
            <div className="mt-2 text-sm font-medium underline underline-offset-4">{reviewToday ? 'Start review' : 'Open review'}</div>
          </a>

          {work && work.courses.length > 0 && (
            <section className="rounded-xl border bg-background p-2" aria-label="Classes">
              <h2 className="px-2 pt-1.5 pb-1 text-xs font-medium text-muted-foreground">Your classes</h2>
              <ul>
                {work.courses.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-muted"
                      onClick={() => void studyFor(c.id, c.name, c.notebook_id)}
                    >
                      <span className="truncate font-medium">{c.name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{c.notebook_id ? 'Open notebook' : 'Make notebook'}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>

      <section className="space-y-3" aria-label="Notebooks">
        <h2 className="font-heading text-lg font-semibold tracking-tight">Notebooks</h2>
        {notebooks === null ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-28 rounded-xl" />
            ))}
          </div>
        ) : notebooks.length === 0 ? (
          <div className="arc-scope">
            <EmptyState
              title="Start with a notebook"
              description="Make one for a class, then add a YouTube lecture, a recording, a PDF or your own notes."
              action={<Button onClick={() => setCreating(true)}>New notebook</Button>}
            />
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {notebooks.map((n) => (
              <NotebookCard key={n.id} notebook={n} />
            ))}
          </div>
        )}
      </section>

      <NewNotebookDialog
        open={creating}
        onOpenChange={(o) => {
          setCreating(o)
          if (!o && window.location.hash.includes('new=1')) go('#/')
        }}
        onCreated={(n) => {
          refresh()
          go(`#/n/${n.id}`)
        }}
      />
      <ConnectCanvasDialog open={connecting} onOpenChange={setConnecting} onConnected={refresh} />
    </div>
  )
}

function firstName(canvas: CanvasStatus): string {
  return (canvas.short_name || canvas.name || '').trim().split(/\s+/)[0] || 'there'
}

function summary(missing: number, thisWeek: number, review: number): string {
  const parts = []
  if (missing) parts.push(`${missing} overdue`)
  parts.push(thisWeek ? `${thisWeek} due this week` : 'nothing due this week')
  if (review) parts.push(`${review} cards to review`)
  const text = parts.join(' · ')
  return text.charAt(0).toUpperCase() + text.slice(1) + '.'
}

const GROUPS = ['Overdue', 'Today', 'Tomorrow', 'This week', 'Later', 'No due date'] as const
type Group = (typeof GROUPS)[number]

function groupOf(item: CanvasItem, now = new Date()): Group {
  if (!item.due_at) return 'No due date'
  const due = new Date(item.due_at)
  if (item.status === 'missing' || (item.status === 'todo' && due < now)) return 'Overdue'
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const days = Math.floor((due.getTime() - startOfToday) / 86_400_000)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Tomorrow'
  if (days < 7) return 'This week'
  return 'Later'
}

function dueLabel(item: CanvasItem, group: Group): string {
  if (!item.due_at) return ''
  const due = new Date(item.due_at)
  const time = due.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (group === 'Today' || group === 'Tomorrow') return time
  const day = due.toLocaleDateString([], group === 'This week' ? { weekday: 'short' } : { month: 'short', day: 'numeric' })
  return `${day} ${time}`
}

function WorkCard({ title, hint, action, children }: { title: string; hint?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border bg-background" aria-label={title}>
      <div className="flex items-center justify-between gap-3 border-b px-4 py-2.5">
        <div>
          <h2 className="font-heading text-base font-semibold tracking-tight">{title}</h2>
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

function WorkList({
  items,
  actionLabel,
  onAction,
  primary,
}: {
  items: CanvasItem[]
  actionLabel: (item: CanvasItem) => string
  onAction: (item: CanvasItem) => void
  primary?: boolean
}) {
  const grouped = GROUPS.map((g) => [g, items.filter((i) => groupOf(i) === g)] as const).filter(([, list]) => list.length)
  return (
    <div className="divide-y">
      {grouped.map(([group, list]) => (
        <div key={group} className="px-2 py-2">
          <h3 className={cn('px-2 py-1 text-xs font-medium', group === 'Overdue' ? 'text-bad' : 'text-muted-foreground')}>{group}</h3>
          <ul>
            {list.map((item) => {
              const done = item.status === 'done'
              const Icon = done ? CircleCheck : group === 'Overdue' ? CircleAlert : Circle
              return (
                <li key={item.id} className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-muted">
                  <Icon
                    className={cn('size-4 shrink-0', done ? 'text-ok' : group === 'Overdue' ? 'text-bad' : 'text-muted-foreground')}
                    aria-label={done ? 'Submitted' : group === 'Overdue' ? 'Overdue' : 'To do'}
                  />
                  <div className="min-w-0 flex-1">
                    {item.url ? (
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        className={cn(
                          'line-clamp-2 text-sm leading-snug font-medium text-foreground no-underline hover:underline sm:line-clamp-1',
                          done && 'text-muted-foreground line-through',
                        )}
                      >
                        {item.title}
                      </a>
                    ) : (
                      <span className={cn('line-clamp-2 text-sm leading-snug font-medium sm:line-clamp-1', done && 'text-muted-foreground line-through')}>{item.title}</span>
                    )}
                    <div className="line-clamp-1 text-xs text-muted-foreground">
                      {[item.course, item.type_label, item.points ? `${item.points} pts` : null].filter(Boolean).join(' · ')}
                    </div>
                    <div className={cn('font-mono text-xs sm:hidden', group === 'Overdue' ? 'text-bad' : 'text-muted-foreground')}>
                      {dueLabel(item, group)}
                    </div>
                  </div>
                  <span className={cn('hidden shrink-0 font-mono text-xs sm:inline', group === 'Overdue' ? 'text-bad' : 'text-muted-foreground')}>
                    {dueLabel(item, group)}
                  </span>
                  {(primary || item.course_id) && !done && (
                    <Button variant={primary ? 'default' : 'outline'} size="sm" className="shrink-0" onClick={() => onAction(item)}>
                      {actionLabel(item)}
                    </Button>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </div>
  )
}

function NotebookCard({ notebook: n }: { notebook: Notebook }) {
  return (
    <a
      href={`#/n/${n.id}`}
      className="group flex min-h-28 flex-col justify-between rounded-xl border bg-background p-4 text-foreground no-underline transition-colors hover:border-foreground/40"
    >
      <div className="font-heading text-lg leading-snug font-semibold tracking-tight">{n.title}</div>
      <div className="mt-3 flex items-center justify-between gap-2 text-sm text-muted-foreground">
        <span className="flex items-center gap-1.5">
          {n.kinds.map((k) => {
            const Icon = KIND_ICONS[k]
            return <Icon key={k} className="size-3.5" />
          })}
          {n.source_count === 0 ? 'Empty' : `${n.source_count} source${n.source_count === 1 ? '' : 's'}`}
          {n.busy && ' · working…'}
        </span>
        {n.review_today > 0 && <span className="rounded-md bg-ok-soft px-1.5 py-0.5 font-mono text-xs text-ok">{n.review_today} due</span>}
      </div>
    </a>
  )
}

function NewNotebookDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (n: Notebook) => void
}) {
  const [title, setTitle] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault()
            if (!title.trim()) return
            setBusy(true)
            try {
              onCreated(await api.createNotebook(title.trim()))
              setTitle('')
              onOpenChange(false)
            } catch (err) {
              setError((err as Error).message)
            } finally {
              setBusy(false)
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>New notebook</DialogTitle>
            <DialogDescription>Name it after the class or topic.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="notebook-title">Name</Label>
            <Input id="notebook-title" autoFocus value={title} maxLength={120} placeholder="Biology 101" onChange={(e) => setTitle(e.target.value)} />
            {error && <p className="text-sm text-bad">{error}</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !title.trim()}>
              Create notebook
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
