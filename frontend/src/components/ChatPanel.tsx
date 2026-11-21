import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowUp, ClipboardCheck, Eraser, ExternalLink, Globe, Layers } from 'lucide-react'
import type { ChatMessage, ChatSourceRef, ChatState, StudySetSummary } from '../api'
import { api, locator } from '../api'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

const STARTERS = [
  'Summarize the key ideas across my sources',
  'What is most likely to be on the test?',
  'Quiz me with five questions, one at a time',
  'Make flashcards for the most important ideas',
]

const PREP_STARTERS = [
  'Write a 10-question practice test from my material',
  'Make flashcards for everything I need to know',
  'What should I focus on first?',
  'Quiz me one question at a time',
]

/** Chat grounded in every source in the notebook. Citations are highlighter marks that open the source at that spot. */
export function ChatPanel({
  notebookId,
  sourceCount,
  refreshKey,
  prep = false,
  onSetsChanged,
  request,
}: {
  notebookId: string
  sourceCount: number
  refreshKey: number
  /** This notebook is for one test: suggest test-prep prompts. */
  prep?: boolean
  onSetsChanged?: () => void
  /** Ask this on the student's behalf (from a study-plan task). A new `n` sends it again. */
  request?: { prompt: string; n: number }
}) {
  const [state, setState] = useState<ChatState | null>(null)
  const [draft, setDraft] = useState('')
  const [pending, setPending] = useState<{ question: string; answer: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Off by default: answers come only from the notebook unless the student asks to look things up.
  const [lookup, setLookup] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)

  const load = useCallback(() => {
    api.chat(notebookId).then(setState, (e: Error) => setError(e.message))
  }, [notebookId])

  // refreshKey changes when a source finishes, so new sources become citable.
  useEffect(load, [load, refreshKey])

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight })
  }, [state?.messages.length, pending?.answer])

  const ask = async (question: string) => {
    if (!question.trim() || pending) return
    setDraft('')
    setError(null)
    setPending({ question, answer: '' })
    try {
      const answer = await api.ask(notebookId, question, (soFar) => setPending({ question, answer: soFar }), lookup)
      setState(await api.chat(notebookId))
      if (answer.includes('[[set:')) onSetsChanged?.()
    } catch (e) {
      setError((e as Error).message)
      setDraft(question)
    } finally {
      setPending(null)
    }
  }

  const lastRequest = useRef(0)
  useEffect(() => {
    if (request && request.n !== lastRequest.current && state) {
      lastRequest.current = request.n
      void ask(request.prompt)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request, state])

  const messages: ChatMessage[] = [
    ...(state?.messages ?? []),
    ...(pending ? [{ role: 'user' as const, content: pending.question }, { role: 'assistant' as const, content: pending.answer }] : []),
  ]
  const hasSources = Object.keys(state?.sources ?? {}).length > 0
  const ready = hasSources || lookup

  return (
    <section className="flex h-full min-h-0 flex-col rounded-xl border bg-background" aria-label="Chat">
      <header className="flex items-center justify-between border-b px-4 py-2.5">
        <h2 className="font-heading text-base font-semibold tracking-tight">Chat</h2>
        {messages.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            disabled={!!pending}
            onClick={async () => {
              await api.clearChat(notebookId)
              load()
            }}
          >
            <Eraser /> Clear
          </Button>
        )}
      </header>

      <div ref={scroller} className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
        {messages.length === 0 && (
          <div className="mx-auto max-w-md py-6 text-center">
            <h3 className="font-heading text-lg font-semibold tracking-tight">
              {hasSources ? 'Ask anything about your sources' : lookup ? 'Ask anything' : sourceCount ? 'Reading your sources…' : 'Add a source to start'}
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              {hasSources
                ? 'Answers come only from what you added, and every claim is marked with where it came from. You can also ask for flashcards or a practice test.'
                : lookup
                  ? 'Web lookup is on, so answers come from pages on the web, each linked. Add your own material to get answers from it.'
                : sourceCount
                  ? 'Chat opens as soon as the first source is read.'
                  : 'Add a lecture, a reading or your notes, then ask questions across all of them.'}
            </p>
            {hasSources && (
              <div className="mt-4 grid gap-2">
                {(prep ? PREP_STARTERS : STARTERS).map((s) => (
                  <Button key={s} variant="outline" className="h-auto justify-start py-2 text-left whitespace-normal" onClick={() => void ask(s)}>
                    {s}
                  </Button>
                ))}
              </div>
            )}
          </div>
        )}
        {messages.map((m, i) =>
          m.role === 'user' ? (
            <div key={i} className="ml-auto w-fit max-w-[85%] rounded-xl rounded-br-sm bg-muted px-3.5 py-2 text-sm whitespace-pre-wrap">
              {m.content}
            </div>
          ) : (
            <div key={i} className="max-w-[68ch] text-[0.95rem] leading-relaxed">
              {m.content ? (
                <Answer text={m.content} sources={state?.sources ?? {}} sets={state?.sets ?? {}} />
              ) : (
                <span className="inline-flex items-center gap-2 text-sm text-muted-foreground">
                  <span className="size-2 animate-pulse rounded-full bg-foreground/60" /> Reading your sources…
                </span>
              )}
            </div>
          ),
        )}
        {error && <p className="text-sm text-bad">{error}</p>}
      </div>

      <form
        className="flex items-end gap-2 border-t p-3"
        onSubmit={(e) => {
          e.preventDefault()
          void ask(draft)
        }}
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant={lookup ? 'default' : 'outline'}
              size="icon"
              aria-pressed={lookup}
              aria-label="Look things up on the web"
              onClick={() => setLookup((v) => !v)}
            >
              <Globe />
            </Button>
          </TooltipTrigger>
          <TooltipContent className="max-w-56 text-pretty">
            {lookup
              ? 'Web lookup is on: the chat can search the web for what your sources don’t cover. Click to turn off.'
              : 'Look things up: let the chat search the web for what your sources don’t cover.'}
          </TooltipContent>
        </Tooltip>
        <Textarea
          value={draft}
          rows={1}
          disabled={!ready}
          placeholder={lookup ? 'Ask anything, or look something up' : ready ? 'Ask about your sources' : 'Add a source first'}
          aria-label="Your question"
          className="max-h-40 min-h-9 resize-none"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void ask(draft)
            }
          }}
        />
        <Button type="submit" size="icon" disabled={!ready || !!pending || !draft.trim()} aria-label="Send">
          <ArrowUp />
        </Button>
      </form>
    </section>
  )
}

