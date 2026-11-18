import { useEffect, useMemo, useState } from 'react'
import type { ShortAnswer, StudyKit } from '../api'
import { formatTime } from '../api'
import { usePlayer } from '../player'
import { Cites, useKit } from '../components/receipts'
import type { MCQuestion, QAItem } from './items'
import { gradeTyped, mcFromQA, qaItems, quizQuestions, shuffle, trueFalseAsMC } from './items'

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

  if (!questions) {
    const max = types.reduce((n, t) => n + available[t].length, 0)
    return (
      <div className="test-setup">
        <h3>Set up a practice test</h3>
        <p className="muted">
          Testing yourself beats rereading, and mixing question types makes you think instead of pattern-match.
        </p>
        <fieldset className="checks">
          <legend>Question types</legend>
          {(Object.keys(TYPE_LABELS) as QType[]).map((t) => (
            <label key={t} className={available[t].length ? '' : 'is-disabled'}>
              <input
                type="checkbox"
                checked={types.includes(t)}
                disabled={!available[t].length}
                onChange={(e) => setTypes(e.target.checked ? [...types, t] : types.filter((x) => x !== t))}
              />
              {TYPE_LABELS[t]} <span className="muted">({available[t].length})</span>
            </label>
          ))}
        </fieldset>
        <div className="row-fields">
          <label>
            Questions
            <input type="number" min={1} max={max || 1} value={Math.min(count, max || 1)} onChange={(e) => setCount(Number(e.target.value))} />
          </label>
          <label>
            Time limit (minutes, 0 = none)
            <input type="number" min={0} max={180} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} />
          </label>
        </div>
        <button
          type="button"
          className="primary"
          disabled={!types.length || !max}
          onClick={() => setQuestions(buildTest(available, types, Math.min(count, max)))}
        >
          Start test
        </button>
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
    <div className="test">
      <div className="test-bar">
        {submitted ? (
          <strong>
            Score: {score} / {questions.length}
            {pending ? <span className="muted"> · grade {pending} written answer{pending > 1 ? 's' : ''} below</span> : ''}
          </strong>
        ) : (
          <span className="muted">
            {Object.keys(answers).length} of {questions.length} answered
          </span>
        )}
        {minutes > 0 && !submitted && <span className={`timer ${left < 60 ? 'is-low' : ''}`}>{formatTime(Math.max(0, left))}</span>}
        {submitted && (
          <button type="button" className="link" onClick={onRestart}>
            New test
          </button>
        )}
      </div>

      {questions.map((q, i) => (
        <TestQuestion key={i} n={i + 1} q={q} a={answers[i]} submitted={submitted} verdict={graded[i]} onAnswer={(a) => set(i, a)} />
      ))}

      {!submitted && (
        <button type="button" className="primary wide" onClick={() => setSubmitted(true)}>
          Submit test
        </button>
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
    <fieldset className={`question ${submitted ? (verdict === true ? 'is-correct' : verdict === false ? 'is-incorrect' : '') : ''}`}>
      <legend>
        <span className="q-num">{n}</span>
        {prompt}
      </legend>
      <span className="q-type">{TYPE_LABELS[q.type]}</span>

      {(q.type === 'mc' || q.type === 'tf') && (
        <div className="choices">
          {q.q.choices.map((c, ci) => {
            const state = !submitted
              ? a?.picked === ci
                ? 'is-picked'
                : ''
              : ci === q.q.answer
                ? 'is-right'
                : ci === a?.picked
                  ? 'is-wrong'
                  : 'is-dim'
            return (
              <button key={ci} type="button" className={`choice ${state}`} disabled={submitted} onClick={() => onAnswer({ picked: ci })}>
                <span className="choice-letter">{String.fromCharCode(65 + ci)}</span>
                {c}
              </button>
            )
          })}
        </div>
      )}

      {q.type === 'typed' && (
        <input
          className="test-input"
          value={a?.typed ?? ''}
          disabled={submitted}
          onChange={(e) => onAnswer({ typed: e.target.value })}
          placeholder="Your answer"
          aria-label={`Answer to question ${n}`}
        />
      )}

      {q.type === 'written' && (
        <textarea
          className="test-input"
          rows={3}
          value={a?.typed ?? ''}
          disabled={submitted}
          onChange={(e) => onAnswer({ typed: e.target.value })}
          placeholder="Explain in a sentence or two"
          aria-label={`Answer to question ${n}`}
        />
      )}

      {submitted && (
        <div className="explanation">
          {(q.type === 'mc' || q.type === 'tf') && q.q.explanation && <p>{q.q.explanation}</p>}
          {q.type === 'typed' && (
            <p>
              Answer: <strong>{q.item.answer}</strong>
              {verdict === false && a?.typed && (
                <button type="button" className="link" onClick={() => onAnswer({ selfGrade: true })}>
                  {' '}
                  Count mine as right
                </button>
              )}
            </p>
          )}
          {q.type === 'written' && (
            <>
              <p>
                Model answer: <strong>{q.item.model_answer}</strong>
              </p>
              <p className="muted">A good answer mentions: {q.item.key_points.join(' · ')}</p>
              <div className="self-grade">
                <span>Did yours cover it?</span>
                <button type="button" className={`chip ${a?.selfGrade === true ? 'is-on' : ''}`} onClick={() => onAnswer({ selfGrade: true })}>
                  Yes
                </button>
                <button type="button" className={`chip ${a?.selfGrade === false ? 'is-on' : ''}`} onClick={() => onAnswer({ selfGrade: false })}>
                  Not really
                </button>
              </div>
            </>
          )}
          <p>
            <Cites cites={cites} />
          </p>
          {verdict === false && <RewatchButton cites={cites} />}
        </div>
      )}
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
    <button type="button" className="rewatch" onClick={() => seek(Math.max(0, first.start - 2))}>
      ↺ Rewatch the part that explains it ({formatTime(first.start)})
    </button>
  )
}
