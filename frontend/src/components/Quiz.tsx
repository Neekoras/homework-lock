import { useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { QuizQuestion } from '../api'
import { formatTime } from '../api'
import { usePlayer } from '../player'
import type { ChoiceState } from '../study/Test'
import { ChoiceButton, EmptyNote, Feedback } from '../study/Test'
import { Cites, ReceiptMark, useKit } from './receipts'

export function Quiz({ questions }: { questions: QuizQuestion[] }) {
  const [answers, setAnswers] = useState<Record<number, number>>({})
  const answered = Object.keys(answers).length
  const correct = questions.filter((q, i) => answers[i] === q.answer_index).length

  if (!questions.length) return <EmptyNote>No quiz for this one.</EmptyNote>

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4">
      <p className="flex min-h-7 flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>
        {answered === 0
          ? `${questions.length} questions`
          : `${correct} of ${answered} right${answered < questions.length ? ` · ${questions.length - answered} to go` : ''}`}
        </span>
        {answered > 0 && (
          <Button type="button" variant="outline" size="sm" onClick={() => setAnswers({})}>
            Start over
          </Button>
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
    <fieldset className="min-w-0 rounded-xl border bg-background p-4">
      <legend className="float-left flex w-full items-baseline gap-2 p-0 text-[0.95rem] leading-snug font-medium">
        <span className="shrink-0 font-mono text-xs text-muted-foreground">{index + 1}</span>
        <span className="min-w-0 break-words">{q.question}</span>
      </legend>
      <div className="clear-both grid gap-2 pt-3">
        {q.choices.map((choice, c) => {
          const state: ChoiceState = !done ? '' : c === q.answer_index ? 'is-right' : c === picked ? 'is-wrong' : 'is-dim'
          return (
            <ChoiceButton key={c} state={state} marker={String.fromCharCode(65 + c)} disabled={done} onClick={() => onPick(c)}>
              {choice}
            </ChoiceButton>
          )
        })}
      </div>
      {done && (
        <Feedback tone={wrong ? 'wrong' : 'right'} className="mt-3">
          <p>
            <strong>{wrong ? 'Not quite.' : 'Right.'}</strong> {q.explanation} <Cites cites={q.cites} />
            <ReceiptMark claimId={`quiz.${index}`} />
          </p>
          {wrong && firstCite && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-auto min-h-7 max-w-full py-1 whitespace-normal"
              onClick={() => seek(Math.max(0, firstCite.start - 2))}
            >
              <RotateCcw className="size-4" />
              <span>
                Rewatch the part that explains it (<span className="font-mono">{formatTime(firstCite.start)}</span>)
              </span>
            </Button>
          )}
        </Feedback>
      )}
    </fieldset>
  )
}
