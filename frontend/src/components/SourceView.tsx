import { useEffect, useMemo, useState } from 'react'
import type { GenerationOptions, Source, UserSettings } from '../api'
import { api, STAGE_LABELS } from '../api'
import { MediaEmbed, PlayerProvider, YouTubeEmbed } from '../player'
import { StudyHub } from '../study/StudyHub'
import { ExportMenu } from './ExportMenu'
import { DEFAULT_OPTIONS, GenerationForm } from './GenerationForm'
import { Highlights, Notes } from './Notes'
import { KitContext } from './receipts'
import { Transcript } from './Transcript'

type Tab = 'notes' | 'study' | 'highlights'
const STAGES = ['fetching', 'transcribing', 'writing', 'checking'] as const

export function SourceView({ id, back }: { id: string; back: () => void }) {
  const [source, setSource] = useState<Source | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reloads, setReloads] = useState(0)
  const [settings, setSettings] = useState<UserSettings | null>(null)

  useEffect(() => {
    api.settings().then(setSettings, () => undefined)
  }, [])

  useEffect(() => {
    let timer: number | undefined
    let alive = true
    const load = () =>
      api
        .get(id)
        .then((s) => {
          if (!alive) return
          setSource(s)
          if (s.status === 'queued' || s.status === 'running') timer = window.setTimeout(load, 1200)
        })
        .catch((e: Error) => alive && setError(e.message))
    void load()
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [id, reloads])

  if (error) return <Shell back={back}><p className="error">{error}</p></Shell>
  if (!source) return <Shell back={back}><p className="empty">Loading…</p></Shell>

  return (
    <PlayerProvider>
      <Shell back={back} title={source.kit?.title ?? source.title}>
        <div className="workspace">
          <div className="media-col">
            {source.youtube_id ? (
              <YouTubeEmbed videoId={source.youtube_id} />
            ) : source.has_media && source.media_type ? (
              <MediaEmbed src={api.mediaUrl(source.id)} kind={source.media_type} />
            ) : null}
            {source.blocks.length > 0 && (
              <div className="transcript-wrap">
                <div className="col-head">
                  <h2>Transcript</h2>
                  <span className="muted">
                    {source.transcript_source === 'captions' ? 'From YouTube captions' : 'Transcribed locally with Whisper'}
                  </span>
                </div>
                <Transcript blocks={source.blocks} />
              </div>
            )}
          </div>
          <div className="study-col">
            {source.status === 'done' && source.kit && settings ? (
              <StudyPanel source={source} settings={settings} onRegenerate={() => setReloads((n) => n + 1)} />
            ) : source.status === 'error' ? (
              <Failed source={source} onRetry={() => api.retry(source.id).then(() => setReloads((n) => n + 1), (e: Error) => setError(e.message))} />
            ) : (
              <Progress source={source} />
            )}
          </div>
        </div>
      </Shell>
    </PlayerProvider>
  )
}

function Shell({ back, title, children }: { back: () => void; title?: string; children: React.ReactNode }) {
  return (
    <main className="source">
      <header className="source-head">
        <button type="button" className="link" onClick={back}>
          ← Library
        </button>
        {title && <h1>{title}</h1>}
      </header>
      {children}
    </main>
  )
}

function Progress({ source }: { source: Source }) {
  const current = STAGES.indexOf(source.stage as (typeof STAGES)[number])
  return (
    <div className="progress-panel">
      <h2>Making your study kit</h2>
      <ol className="stages">
        {STAGES.map((stage, i) => {
          // YouTube videos with captions skip the download and transcription steps.
          const state = i < current || source.stage === 'done' ? 'done' : i === current ? 'active' : 'todo'
          return (
            <li key={stage} className={`stage stage-${state}`}>
              <span className="stage-dot" />
              <span>{STAGE_LABELS[stage]}</span>
              {state === 'active' && source.progress > 0 && source.progress < 1 && (
                <span className="muted"> {Math.round(source.progress * 100)}%</span>
              )}
            </li>
          )
        })}
      </ol>
      {source.stage === 'queued' && <p className="muted">Waiting for the job ahead of this one to finish.</p>}
      {source.stage === 'transcribing' && (
        <p className="muted">Transcription runs on your computer, so a long lecture can take a few minutes.</p>
      )}
    </div>
  )
}