// ---- answer rendering: paragraphs, lists, bold, and [A:S12] citations ---------

const INLINE = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`|\[[A-Z]{1,2}:S\d+\]|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g

function Answer({
  text,
  sources,
  sets,
}: {
  text: string
  sources: Record<string, ChatSourceRef>
  sets: Record<string, StudySetSummary>
}) {
  const lines = text.split('\n')
  const out: ReactNode[] = []
  let list: { ordered: boolean; items: string[] } | null = null

  const flush = () => {
    if (!list) return
    const Tag = list.ordered ? 'ol' : 'ul'
    out.push(
      <Tag key={out.length} className={cn('my-2 space-y-1 pl-5', list.ordered ? 'list-decimal' : 'list-disc')}>
        {list.items.map((item, i) => (
          <li key={i}>{inline(item, sources)}</li>
        ))}
      </Tag>,
    )
    list = null
  }

  for (const raw of lines) {
    const line = raw.trimEnd()
    const bullet = line.match(/^\s*[-*•]\s+(.*)/)
    const numbered = line.match(/^\s*\d+[.)]\s+(.*)/)
    if (bullet || numbered) {
      const ordered = !!numbered
      if (!list || list.ordered !== ordered) {
        flush()
        list = { ordered, items: [] }
      }
      list.items.push((bullet ?? numbered)![1])
      continue
    }
    flush()
    if (!line.trim()) continue
    const made = line.trim().match(/^\[\[set:([0-9a-f]+)\]\]$/)
    if (made) {
      out.push(<SetCard key={out.length} set={sets[made[1]]} />)
      continue
    }
    const making = line.trim().match(/^\[\[making:(\w+)\]\]$/)
    if (making && making[1] === 'search') {
      // Shown only while searching: once the answer text arrives after it, it disappears.
      const after = lines.slice(lines.indexOf(raw) + 1).some((l) => l.trim() && !/^\[\[making:/.test(l.trim()))
      const alreadyShown = out.some((node) => (node as { key?: string } | null)?.key === 'searching')
      if (!after && !alreadyShown)
        out.push(
          <p key="searching" className="my-2 inline-flex items-center gap-2 text-sm text-muted-foreground">
            <span className="size-2 animate-pulse rounded-full bg-foreground/60" />
            Searching the web…
          </p>,
        )
      continue
    }
    if (making) {
      // Shown only while the set is being written; replaced by the card once it's saved.
      // Only the latest step shows, so "Writing…" gives way to "Checking…".
      const laterStep = lines.slice(lines.lastIndexOf(raw) + 1).some((l) => /^\[\[making:/.test(l.trim()))
      if (!text.includes('[[set:') && !laterStep)
        out.push(
          <p key={out.length} className="my-2 inline-flex items-center gap-2 text-sm text-muted-foreground">
            <span className="size-2 animate-pulse rounded-full bg-foreground/60" />
            {making[1] === 'check'
              ? 'Checking each one against your sources…'
              : making[1] === 'test'
                ? 'Writing your practice test…'
                : 'Writing your flashcards…'}
          </p>,
        )
      continue
    }
    const heading = line.match(/^#{1,4}\s+(.*)/)
    out.push(
      heading ? (
        <p key={out.length} className="mt-3 font-semibold">
          {inline(heading[1], sources)}
        </p>
      ) : (
        <p key={out.length} className="my-2 first:mt-0">
          {inline(line, sources)}
        </p>
      ),
    )
  }
  flush()
  return <>{out}</>
}

function inline(text: string, sources: Record<string, ChatSourceRef>): ReactNode[] {
  return text.split(INLINE).map((part, i) => {
    if (part.startsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>
    if (part.length > 2 && part.startsWith('*') && part.endsWith('*')) return <em key={i}>{part.slice(1, -1)}</em>
    if (part.startsWith('`')) return <code key={i} className="rounded bg-muted px-1 font-mono text-[0.85em]">{part.slice(1, -1)}</code>
    const link = part.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/)
    if (link)
      return (
        <a key={i} href={link[2]} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">
          {link[1]}
          <ExternalLink className="ml-0.5 inline size-3 align-[-0.05em]" aria-label="(opens the web page)" />
        </a>
      )
    const cite = part.match(/^\[([A-Z]{1,2}):(S\d+)\]$/)
    if (cite) return <ChatCite key={i} letter={cite[1]} blockId={cite[2]} sources={sources} />
    return <Fragment key={i}>{part}</Fragment>
  })
}

