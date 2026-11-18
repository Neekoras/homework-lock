import { useId } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import type { GenerationOptions } from '../api'

const FIELD = 'grid min-w-0 content-start gap-1.5 text-sm font-medium'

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

  const uid = useId()

  return (
    <div className="space-y-5">
      <fieldset className="min-w-0 space-y-2.5">
        <legend className="text-sm font-medium">How many of each</legend>
        <p className="text-xs text-muted-foreground">Leave blank for auto (scales with the length of the recording). 0 turns a type off.</p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {COUNTS.map(({ key, label, max }) => (
            <label key={key} className="grid min-w-0 content-start gap-1.5 text-xs text-muted-foreground">
              {label}
              <Input
                className="text-foreground"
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
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className={FIELD}>
          <Label htmlFor={`${uid}-difficulty`}>Difficulty</Label>
          <Select value={value.difficulty} onValueChange={(v) => set('difficulty', v as GenerationOptions['difficulty'])}>
            <SelectTrigger id={`${uid}-difficulty`} className="w-full min-w-0 font-normal">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="intro">Intro: core definitions</SelectItem>
              <SelectItem value="standard">Standard</SelectItem>
              <SelectItem value="challenging">Challenging: apply and compare</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className={FIELD}>
          <Label htmlFor={`${uid}-detail`}>Notes detail</Label>
          <Select value={value.detail} onValueChange={(v) => set('detail', v as GenerationOptions['detail'])}>
            <SelectTrigger id={`${uid}-detail`} className="w-full min-w-0 font-normal">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="brief">Brief</SelectItem>
              <SelectItem value="standard">Standard</SelectItem>
              <SelectItem value="detailed">Detailed</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <label className={FIELD}>
          Language
          <Input className="font-normal" value={value.language} maxLength={40} placeholder="Same as the recording" onChange={(e) => set('language', e.target.value)} />
        </label>
      </div>
      <label className={FIELD}>
        Anything to focus on?
        <Textarea
          className="font-normal"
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
