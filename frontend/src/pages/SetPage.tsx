import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Download, ShieldCheck, Trash2, TriangleAlert } from 'lucide-react'
import type { Block, Receipt, SetCard, SetQuestion, StudyKit, StudySet, UserSettings } from '../api'
import { api } from '../api'
import { Flashcards } from '../components/Flashcards'
import { Cites, KitContext } from '../components/receipts'
import { go } from '../shell/route'
import { shuffle } from '../study/items'
import { Learn } from '../study/Learn'
import { Test } from '../study/Test'
import ConfirmMorph from '@/components/arc/confirm-morph/confirm-morph'
import SegmentedControl from '@/components/arc/segmented-control/segmented-control'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'

type Mode = 'cards' | 'learn' | 'test'

const citeKey = (c: { source_id: string; block_id: string }) => `${c.source_id}:${c.block_id}`

/** How each item's check shows up as a receipt mark in the study modes. */
function receiptFor(item: SetCard | SetQuestion): Receipt | undefined {
  const check = item.check
  if (!check) return undefined
  if (check.status === 'ok') return { verdict: 'supported', reason: 'A separate check found the cited passage backs this.' }
  if (check.status === 'flagged') return { verdict: 'partial', reason: check.note }
  return { verdict: 'unchecked', reason: check.note }
}

/** Turn a set made in chat into the shape the study modes already understand, with a receipt per item. */
function toKit(set: StudySet): { kit: StudyKit; receipts: Record<string, Receipt> } {
  const receipts: Record<string, Receipt> = {}
  const mark = (claimId: string, item: SetCard | SetQuestion) => {
    const r = receiptFor(item)
    if (r) receipts[claimId] = r
  }
  const kit: StudyKit = {
    title: set.title,
    summary: '',
    sections: [],
    key_terms: [],
    highlights: [],
    flashcards: [],
    quiz: [],
    cloze: [],
    true_false: [],
    short_answer: [],
  }
  for (const item of set.items) {
    const cites = item.cites.map(citeKey)
    if (set.kind === 'flashcards') {
      const card = item as SetCard
      mark(`card.${kit.flashcards.length}`, card)
      kit.flashcards.push({ front: card.front, back: card.back, cites })
      continue
    }
    const q = item as SetQuestion
    if (q.type === 'multiple_choice' && q.choices && q.answer_index != null) {
      // Shuffle so the right answer isn't always in the position the model wrote it.
      const order = shuffle(q.choices.map((_, i) => i))
      mark(`quiz.${kit.quiz.length}`, q)
      kit.quiz.push({
        question: q.question,
        choices: order.map((i) => q.choices![i]),
        answer_index: order.indexOf(q.answer_index),
        explanation: q.explanation,
        cites,
      })
    } else if (q.type === 'true_false') {
      mark(`tf.${kit.true_false!.length}`, q)
      kit.true_false!.push({ statement: q.question, is_true: !!q.is_true, explanation: q.explanation, cites })
    } else if (q.type === 'short_answer') {
      mark(`short.${kit.short_answer!.length}`, q)
      kit.short_answer!.push({ question: q.question, model_answer: q.model_answer ?? '', key_points: q.key_points ?? [], cites })
    }
  }
  return { kit, receipts }
}

