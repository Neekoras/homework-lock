import { createContext, useContext } from 'react'
import { Check, CircleHelp, Minus, TriangleAlert } from 'lucide-react'
import type { Block, Receipt } from '../api'
import { locator } from '../api'
import { usePlayer } from '../player'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

interface KitCtx {
  blocks: Map<string, Block>
  receipts: Record<string, Receipt>
  showReceipts: boolean
  youtubeId?: string | null
  /** For documents: scroll the reader to a passage. Recordings seek the player instead. */
  jumpToBlock?: (block: Block) => void
}

export const KitContext = createContext<KitCtx>({ blocks: new Map(), receipts: {}, showReceipts: true })

export function useKit() {
  return useContext(KitContext)
}

/**
 * Citation marks: a stroke of highlighter over the timestamp (or page) an item
 * comes from. Clicking one goes back to that moment or passage.
 */
export function Cites({ cites }: { cites: string[] }) {
  const { blocks, youtubeId, jumpToBlock } = useKit()
  const { seek, available } = usePlayer()
  const cited = cites.map((id) => blocks.get(id)).filter((b): b is Block => Boolean(b))
  if (!cited.length) return null

  return (
    <span className="inline-flex flex-wrap gap-1 align-[0.08em]">
      {cited.map((b) => {
        const label = locator(b)
        const tip = `“${b.text.slice(0, 180)}${b.text.length > 180 ? '…' : ''}”`
        const mark =
          !b.is_document && !available && youtubeId ? (
            <a
              className="cite-mark"
              href={`https://www.youtube.com/watch?v=${youtubeId}&t=${Math.floor(b.start)}s`}
              target="_blank"
              rel="noreferrer"
            >
              {label}
            </a>
          ) : (
            <button
              type="button"
              className="cite-mark"
              onClick={() => (b.is_document ? jumpToBlock?.(b) : seek(b.start))}
              aria-label={`Go to ${label}`}
            >
              {label}
            </button>
          )
        return (
          <Tooltip key={b.id}>
            <TooltipTrigger asChild>{mark}</TooltipTrigger>
            <TooltipContent className="max-w-xs text-pretty">{tip}</TooltipContent>
          </Tooltip>
        )
      })}
    </span>
  )
}

const VERDICTS = {
  supported: { label: 'Backed by the source', icon: Check, cls: 'bg-ok-soft text-ok' },
  partial: { label: 'Partly backed', icon: Minus, cls: 'bg-warn-soft text-warn' },
  unsupported: { label: 'Not backed by what it cites', icon: TriangleAlert, cls: 'bg-bad-soft text-bad' },
  unchecked: { label: 'Not checked', icon: CircleHelp, cls: 'bg-muted text-muted-foreground' },
} as const

/** Small badge showing whether the receipt check backed this item. */
export function ReceiptMark({ claimId }: { claimId: string }) {
  const { receipts, showReceipts } = useKit()
  const r = receipts[claimId]
  if (!showReceipts || !r) return null
  const v = VERDICTS[r.verdict]
  const Icon = v.icon
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          className={cn('ml-1 inline-grid size-4 place-items-center rounded-full align-[-0.15em]', v.cls)}
          aria-label={v.label}
        >
          <Icon className="size-2.5" strokeWidth={3} />
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs text-pretty">
        <strong>{v.label}.</strong> {r.reason}
      </TooltipContent>
    </Tooltip>
  )
}
