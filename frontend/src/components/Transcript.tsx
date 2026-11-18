import { useEffect, useRef } from 'react'
import type { Block } from '../api'
import { formatTime } from '../api'
import { usePlayer } from '../player'

export function Transcript({ blocks, follow = true }: { blocks: Block[]; follow?: boolean }) {
  const { time, seek } = usePlayer()
  const box = useRef<HTMLDivElement>(null)
  const activeIndex = blocks.findIndex((b, i) => time >= b.start && (i === blocks.length - 1 || time < blocks[i + 1].start))

  useEffect(() => {
    // Keep the active block in view by scrolling only this box, never the page.
    if (!follow || activeIndex < 0 || !box.current) return
    const el = box.current.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)
    if (!el) return
    const top = el.offsetTop - box.current.offsetTop
    if (top < box.current.scrollTop || top > box.current.scrollTop + box.current.clientHeight - el.clientHeight) {
      box.current.scrollTo({ top: top - 16, behavior: 'smooth' })
    }
  }, [activeIndex, follow])

  return (
    <div className="transcript" ref={box}>
      {blocks.map((b, i) => (
        <p key={b.id} data-index={i} className={i === activeIndex ? 'is-active' : ''}>
          <button type="button" className="ts" onClick={() => seek(b.start)}>
            {formatTime(b.start)}
          </button>
          {b.text}
        </p>
      ))}
    </div>
  )
}
