import type { ComponentProps, ReactNode } from 'react'
import { useEffect, useId, useMemo, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import SegmentedControl from '@/components/arc/segmented-control/segmented-control'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import type { ShortAnswer, StudyKit } from '../api'
import { formatTime } from '../api'
import { usePlayer } from '../player'
import { Cites, useKit } from '../components/receipts'
import type { MCQuestion, QAItem } from './items'
import { gradeTyped, mcFromQA, qaItems, quizQuestions, shuffle, trueFalseAsMC } from './items'

/* ---- Small pieces shared by the study modes ---------------------------------- */

export type ChoiceState = '' | 'is-picked' | 'is-right' | 'is-wrong' | 'is-dim'

/** One answer option in a multiple-choice list, with its letter or number marker. */
export function ChoiceButton({
  state = '',
  marker,
  className,
  children,
  ...props
}: Omit<ComponentProps<'button'>, 'type'> & { state?: ChoiceState; marker: ReactNode }) {
  return (
    <button
      type="button"
      className={cn(
        'flex w-full min-w-0 items-start gap-3 rounded-lg border bg-background px-3 py-2.5 text-left text-sm leading-snug transition-colors enabled:hover:bg-muted disabled:cursor-default motion-reduce:transition-none',
        state === 'is-picked' && 'border-foreground bg-muted',
        state === 'is-right' && 'border-ok bg-ok-soft',
        state === 'is-wrong' && 'border-bad bg-bad-soft',
        state === 'is-dim' && 'opacity-50',
        className,
      )}
      {...props}
    >
      <span
        className={cn(
          'flex size-5 shrink-0 items-center justify-center rounded-md border font-mono text-[0.7rem] text-muted-foreground',
          state === 'is-picked' && 'border-foreground bg-foreground text-background',
          state === 'is-right' && 'border-ok text-ok',
          state === 'is-wrong' && 'border-bad text-bad',
        )}
      >
        {marker}
      </span>
      <span className="min-w-0 flex-1 break-words">{children}</span>
    </button>
  )
}

/** Centered start / finish screen for a mode. */
export function ModeDone({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 px-2 py-10 text-center">
      <h3 className="font-heading text-xl font-semibold tracking-tight text-balance">{title}</h3>
      {children}
    </div>
  )
}

export function EmptyNote({ children }: { children: ReactNode }) {
  return <p className="py-8 text-center text-sm text-muted-foreground">{children}</p>
}

/** Right / close / wrong feedback box. */
export function Feedback({ tone, className, children }: { tone: 'right' | 'close' | 'wrong'; className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        'space-y-3 rounded-lg border px-3 py-2.5 text-sm leading-relaxed',
        tone === 'right' && 'border-ok/40 bg-ok-soft [&_strong]:text-ok',
        tone === 'close' && 'border-warn/40 bg-warn-soft [&_strong]:text-warn',
        tone === 'wrong' && 'border-bad/40 bg-bad-soft [&_strong]:text-bad',
        className,
      )}
    >
      {children}
    </div>
  )
}

export function Kbd({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <kbd className={cn('rounded border border-current/25 px-1 py-px font-mono text-[0.7rem] leading-none opacity-70', className)}>
      {children}
    </kbd>
  )
}

/* ---- Test ----------------------------------------------------------------- */

type QType = 'mc' | 'tf' | 'typed' | 'written'

type Question =
  | { type: 'mc' | 'tf'; q: MCQuestion }
  | { type: 'typed'; item: QAItem }
  | { type: 'written'; item: ShortAnswer; claimId: string }

const TYPE_LABELS: Record<QType, string> = {
  mc: 'Multiple choice',
  tf: 'True / false',
  typed: 'Type the answer',
  written: 'Explain in writing',
}