function Failed({ source, onRetry }: { source: Source; onRetry: () => void }) {
  return (
    <div className="progress-panel">
      <h2>That didn’t work</h2>
      <p className="error">{source.error}</p>
      <button type="button" className="primary" onClick={onRetry}>
        Try again
      </button>
      {source.blocks.length > 0 && <p className="muted">The transcript is saved, so retrying skips transcription.</p>}
    </div>
  )
}

function StudyPanel({
  source,
  settings,
  onRegenerate,
}: {
  source: Source
  settings: UserSettings
  onRegenerate: () => void
}) {
  const kit = source.kit!
  const [tab, setTab] = useState<Tab>('study')
  const [showReceipts, setShowReceipts] = useState(true)
  const [customizing, setCustomizing] = useState(false)
  const blocks = useMemo(() => new Map(source.blocks.map((b) => [b.id, b])), [source.blocks])
  const summary = source.receipt_summary
  const practiceCount =
    kit.flashcards.length + kit.quiz.length + (kit.cloze?.length ?? 0) + (kit.true_false?.length ?? 0) + (kit.short_answer?.length ?? 0)

  const tabs: [Tab, string, number][] = [
    ['study', 'Study', practiceCount],
    ['notes', 'Notes', kit.sections.length],
    ['highlights', 'On the test', kit.highlights.length],
  ]

  return (
    <KitContext.Provider value={{ blocks, receipts: source.receipts ?? {}, showReceipts, youtubeId: source.youtube_id }}>
      <div className="study-head">
        <div className="tabs" role="tablist">
          {tabs.map(([key, label, count]) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>
              {label}
              <span className="count">{count}</span>
            </button>
          ))}
        </div>
        <div className="head-actions">
          <button type="button" className="ghost" onClick={() => setCustomizing(true)}>
            Customize
          </button>
          <ExportMenu sourceId={source.id} />
        </div>
      </div>
      {summary && summary.score != null && (
        <label className="receipt-toggle" title="Each item was checked against the transcript it cites">
          <input type="checkbox" checked={showReceipts} onChange={(e) => setShowReceipts(e.target.checked)} />
          <span>
            Receipts <strong>{Math.round(summary.score * 100)}%</strong> backed
            {summary.partial + summary.unsupported > 0 && (
              <span className="muted"> · {summary.partial + summary.unsupported} flagged</span>
            )}
          </span>
        </label>
      )}
      <div className="study-body">
        {tab === 'notes' && <Notes kit={kit} />}
        {tab === 'study' && <StudyHub source={source} study={settings.study} />}
        {tab === 'highlights' && <Highlights kit={kit} />}
      </div>
      {customizing && (
        <CustomizeDialog
          initial={source.options ?? settings.generation ?? DEFAULT_OPTIONS}
          onClose={() => setCustomizing(false)}
          onSubmit={async (options) => {
            await api.retry(source.id, options)
            setCustomizing(false)
            onRegenerate()
          }}
        />
      )}
    </KitContext.Provider>
  )
}

function CustomizeDialog({
  initial,
  onClose,
  onSubmit,
}: {
  initial: GenerationOptions
  onClose: () => void
  onSubmit: (o: GenerationOptions) => Promise<void>
}) {
  const [options, setOptions] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label="Customize study kit" onClick={(e) => e.stopPropagation()}>
        <h2>Customize this study kit</h2>
        <p className="muted">
          Rewrites the kit with these settings. The transcript is reused, and review progress for this kit starts over.
        </p>
        <GenerationForm value={options} onChange={setOptions} />
        {error && <p className="error">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="link" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              try {
                await onSubmit(options)
              } catch (e) {
                setError((e as Error).message)
                setBusy(false)
              }
            }}
          >
            {busy ? 'Starting…' : 'Rewrite study kit'}
          </button>
        </div>
      </div>
    </div>
  )
}
