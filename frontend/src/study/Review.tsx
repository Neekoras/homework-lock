import { useCallback, useEffect, useState } from 'react'
import type { ReviewCard, ReviewQueue } from '../api'
import { api, formatInterval, formatTime } from '../api'
import { usePlayer } from '../player'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { cn } from '@/lib/utils'
import { clozeBlanked, clozeFilled } from './items'
import { EmptyNote, Kbd, ModeDone } from './Test'

const BUTTONS = [
  { rating: 1, label: 'Again', key: '1', cls: 'hover:border-bad hover:bg-bad-soft hover:text-bad' },
  { rating: 2, label: 'Hard', key: '2', cls: 'hover:border-warn hover:bg-warn-soft hover:text-warn' },
  { rating: 3, label: 'Good', key: '3', cls: 'hover:border-ok hover:bg-ok-soft hover:text-ok' },
  { rating: 4, label: 'Easy', key: '4', cls: 'hover:border-ok hover:bg-ok-soft hover:text-ok' },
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

  if (error) return <p className="rounded-lg border border-bad/40 bg-bad-soft px-3 py-2 text-sm text-bad">{error}</p>
  if (!data) return <EmptyNote>Loading your reviews…</EmptyNote>

  if (!card) {
    const next = data.counts.next_due
    return (
      <ModeDone title={done ? `All caught up. ${done} reviewed this session.` : 'Nothing to review right now.'}>
        <p className="max-w-md text-sm text-muted-foreground">
          {data.counts.total === 0
            ? 'Make a study kit first; its flashcards and fill-in-the-blanks become review cards.'
            : next
              ? `Next card is due in ${formatInterval(next - Date.now() / 1000)}. ${data.counts.unseen ? `${data.counts.unseen} new cards are waiting for tomorrow's allowance.` : ''}`
              : `${data.counts.unseen} new cards left. Raise the daily new-card limit in Settings to see more today.`}
        </p>
        <p className="max-w-md text-xs text-muted-foreground">
          Spacing reviews out, right before you'd forget, is one of the best-supported ways to make memories last.
        </p>
      </ModeDone>
    )
  }

  const front = card.kind === 'cloze' ? clozeBlanked(card.front, '[…]') : card.front
  const back = card.kind === 'cloze' ? clozeFilled(card.front) : card.back

  return (
    <div className="mx-auto w-full max-w-xl space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary" className="bg-warn-soft text-warn">
          {data.counts.due} due
        </Badge>
        <Badge variant="secondary" className="bg-ok-soft text-ok">
          {data.counts.new} new
        </Badge>
        <span className="ml-auto font-mono text-xs text-muted-foreground tabular-nums">
          {index + 1} / {data.queue.length}
        </span>
      </div>
      <div className="flex min-h-56 flex-col justify-center gap-3 rounded-xl border bg-background p-5 text-center sm:p-8">
        <span className="text-xs text-muted-foreground">
          {card.is_new ? 'New · ' : ''}
          {card.kind === 'term' ? 'Which term means…' : card.kind === 'cloze' ? 'Fill in the blank' : 'Question'}
        </span>
        <p className="text-lg leading-snug font-medium text-balance break-words">{front}</p>
        {shown && (
          <>
            <Separator />
            <p className="text-base leading-relaxed break-words">{back}</p>
            <SourceRef card={card} />
          </>
        )}
      </div>
      {!shown ? (
        <Button type="button" size="lg" className="w-full" onClick={() => setShown(true)}>
          Show answer <Kbd>Space</Kbd>
        </Button>
      ) : (
        <div className="grid grid-cols-4 gap-2">
          {BUTTONS.map((b) => (
            <button
              key={b.rating}
              type="button"
              className={cn(
                'flex min-w-0 flex-col items-center gap-1 rounded-lg border bg-background px-1 py-2 text-sm font-medium transition-colors motion-reduce:transition-none',
                b.cls,
              )}
              onClick={() => void rate(b.rating)}
            >
              <span className="font-mono text-xs font-normal text-muted-foreground">{formatInterval(card.intervals[String(b.rating)] ?? 0)}</span>
              {b.label}
              <Kbd>{b.key}</Kbd>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function SourceRef({ card }: { card: ReviewCard }) {
  const { seek, available } = usePlayer()
  if (card.cite_start == null) return <p className="text-xs text-muted-foreground">{card.source_title}</p>
  const stamp = formatTime(card.cite_start)
  if (available)
    return (
      <span>
        <button type="button" className="cite-mark" onClick={() => seek(card.cite_start!)}>
          ▸ {stamp}
        </button>
      </span>
    )
  return (
    <p className="text-xs text-muted-foreground">
      <a className="underline underline-offset-4 hover:text-foreground" href={`#/s/${card.source_id}`}>
        {card.source_title}
      </a>
      {card.youtube_id && (
        <>
          {' · '}
          <a
            className="cite-mark"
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
