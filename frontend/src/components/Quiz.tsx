import { useState } from 'react'
import type { QuizQuestion } from '../api'
import { formatTime } from '../api'
import { usePlayer } from '../player'
import { Cites, ReceiptMark, useKit } from './receipts'

export function Quiz({ questions }: { questions: QuizQuestion[] }) {
  const [answers, setAnswers] = useState<Record<number, number>>({})
  const answered = Object.keys(answers).length
  const correct = questions.filter((q, i) => answers[i] === q.answer_index).length

  if (!questions.length) return <p className="empty">No quiz for this one.</p>

  return (
    <div className="quiz">
      <p className="quiz-score">
        {answered === 0
          ? `${questions.length} questions`
          : `${correct} of ${answered} right${answered < questions.length ? ` · ${questions.length - answered} to go` : ''}`}
        {answered > 0 && (
          <button type="button" className="link" onClick={() => setAnswers({})}>
            Start over
          </button>
        )}
      </p>
      {questions.map((q, i) => (
        <Question key={i} index={i} q={q} picked={answers[i]} onPick={(c) => setAnswers((a) => ({ ...a, [i]: c }))} />
      ))}
    </div>
  )
}

function Question({
  q,
  index,
  picked,
  onPick,
}: {
  q: QuizQuestion
  index: number
  picked: number | undefined
  onPick: (choice: number) => void
}) {
  const { seek } = usePlayer()
  const { blocks } = useKit()
  const done = picked !== undefined
  const wrong = done && picked !== q.answer_index
  const firstCite = q.cites.map((c) => blocks.get(c)).find(Boolean)

  return (
    <fieldset className="question">
      <legend>
        <span className="q-num">{index + 1}</span>
        {q.question}
      </legend>
      <div className="choices">
        {q.choices.map((choice, c) => {
          const state = !done ? '' : c === q.answer_index ? 'is-right' : c === picked ? 'is-wrong' : 'is-dim'
          return (
            <button key={c} type="button" className={`choice ${state}`} disabled={done} onClick={() => onPick(c)}>
              <span className="choice-letter">{String.fromCharCode(65 + c)}</span>
              {choice}
            </button>
          )
        })}
      </div>
      {done && (
        <div className={`explanation ${wrong ? 'is-wrong' : 'is-right'}`}>
          <p>
            <strong>{wrong ? 'Not quite.' : 'Right.'}</strong> {q.explanation} <Cites cites={q.cites} />
            <ReceiptMark claimId={`quiz.${index}`} />
          </p>
          {wrong && firstCite && (
            <button type="button" className="rewatch" onClick={() => seek(Math.max(0, firstCite.start - 2))}>
              ↺ Rewatch the part that explains it ({formatTime(firstCite.start)})
            </button>
          )}
        </div>
      )}
    </fieldset>
  )
}
