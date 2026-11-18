import { useMemo, useState } from 'react'
import type { StudyKit } from '../api'
import { Cites } from '../components/receipts'
import type { Grade, MCQuestion, QAItem } from './items'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { gradeTyped, mcFromQA, qaItems, shuffle } from './items'
import type { ChoiceState } from './Test'
import { ChoiceButton, EmptyNote, Feedback, ModeDone } from './Test'

type Level = 0 | 1 | 2 // 0 = new, 1 = recognized (passed multiple choice), 2 = recalled (passed typing)

interface Step {
  item: QAItem
  mc: MCQuestion | null // null = ask for a typed answer
}

/**
 * Adaptive learning, like Quizlet Learn: each idea is first recognized
 * (multiple choice), then recalled from memory (typed). Misses come back later
 * in the session until everything is mastered.
 */
export function Learn({ kit, roundSize }: { kit: StudyKit; roundSize: number }) {
  const pool = useMemo(() => qaItems(kit), [kit])
  const [levels, setLevels] = useState<Record<string, Level>>({})
  const [round, setRound] = useState<Step[]>(() => buildRound(pool, {}, roundSize))
  const [pos, setPos] = useState(0)
  const [result, setResult] = useState<{ grade: Grade; picked?: number; typed?: string } | null>(null)
  const [typed, setTyped] = useState('')
  const [missed, setMissed] = useState<Set<string>>(new Set())

  const mastered = pool.filter((p) => levels[p.id] === 2).length
  const step = round[pos]

  if (!pool.length) return <EmptyNote>This kit has nothing to learn yet.</EmptyNote>

  if (mastered === pool.length) {
    return (
      <ModeDone title={<>You’ve mastered all {pool.length} items.</>}>
        <p className="max-w-md text-sm text-muted-foreground">Come back tomorrow and use Review: recalling it after a gap is what makes it stick.</p>
        <Button
          type="button"
          onClick={() => {
            setLevels({})
            setMissed(new Set())
            setRound(buildRound(pool, {}, roundSize))
            setPos(0)
          }}
        >
          Learn it again
        </Button>
      </ModeDone>
    )
  }

  if (!step) {
    return (
      <ModeDone title="Round done">
        <div className="w-full max-w-md text-left">
          <ProgressBar levels={levels} total={pool.length} />
        </div>
        <Button
          type="button"
          onClick={() => {
            setRound(buildRound(pool, levels, roundSize, missed))
            setPos(0)
            setMissed(new Set())
          }}
        >
          Next round
        </Button>
      </ModeDone>
    )
  }

  const answer = (grade: Grade, extra: { picked?: number; typed?: string }) => {
    setResult({ grade, ...extra })
    const id = step.item.id
    const current = levels[id] ?? 0
    if (grade === 'right') setLevels({ ...levels, [id]: (current + 1) as Level })
    else {
      setLevels({ ...levels, [id]: 0 })
      setMissed(new Set(missed).add(id))
    }
  }

  const next = () => {
    setResult(null)
    setTyped('')
    setPos(pos + 1)
  }

  const overrideRight = () => {
    const id = step.item.id
    setLevels({ ...levels, [id]: Math.min(2, (levels[id] ?? 0) + 1) as Level })
    const m = new Set(missed)
    m.delete(id)
    setMissed(m)
    next()
  }

  return (
    <div className="mx-auto w-full max-w-xl space-y-4">
      <ProgressBar levels={levels} total={pool.length} />
      <div className="space-y-4 rounded-xl border bg-background p-4 sm:p-5">
        <span className="block text-xs text-muted-foreground">
          {step.mc ? 'Choose the answer' : 'Type the answer'}
          {step.item.kind === 'term' ? ' · which term?' : step.item.kind === 'cloze' ? ' · fill the blank' : ''}
        </span>
        <p className="text-lg leading-snug font-medium break-words">{step.item.prompt}</p>

        {step.mc ? (
          <div className="grid gap-2">
            {step.mc.choices.map((c, i) => {
              const state: ChoiceState = !result ? '' : i === step.mc!.answer ? 'is-right' : i === result.picked ? 'is-wrong' : 'is-dim'
              return (
                <ChoiceButton
                  key={i}
                  state={state}
                  marker={i + 1}
                  disabled={!!result}
                  onClick={() => answer(i === step.mc!.answer ? 'right' : 'wrong', { picked: i })}
                >
                  {c}
                </ChoiceButton>
              )
            })}
          </div>
        ) : (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault()
              if (result) return next()
              answer(gradeTyped(typed, step.item.answer), { typed })
            }}
          >
            <Input
              autoFocus
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder="Type your answer"
              disabled={!!result}
              aria-label="Your answer"
            />
            {!result && (
              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit">Check</Button>
                <Button type="button" variant="ghost" onClick={() => answer('wrong', { typed: '' })}>
                  I don’t know
                </Button>
              </div>
            )}
          </form>
        )}

        {result && (
          <Feedback tone={result.grade}>
            <p>
              <strong>{result.grade === 'right' ? 'Correct.' : result.grade === 'close' ? 'Close.' : 'Not yet.'}</strong>{' '}
              {result.grade !== 'right' && (
                <>
                  Answer: <em>{step.item.answer}</em>{' '}
                </>
              )}
              <Cites cites={step.item.cites} />
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" onClick={next} autoFocus={!!step.mc}>
                Continue
              </Button>
              {result.grade !== 'right' && !step.mc && (
                <Button type="button" variant="ghost" onClick={overrideRight}>
                  I was right
                </Button>
              )}
            </div>
          </Feedback>
        )}
      </div>
    </div>
  )
}

function buildRound(pool: QAItem[], levels: Record<string, Level>, size: number, missed = new Set<string>()): Step[] {
  const open = pool.filter((p) => (levels[p.id] ?? 0) < 2)
  // Missed items first, then items already started, then new ones.
  const ordered = [
    ...shuffle(open.filter((p) => missed.has(p.id))),
    ...shuffle(open.filter((p) => !missed.has(p.id) && (levels[p.id] ?? 0) === 1)),
    ...shuffle(open.filter((p) => !missed.has(p.id) && (levels[p.id] ?? 0) === 0)),
  ].slice(0, size)
  return ordered.map((item) => {
    const level = levels[item.id] ?? 0
    const mc = level === 0 ? mcFromQA(item, pool) : null
    return { item, mc }
  })
}

function ProgressBar({ levels, total }: { levels: Record<string, Level>; total: number }) {
  const values = Object.values(levels)
  const mastered = values.filter((l) => l === 2).length
  const familiar = values.filter((l) => l === 1).length
  return (
    <div className="space-y-1.5" aria-label={`${mastered} of ${total} mastered`}>
      <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <span className="block h-full bg-ok transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${(mastered / total) * 100}%` }} />
        <span className="block h-full bg-foreground/30 transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${(familiar / total) * 100}%` }} />
      </div>
      <span className="block text-xs text-muted-foreground">
        {mastered} mastered · {familiar} familiar · {total - mastered - familiar} to go
      </span>
    </div>
  )
}
