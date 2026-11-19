import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CalendarClock, Download, EllipsisVertical, GraduationCap, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react'
import type { NotebookDetail, PlanTask, SourceSummary } from '../api'
import { api, formatTime, STAGE_LABELS } from '../api'
import { AddSourceDialog } from '../components/AddSourceDialog'
import { ChatPanel } from '../components/ChatPanel'
import { StudyPlan } from '../components/StudyPlan'
import { useShell } from '../shell/AppShell'
import { go } from '../shell/route'
import { Review } from '../study/Review'
import { KIND_ICONS } from './Home'
import ConfirmMorph from '@/components/arc/confirm-morph/confirm-morph'
import SegmentedControl from '@/components/arc/segmented-control/segmented-control'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

type Panel = 'sources' | 'chat' | 'studio'

export function NotebookPage({ id }: { id: string }) {
  const { refresh: refreshShell } = useShell()
  const [notebook, setNotebook] = useState<NotebookDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [panel, setPanel] = useState<Panel>('chat')
  const [chatKey, setChatKey] = useState(0)
  const [askRequest, setAskRequest] = useState<{ prompt: string; n: number } | undefined>()
  const [settingDate, setSettingDate] = useState(false)
  const readyCount = useRef(0)

  const load = useCallback(() => {
    api.notebook(id).then(
      (n) => {
        setNotebook(n)
        // When another source finishes reading, let chat pick it up.
        const ready = n.sources.filter((s) => s.letter).length
        if (ready !== readyCount.current) {
          readyCount.current = ready
          setChatKey((k) => k + 1)
        }
      },
      (e: Error) => setError(e.message),
    )
  }, [id])

  useEffect(load, [load])

  useEffect(() => {
    if (!notebook?.busy) return
    const timer = window.setInterval(load, 1500)
    return () => window.clearInterval(timer)
  }, [notebook?.busy, load])

  if (error) return <p className="text-sm text-bad">{error}</p>
  if (!notebook)
    return (
      <div className="grid h-[70dvh] gap-4 xl:grid-cols-[18rem_1fr_19rem]">
        <Skeleton className="rounded-xl" />
        <Skeleton className="rounded-xl" />
        <Skeleton className="rounded-xl" />
      </div>
    )

  const changed = () => {
    load()
    refreshShell()
  }

  return (
    <div className="flex h-[calc(100dvh-5.5rem)] flex-col gap-3 lg:h-[calc(100dvh-3rem)]">
      <NotebookTitle
        notebook={notebook}
        onChanged={changed}
        onSetDate={() => setSettingDate(true)}
        onDeleted={() => {
          refreshShell()
          go('#/')
        }}
      />

      {notebook.due_at && <PrepBanner notebook={notebook} onChange={() => setSettingDate(true)} />}

      <div className="xl:hidden">
        <div className="arc-scope">
        <SegmentedControl
          fullWidth
          label="Notebook section"
          value={panel}
          onValueChange={(v) => setPanel(v as Panel)}
          options={[
            { value: 'sources', label: `Sources (${notebook.source_count})` },
            { value: 'chat', label: 'Chat' },
            { value: 'studio', label: 'Study' },
          ]}
        />
        </div>
      </div>

      <div className="grid min-h-0 flex-1 gap-4 xl:grid-cols-[18rem_minmax(0,1fr)_19rem]">
        <div className={cn('min-h-0', panel !== 'sources' && 'hidden xl:block')}>
          <SourcesPanel notebook={notebook} onAdd={() => setAdding(true)} onChanged={changed} />
        </div>
        <div className={cn('min-h-0', panel !== 'chat' && 'hidden xl:block')}>
          <ChatPanel
            notebookId={id}
            sourceCount={notebook.source_count}
            refreshKey={chatKey}
            prep={!!notebook.due_at}
            onSetsChanged={load}
            request={askRequest}
          />
        </div>
        <div className={cn('min-h-0', panel !== 'studio' && 'hidden xl:block')}>
          <StudioPanel
            notebook={notebook}
            onAdd={() => setAdding(true)}
            onAsk={(prompt) => {
              setAskRequest((r) => ({ prompt, n: (r?.n ?? 0) + 1 }))
              setPanel('chat')
            }}
          />
        </div>
      </div>

      <AddSourceDialog notebookId={id} open={adding} onOpenChange={setAdding} onAdded={changed} />
      <TestDateDialog notebook={notebook} open={settingDate} onOpenChange={setSettingDate} onSaved={changed} />
    </div>
  )
}

