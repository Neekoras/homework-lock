import { useEffect, useRef } from 'react'
import type { Block } from '../api'
import { locator } from '../api'
import { usePlayer } from '../player'
import { cn } from '@/lib/utils'

/**
 * The source text. For recordings it follows playback and each timestamp seeks;
 * for documents it's a reader, and `focusId` scrolls to (and marks) a cited passage.
 */
export function Transcript({ blocks, focusId, className }: { blocks: Block[]; focusId?: string | null; className?: string }) {
  const { time, seek, available } = usePlayer()
  const box = useRef<HTMLDivElement>(null)
  const isDocument = blocks[0]?.is_document
  const playingIndex =
    isDocument || !available
      ? -1
      : blocks.findIndex((b, i) => time >= b.start && (i === blocks.length - 1 || time < blocks[i + 1].start))
  const activeIndex = isDocument ? blocks.findIndex((b) => b.id === focusId) : playingIndex

  useEffect(() => {
    // Keep the active block in view by scrolling only this box, never the page.
    if (activeIndex < 0 || !box.current) return
    const el = box.current.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)
    if (!el) return
    const top = el.offsetTop - box.current.offsetTop
    const visible = top >= box.current.scrollTop && top <= box.current.scrollTop + box.current.clientHeight - el.clientHeight
    if (!visible) box.current.scrollTo({ top: top - 16, behavior: 'smooth' })
  }, [activeIndex])

  return (
    <div ref={box} className={cn('overflow-y-auto py-2', className)}>
      {blocks.map((b, i) => (
        <p
          key={b.id}
          data-index={i}
          className={cn(
            'border-l-2 border-transparent px-4 py-1.5 text-sm leading-relaxed text-muted-foreground transition-colors',
            i === activeIndex && (isDocument ? 'border-highlight-foreground/60 bg-highlight/50 text-foreground dark:bg-highlight/20 dark:border-highlight' : 'border-foreground bg-muted text-foreground'),
          )}
        >
          {isDocument ? (
            <span className="mr-2 font-mono text-xs text-muted-foreground/80">{locator(b)}</span>
          ) : (
            <button
              type="button"
              className="-my-1 mr-2 py-1.5 font-mono text-xs text-foreground/70 underline-offset-2 hover:text-foreground hover:underline"
              onClick={() => seek(b.start)}
            >
              {locator(b)}
            </button>
          )}
          {b.text}
        </p>
      ))}
    </div>
  )
}