export function SetPage({ id }: { id: string }) {
  const [set, setSet] = useState<StudySet | null>(null)
  const [settings, setSettings] = useState<UserSettings | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [mode, setMode] = useState<Mode>('cards')

  useEffect(() => {
    api.studySet(id).then((s) => {
      setSet(s)
      setMode(s.kind === 'test' ? 'test' : 'cards')
    }, (e: Error) => setError(e.message))
    api.settings().then(setSettings, () => undefined)
  }, [id])

  const built = useMemo(() => (set ? toKit(set) : null), [set])
  const kit = built?.kit ?? null
  const blocks = useMemo(() => new Map<string, Block>(Object.entries(set?.refs ?? {})), [set])

  if (error) return <p className="text-sm text-bad">{error}</p>
  if (!set || !kit || !settings) return <Skeleton className="mx-auto h-96 max-w-3xl rounded-xl" />

  const back = `#/n/${set.notebook_id}`
  const isTest = set.kind === 'test'

  return (
    <KitContext.Provider
      value={{
        blocks,
        receipts: built?.receipts ?? {},
        showReceipts: true,
        hrefFor: (cite) => {
          const ref = set.refs[cite]
          return ref ? `#/s/${ref.source_id}?b=${ref.id}` : undefined
        },
      }}
    >
      <div className="mx-auto w-full max-w-3xl space-y-4">
        <div>
          <a href={back} className="inline-flex items-center gap-1 text-sm text-muted-foreground no-underline hover:text-foreground">
            <ArrowLeft className="size-4" /> {set.notebook_title ?? 'Notebook'}
          </a>
          <div className="mt-1 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="font-heading text-2xl leading-tight font-semibold tracking-tight text-balance">{set.title}</h1>
              <p className="text-sm text-muted-foreground">
                {set.items.length} {isTest ? 'questions' : 'cards'} · made in chat from your sources
              </p>
            </div>
            <div className="flex items-center gap-2">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm">
                    <Download /> Export
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem asChild>
                    <a href={api.setExportUrl(set.id, 'anki')} download>
                      Anki deck (.apkg)
                    </a>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <a href={api.setExportUrl(set.id, 'tsv')} download>
                      Quizlet / Knowt (.txt)
                    </a>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <a href={api.setExportUrl(set.id, 'csv')} download>
                      Spreadsheet (.csv)
                    </a>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <div className="arc-scope">
                <ConfirmMorph
                  tone="danger"
                  label="Delete"
                  icon={<Trash2 className="size-4" />}
                  prompt="Delete this set?"
                  confirmLabel="Delete"
                  onConfirm={async () => {
                    await api.deleteStudySet(set.id)
                    go(back)
                  }}
                />
              </div>
            </div>
          </div>
        </div>

        <CheckSummary set={set} onRemoved={setSet} />

        {!isTest && (
          <div className="arc-scope">
            <SegmentedControl
              label="Study mode"
              value={mode}
              onValueChange={(v) => setMode(v as Mode)}
              options={[
                { value: 'cards', label: 'Flashcards' },
                { value: 'learn', label: 'Learn' },
                { value: 'test', label: 'Test' },
              ]}
            />
          </div>
        )}

        <section className="rounded-xl border bg-background p-4">
          {mode === 'cards' && <Flashcards kit={kit} />}
          {mode === 'learn' && <Learn kit={kit} roundSize={settings.study.learn_round_size} />}
          {mode === 'test' && <Test kit={kit} defaultCount={isTest ? set.items.length : settings.study.test_questions} />}
        </section>

        <p className="text-xs text-muted-foreground">
          Every item links to the passage it came from. If one looks wrong, open its citation to check it against your source.
        </p>
      </div>
    </KitContext.Provider>
  )
}


/** What the automatic check found, with the flagged items listed so the student can look at or remove them. */
function CheckSummary({ set, onRemoved }: { set: StudySet; onRemoved: (s: StudySet) => void }) {
  const checked = set.items.filter((i) => i.check)
  if (!checked.length) return null
  const ok = checked.filter((i) => i.check!.status === 'ok').length
  const unchecked = checked.filter((i) => i.check!.status === 'unchecked').length
  const flagged = set.items.map((item, index) => ({ item, index })).filter(({ item }) => item.check?.status === 'flagged')

  return (
    <section className="rounded-xl border bg-background" aria-label="Check results">
      <div className="flex items-center gap-2 px-4 py-2.5 text-sm">
        <ShieldCheck className="size-4 shrink-0 text-ok" />
        <span>
          <strong className="font-mono">{ok}</strong> of {set.items.length} passed a check against your sources
          {flagged.length > 0 && <span className="text-warn"> · {flagged.length} to double-check</span>}
          {unchecked > 0 && <span className="text-muted-foreground"> · {unchecked} not checked</span>}
        </span>
      </div>
      {flagged.length > 0 && (
        <ul className="divide-y border-t">
          {flagged.map(({ item, index }) => (
            <li key={index} className="flex items-start gap-3 px-4 py-2.5">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" />
              <div className="min-w-0 flex-1">
                <p className="text-sm leading-snug font-medium">{'front' in item ? item.front : item.question}</p>
                <p className="text-xs text-muted-foreground">
                  {item.check!.note} <Cites cites={item.cites.map(citeKey)} />
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="shrink-0"
                disabled={set.items.length === 1}
                onClick={() => void api.removeSetItem(set.id, index).then(onRemoved)}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
