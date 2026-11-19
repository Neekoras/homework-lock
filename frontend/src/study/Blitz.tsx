import type { CSSProperties } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatedCounter } from '@/components/arc/animated-counter/animated-counter'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { StudyKit } from '../api'
import { Cites } from '../components/receipts'
import type { MCQuestion } from './items'
import { loadLocal, mcFromQA, qaItems, quizQuestions, saveLocal, shuffle, trueFalseAsMC } from './items'
import { EmptyNote, Feedback, ModeDone } from './Test'

const ROUND = 10

// Four fixed answer colors: telling the buttons apart at a glance is the point of the game.
const CHOICE_COLORS = ['bg-[#c23a4b]', 'bg-[#2563c9]', 'bg-[#7a4bc2]', 'bg-[#1a7f52]']
// The Arc counter reads its own type variables; point them at our mono face and a compact size.
const COUNTER_VARS = { '--font-display': 'var(--font-mono)', '--text-3xl': '1.5rem', '--tracking-display': '0' } as CSSProperties

/** A fast, game-style quiz (like Quizizz): a timer per question, points for speed, streak bonuses. */
export function Blitz({ kit, sourceId, seconds }: { kit: StudyKit; sourceId: string; seconds: number }) {
  const pool = useMemo(() => {
    const qa = qaItems(kit)
    return [...quizQuestions(kit), ...trueFalseAsMC(kit), ...qa.map((i) => mcFromQA(i, qa)).filter((q): q is MCQuestion => !!q)]
  }, [kit])
  const bestKey = `rewind:blitz-best:${sourceId}`
  const [best, setBest] = useState<number>(() => loadLocal(bestKey, 0))
  const [questions, setQuestions] = useState<MCQuestion[] | null>(null)
  const [i, setI] = useState(0)
  const [left, setLeft] = useState(seconds)
  const [score, setScore] = useState(0)
  const [streak, setStreak] = useState(0)
  const [maxStreak, setMaxStreak] = useState(0)
  const [picked, setPicked] = useState<number | null>(null)
  const [missed, setMissed] = useState<MCQuestion[]>([])
  const [gain, setGain] = useState(0)
  const timer = useRef<number | undefined>(undefined)

  const q = questions?.[i]

  useEffect(() => {
    if (!q || picked !== null) return
    timer.current = window.setInterval(() => setLeft((s) => +(s - 0.1).toFixed(1)), 100)
    return () => window.clearInterval(timer.current)
  }, [q, picked])

  useEffect(() => {
    if (q && picked === null && left <= 0) choose(-1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left])

  const start = (qs: MCQuestion[]) => {
    setQuestions(qs)
    setI(0)
    setLeft(seconds)
    setScore(0)
    setStreak(0)
    setMaxStreak(0)
    setPicked(null)
    setMissed([])
  }

  const choose = (c: number) => {
    if (!q || picked !== null) return
    window.clearInterval(timer.current)
    setPicked(c)
    if (c === q.answer) {
      const s = streak + 1
      const points = Math.round((500 + 500 * Math.max(0, left) / seconds) * (1 + Math.min(s - 1, 5) * 0.2))
      setGain(points)
      setScore((x) => x + points)
      setStreak(s)
      setMaxStreak((m) => Math.max(m, s))
    } else {
      setGain(0)
      setStreak(0)
      setMissed((m) => [...m, q])
    }
  }

  const next = () => {
    setPicked(null)
    setLeft(seconds)
    setI((n) => n + 1)
  }

  useEffect(() => {
    if (questions && i >= questions.length && score > best) {
      setBest(score)
      saveLocal(bestKey, score)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i, questions])

  if (pool.length < 3) return <EmptyNote>Not enough questions for a blitz yet.</EmptyNote>

  if (!questions) {
    return (
      <ModeDone title="Blitz">
        <p className="max-w-md text-sm text-muted-foreground">
          {ROUND} questions, {seconds} seconds each. Faster answers score more, and streaks multiply your points.
        </p>
        {best > 0 && (
          <p className="text-xs text-muted-foreground">
            Your best: <span className="font-mono">{best.toLocaleString()}</span> points
          </p>
        )}
        <Button type="button" size="lg" className="px-6" onClick={() => start(shuffle(pool).slice(0, ROUND))}>
          Start
        </Button>
      </ModeDone>
    )
  }

  if (!q) {
    const correct = questions.length - missed.length
    return (
      <ModeDone
        title={
          <>
            <span className="font-mono">{score.toLocaleString()}</span> points
          </>
        }
      >
        <p className="text-sm text-muted-foreground">
          {correct}/{questions.length} right · best streak {maxStreak}
          {score >= best && score > 0 ? ' · new best' : ''}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {missed.length > 0 && (
            <Button type="button" onClick={() => start(shuffle(missed))}>
              Redemption round ({missed.length} missed)
            </Button>
          )}
          <Button type="button" variant={missed.length ? 'outline' : 'default'} onClick={() => start(shuffle(pool).slice(0, ROUND))}>
            New blitz
          </Button>
        </div>
      </ModeDone>
    )
  }

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4">
      <div className="grid grid-cols-[1fr_auto_1fr] items-baseline gap-3">
        <span className="font-mono text-sm text-muted-foreground tabular-nums">
          {i + 1}/{questions.length}
        </span>
        <span className="arc-scope" style={COUNTER_VARS}>
          <AnimatedCounter value={score} />
        </span>
        <span className={cn('text-right font-mono text-sm text-muted-foreground', streak >= 2 && 'font-semibold text-foreground')}>
          {streak >= 2 ? `Streak ×${streak}` : ' '}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <span
          style={{ width: `${(Math.max(0, left) / seconds) * 100}%` }}
          className={cn('block h-full rounded-full bg-foreground transition-[width] duration-100 ease-linear motion-reduce:transition-none', left < seconds * 0.3 && 'bg-bad')}
        />
      </div>
      <p className="py-2 font-heading text-xl leading-snug font-semibold tracking-tight break-words">{q.prompt}</p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {q.choices.map((c, ci) => {
          const state = picked === null ? '' : ci === q.answer ? 'is-right' : ci === picked ? 'is-wrong' : 'is-dim'
          return (
            <button
              key={ci}
              type="button"
              className={cn(
                'min-h-18 min-w-0 rounded-lg p-3 text-sm font-semibold break-words text-white transition-[transform,opacity] duration-100 enabled:hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:enabled:hover:translate-y-0',
                CHOICE_COLORS[ci % CHOICE_COLORS.length],
                state === 'is-dim' && 'opacity-30',
                state === 'is-wrong' && 'line-through opacity-50',
                state === 'is-right' && 'outline-[3px] outline-offset-2 outline-foreground outline-solid',
              )}
              disabled={picked !== null}
              onClick={() => choose(ci)}
            >
              {c}
            </button>
          )
        })}
      </div>
      {picked !== null && (
        <Feedback tone={picked === q.answer ? 'right' : 'wrong'}>
          <p>
            <strong>{picked === q.answer ? `+${gain}` : picked === -1 ? 'Time’s up.' : 'Missed.'}</strong>{' '}
            {q.explanation} <Cites cites={q.cites} />
          </p>
          <Button type="button" onClick={next} autoFocus>
            Next
          </Button>
        </Feedback>
      )}
    </div>
  )
}
