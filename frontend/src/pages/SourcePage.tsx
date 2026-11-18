import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowLeft, SlidersHorizontal } from 'lucide-react'
import type { Block, GenerationOptions, Source, UserSettings } from '../api'
import { api, STAGE_LABELS } from '../api'
import { ExportMenu } from '../components/ExportMenu'
import { DEFAULT_OPTIONS, GenerationForm } from '../components/GenerationForm'
import { Highlights, Notes } from '../components/Notes'
import { KitContext } from '../components/receipts'
import { Transcript } from '../components/Transcript'
import { MediaEmbed, PlayerProvider, usePlayer, YouTubeEmbed } from '../player'
import { StudyHub } from '../study/StudyHub'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'

const STAGES = ['fetching', 'transcribing', 'reading', 'writing', 'checking'] as const

export function SourcePage({ id, jumpTo }: { id: string; jumpTo: string | null }) {
  const [source, setSource] = useState<Source | null>(null)
  const [settings, setSettings] = useState<UserSettings | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reloads, setReloads] = useState(0)

  useEffect(() => {
    api.settings().then(setSettings, () => undefined)
  }, [])

  useEffect(() => {
    let timer: number | undefined
    let alive = true
    const load = () =>
      api.get(id).then(
        (s) => {
          if (!alive) return
          setSource(s)
          if (s.status === 'queued' || s.status === 'running') timer = window.setTimeout(load, 1200)
        },
        (e: Error) => alive && setError(e.message),
      )
    void load()
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [id, reloads])

  if (error) return <p className="text-sm text-bad">{error}</p>
  if (!source)
    return (
      <div className="grid gap-4 xl:grid-cols-2">
        <Skeleton className="aspect-video rounded-xl" />
        <Skeleton className="h-96 rounded-xl" />
      </div>
    )

  return (
    <PlayerProvider>
      <SourceLayout source={source} settings={settings} jumpTo={jumpTo} reload={() => setReloads((n) => n + 1)} />
    </PlayerProvider>
  )
}

function SourceLayout({
  source,
  settings,
  jumpTo,
  reload,
}: {
  source: Source
  settings: UserSettings | null
  jumpTo: string | null
  reload: () => void
}) {
  const { seek } = usePlayer()
  const isDocument = source.media_type === 'document'
  const [focusId, setFocusId] = useState<string | null>(null)
  const blocks = useMemo(() => new Map(source.blocks.map((b) => [b.id, b])), [source.blocks])
  const [showReceipts, setShowReceipts] = useState(true)

  const jumpToBlock = useCallback((b: Block) => setFocusId(b.id), [])

  // Arriving from a chat citation: go to the cited moment or passage.
  useEffect(() => {
    const block = jumpTo ? blocks.get(jumpTo) : undefined
    if (!block) return
    if (block.is_document) setFocusId(block.id)
    else {
      const timer = window.setTimeout(() => seek(block.start), 1200) // give the player a moment to load
      return () => window.clearTimeout(timer)
    }
  }, [jumpTo, blocks, seek])

  const back = source.notebook_id ? `#/n/${source.notebook_id}` : '#/'

  return (
    <KitContext.Provider value={{ blocks, receipts: source.receipts ?? {}, showReceipts, youtubeId: source.youtube_id, jumpToBlock }}>
      <div className="space-y-4">
        <div>
          <a href={back} className="inline-flex items-center gap-1 text-sm text-muted-foreground no-underline hover:text-foreground">
            <ArrowLeft className="size-4" /> Notebook
          </a>
          <h1 className="mt-1 font-heading text-2xl leading-tight font-semibold tracking-tight text-balance">
            {source.kit?.title ?? source.title}
          </h1>
        </div>

        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
          <div className="space-y-3 xl:sticky xl:top-6">
            {source.youtube_id ? (
              <YouTubeEmbed videoId={source.youtube_id} />
            ) : source.has_media && source.media_type !== 'document' && source.media_type ? (
              <MediaEmbed src={api.mediaUrl(source.id)} kind={source.media_type} />
            ) : null}
            {source.blocks.length > 0 && (
              <section className="overflow-hidden rounded-xl border bg-background">
                <header className="flex items-baseline justify-between gap-3 border-b px-4 py-2.5">
                  <h2 className="font-heading text-base font-semibold tracking-tight">{isDocument ? 'Source text' : 'Transcript'}</h2>
                  <span className="text-xs text-muted-foreground">
                    {isDocument
                      ? source.kind === 'web'
                        ? 'From the web page'
                        : source.kind === 'pdf'
                          ? 'From the PDF'
                          : 'Your text'
                      : source.transcript_source === 'captions'
                        ? 'From YouTube captions'
                        : 'Transcribed on your computer'}
                  </span>
                </header>
                <Transcript blocks={source.blocks} focusId={focusId} className={isDocument ? 'max-h-[30dvh] xl:max-h-[70dvh]' : 'max-h-[22dvh] xl:max-h-[38dvh]'} />
              </section>
            )}
          </div>

          <section className="min-h-[60dvh] rounded-xl border bg-background">
            {source.status === 'done' && source.kit && settings ? (
              <KitPanel source={source} settings={settings} showReceipts={showReceipts} setShowReceipts={setShowReceipts} reload={reload} />
            ) : source.status === 'error' ? (
              <div className="space-y-3 p-6">
                <h2 className="font-heading text-xl font-semibold tracking-tight">That didn’t work</h2>
                <p className="text-sm text-bad">{source.error}</p>
                <Button onClick={() => api.retry(source.id).then(reload)}>Try again</Button>
                {source.blocks.length > 0 && <p className="text-sm text-muted-foreground">The text is saved, so retrying skips reading it again.</p>}
              </div>
            ) : (
              <ProgressSteps source={source} />
            )}
          </section>
        </div>
      </div>
    </KitContext.Provider>
  )
}