/** For a notebook made to prepare for one test: what it's for and how long is left. */
function PrepBanner({ notebook, onChange }: { notebook: NotebookDetail; onChange: () => void }) {
  const due = notebook.due_at ? new Date(notebook.due_at) : null
  const days = due ? Math.ceil((due.getTime() - Date.now()) / 86_400_000) : null
  const when =
    days == null ? null : days < 0 ? 'Already passed' : days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border bg-background px-3 py-2 text-sm">
      <span className="font-medium">Test prep</span>
      {notebook.course_name && <span className="text-muted-foreground">{notebook.course_name}</span>}
      {due && (
        <span className={cn('ml-auto font-mono text-xs', days != null && days <= 1 ? 'text-bad' : 'text-muted-foreground')}>
          {when} · {due.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}{' '}
          {due.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
        </span>
      )}
      {!notebook.canvas_item_id && (
        <button type="button" className="text-xs font-medium underline underline-offset-2" onClick={onChange}>
          Change
        </button>
      )}
    </div>
  )
}

function NotebookTitle({
  notebook,
  onChanged,
  onDeleted,
  onSetDate,
}: {
  notebook: NotebookDetail
  onChanged: () => void
  onDeleted: () => void
  onSetDate: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(notebook.title)

  if (!editing)
    return (
      <div className="flex items-center gap-1">
        <h1 className="truncate font-heading text-2xl font-semibold tracking-tight">{notebook.title}</h1>
        <Button variant="ghost" size="icon" aria-label="Rename notebook" onClick={() => { setTitle(notebook.title); setEditing(true) }}>
          <Pencil />
        </Button>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {!notebook.due_at && (
            <Button variant="outline" size="sm" onClick={onSetDate}>
              <CalendarClock /> Set a test date
            </Button>
          )}
          <div className="arc-scope">
            <ConfirmMorph
              tone="danger"
              label="Delete"
              icon={<Trash2 className="size-4" />}
              prompt={`Delete this notebook and its ${notebook.source_count} source${notebook.source_count === 1 ? '' : 's'}?`}
              confirmLabel="Delete"
              onConfirm={async () => {
                await api.deleteNotebook(notebook.id)
                onDeleted()
              }}
            />
          </div>
        </div>
      </div>
    )
  return (
    <form
      className="flex max-w-md gap-2"
      onSubmit={async (e) => {
        e.preventDefault()
        if (title.trim()) await api.renameNotebook(notebook.id, title.trim())
        setEditing(false)
        onChanged()
      }}
    >
      <Input autoFocus value={title} maxLength={120} aria-label="Notebook name" onChange={(e) => setTitle(e.target.value)} />
      <Button type="submit">Save</Button>
      <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
        Cancel
      </Button>
    </form>
  )
}

function SourcesPanel({ notebook, onAdd, onChanged }: { notebook: NotebookDetail; onAdd: () => void; onChanged: () => void }) {
  return (
    <section className="flex h-full min-h-0 flex-col rounded-xl border bg-background" aria-label="Sources">
      <header className="flex items-center justify-between border-b px-4 py-2.5">
        <h2 className="font-heading text-base font-semibold tracking-tight">Sources</h2>
        <Button size="sm" onClick={onAdd}>
          <Plus /> Add
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {notebook.sources.length === 0 && (
          <div className="px-2 py-6 text-center">
            <p className="text-sm text-muted-foreground">Nothing here yet. Add a YouTube lecture, a recording, a PDF, a web page or your notes.</p>
            <Button className="mt-3" variant="outline" onClick={onAdd}>
              <Plus /> Add a source
            </Button>
          </div>
        )}
        <ul className="space-y-1">
          {notebook.sources.map((s) => (
            <SourceRow key={s.id} source={s} onChanged={onChanged} />
          ))}
        </ul>
      </div>
    </section>
  )
}

function SourceRow({ source: s, onChanged }: { source: SourceSummary; onChanged: () => void }) {
  const Icon = KIND_ICONS[s.kind]
  const busy = s.status === 'queued' || s.status === 'running'
  return (
    <li className="group flex items-start gap-1 rounded-lg hover:bg-muted">
      <a href={`#/s/${s.id}`} className="flex min-w-0 flex-1 items-start gap-2.5 px-2 py-2 text-foreground no-underline">
        <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-sm leading-snug font-medium">{s.kit_title ?? s.title}</span>
          {s.status === 'error' ? (
            <span className="text-xs text-bad">Failed. Open to retry.</span>
          ) : busy ? (
            <span className="mt-1 block space-y-1">
              <span className="text-xs text-warn">{STAGE_LABELS[s.stage]}</span>
              {s.progress > 0 && s.progress < 1 && <Progress value={s.progress * 100} className="h-1" />}
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">
              {s.media_type === 'document' ? 'Document' : s.duration ? formatTime(s.duration) : ''}
              {s.receipt_summary?.score != null && ` · ${Math.round(s.receipt_summary.score * 100)}% backed`}
            </span>
          )}
        </span>
        {s.letter && (
          <span className="mt-0.5 rounded bg-muted px-1 font-mono text-xs text-muted-foreground group-hover:bg-background" title="This source's letter in chat citations">
            {s.letter}
          </span>
        )}
      </a>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="mt-1 size-8 opacity-60 hover:opacity-100" aria-label={`Actions for ${s.kit_title ?? s.title}`}>
            <EllipsisVertical />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {s.status === 'error' && (
            <DropdownMenuItem onSelect={() => api.retry(s.id).then(onChanged)}>
              <RotateCcw /> Try again
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            variant="destructive"
            disabled={s.status === 'running'}
            onSelect={() => api.remove(s.id).then(onChanged)}
          >
            <Trash2 /> Remove from notebook
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  )
}

function TestDateDialog({
  notebook,
  open,
  onOpenChange,
  onSaved,
}: {
  notebook: NotebookDetail
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}) {
  const toLocalInput = (iso: string) => {
    const d = new Date(iso)
    return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
  }
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (open) setValue(notebook.due_at ? toLocalInput(notebook.due_at) : '')
  }, [open, notebook.due_at])

  const save = async (dueAt: string) => {
    try {
      await api.setNotebookDue(notebook.id, dueAt)
      onSaved()
      onOpenChange(false)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (value) void save(new Date(value).toISOString())
          }}
        >
          <DialogHeader>
            <DialogTitle>When is the test?</DialogTitle>
            <DialogDescription>Rewind builds a day-by-day study plan back from this date, using what’s in this notebook.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="test-date">Test date and time</Label>
            <Input id="test-date" type="datetime-local" required value={value} onChange={(e) => setValue(e.target.value)} />
            {error && <p className="text-sm text-bad">{error}</p>}
          </div>
          <DialogFooter>
            {notebook.due_at && (
              <Button type="button" variant="ghost" className="mr-auto" onClick={() => void save('')}>
                Remove date
              </Button>
            )}
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!value}>
              Save and build plan
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function StudioPanel({ notebook, onAdd, onAsk }: { notebook: NotebookDetail; onAdd: () => void; onAsk: (prompt: string) => void }) {
  const [reviewing, setReviewing] = useState(false)
  const onPlanAction = (task: PlanTask) => {
    const a = task.action
    if (a.type === 'ask') onAsk(a.prompt)
    else if (a.type === 'add') onAdd()
    else if (a.type === 'source') go(`#/s/${a.source_id}`)
    else setReviewing(true)
  }
  const ready = useMemo(() => notebook.sources.filter((s) => s.status === 'done'), [notebook.sources])
  const readyIds = useMemo(() => ready.map((s) => s.id), [ready])

  return (
    <section className="flex h-full min-h-0 flex-col rounded-xl border bg-background" aria-label="Study">
      <header className="border-b px-4 py-2.5">
        <h2 className="font-heading text-base font-semibold tracking-tight">Study</h2>
      </header>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
        {notebook.due_at && (
          <StudyPlan key={notebook.due_at} notebookId={notebook.id} readySourceIds={readyIds} onAction={onPlanAction} />
        )}

        <div className="rounded-lg bg-ok-soft p-3">
          <p className="text-sm">
            <strong className="font-mono text-base">{notebook.review_today}</strong> cards to review today
          </p>
          <p className="text-xs text-muted-foreground">Mixed from every source in this notebook.</p>
          <Button className="mt-2 w-full" disabled={!notebook.review_today} onClick={() => setReviewing(true)}>
            <GraduationCap /> Review now
          </Button>
        </div>

        {notebook.sets.length > 0 && (
          <div>
            <h3 className="px-1 pb-1 text-xs font-medium text-muted-foreground">Made in chat</h3>
            <ul className="space-y-1">
              {notebook.sets.map((x) => (
                <li key={x.id}>
                  <a
                    href={`#/set/${x.id}`}
                    className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm text-foreground no-underline hover:border-foreground/40"
                  >
                    <span className="line-clamp-1 font-medium">{x.title}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {x.count} {x.kind === 'test' ? 'questions' : 'cards'}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div>
          <h3 className="px-1 pb-1 text-xs font-medium text-muted-foreground">Study kits</h3>
          {ready.length === 0 && <p className="px-1 text-sm text-muted-foreground">Each source gets notes, flashcards and practice tests once it's read.</p>}
          <ul className="space-y-1">
            {ready.map((s) => (
              <li key={s.id}>
                <a
                  href={`#/s/${s.id}`}
                  className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm text-foreground no-underline hover:border-foreground/40"
                >
                  <span className="line-clamp-1 font-medium">{s.kit_title ?? s.title}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">Open</span>
                </a>
              </li>
            ))}
          </ul>
        </div>

        {ready.length > 0 && (
          <Button variant="outline" className="w-full" asChild>
            <a href={api.notebookAnkiUrl(notebook.id)} download>
              <Download /> Export notebook to Anki
            </a>
          </Button>
        )}
      </div>

      <Dialog open={reviewing} onOpenChange={setReviewing}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Review: {notebook.title}</DialogTitle>
          </DialogHeader>
          {reviewing && <Review sourceIds={readyIds} />}
        </DialogContent>
      </Dialog>
    </section>
  )
}
