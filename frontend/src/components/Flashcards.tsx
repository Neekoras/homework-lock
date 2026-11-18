import { useEffect, useState } from 'react'
import type { Flashcard } from '../api'
import { Cites, ReceiptMark } from './receipts'

export function Flashcards({ cards }: { cards: Flashcard[] }) {
  const [index, setIndex] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const card = cards[index]

  const go = (delta: number) => {
    setIndex((i) => (i + delta + cards.length) % cards.length)
    setFlipped(false)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, textarea, iframe')) return
      if (e.key === 'ArrowRight') go(1)
      else if (e.key === 'ArrowLeft') go(-1)
      else if (e.key === ' ') {
        e.preventDefault()
        setFlipped((f) => !f)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!card) return <p className="empty">No flashcards for this one.</p>

  return (
    <div className="flashcards">
      <button type="button" className={`card ${flipped ? 'is-flipped' : ''}`} onClick={() => setFlipped((f) => !f)}>
        <span className="card-face card-front">
          <span className="card-label">Question</span>
          {card.front}
        </span>
        <span className="card-face card-back">
          <span className="card-label">Answer</span>
          {card.back}
        </span>
      </button>
      <div className="card-meta">
        <Cites cites={card.cites} />
        <ReceiptMark claimId={`card.${index}`} />
      </div>
      <div className="card-nav">
        <button type="button" onClick={() => go(-1)} aria-label="Previous card">
          ←
        </button>
        <span>
          {index + 1} / {cards.length}
        </span>
        <button type="button" onClick={() => go(1)} aria-label="Next card">
          →
        </button>
      </div>
      <p className="hint center">Space flips · arrow keys move</p>
    </div>
  )
}
