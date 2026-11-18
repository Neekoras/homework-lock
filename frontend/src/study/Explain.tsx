import { useMemo, useState } from 'react'
import type { ExplainFeedback, StudyKit } from '../api'
import { api } from '../api'
import { Cites } from '../components/receipts'

const VERDICTS = { solid: 'Solid explanation', partial: 'Getting there', off_track: 'Off track' } as const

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
    <div className="explain">
      <p className="muted">
        Pick a topic and explain it as if teaching a friend, without looking at your notes. Putting it into your own
        words shows you exactly what you don’t understand yet.
      </p>
      <div className="topic-chips">
        {topics.map((t) => (
          <button key={t} type="button" className={`chip ${t === topic ? 'is-on' : ''}`} onClick={() => setTopic(t)}>
            {t}
          </button>
        ))}
      </div>
      <label className="field">
        Topic
        <input value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={300} />
      </label>
      <label className="field">
        Your explanation
        <textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} maxLength={6000} placeholder="Explain it in your own words…" />
      </label>
      <button type="button" className="primary" disabled={busy || !topic.trim() || !text.trim()} onClick={() => void submit()}>
        {busy ? 'Reading your explanation…' : feedback ? 'Check again' : 'Get feedback'}
      </button>
      {error && <p className="error">{error}</p>}

      {feedback && (
        <div className={`explain-feedback verdict-${feedback.verdict}`}>
          <h4>{VERDICTS[feedback.verdict]}</h4>
          <p>{feedback.summary}</p>
          {feedback.got_right.length > 0 && (
            <>
              <h5>You got right</h5>
              <ul>
                {feedback.got_right.map((g, i) => (
                  <li key={i}>{g}</li>
                ))}
              </ul>
            </>
          )}
          {feedback.missing.length > 0 && (
            <>
              <h5>You missed</h5>
              <ul>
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
              <h5>Fix this</h5>
              <ul>
                {feedback.misconceptions.map((m, i) => (
                  <li key={i}>
                    <s>{m.said}</s> → {m.correction} <Cites cites={m.cites} />
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="follow-up">
            <strong>Go further:</strong> {feedback.follow_up}
          </p>
        </div>
      )}
    </div>
  )
}
