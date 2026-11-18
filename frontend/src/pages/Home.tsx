import { useEffect, useState } from 'react'
import { FileText, Globe, Mic, NotebookPen, Plus, Video } from 'lucide-react'
import type { Notebook, SourceKind } from '../api'
import { api } from '../api'
import { useShell } from '../shell/AppShell'
import { go } from '../shell/route'
import EmptyState from '@/components/arc/empty-state/empty-state'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'

export const KIND_ICONS: Record<SourceKind, typeof Video> = {
  youtube: Video,
  file: Mic,
  pdf: FileText,
  web: Globe,
  text: NotebookPen,
}

export function Home() {
  const { notebooks, reviewToday, refresh } = useShell()
  const [creating, setCreating] = useState(() => window.location.hash.includes('new=1'))

  useEffect(() => {
    const onHash = () => window.location.hash.includes('new=1') && setCreating(true)
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl font-semibold tracking-tight">Notebooks</h1>
          <p className="text-sm text-muted-foreground">One per class or topic. Add lectures, readings and notes, then study from all of them.</p>
        </div>
        <Button onClick={() => setCreating(true)}>
          <Plus /> New notebook
        </Button>
      </div>

      {reviewToday > 0 && (
        <a
          href="#/review"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-ok/30 bg-ok-soft px-4 py-3 text-foreground no-underline"
        >
          <span className="text-sm">
            <strong className="font-mono">{reviewToday}</strong> cards to review today, mixed from all your notebooks
          </span>
          <span className="text-sm font-medium underline underline-offset-4">Start review</span>
        </a>
      )}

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

      <NewNotebookDialog
        open={creating}
        onOpenChange={(open) => {
          setCreating(open)
          if (!open && window.location.hash.includes('new=1')) go('#/')
        }}
        onCreated={(n) => {
          refresh()
          go(`#/n/${n.id}`)
        }}
      />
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
