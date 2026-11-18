import { useEffect, useMemo, useState } from 'react'
import type { StudyKit } from '../api'
import { qaItems, loadLocal, saveLocal, shuffle } from './items'

interface Tile {
  id: string
  pair: string
  text: string
  side: 'prompt' | 'answer'
}

/** Match terms to definitions against the clock. */
export function Match({ kit, sourceId, pairs }: { kit: StudyKit; sourceId: string; pairs: number }) {
  const pool = useMemo(
    () => qaItems(kit, ['term', 'card']).filter((i) => i.prompt.length <= 140 && i.answer.length <= 90),
    [kit],
  )
  const [game, setGame] = useState(0)
  const tiles = useMemo(() => {
    const chosen = shuffle(pool).slice(0, pairs)
    return shuffle(
      chosen.flatMap<Tile>((i) => [
        { id: `${i.id}-p`, pair: i.id, text: i.prompt, side: 'prompt' },
        { id: `${i.id}-a`, pair: i.id, text: i.answer, side: 'answer' },
      ]),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pool, pairs, game])

  const [cleared, setCleared] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<Tile | null>(null)
  const [wrong, setWrong] = useState<string[]>([])
  const [start, setStart] = useState<number | null>(null)
  const [now, setNow] = useState(Date.now())
  const [penalty, setPenalty] = useState(0)
  const bestKey = `rewind:match-best:${sourceId}`
  const [best, setBest] = useState<number | null>(() => loadLocal<number | null>(bestKey, null))

  const total = tiles.length / 2
  const finished = cleared.size === total && total > 0
  const elapsed = start ? ((finished ? now : Date.now()) - start) / 1000 + penalty : 0

  useEffect(() => {
    if (!start || finished) return
    const id = window.setInterval(() => setNow(Date.now()), 100)
    return () => window.clearInterval(id)
  }, [start, finished])

  useEffect(() => {
    if (finished && (best == null || elapsed < best)) {
      setBest(elapsed)
      saveLocal(bestKey, elapsed)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finished])

  if (pool.length < 3) return <p className="empty">Not enough short terms and cards for a match game.</p>

  const click = (t: Tile) => {
    if (cleared.has(t.pair) || wrong.length) return
    if (!start) setStart(Date.now())
    if (!selected) return setSelected(t)
    if (selected.id === t.id) return setSelected(null)
    if (selected.pair === t.pair && selected.side !== t.side) {
      setCleared(new Set(cleared).add(t.pair))
      setSelected(null)
      setNow(Date.now())
    } else {
      setWrong([selected.id, t.id])
      setPenalty((p) => p + 1)
      setSelected(null)
      window.setTimeout(() => setWrong([]), 450)
    }
  }

  const reset = () => {
    setGame((g) => g + 1)
    setCleared(new Set())
    setSelected(null)
    setStart(null)
    setPenalty(0)
  }

  return (
    <div className="match">
      <div className="match-bar">
        <span className="timer">{elapsed.toFixed(1)}s</span>
        <span className="muted">
          {cleared.size}/{total} matched{penalty ? ` · +${penalty}s penalty` : ''}
          {best != null && ` · best ${best.toFixed(1)}s`}
        </span>
      </div>
      {finished ? (
        <div className="mode-done">
          <h3>
            {elapsed.toFixed(1)} seconds{best != null && elapsed <= best ? ' · new best' : ''}
          </h3>
          <button type="button" className="primary" onClick={reset}>
            Play again
          </button>
        </div>
      ) : (
        <div className="match-grid">
          {tiles.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`tile tile-${t.side} ${cleared.has(t.pair) ? 'is-cleared' : ''} ${selected?.id === t.id ? 'is-selected' : ''} ${wrong.includes(t.id) ? 'is-wrong' : ''}`}
              onClick={() => click(t)}
              disabled={cleared.has(t.pair)}
            >
              {t.text}
            </button>
          ))}
        </div>
      )}
      {!start && !finished && <p className="hint center">Tap a card, then its match. Wrong pairs add a second.</p>}
    </div>
  )
}
