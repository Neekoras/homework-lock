import { useEffect, useState } from 'react'
import type { ReviewKind, UserSettings } from '../api'
import { api } from '../api'
import { Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useShell } from '../shell/AppShell'
import { ConnectCanvasDialog } from './ConnectCanvasDialog'
import { GenerationForm } from './GenerationForm'

const PAGE = 'mx-auto w-full max-w-3xl space-y-6'
const CARD = 'space-y-4 rounded-xl border bg-background p-4'
const CARD_TITLE = 'font-heading text-base font-semibold tracking-tight'
const CARD_NOTE = 'text-sm text-muted-foreground'
const FIELD = 'grid min-w-0 content-start gap-1.5 text-sm font-medium'
const FIELDS = 'grid grid-cols-1 gap-4 sm:grid-cols-2'

const REVIEW_KINDS: { id: ReviewKind; label: string }[] = [
  { id: 'card', label: 'Flashcards' },
  { id: 'cloze', label: 'Fill-in-the-blank' },
  { id: 'term', label: 'Key terms' },
]

export function SettingsPage() {
  const [settings, setSettings] = useState<UserSettings | null>(null)
  const [status, setStatus] = useState<string | null>(null)

  useEffect(() => {
    api.settings().then(setSettings, (e: Error) => setStatus(e.message))
  }, [])

  if (!settings)
    return (
      <div className={PAGE}>
        <p className="py-8 text-center text-sm text-muted-foreground">{status ?? 'Loading…'}</p>
      </div>
    )

  const study = settings.study
  const setStudy = (patch: Partial<UserSettings['study']>) => setSettings({ ...settings, study: { ...study, ...patch } })

  const save = async () => {
    try {
      setSettings(await api.saveSettings(settings))
      setStatus('Saved.')
    } catch (e) {
      setStatus((e as Error).message)
    }
  }

  return (
    <div className={PAGE}>
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Settings</h1>

      <section className={CARD}>
        <div className="space-y-1">
          <h2 className={CARD_TITLE}>New study kits</h2>
          <p className={CARD_NOTE}>Defaults for every new recording. You can change them per recording with Customize.</p>
        </div>
        <GenerationForm value={settings.generation} onChange={(generation) => setSettings({ ...settings, generation })} />
      </section>

      <section className={CARD}>
        <h2 className={CARD_TITLE}>Spaced repetition</h2>
        <div className={FIELDS}>
          <label className={FIELD}>
            New cards per day
            <Input type="number" min={0} max={500} value={study.new_cards_per_day} onChange={(e) => setStudy({ new_cards_per_day: Number(e.target.value) })} />
          </label>
          <label className={FIELD}>
            <span>
              Target recall (<span className="font-mono">{Math.round(study.desired_retention * 100)}%</span>)
            </span>
            <input
              type="range"
              className="h-8 w-full accent-foreground"
              min={0.7}
              max={0.97}
              step={0.01}
              value={study.desired_retention}
              onChange={(e) => setStudy({ desired_retention: Number(e.target.value) })}
            />
          </label>
        </div>
        <p className="text-xs text-muted-foreground">Higher target recall means more frequent reviews. 90% is Anki’s default.</p>
        <fieldset className="min-w-0">
          <legend className="mb-2.5 text-sm font-medium">Review these</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-2.5">
            {REVIEW_KINDS.map((k) => (
              <div key={k.id} className="flex items-center gap-2">
                <Checkbox
                  id={`review-kind-${k.id}`}
                  checked={study.review_kinds.includes(k.id)}
                  onCheckedChange={(checked) =>
                    setStudy({ review_kinds: checked === true ? [...study.review_kinds, k.id] : study.review_kinds.filter((x) => x !== k.id) })
                  }
                />
                <Label htmlFor={`review-kind-${k.id}`} className="font-normal">
                  {k.label}
                </Label>
              </div>
            ))}
          </div>
        </fieldset>
      </section>

      <section className={CARD}>
        <h2 className={CARD_TITLE}>Study modes</h2>
        <div className={FIELDS}>
          <label className={FIELD}>
            Learn: items per round
            <Input type="number" min={3} max={30} value={study.learn_round_size} onChange={(e) => setStudy({ learn_round_size: Number(e.target.value) })} />
          </label>
          <label className={FIELD}>
            Test: default questions
            <Input type="number" min={3} max={100} value={study.test_questions} onChange={(e) => setStudy({ test_questions: Number(e.target.value) })} />
          </label>
          <label className={FIELD}>
            Blitz: seconds per question
            <Input type="number" min={5} max={120} value={study.blitz_seconds} onChange={(e) => setStudy({ blitz_seconds: Number(e.target.value) })} />
          </label>
          <label className={FIELD}>
            Match: pairs per game
            <Input type="number" min={3} max={12} value={study.match_pairs} onChange={(e) => setStudy({ match_pairs: Number(e.target.value) })} />
          </label>
        </div>
      </section>

      <CanvasSection />

      <section className={CARD}>
        <div className="space-y-1">
          <h2 className={CARD_TITLE}>Export everything</h2>
          <p className={CARD_NOTE}>One Anki package with a deck for every study kit. Re-importing updates cards instead of duplicating them.</p>
        </div>
        <Button variant="outline" asChild>
          <a href={api.exportAllUrl(['cards', 'cloze', 'terms'])} download>
            <Download className="size-4" />
            Download Anki package
          </a>
        </Button>
      </section>

      <div className="sticky bottom-0 flex flex-wrap items-center gap-3 border-t bg-panel py-3">
        <Button type="button" onClick={() => void save()}>
          Save settings
        </Button>
        {status && (
          <span className="text-sm text-muted-foreground" role="status">
            {status}
          </span>
        )}
      </div>
    </div>
  )
}


function CanvasSection() {
  const { canvas, refresh } = useShell()
  const [connecting, setConnecting] = useState(false)
  return (
    <section className={CARD}>
      <div className="space-y-1">
        <h2 className={CARD_TITLE}>Canvas</h2>
        <p className="text-sm text-muted-foreground">
          {canvas?.connected
            ? `Connected as ${canvas.name} at ${canvas.school}. Rewind only reads your classes and due dates.`
            : 'Connect your school’s Canvas to see homework and due dates on the home page.'}
        </p>
      </div>
      {canvas?.connected ? (
        <Button
          variant="outline"
          onClick={async () => {
            await api.disconnectCanvas()
            refresh()
          }}
        >
          Disconnect Canvas
        </Button>
      ) : (
        <Button onClick={() => setConnecting(true)}>Connect Canvas</Button>
      )}
      <ConnectCanvasDialog open={connecting} onOpenChange={setConnecting} onConnected={refresh} />
    </section>
  )
}
