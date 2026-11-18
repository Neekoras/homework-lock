import { useEffect, useState } from 'react'
import type { ReviewKind, UserSettings } from '../api'
import { api } from '../api'
import { GenerationForm } from './GenerationForm'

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

  if (!settings) return <main className="settings"><p className="empty">{status ?? 'Loading…'}</p></main>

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
    <main className="settings">
      <h1>Settings</h1>

      <section className="panel">
        <h2>New study kits</h2>
        <p className="muted">Defaults for every new recording. You can change them per recording with Customize.</p>
        <GenerationForm value={settings.generation} onChange={(generation) => setSettings({ ...settings, generation })} />
      </section>

      <section className="panel">
        <h2>Spaced repetition</h2>
        <div className="row-fields">
          <label>
            New cards per day
            <input type="number" min={0} max={500} value={study.new_cards_per_day} onChange={(e) => setStudy({ new_cards_per_day: Number(e.target.value) })} />
          </label>
          <label>
            Target recall ({Math.round(study.desired_retention * 100)}%)
            <input
              type="range"
              min={0.7}
              max={0.97}
              step={0.01}
              value={study.desired_retention}
              onChange={(e) => setStudy({ desired_retention: Number(e.target.value) })}
            />
          </label>
        </div>
        <p className="hint">Higher target recall means more frequent reviews. 90% is Anki’s default.</p>
        <fieldset className="checks">
          <legend>Review these</legend>
          {REVIEW_KINDS.map((k) => (
            <label key={k.id}>
              <input
                type="checkbox"
                checked={study.review_kinds.includes(k.id)}
                onChange={(e) =>
                  setStudy({ review_kinds: e.target.checked ? [...study.review_kinds, k.id] : study.review_kinds.filter((x) => x !== k.id) })
                }
              />
              {k.label}
            </label>
          ))}
        </fieldset>
      </section>

      <section className="panel">
        <h2>Study modes</h2>
        <div className="row-fields">
          <label>
            Learn: items per round
            <input type="number" min={3} max={30} value={study.learn_round_size} onChange={(e) => setStudy({ learn_round_size: Number(e.target.value) })} />
          </label>
          <label>
            Test: default questions
            <input type="number" min={3} max={100} value={study.test_questions} onChange={(e) => setStudy({ test_questions: Number(e.target.value) })} />
          </label>
          <label>
            Blitz: seconds per question
            <input type="number" min={5} max={120} value={study.blitz_seconds} onChange={(e) => setStudy({ blitz_seconds: Number(e.target.value) })} />
          </label>
          <label>
            Match: pairs per game
            <input type="number" min={3} max={12} value={study.match_pairs} onChange={(e) => setStudy({ match_pairs: Number(e.target.value) })} />
          </label>
        </div>
      </section>

      <section className="panel">
        <h2>Export everything</h2>
        <p className="muted">One Anki package with a deck for every study kit. Re-importing updates cards instead of duplicating them.</p>
        <a className="ghost" href={api.exportAllUrl(['cards', 'cloze', 'terms'])} download>
          Download Anki package
        </a>
      </section>

      <div className="save-bar">
        <button type="button" className="primary" onClick={() => void save()}>
          Save settings
        </button>
        {status && <span className="muted">{status}</span>}
      </div>
    </main>
  )
}
