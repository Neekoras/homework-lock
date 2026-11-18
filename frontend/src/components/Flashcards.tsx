import { useEffect, useMemo, useState } from 'react'
import type { StudyKit } from '../api'
import type { QAItem } from '../study/items'
import { clozeFilled, qaItems, shuffle } from '../study/items'
import { Cites, ReceiptMark } from './receipts'

type Kind = QAItem['kind']
const KIND_LABELS: Record<Kind, string> = { card: 'Flashcards', term: 'Key terms', cloze: 'Fill-in-the-blank' }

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
    <div className="flashcards">
      <div className="deck-options">
        {available.map((k) => (
          <label key={k} className={`chip ${kinds.includes(k) ? 'is-on' : ''}`}>
            <input
              type="checkbox"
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
        <span className="deck-spacer" />
        <button type="button" className={`chip ${shuffled ? 'is-on' : ''}`} onClick={() => (shuffled ? setShuffled(false) : (setShuffled(true), setSeed((s) => s + 1)))}>
          Shuffle
        </button>
        <button type="button" className={`chip ${swapped ? 'is-on' : ''}`} onClick={() => setSwapped((s) => !s)}>
          Answer first
        </button>
      </div>

      {finished ? (
        <div className="mode-done">
          <h3>
            {know.size} known · {learning.size} still learning
          </h3>
          <div className="feedback-actions center">
            {learning.size > 0 && (
              <button type="button" className="primary" onClick={() => setOnlyLearning(new Set(learning))}>
                Study the {learning.size} I’m still learning
              </button>
            )}
            <button
              type="button"
              className={learning.size ? 'link' : 'primary'}
              onClick={() => {
                setOnlyLearning(null)
                setSeed((s) => s + 1)
              }}
            >
              Restart the whole deck
            </button>
          </div>
        </div>
      ) : card ? (
        <>
          <button type="button" className={`card ${flipped ? 'is-flipped' : ''}`} onClick={() => setFlipped((f) => !f)}>
            <span className="card-face card-front">
              <span className="card-label">{swapped ? 'Answer' : card.kind === 'term' ? 'Definition' : 'Question'}</span>
              {swapped ? card.answer : card.prompt}
            </span>
            <span className="card-face card-back">
              <span className="card-label">{swapped ? 'Question' : card.kind === 'term' ? 'Term' : 'Answer'}</span>
              {swapped ? card.prompt : card.answer}
            </span>
          </button>
          <div className="card-meta">
            <Cites cites={card.cites} />
            <ReceiptMark claimId={card.claimId} />
          </div>
          <div className="card-nav">
            <button type="button" onClick={() => go(-1)} aria-label="Previous card">
              ←
            </button>
            <button type="button" className="sort sort-learning" onClick={() => sort(false)}>
              Still learning <kbd>L</kbd>
            </button>
            <span>
              {index + 1} / {deck.length}
            </span>
            <button type="button" className="sort sort-know" onClick={() => sort(true)}>
              Know it <kbd>K</kbd>
            </button>
            <button type="button" onClick={() => go(1)} aria-label="Next card">
              →
            </button>
          </div>
          <p className="hint center">Space flips · arrows move · K / L sort</p>
        </>
      ) : (
        <p className="empty">No cards in this deck.</p>
      )}
    </div>
  )
}
