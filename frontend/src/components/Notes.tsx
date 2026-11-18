import type { StudyKit } from '../api'
import { Cites, ReceiptMark } from './receipts'

export function Notes({ kit }: { kit: StudyKit }) {
  return (
    <div className="notes">
      <p className="summary">{kit.summary}</p>
      {kit.sections.map((section, i) => (
        <section key={i} className="note-section">
          <h3>{section.heading}</h3>
          <ul>
            {section.points.map((p, j) => (
              <li key={j}>
                <span>{p.text}</span> <Cites cites={p.cites} />
                <ReceiptMark claimId={`note.${i}.${j}`} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {kit.key_terms.length > 0 && (
        <section className="note-section">
          <h3>Key terms</h3>
          <dl className="terms">
            {kit.key_terms.map((t, k) => (
              <div key={k} className="term">
                <dt>{t.term}</dt>
                <dd>
                  {t.definition} <Cites cites={t.cites} />
                  <ReceiptMark claimId={`term.${k}`} />
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </div>
  )
}

export function Highlights({ kit }: { kit: StudyKit }) {
  if (!kit.highlights.length) {
    return <p className="empty">The speaker didn’t flag anything as especially important in this one.</p>
  }
  return (
    <div className="highlights">
      <p className="hint">Moments the speaker stressed: exam hints, repeated points, warnings about common mistakes.</p>
      {kit.highlights.map((h, k) => (
        <article key={k} className="highlight">
          <p className="highlight-point">{h.point}</p>
          <p className="highlight-signal">
            <span className="signal-tag">{h.signal}</span> <Cites cites={h.cites} />
            <ReceiptMark claimId={`highlight.${k}`} />
          </p>
        </article>
      ))}
    </div>
  )
}
