import { useMemo, useState } from 'react'
import type { ExplainFeedback, StudyKit } from '../api'
import { api } from '../api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { Cites } from '../components/receipts'

const VERDICTS = { solid: 'Solid explanation', partial: 'Getting there', off_track: 'Off track' } as const
const VERDICT_TONE = {
  solid: { box: 'border-ok/40', badge: 'bg-ok-soft text-ok' },
  partial: { box: 'border-warn/40', badge: 'bg-warn-soft text-warn' },
  off_track: { box: 'border-bad/40', badge: 'bg-bad-soft text-bad' },
} as const
const SUBHEAD = 'pt-1 text-sm font-medium'
const LIST = 'list-disc space-y-1.5 pl-5 marker:text-muted-foreground'

/** Self-explanation (the Feynman technique): explain it in your own words, get grounded feedback. */
export function Explain({ kit, sourceId }: { kit: StudyKit; sourceId: string }) {
  const topics = useMemo(
    () => [...kit.sections.map((s) => s.heading), ...kit.key_terms.map((t) => t.term)].slice(0, 18),
    [kit],
  )
  const [topic, setTopic] = useState(topics[0] ?? '')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<ExplainFeedback | null>(null)

  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      setFeedback(await api.explain(sourceId, topic, text))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4">
      <p className="text-sm text-muted-foreground">
        Pick a topic and explain it as if teaching a friend, without looking at your notes. Putting it into your own
        words shows you exactly what you don’t understand yet.
      </p>
      <div className="flex flex-wrap gap-1.5">
        {topics.map((t) => (
          <Button
            key={t}
            type="button"
            size="sm"
            variant="outline"
            aria-pressed={t === topic}
            className={cn(
              'h-auto min-h-7 max-w-full py-1 text-left whitespace-normal',
              t === topic && 'border-foreground bg-foreground text-background hover:bg-foreground/85 hover:text-background dark:border-foreground dark:bg-foreground dark:hover:bg-foreground/85',
            )}
            onClick={() => setTopic(t)}
          >
            {t}
          </Button>
        ))}
      </div>
      <label className="grid gap-1.5 text-sm font-medium">
        Topic
        <Input value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={300} />
      </label>
      <label className="grid gap-1.5 text-sm font-medium">
        Your explanation
        <Textarea className="font-normal" rows={6} value={text} onChange={(e) => setText(e.target.value)} maxLength={6000} placeholder="Explain it in your own words…" />
      </label>
      <Button type="button" disabled={busy || !topic.trim() || !text.trim()} onClick={() => void submit()}>
        {busy ? 'Reading your explanation…' : feedback ? 'Check again' : 'Get feedback'}
      </Button>
      {error && <p className="rounded-lg border border-bad/40 bg-bad-soft px-3 py-2 text-sm text-bad">{error}</p>}

      {feedback && (
        <div className={cn('space-y-2 rounded-xl border bg-background p-4 text-sm leading-relaxed', VERDICT_TONE[feedback.verdict].box)}>
          <h4>
            <Badge variant="secondary" className={VERDICT_TONE[feedback.verdict].badge}>
              {VERDICTS[feedback.verdict]}
            </Badge>
          </h4>
          <p>{feedback.summary}</p>
          {feedback.got_right.length > 0 && (
            <>
              <h5 className={SUBHEAD}>You got right</h5>
              <ul className={LIST}>
                {feedback.got_right.map((g, i) => (
                  <li key={i}>{g}</li>
                ))}
              </ul>
            </>
          )}
          {feedback.missing.length > 0 && (
            <>
              <h5 className={SUBHEAD}>You missed</h5>
              <ul className={LIST}>
                {feedback.missing.map((m, i) => (
                  <li key={i}>
                    {m.point} <Cites cites={m.cites} />
                  </li>
                ))}
              </ul>
            </>
          )}
          {feedback.misconceptions.length > 0 && (
            <>
              <h5 className={SUBHEAD}>Fix this</h5>
              <ul className={LIST}>
                {feedback.misconceptions.map((m, i) => (
                  <li key={i}>
                    <s className="text-muted-foreground">{m.said}</s> → {m.correction} <Cites cites={m.cites} />
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="mt-3 border-t pt-3">
            <strong className="font-semibold">Go further:</strong> {feedback.follow_up}
          </p>
        </div>
      )}
    </div>
  )
}
