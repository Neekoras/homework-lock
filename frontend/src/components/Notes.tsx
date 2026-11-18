import { Badge } from '@/components/ui/badge'
import type { StudyKit } from '../api'

const SECTION_HEAD = 'font-heading text-base font-semibold tracking-tight'
import { Cites, ReceiptMark } from './receipts'

export function Notes({ kit }: { kit: StudyKit }) {
  return (
    <div className="space-y-6">
      <p className="text-[0.95rem] leading-relaxed text-pretty">{kit.summary}</p>
      {kit.sections.map((section, i) => (
        <section key={i} className="space-y-2">
          <h3 className={SECTION_HEAD}>{section.heading}</h3>
          <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed marker:text-muted-foreground">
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
        <section className="space-y-2">
          <h3 className={SECTION_HEAD}>Key terms</h3>
          <dl className="divide-y rounded-xl border bg-background">
            {kit.key_terms.map((t, k) => (
              <div key={k} className="grid gap-x-4 gap-y-0.5 px-4 py-2.5 text-sm leading-relaxed sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)]">
                <dt className="font-medium break-words">{t.term}</dt>
                <dd className="text-muted-foreground">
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
    return <p className="py-8 text-center text-sm text-muted-foreground">The speaker didn’t flag anything as especially important in this one.</p>
  }
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">Moments the speaker stressed: exam hints, repeated points, warnings about common mistakes.</p>
      {kit.highlights.map((h, k) => (
        <article key={k} className="space-y-2 rounded-xl border bg-background p-4">
          <p className="text-sm leading-relaxed font-medium">{h.point}</p>
          <p className="flex flex-wrap items-center gap-1.5">
            <Badge variant="secondary" className="h-auto max-w-full font-normal whitespace-normal">
              {h.signal}
            </Badge>{' '}
            <Cites cites={h.cites} />
            <ReceiptMark claimId={`highlight.${k}`} />
          </p>
        </article>
      ))}
    </div>
  )
}
