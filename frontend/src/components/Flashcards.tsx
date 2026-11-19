import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, ArrowRight, Shuffle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { StudyKit } from '../api'
import type { QAItem } from '../study/items'
import { clozeFilled, qaItems, shuffle } from '../study/items'
import { EmptyNote, Kbd, ModeDone } from '../study/Test'
import { Cites, ReceiptMark } from './receipts'

type Kind = QAItem['kind']
const KIND_LABELS: Record<Kind, string> = { card: 'Flashcards', term: 'Key terms', cloze: 'Fill-in-the-blank' }

const CHIP =
  'inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border bg-background px-2.5 text-[0.8rem] font-medium whitespace-nowrap transition-colors select-none hover:bg-muted motion-reduce:transition-none'
const CHIP_ON = 'border-foreground bg-foreground text-background hover:bg-foreground/85'
const FACE =
  'absolute inset-0 flex flex-col items-center justify-center gap-3 overflow-y-auto rounded-xl border p-5 text-center text-lg leading-snug break-words [backface-visibility:hidden] transition-transform duration-500 ease-out motion-reduce:transition-none sm:p-8 sm:text-xl'

/** Flip cards, then sort them into "know it" and "still learning", like Quizlet. */
export function Flashcards({ kit }: { kit: StudyKit }) {
  const [kinds, setKinds] = useState<Kind[]>(['card'])
  const [shuffled, setShuffled] = useState(false)
  const [swapped, setSwapped] = useState(false)
  const [onlyLearning, setOnlyLearning] = useState<Set<string> | null>(null)
  const [seed, setSeed] = useState(0)

  const deck = useMemo(() => {
    let items = qaItems(kit, kinds).map((i) =>
      i.kind === 'cloze' ? { ...i, answer: clozeFilled((kit.cloze ?? [])[Number(i.id.split('.')[1])].text) } : i,
    )
    if (onlyLearning) items = items.filter((i) => onlyLearning.has(i.id))
    return shuffled ? shuffle(items) : items
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kit, kinds, shuffled, onlyLearning, seed])

  const [index, setIndex] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const [know, setKnow] = useState<Set<string>>(new Set())
  const [learning, setLearning] = useState<Set<string>>(new Set())

  useEffect(() => {
    setIndex(0)
    setFlipped(false)
    setKnow(new Set())
    setLearning(new Set())
  }, [deck])

  const card = deck[index]
  const finished = deck.length > 0 && index >= deck.length

  const go = (delta: number) => {
    setIndex((i) => Math.max(0, Math.min(deck.length, i + delta)))
    setFlipped(false)
  }
  const sort = (knows: boolean) => {
    if (!card) return
    const add = (set: Set<string>) => new Set(set).add(card.id)
    const remove = (set: Set<string>) => {
      const s = new Set(set)
      s.delete(card.id)
      return s
    }
    setKnow(knows ? add(know) : remove(know))
    setLearning(knows ? remove(learning) : add(learning))
    go(1)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, textarea, select, iframe')) return
      if (e.key === 'ArrowRight') go(1)
      else if (e.key === 'ArrowLeft') go(-1)
      else if (e.key === ' ') {
        e.preventDefault()
        setFlipped((f) => !f)
      } else if (e.key === 'k') sort(true)
      else if (e.key === 'l') sort(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const available = (Object.keys(KIND_LABELS) as Kind[]).filter((k) => qaItems(kit, [k]).length > 0)

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="flex w-full flex-wrap items-center gap-1.5">
        {available.map((k) => (
          <label
            key={k}
            className={cn(CHIP, 'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-foreground', kinds.includes(k) && CHIP_ON)}
          >
            <input
              type="checkbox"
              className="sr-only"
              checked={kinds.includes(k)}
              onChange={(e) => {
                const next = e.target.checked ? [...kinds, k] : kinds.filter((x) => x !== k)
                if (next.length) {
                  setKinds(next)
                  setOnlyLearning(null)
                }
              }}
            />
            {KIND_LABELS[k]}
          </label>
        ))}
        <span className="flex-1" />
        <button
          type="button"
          aria-pressed={shuffled}
          className={cn(CHIP, shuffled && CHIP_ON)}
          onClick={() => (shuffled ? setShuffled(false) : (setShuffled(true), setSeed((s) => s + 1)))}
        >
          <Shuffle className="size-3.5" />
          Shuffle
        </button>
        <button type="button" aria-pressed={swapped} className={cn(CHIP, swapped && CHIP_ON)} onClick={() => setSwapped((s) => !s)}>
          Answer first
        </button>
      </div>

      {finished ? (
        <ModeDone
          title={
            <>
              {know.size} known · {learning.size} still learning
            </>
          }
        >
          <div className="flex flex-wrap items-center justify-center gap-2">
            {learning.size > 0 && (
              <Button type="button" onClick={() => setOnlyLearning(new Set(learning))}>
                Study the {learning.size} I’m still learning
              </Button>
            )}
            <Button
              type="button"
              variant={learning.size ? 'outline' : 'default'}
              onClick={() => {
                setOnlyLearning(null)
                setSeed((s) => s + 1)
              }}
            >
              Restart the whole deck
            </Button>
          </div>
        </ModeDone>
      ) : card ? (
        <>
          <button
            type="button"
            className="relative aspect-[3/2] min-h-56 w-full max-w-xl rounded-xl [perspective:1200px]"
            onClick={() => setFlipped((f) => !f)}
          >
            <span className={cn(FACE, 'bg-background', flipped ? '[transform:rotateY(-180deg)]' : '[transform:rotateY(0deg)]')}>
              <span className="text-xs font-normal text-muted-foreground">{swapped ? 'Answer' : card.kind === 'term' ? 'Definition' : 'Question'}</span>
              {swapped ? card.answer : card.prompt}
            </span>
            <span className={cn(FACE, 'bg-muted', flipped ? '[transform:rotateY(0deg)]' : '[transform:rotateY(180deg)]')}>
              <span className="text-xs font-normal text-muted-foreground">{swapped ? 'Question' : card.kind === 'term' ? 'Term' : 'Answer'}</span>
              {swapped ? card.prompt : card.answer}
            </span>
          </button>
          <div className="flex min-h-6 flex-wrap items-center justify-center gap-1.5">
            <Cites cites={card.cites} />
            <ReceiptMark claimId={card.claimId} />
          </div>
          <div className="flex w-full max-w-xl flex-wrap items-center justify-center gap-2">
            <Button type="button" variant="outline" size="icon" onClick={() => go(-1)} aria-label="Previous card">
              <ArrowLeft className="size-4" />
            </Button>
            <Button type="button" variant="outline" className="hover:border-warn hover:bg-warn-soft hover:text-warn" onClick={() => sort(false)}>
              Still learning <Kbd>L</Kbd>
            </Button>
            <span className="min-w-14 text-center font-mono text-sm text-muted-foreground tabular-nums">
              {index + 1} / {deck.length}
            </span>
            <Button type="button" variant="outline" className="hover:border-ok hover:bg-ok-soft hover:text-ok" onClick={() => sort(true)}>
              Know it <Kbd>K</Kbd>
            </Button>
            <Button type="button" variant="outline" size="icon" onClick={() => go(1)} aria-label="Next card">
              <ArrowRight className="size-4" />
            </Button>
          </div>
          <p className="text-center text-xs text-muted-foreground">Space flips · arrows move · K / L sort</p>
        </>
      ) : (
        <EmptyNote>No cards in this deck.</EmptyNote>
      )}
    </div>
  )
}
