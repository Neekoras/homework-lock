import type { GenerationOptions } from '../api'

const COUNTS: { key: keyof GenerationOptions; label: string; max: number }[] = [
  { key: 'flashcards', label: 'Flashcards', max: 100 },
  { key: 'quiz', label: 'Multiple choice', max: 60 },
  { key: 'cloze', label: 'Fill-in-the-blank', max: 100 },
  { key: 'true_false', label: 'True / false', max: 60 },
  { key: 'short_answer', label: 'Written answers', max: 40 },
  { key: 'key_terms', label: 'Key terms', max: 60 },
]

/** Controls for how a study kit is written. Counts: blank = auto (scales with length), 0 = none. */
export function GenerationForm({ value, onChange }: { value: GenerationOptions; onChange: (v: GenerationOptions) => void }) {
  const set = <K extends keyof GenerationOptions>(key: K, v: GenerationOptions[K]) => onChange({ ...value, [key]: v })

  return (
    <div className="gen-form">
      <fieldset>
        <legend>How many of each</legend>
        <p className="hint">Leave blank for auto (scales with the length of the recording). 0 turns a type off.</p>
        <div className="count-grid">
          {COUNTS.map(({ key, label, max }) => (
            <label key={key}>
              {label}
              <input
                type="number"
                min={0}
                max={max}
                placeholder="Auto"
                value={value[key] == null ? '' : String(value[key])}
                onChange={(e) => set(key, (e.target.value === '' ? null : Math.max(0, Math.min(max, Number(e.target.value)))) as never)}
              />
            </label>
          ))}
        </div>
      </fieldset>
      <div className="row-fields">
        <label>
          Difficulty
          <select value={value.difficulty} onChange={(e) => set('difficulty', e.target.value as GenerationOptions['difficulty'])}>
            <option value="intro">Intro: core definitions</option>
            <option value="standard">Standard</option>
            <option value="challenging">Challenging: apply and compare</option>
          </select>
        </label>
        <label>
          Notes detail
          <select value={value.detail} onChange={(e) => set('detail', e.target.value as GenerationOptions['detail'])}>
            <option value="brief">Brief</option>
            <option value="standard">Standard</option>
            <option value="detailed">Detailed</option>
          </select>
        </label>
        <label>
          Language
          <input value={value.language} maxLength={40} placeholder="Same as the recording" onChange={(e) => set('language', e.target.value)} />
        </label>
      </div>
      <label className="field">
        Anything to focus on?
        <textarea
          rows={2}
          maxLength={500}
          value={value.focus}
          placeholder="e.g. Focus on formulas and worked examples. Skip the history."
          onChange={(e) => set('focus', e.target.value)}
        />
      </label>
    </div>
  )
}

export const DEFAULT_OPTIONS: GenerationOptions = {
  flashcards: null,
  quiz: null,
  cloze: null,
  true_false: null,
  short_answer: null,
  key_terms: null,
  difficulty: 'standard',
  detail: 'standard',
  focus: '',
  language: '',
}
