import { createContext, useContext } from 'react'
import type { Block, Receipt } from '../api'
import { formatTime } from '../api'
import { usePlayer } from '../player'

interface KitCtx {
  blocks: Map<string, Block>
  receipts: Record<string, Receipt>
  showReceipts: boolean
}

export const KitContext = createContext<KitCtx>({ blocks: new Map(), receipts: {}, showReceipts: true })

export function useKit() {
  return useContext(KitContext)
}

/** Timestamp chips for an item's citations. Clicking one jumps the player there. */
export function Cites({ cites }: { cites: string[] }) {
  const { blocks } = useKit()
  const { seek } = usePlayer()
  const cited = cites.map((id) => blocks.get(id)).filter((b): b is Block => Boolean(b))
  if (!cited.length) return null
  return (
    <span className="cites">
      {cited.map((b) => (
        <button
          key={b.id}
          type="button"
          className="cite"
          onClick={() => seek(b.start)}
          title={`Jump to ${formatTime(b.start)}: “${b.text.slice(0, 160)}${b.text.length > 160 ? '…' : ''}”`}
        >
          <span aria-hidden>▸</span>
          {formatTime(b.start)}
        </button>
      ))}
    </span>
  )
}

const VERDICT_LABEL = {
  supported: 'Backed by the transcript',
  partial: 'Partly backed',
  unsupported: 'Not backed by what it cites',
  unchecked: 'Not checked',
} as const

const VERDICT_MARK = { supported: '✓', partial: '~', unsupported: '!', unchecked: '?' } as const

/** Small badge showing whether the receipt check backed this item. */
export function ReceiptMark({ claimId }: { claimId: string }) {
  const { receipts, showReceipts } = useKit()
  const r = receipts[claimId]
  if (!showReceipts || !r) return null
  return (
    <span className={`receipt receipt-${r.verdict}`} title={`${VERDICT_LABEL[r.verdict]}. ${r.reason}`}>
      <span aria-hidden>{VERDICT_MARK[r.verdict]}</span>
      <span className="visually-hidden">{VERDICT_LABEL[r.verdict]}</span>
    </span>
  )
}
