import { useEffect, useRef, useState } from 'react'
import type { GenerationOptions, ReviewQueue, SourceSummary } from '../api'
import { api, formatTime, STAGE_LABELS } from '../api'
import { DEFAULT_OPTIONS, GenerationForm } from './GenerationForm'

export function Library({ open }: { open: (id: string) => void }) {
  const [sources, setSources] = useState<SourceSummary[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  const refresh = () =>
    api
      .list()
      .then((s) => {
        setSources(s)
        setLoadError(null)
      })
      .catch((e: Error) => setLoadError(e.message))

  const [review, setReview] = useState<ReviewQueue['counts'] | null>(null)

  useEffect(() => {
    void refresh()
    api.reviewQueue().then((q) => setReview(q.counts), () => undefined)
  }, [])

  const busy = sources?.some((s) => s.status === 'queued' || s.status === 'running')
  useEffect(() => {
    if (!busy) return
    const id = window.setInterval(refresh, 1500)
    return () => window.clearInterval(id)
  }, [busy])

  return (
    <main className="library">
      <section className="hero">
        <h1>
          Watch it once.
          <br />
          <em>Study it for real.</em>
        </h1>
        <p>
          Drop in a YouTube lecture, a class recording or a podcast. Rewind writes notes, flashcards and a quiz, and every
          line links back to the second it was said, with a receipt showing it was checked against the transcript.
        </p>
      </section>

      {review && review.due + review.new > 0 && (
        <a className="review-banner" href="#/review">
          <span>
            <strong>{review.due + review.new}</strong> cards to review today
            <span className="muted"> · from all your lectures, mixed together</span>
          </span>
          <span className="primary">Start review</span>
        </a>
      )}

      <AddSource onAdded={(s) => open(s.id)} />

      <section className="shelf">
        <h2>Your library</h2>
        {loadError && <p className="error">Couldn’t reach the Rewind server: {loadError}</p>}
        {sources && sources.length === 0 && <p className="empty">Nothing here yet. Add your first lecture above.</p>}
        <ul className="source-list">
          {sources?.map((s) => (
            <li key={s.id}>
              <button type="button" className="source-card" onClick={() => open(s.id)}>
                <span className={`kind kind-${s.kind === 'youtube' ? 'yt' : s.media_type}`}>
                  {s.kind === 'youtube' ? 'YouTube' : s.media_type === 'video' ? 'Video' : 'Audio'}
                </span>
                <span className="source-title">{s.title}</span>
                <SourceStatus s={s} />
              </button>
            </li>
          ))}
        </ul>
      </section>
    </main>
  )
}

function SourceStatus({ s }: { s: SourceSummary }) {
  if (s.status === 'error') return <span className="status status-error">Failed</span>
  if (s.status !== 'done')
    return (
      <span className="status status-busy">
        {STAGE_LABELS[s.stage]}
        {s.progress > 0 && s.progress < 1 ? ` · ${Math.round(s.progress * 100)}%` : '…'}
      </span>
    )
  const score = s.receipt_summary?.score
  return (
    <span className="status">
      {s.duration ? formatTime(s.duration) : ''}
      {score != null && <span className="score"> · {Math.round(score * 100)}% backed</span>}
    </span>
  )
}

function AddSource({ onAdded }: { onAdded: (s: SourceSummary) => void }) {
  const [mode, setMode] = useState<'link' | 'file'>('link')
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [customize, setCustomize] = useState(false)
  const [options, setOptions] = useState<GenerationOptions>(DEFAULT_OPTIONS)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    api.settings().then((s) => setOptions(s.generation), () => undefined)
  }, [])

  const run = async (fn: () => Promise<SourceSummary>) => {
    setBusy(true)
    setError(null)
    try {
      onAdded(await fn())
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const chosen = customize ? options : undefined
  const upload = (file: File | undefined) => file && run(() => api.addFile(file, chosen))

  return (
    <section className="add">
      <div className="tabs small" role="tablist">
        <button type="button" role="tab" aria-selected={mode === 'link'} onClick={() => setMode('link')}>
          YouTube link
        </button>
        <button type="button" role="tab" aria-selected={mode === 'file'} onClick={() => setMode('file')}>
          Upload a file
        </button>
      </div>

      {mode === 'link' ? (
        <form
          className="add-link"
          onSubmit={(e) => {
            e.preventDefault()
            if (url.trim()) void run(() => api.addYouTube(url.trim(), chosen))
          }}
        >
          <input
            type="url"
            placeholder="https://www.youtube.com/watch?v=…"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            aria-label="YouTube link"
            required
          />
          <button type="submit" className="primary" disabled={busy}>
            {busy ? 'Adding…' : 'Make study kit'}
          </button>
        </form>
      ) : (
        <div
          className={`dropzone ${dragging ? 'is-dragging' : ''}`}
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragging(false)
            void upload(e.dataTransfer.files[0])
          }}
        >
          <p>
            <strong>{busy ? 'Uploading…' : 'Drop an audio or video file here'}</strong>
            <br />
            MP3, M4A, WAV, MP4, MOV and more. Transcribed on your computer; the file never leaves it.
          </p>
          <button type="button" className="primary" disabled={busy} onClick={() => fileInput.current?.click()}>
            Choose a file
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="audio/*,video/*"
            hidden
            onChange={(e) => void upload(e.target.files?.[0])}
          />
        </div>
      )}
      <details className="add-options" open={customize} onToggle={(e) => setCustomize((e.target as HTMLDetailsElement).open)}>
        <summary>Customize this study kit</summary>
        <GenerationForm value={options} onChange={setOptions} />
      </details>
      {error && <p className="error">{error}</p>}
    </section>
  )
}
