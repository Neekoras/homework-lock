import { useCallback, useEffect, useState } from 'react'
import type { ReviewCard, ReviewQueue } from '../api'
import { api, formatInterval, formatTime } from '../api'
import { usePlayer } from '../player'
import { clozeBlanked, clozeFilled } from './items'

const BUTTONS = [
  { rating: 1, label: 'Again', key: '1', cls: 'again' },
  { rating: 2, label: 'Hard', key: '2', cls: 'hard' },
  { rating: 3, label: 'Good', key: '3', cls: 'good' },
  { rating: 4, label: 'Easy', key: '4', cls: 'easy' },
] as const

/** Anki-style spaced repetition. Pass sourceIds to limit to some sources; omit for everything. */
export function Review({ sourceIds }: { sourceIds?: string[] }) {
  const [data, setData] = useState<ReviewQueue | null>(null)
  const [index, setIndex] = useState(0)
  const [shown, setShown] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(0)
  const idsKey = sourceIds?.join(',') ?? ''

  const load = useCallback(() => {
    setError(null)
    api
      .reviewQueue(idsKey ? idsKey.split(',') : undefined)
      .then((q) => {
        setData(q)
        setIndex(0)
        setShown(false)
      })
      .catch((e: Error) => setError(e.message))
  }, [idsKey])

  useEffect(load, [load])

  const card = data?.queue[index]

  const rate = useCallback(
    async (rating: 1 | 2 | 3 | 4) => {
      if (!card) return
      try {
        await api.review(card, rating)
        setDone((n) => n + 1)
        if (index + 1 < (data?.queue.length ?? 0)) {
          setIndex(index + 1)
          setShown(false)
        } else {
          load() // cards rated "again" may be due again already
        }
      } catch (e) {
        setError((e as Error).message)
      }
    },
    [card, index, data, load],
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, textarea, select')) return
      if (!shown && (e.key === ' ' || e.key === 'Enter')) {
        e.preventDefault()
        setShown(true)
      } else if (shown && ['1', '2', '3', '4'].includes(e.key)) {
        void rate(Number(e.key) as 1 | 2 | 3 | 4)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [shown, rate])

  if (error) return <p className="error">{error}</p>
  if (!data) return <p className="empty">Loading your reviews…</p>

  if (!card) {
    const next = data.counts.next_due
    return (
      <div className="mode-done">
        <h3>{done ? `All caught up. ${done} reviewed this session.` : 'Nothing to review right now.'}</h3>
        <p className="muted">
          {data.counts.total === 0
            ? 'Make a study kit first; its flashcards and fill-in-the-blanks become review cards.'
            : next
              ? `Next card is due in ${formatInterval(next - Date.now() / 1000)}. ${data.counts.unseen ? `${data.counts.unseen} new cards are waiting for tomorrow's allowance.` : ''}`
              : `${data.counts.unseen} new cards left. Raise the daily new-card limit in Settings to see more today.`}
        </p>
        <p className="hint">
          Spacing reviews out, right before you'd forget, is one of the best-supported ways to make memories last.
        </p>
      </div>
    )
  }

  const front = card.kind === 'cloze' ? clozeBlanked(card.front, '[…]') : card.front
  const back = card.kind === 'cloze' ? clozeFilled(card.front) : card.back

  return (
    <div className="review">
      <div className="review-counts">
        <span className="pill pill-due">{data.counts.due} due</span>
        <span className="pill pill-new">{data.counts.new} new</span>
        <span className="muted">
          {index + 1} / {data.queue.length}
        </span>
      </div>
      <div className="review-card">
        <span className="card-label">
          {card.is_new ? 'New · ' : ''}
          {card.kind === 'term' ? 'Which term means…' : card.kind === 'cloze' ? 'Fill in the blank' : 'Question'}
        </span>
        <p className="review-front">{front}</p>
        {shown && (
          <>
            <hr />
            <p className="review-back">{back}</p>
            <SourceRef card={card} />
          </>
        )}
      </div>
      {!shown ? (
        <button type="button" className="primary wide" onClick={() => setShown(true)}>
          Show answer <kbd>Space</kbd>
        </button>
      ) : (
        <div className="rating-row">
          {BUTTONS.map((b) => (
            <button key={b.rating} type="button" className={`rating rating-${b.cls}`} onClick={() => void rate(b.rating)}>
              <span className="rating-when">{formatInterval(card.intervals[String(b.rating)] ?? 0)}</span>
              {b.label}
              <kbd>{b.key}</kbd>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function SourceRef({ card }: { card: ReviewCard }) {
  const { seek, available } = usePlayer()
  if (card.cite_start == null) return <p className="hint">{card.source_title}</p>
  const stamp = formatTime(card.cite_start)
  if (available)
    return (
      <button type="button" className="cite" onClick={() => seek(card.cite_start!)}>
        ▸ {stamp}
      </button>
    )
  return (
    <p className="hint">
      <a href={`#/s/${card.source_id}`}>{card.source_title}</a>
      {card.youtube_id && (
        <>
          {' · '}
          <a
            className="cite"
            href={`https://www.youtube.com/watch?v=${card.youtube_id}&t=${Math.floor(card.cite_start)}s`}
            target="_blank"
            rel="noreferrer"
          >
            ▸ {stamp}
          </a>
        </>
      )}
    </p>
  )
}