function SetCard({ set }: { set: StudySetSummary | undefined }) {
  if (!set)
    return <p className="my-2 rounded-lg border border-dashed px-3 py-2 text-sm text-muted-foreground">A study set was made here and later deleted.</p>
  const Icon = set.kind === 'test' ? ClipboardCheck : Layers
  return (
    <a
      href={`#/set/${set.id}`}
      className="my-3 flex items-center gap-3 rounded-xl border bg-background p-3 text-foreground no-underline transition-colors hover:border-foreground/40"
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted">
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{set.title}</span>
        <span className="block text-xs text-muted-foreground">
          {set.count} {set.kind === 'test' ? (set.count === 1 ? 'question' : 'questions') : set.count === 1 ? 'card' : 'cards'}
          {set.ok + set.flagged > 0 && (
            <>
              {' · '}
              {set.flagged ? <span className="text-warn">{set.flagged} to double-check</span> : <span className="text-ok">all checked</span>}
            </>
          )}
        </span>
      </span>
      <span className="shrink-0 text-sm font-medium underline underline-offset-4">{set.kind === 'test' ? 'Take test' : 'Study'}</span>
    </a>
  )
}

function ChatCite({ letter, blockId, sources }: { letter: string; blockId: string; sources: Record<string, ChatSourceRef> }) {
  const source = sources[letter]
  const block = source?.blocks[blockId]
  if (!source || !block) return null // a citation to something that doesn't exist is dropped, not shown as real
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <a className="cite-mark mx-0.5 align-[0.08em]" href={`#/s/${source.id}?b=${blockId}`}>
          {letter} {locator({ id: blockId, ...block })}
        </a>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs text-pretty">
        <strong>{source.title}</strong>
        <br />“{block.text}
        {block.text.length >= 280 ? '…' : ''}”
      </TooltipContent>
    </Tooltip>
  )
}