/** A practice exam: mixed question types, graded at the end, like Quizlet's Test. */
export function Test({ kit, defaultCount }: { kit: StudyKit; defaultCount: number }) {
  const available = useMemo(() => {
    const qa = qaItems(kit)
    return {
      mc: [...quizQuestions(kit), ...qa.map((i) => mcFromQA(i, qa)).filter((q): q is MCQuestion => !!q)],
      tf: trueFalseAsMC(kit),
      typed: qa.filter((i) => i.answer.length <= 60),
      written: kit.short_answer ?? [],
    }
  }, [kit])

  const [types, setTypes] = useState<QType[]>(
    (Object.keys(available) as QType[]).filter((t) => available[t].length > 0),
  )
  const [count, setCount] = useState(defaultCount)
  const [minutes, setMinutes] = useState(0)
  const [questions, setQuestions] = useState<Question[] | null>(null)
  const uid = useId()

  if (!questions) {
    const max = types.reduce((n, t) => n + available[t].length, 0)
    return (
      <div className="mx-auto w-full max-w-xl space-y-5">
        <div className="space-y-1">
          <h3 className="font-heading text-lg font-semibold tracking-tight">Set up a practice test</h3>
          <p className="text-sm text-muted-foreground">
            Testing yourself beats rereading, and mixing question types makes you think instead of pattern-match.
          </p>
        </div>
        <fieldset className="min-w-0 space-y-2.5">
          <legend className="mb-2.5 text-sm font-medium">Question types</legend>
          {(Object.keys(TYPE_LABELS) as QType[]).map((t) => (
            <div key={t} className={cn('flex items-center gap-2', !available[t].length && 'opacity-45')}>
              <Checkbox
                id={`${uid}-${t}`}
                checked={types.includes(t)}
                disabled={!available[t].length}
                onCheckedChange={(checked) => setTypes(checked === true ? [...types, t] : types.filter((x) => x !== t))}
              />
              <Label htmlFor={`${uid}-${t}`} className="font-normal">
                {TYPE_LABELS[t]} <span className="font-mono text-xs text-muted-foreground">({available[t].length})</span>
              </Label>
            </div>
          ))}
        </fieldset>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="grid content-start gap-1.5 text-sm font-medium">
            Questions
            <Input type="number" min={1} max={max || 1} value={Math.min(count, max || 1)} onChange={(e) => setCount(Number(e.target.value))} />
          </label>
          <label className="grid content-start gap-1.5 text-sm font-medium">
            Time limit (minutes, 0 = none)
            <Input type="number" min={0} max={180} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} />
          </label>
        </div>
        <Button
          type="button"
          disabled={!types.length || !max}
          onClick={() => setQuestions(buildTest(available, types, Math.min(count, max)))}
        >
          Start test
        </Button>
      </div>
    )
  }

  return <TestRun questions={questions} minutes={minutes} onRestart={() => setQuestions(null)} />
}

function buildTest(
  available: { mc: MCQuestion[]; tf: MCQuestion[]; typed: QAItem[]; written: ShortAnswer[] },
  types: QType[],
  count: number,
): Question[] {
  const lanes: Question[][] = types.map((t) => {
    if (t === 'mc' || t === 'tf') return shuffle(available[t]).map((q) => ({ type: t, q }))
    if (t === 'typed') return shuffle(available.typed).map((item) => ({ type: 'typed' as const, item }))
    return shuffle(available.written.map((item, i) => ({ type: 'written' as const, item, claimId: `short.${i}` })))
  })
  // Deal from each type in turn so the test stays mixed (interleaved).
  const out: Question[] = []
  while (out.length < count && lanes.some((l) => l.length)) {
    for (const lane of lanes) if (lane.length && out.length < count) out.push(lane.shift()!)
  }
  return shuffle(out)
}

interface Answer {
  picked?: number
  typed?: string
  selfGrade?: boolean // for written answers, the student's own verdict after seeing the model answer
}

function TestRun({ questions, minutes, onRestart }: { questions: Question[]; minutes: number; onRestart: () => void }) {
  const [answers, setAnswers] = useState<Record<number, Answer>>({})
  const [submitted, setSubmitted] = useState(false)
  const [left, setLeft] = useState(minutes * 60)

  useEffect(() => {
    if (!minutes || submitted) return
    const id = window.setInterval(() => setLeft((s) => s - 1), 1000)
    return () => window.clearInterval(id)
  }, [minutes, submitted])

  useEffect(() => {
    if (minutes && left <= 0 && !submitted) setSubmitted(true)
  }, [left, minutes, submitted])

  const set = (i: number, a: Answer) => setAnswers((prev) => ({ ...prev, [i]: { ...prev[i], ...a } }))

  const correct = (q: Question, a: Answer | undefined): boolean | null => {
    if (!a) return false
    if (q.type === 'mc' || q.type === 'tf') return a.picked === q.q.answer
    if (q.type === 'typed') return gradeTyped(a.typed ?? '', q.item.answer) === 'right' || a.selfGrade === true
    return a.selfGrade ?? null
  }

  const graded = questions.map((q, i) => correct(q, answers[i]))
  const score = graded.filter((g) => g === true).length
  const pending = graded.filter((g) => g === null).length

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4">
      <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border bg-background px-3 py-2 text-sm">
        {submitted ? (
          <strong className="font-medium">
            Score:{' '}
            <span className="font-mono">
              {score} / {questions.length}
            </span>
            {pending ? <span className="font-normal text-muted-foreground"> · grade {pending} written answer{pending > 1 ? 's' : ''} below</span> : ''}
          </strong>
        ) : (
          <span className="text-muted-foreground">
            {Object.keys(answers).length} of {questions.length} answered
          </span>
        )}
        {minutes > 0 && !submitted && (
          <span className={cn('font-mono text-sm font-medium tabular-nums', left < 60 && 'text-bad')}>{formatTime(Math.max(0, left))}</span>
        )}
        {submitted && (
          <Button type="button" variant="outline" size="sm" onClick={onRestart}>
            New test
          </Button>
        )}
      </div>

      {questions.map((q, i) => (
        <TestQuestion key={i} n={i + 1} q={q} a={answers[i]} submitted={submitted} verdict={graded[i]} onAnswer={(a) => set(i, a)} />
      ))}

      {!submitted && (
        <Button type="button" size="lg" className="w-full" onClick={() => setSubmitted(true)}>
          Submit test
        </Button>
      )}
    </div>
  )
}

