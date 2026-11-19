import { useState } from 'react'
import type { Source, StudyOptions } from '../api'
import { ArrowLeft } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Flashcards } from '../components/Flashcards'
import { Quiz } from '../components/Quiz'
import { Blitz } from './Blitz'
import { Explain } from './Explain'
import { Learn } from './Learn'
import { Match } from './Match'
import { Review } from './Review'
import { Test } from './Test'

export type Mode = 'review' | 'learn' | 'cards' | 'test' | 'quiz' | 'match' | 'blitz' | 'explain'

export const MODES: { id: Mode; name: string; what: string; strategy: string }[] = [
  { id: 'review', name: 'Review', what: 'Anki-style cards scheduled right before you’d forget them.', strategy: 'Spaced repetition' },
  { id: 'learn', name: 'Learn', what: 'Recognize each idea, then recall it from memory, until you’ve mastered it all.', strategy: 'Retrieval practice + mastery' },
  { id: 'test', name: 'Test', what: 'A mixed practice exam, graded at the end, with links to what you missed.', strategy: 'Practice testing, interleaved' },
  { id: 'cards', name: 'Flashcards', what: 'Flip through cards and sort them into “know it” and “still learning”.', strategy: 'Retrieval practice' },
  { id: 'explain', name: 'Explain it', what: 'Explain a topic in your own words and get feedback checked against the lecture.', strategy: 'Self-explanation (Feynman)' },
  { id: 'quiz', name: 'Quiz', what: 'The lecture’s multiple-choice questions with instant explanations.', strategy: 'Retrieval with feedback' },
  { id: 'blitz', name: 'Blitz', what: 'Timed questions, points for speed and streaks.', strategy: 'Game: timed retrieval' },
  { id: 'match', name: 'Match', what: 'Pair terms with definitions against the clock.', strategy: 'Game: quick recall' },
]

export function StudyHub({ source, study }: { source: Source; study: StudyOptions }) {
  const [mode, setMode] = useState<Mode | null>(null)
  const kit = source.kit!
  const srs = source.progress_srs

  if (!mode) {
    return (
      <div className="space-y-4">
        {srs && srs.total > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-background p-4">
            <div className="min-w-0 text-sm">
              <strong className="font-mono text-base font-semibold">{srs.due + Math.min(srs.new, study.new_cards_per_day)}</strong> cards to review today
              <span className="text-muted-foreground">
                {' '}
                · {srs.learned} of {srs.total} started
              </span>
            </div>
            <Button type="button" onClick={() => setMode('review')}>
              Review now
            </Button>
          </div>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              className="flex min-w-0 flex-col items-start gap-1.5 rounded-xl border bg-background p-4 text-left transition-colors hover:border-foreground/50 hover:bg-muted/40 motion-reduce:transition-none"
              onClick={() => setMode(m.id)}
            >
              <span className="font-heading text-base font-semibold tracking-tight">{m.name}</span>
              <span className="text-sm leading-snug text-muted-foreground">{m.what}</span>
              <span className="mt-auto pt-1.5 text-xs text-muted-foreground/80">{m.strategy}</span>
            </button>
          ))}
        </div>
        <details className="group rounded-xl border bg-background px-4 py-3 text-sm leading-relaxed [&_p]:mt-3 [&_strong]:font-semibold">
          <summary className="cursor-pointer font-medium select-none">Why these modes? The study science</summary>
          <p>
            A large review of learning research (Dunlosky et al., 2013) rated <strong>practice testing</strong> and{' '}
            <strong>spaced practice</strong> as the two most effective study techniques, effective across ages, subjects
            and test formats. <strong>Interleaving</strong> question types and topics, and{' '}
            <strong>explaining ideas in your own words</strong>, also help. Rereading and highlighting, what most people
            do, rated low.
          </p>
          <p>
            So Rewind leans on testing: Review spaces your recall with the same scheduler Anki uses (FSRS), Learn and
            Test make you retrieve answers instead of recognizing them, and Explain it makes you put ideas in your own
            words. Every answer links back to the moment in the lecture, so feedback comes with the source.
          </p>
          <p className="text-xs text-muted-foreground [&_a]:underline [&_a]:underline-offset-4 [&_a:hover]:text-foreground">
            <a href="https://doi.org/10.1177/1529100612453266" target="_blank" rel="noreferrer">
              Dunlosky et al., “Improving Students’ Learning With Effective Learning Techniques” (2013)
            </a>
            {' · '}
            <a href="https://www.learningscientists.org/downloadable-materials" target="_blank" rel="noreferrer">
              The Learning Scientists: six strategies for effective learning
            </a>
          </p>
        </details>
      </div>
    )
  }

  const meta = MODES.find((m) => m.id === mode)!
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b pb-3">
        <Button type="button" variant="ghost" size="sm" className="-ml-2" onClick={() => setMode(null)}>
          <ArrowLeft className="size-4" />
          All modes
        </Button>
        <span className="flex min-w-0 flex-wrap items-center gap-2 font-heading text-base font-semibold tracking-tight">
          {meta.name}
          <Badge variant="secondary" className="font-sans font-normal tracking-normal">
            {meta.strategy}
          </Badge>
        </span>
      </div>
      {mode === 'review' && <Review sourceIds={[source.id]} />}
      {mode === 'learn' && <Learn kit={kit} roundSize={study.learn_round_size} />}
      {mode === 'cards' && <Flashcards kit={kit} />}
      {mode === 'test' && <Test kit={kit} defaultCount={study.test_questions} />}
      {mode === 'quiz' && <Quiz questions={kit.quiz} />}
      {mode === 'match' && <Match kit={kit} sourceId={source.id} pairs={study.match_pairs} />}
      {mode === 'blitz' && <Blitz kit={kit} sourceId={source.id} seconds={study.blitz_seconds} />}
      {mode === 'explain' && <Explain kit={kit} sourceId={source.id} />}
    </div>
  )
}
