import { useMemo, useState } from 'react'
import type { StudyKit } from '../api'
import { Cites } from '../components/receipts'
import type { Grade, MCQuestion, QAItem } from './items'
import { gradeTyped, mcFromQA, qaItems, shuffle } from './items'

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

  if (!pool.length) return <p className="empty">This kit has nothing to learn yet.</p>

  if (mastered === pool.length) {
    return (
      <div className="mode-done">
        <h3>You’ve mastered all {pool.length} items.</h3>
        <p className="muted">Come back tomorrow and use Review: recalling it after a gap is what makes it stick.</p>
        <button
          type="button"
          className="primary"
          onClick={() => {
            setLevels({})
            setMissed(new Set())
            setRound(buildRound(pool, {}, roundSize))
            setPos(0)
          }}
        >
          Learn it again
        </button>
      </div>
    )
  }

  if (!step) {
    return (
      <div className="mode-done">
        <h3>Round done</h3>
        <ProgressBar levels={levels} total={pool.length} />
        <button
          type="button"
          className="primary"
          onClick={() => {
            setRound(buildRound(pool, levels, roundSize, missed))
            setPos(0)
            setMissed(new Set())
          }}
        >
          Next round
        </button>
      </div>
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
    <div className="learn">
      <ProgressBar levels={levels} total={pool.length} />
      <div className="learn-card">
        <span className="card-label">
          {step.mc ? 'Choose the answer' : 'Type the answer'}
          {step.item.kind === 'term' ? ' · which term?' : step.item.kind === 'cloze' ? ' · fill the blank' : ''}
        </span>
        <p className="learn-prompt">{step.item.prompt}</p>

        {step.mc ? (
          <div className="choices">
            {step.mc.choices.map((c, i) => {
              const state = !result ? '' : i === step.mc!.answer ? 'is-right' : i === result.picked ? 'is-wrong' : 'is-dim'
              return (
                <button
                  key={i}
                  type="button"
                  className={`choice ${state}`}
                  disabled={!!result}
                  onClick={() => answer(i === step.mc!.answer ? 'right' : 'wrong', { picked: i })}
                >
                  <span className="choice-letter">{i + 1}</span>
                  {c}
                </button>
              )
            })}
          </div>
        ) : (
          <form
            className="typed"
            onSubmit={(e) => {
              e.preventDefault()
              if (result) return next()
              answer(gradeTyped(typed, step.item.answer), { typed })
            }}
          >
            <input
              autoFocus
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder="Type your answer"
              disabled={!!result}
              aria-label="Your answer"
            />
            {!result && (
              <div className="typed-actions">
                <button type="submit" className="primary">
                  Check
                </button>
                <button type="button" className="link" onClick={() => answer('wrong', { typed: '' })}>
                  I don’t know
                </button>
              </div>
            )}
          </form>
        )}

        {result && (
          <div className={`feedback feedback-${result.grade}`}>
            <p>
              <strong>{result.grade === 'right' ? 'Correct.' : result.grade === 'close' ? 'Close.' : 'Not yet.'}</strong>{' '}
              {result.grade !== 'right' && (
                <>
                  Answer: <em>{step.item.answer}</em>{' '}
                </>
              )}
              <Cites cites={step.item.cites} />
            </p>
            <div className="feedback-actions">
              <button type="button" className="primary" onClick={next} autoFocus={!!step.mc}>
                Continue
              </button>
              {result.grade !== 'right' && !step.mc && (
                <button type="button" className="link" onClick={overrideRight}>
                  I was right
                </button>
              )}
            </div>
          </div>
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
    <div className="learn-progress" aria-label={`${mastered} of ${total} mastered`}>
      <div className="bar">
        <span className="bar-mastered" style={{ width: `${(mastered / total) * 100}%` }} />
        <span className="bar-familiar" style={{ width: `${(familiar / total) * 100}%` }} />
      </div>
      <span className="muted">
        {mastered} mastered · {familiar} familiar · {total - mastered - familiar} to go
      </span>
    </div>
  )
}