function TestQuestion({
  n,
  q,
  a,
  submitted,
  verdict,
  onAnswer,
}: {
  n: number
  q: Question
  a: Answer | undefined
  submitted: boolean
  verdict: boolean | null
  onAnswer: (a: Answer) => void
}) {
  const prompt = promptOf(q)
  const cites = 'q' in q ? q.q.cites : q.item.cites
  return (
    <fieldset
      className={cn(
        'min-w-0 rounded-xl border bg-background p-4',
        submitted && verdict === true && 'border-ok',
        submitted && verdict === false && 'border-bad',
      )}
    >
      <legend className="float-left flex w-full items-baseline gap-2 p-0 text-[0.95rem] leading-snug font-medium">
        <span className="shrink-0 font-mono text-xs text-muted-foreground">{n}</span>
        <span className="min-w-0 break-words">{prompt}</span>
      </legend>
      <div className="clear-both space-y-3 pt-1">
        <span className="block text-xs text-muted-foreground">{TYPE_LABELS[q.type]}</span>

        {(q.type === 'mc' || q.type === 'tf') && (
          <div className="grid gap-2">
            {q.q.choices.map((c, ci) => {
              const state: ChoiceState = !submitted
                ? a?.picked === ci
                  ? 'is-picked'
                  : ''
                : ci === q.q.answer
                  ? 'is-right'
                  : ci === a?.picked
                    ? 'is-wrong'
                    : 'is-dim'
              return (
                <ChoiceButton
                  key={ci}
                  state={state}
                  marker={String.fromCharCode(65 + ci)}
                  disabled={submitted}
                  aria-pressed={!submitted ? a?.picked === ci : undefined}
                  onClick={() => onAnswer({ picked: ci })}
                >
                  {c}
                </ChoiceButton>
              )
            })}
          </div>
        )}

        {q.type === 'typed' && (
          <Input
            value={a?.typed ?? ''}
            disabled={submitted}
            onChange={(e) => onAnswer({ typed: e.target.value })}
            placeholder="Your answer"
            aria-label={`Answer to question ${n}`}
          />
        )}

        {q.type === 'written' && (
          <Textarea
            rows={3}
            value={a?.typed ?? ''}
            disabled={submitted}
            onChange={(e) => onAnswer({ typed: e.target.value })}
            placeholder="Explain in a sentence or two"
            aria-label={`Answer to question ${n}`}
          />
        )}

        {submitted && (
          <div className="space-y-2 border-t pt-3 text-sm leading-relaxed">
            {(q.type === 'mc' || q.type === 'tf') && q.q.explanation && <p>{q.q.explanation}</p>}
            {q.type === 'typed' && (
              <p>
                Answer: <strong className="font-semibold">{q.item.answer}</strong>
                {verdict === false && a?.typed && (
                  <Button type="button" variant="link" size="sm" className="h-auto px-1.5 py-0 underline" onClick={() => onAnswer({ selfGrade: true })}>
                    {' '}
                    Count mine as right
                  </Button>
                )}
              </p>
            )}
            {q.type === 'written' && (
              <>
                <p>
                  Model answer: <strong className="font-semibold">{q.item.model_answer}</strong>
                </p>
                <p className="text-muted-foreground">A good answer mentions: {q.item.key_points.join(' · ')}</p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <span className="text-sm font-medium">Did yours cover it?</span>
                  <div className="arc-scope">
                    <SegmentedControl
                      label="Did yours cover it?"
                      options={[
                        { value: 'yes', label: 'Yes' },
                        { value: 'no', label: 'Not really' },
                      ]}
                      value={a?.selfGrade === true ? 'yes' : a?.selfGrade === false ? 'no' : ''}
                      onValueChange={(v) => onAnswer({ selfGrade: v === 'yes' })}
                    />
                  </div>
                </div>
              </>
            )}
            <p className="[&:empty]:hidden">
              <Cites cites={cites} />
            </p>
            {verdict === false && <RewatchButton cites={cites} />}
          </div>
        )}
      </div>
    </fieldset>
  )
}

function promptOf(q: Question): string {
  if ('q' in q) return q.q.prompt
  return 'question' in q.item ? q.item.question : q.item.prompt
}

export function RewatchButton({ cites }: { cites: string[] }) {
  const { seek, available } = usePlayer()
  const { blocks } = useKit()
  const first = cites.map((c) => blocks.get(c)).find(Boolean)
  if (!first || !available) return null
  return (
    <Button type="button" variant="outline" size="sm" className="h-auto min-h-7 max-w-full py-1 whitespace-normal" onClick={() => seek(Math.max(0, first.start - 2))}>
      <RotateCcw className="size-4" />
      <span>
        Rewatch the part that explains it (<span className="font-mono">{formatTime(first.start)}</span>)
      </span>
    </Button>
  )
}