function ProgressSteps({ source }: { source: Source }) {
  const isDocument = source.media_type === 'document'
  const stages = STAGES.filter((s) => (isDocument ? s === 'reading' || s === 'writing' || s === 'checking' : s !== 'reading'))
  const current = stages.indexOf(source.stage as (typeof stages)[number])
  return (
    <div className="space-y-4 p-6">
      <h2 className="font-heading text-xl font-semibold tracking-tight">Making your study kit</h2>
      <ol className="space-y-3">
        {stages.map((stage, i) => {
          const state = i < current ? 'done' : i === current ? 'active' : 'todo'
          return (
            <li key={stage} className={cn('flex items-center gap-3 text-sm', state === 'todo' && 'text-muted-foreground')}>
              <span
                className={cn(
                  'size-2.5 shrink-0 rounded-full border-2 border-border',
                  state === 'done' && 'border-ok bg-ok',
                  state === 'active' && 'animate-pulse border-foreground bg-foreground',
                )}
              />
              <span className={cn(state === 'active' && 'font-medium')}>{STAGE_LABELS[stage]}</span>
              {state === 'active' && source.progress > 0 && source.progress < 1 && (
                <span className="font-mono text-xs text-muted-foreground">{Math.round(source.progress * 100)}%</span>
              )}
            </li>
          )
        })}
      </ol>
      {source.stage === 'queued' && <p className="text-sm text-muted-foreground">Waiting for the job ahead of this one to finish.</p>}
      {source.stage === 'transcribing' && (
        <p className="text-sm text-muted-foreground">Transcription runs on your computer, so a long recording can take a few minutes.</p>
      )}
    </div>
  )
}

function KitPanel({
  source,
  settings,
  showReceipts,
  setShowReceipts,
  reload,
}: {
  source: Source
  settings: UserSettings
  showReceipts: boolean
  setShowReceipts: (v: boolean) => void
  reload: () => void
}) {
  const kit = source.kit!
  const [customizing, setCustomizing] = useState(false)
  const summary = source.receipt_summary
  const flagged = summary ? summary.partial + summary.unsupported : 0

  return (
    <Tabs defaultValue="study" className="gap-0">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b p-3">
        <TabsList>
          <TabsTrigger value="study">Study</TabsTrigger>
          <TabsTrigger value="notes">Notes</TabsTrigger>
          <TabsTrigger value="highlights">
            On the test
            {kit.highlights.length > 0 && <span className="font-mono text-xs text-muted-foreground">{kit.highlights.length}</span>}
          </TabsTrigger>
        </TabsList>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => setCustomizing(true)}>
            <SlidersHorizontal /> Customize
          </Button>
          <ExportMenu sourceId={source.id} />
        </div>
      </div>

      {summary?.score != null && (
        <div className="flex items-center gap-2 border-b px-4 py-2">
          <Checkbox id="show-receipts" checked={showReceipts} onCheckedChange={(v) => setShowReceipts(v === true)} />
          <Label htmlFor="show-receipts" className="text-sm font-normal">
            Receipts: <strong className="font-mono text-ok">{Math.round(summary.score * 100)}%</strong> of items are backed by the source
            {flagged > 0 && <span className="text-muted-foreground"> · {flagged} flagged</span>}
          </Label>
        </div>
      )}

      <div className="p-4">
        <TabsContent value="study">
          <StudyHub source={source} study={settings.study} />
        </TabsContent>
        <TabsContent value="notes">
          <Notes kit={kit} />
        </TabsContent>
        <TabsContent value="highlights">
          <Highlights kit={kit} />
        </TabsContent>
      </div>

      <CustomizeDialog
        open={customizing}
        onOpenChange={setCustomizing}
        initial={source.options ?? settings.generation ?? DEFAULT_OPTIONS}
        onSubmit={async (options) => {
          await api.retry(source.id, options)
          setCustomizing(false)
          reload()
        }}
      />
    </Tabs>
  )
}

function CustomizeDialog({
  open,
  onOpenChange,
  initial,
  onSubmit,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initial: GenerationOptions
  onSubmit: (o: GenerationOptions) => Promise<void>
}) {
  const [options, setOptions] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (open) setOptions(initial)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Customize this study kit</DialogTitle>
          <DialogDescription>
            Rewrites the kit with these settings. The source text is reused, and review progress for this kit starts over.
          </DialogDescription>
        </DialogHeader>
        <GenerationForm value={options} onChange={setOptions} />
        {error && <p className="text-sm text-bad">{error}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              setError(null)
              try {
                await onSubmit(options)
              } catch (e) {
                setError((e as Error).message)
              } finally {
                setBusy(false)
              }
            }}
          >
            {busy ? 'Starting…' : 'Rewrite study kit'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
