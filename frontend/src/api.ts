export type Stage = 'queued' | 'fetching' | 'transcribing' | 'writing' | 'checking' | 'done'
export type Status = 'queued' | 'running' | 'done' | 'error'
export type Verdict = 'supported' | 'partial' | 'unsupported' | 'unchecked'

export interface Block {
  id: string
  start: number
  end: number
  text: string
}

export interface Cited {
  cites: string[]
}
export interface NotePoint extends Cited {
  text: string
}
export interface NoteSection {
  heading: string
  points: NotePoint[]
}
export interface KeyTerm extends Cited {
  term: string
  definition: string
}
export interface Flashcard extends Cited {
  front: string
  back: string
}
export interface QuizQuestion extends Cited {
  question: string
  choices: string[]
  answer_index: number
  explanation: string
}
export interface Highlight extends Cited {
  point: string
  signal: string
}
export interface ClozeCard extends Cited {
  text: string
}
export interface TrueFalse extends Cited {
  statement: string
  is_true: boolean
  explanation: string
}
export interface ShortAnswer extends Cited {
  question: string
  model_answer: string
  key_points: string[]
}
export interface StudyKit {
  title: string
  summary: string
  sections: NoteSection[]
  key_terms: KeyTerm[]
  flashcards: Flashcard[]
  quiz: QuizQuestion[]
  highlights: Highlight[]
  // Added in v0.2; kits made earlier don't have them.
  cloze?: ClozeCard[]
  true_false?: TrueFalse[]
  short_answer?: ShortAnswer[]
}

export interface GenerationOptions {
  flashcards: number | null
  quiz: number | null
  cloze: number | null
  true_false: number | null
  short_answer: number | null
  key_terms: number | null
  difficulty: 'intro' | 'standard' | 'challenging'
  detail: 'brief' | 'standard' | 'detailed'
  focus: string
  language: string
}

export type ReviewKind = 'card' | 'cloze' | 'term'

export interface StudyOptions {
  desired_retention: number
  new_cards_per_day: number
  blitz_seconds: number
  match_pairs: number
  test_questions: number
  learn_round_size: number
  review_kinds: ReviewKind[]
}

export interface UserSettings {
  generation: GenerationOptions
  study: StudyOptions
}

export interface ReviewCard {
  key: string
  source_id: string
  source_title: string
  youtube_id: string | null
  kind: ReviewKind
  index: number
  front: string
  back: string
  cites: string[]
  cite_start: number | null
  is_new: boolean
  intervals: Record<string, number>
}

export interface ReviewQueue {
  queue: ReviewCard[]
  counts: { due: number; new: number; unseen: number; learned: number; total: number; next_due: number | null }
}

export interface SrsProgress {
  total: number
  learned: number
  due: number
  new: number
}

export interface ExplainFeedback {
  verdict: 'solid' | 'partial' | 'off_track'
  summary: string
  got_right: string[]
  missing: { point: string; cites: string[] }[]
  misconceptions: { said: string; correction: string; cites: string[] }[]
  follow_up: string
}

export type ExportFormat = 'anki' | 'tsv' | 'csv' | 'md'

export interface ReceiptSummary {
  total: number
  supported: number
  partial: number
  unsupported: number
  unchecked: number
  score: number | null
}

export interface Receipt {
  verdict: Verdict
  reason: string
}

export interface SourceSummary {
  id: string
  kind: 'youtube' | 'file'
  title: string
  url: string | null
  youtube_id: string | null
  media_type: 'audio' | 'video' | null
  status: Status
  stage: Stage
  progress: number
  error: string | null
  transcript_source: 'captions' | 'whisper' | null
  duration: number | null
  has_media: boolean
  created_at: number
  receipt_summary?: ReceiptSummary
}

export interface Source extends SourceSummary {
  blocks: Block[]
  kit: StudyKit | null
  receipts: Record<string, Receipt> | null
  options: GenerationOptions | null
  progress_srs?: SrsProgress
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init)
  if (!res.ok) {
    let message = `Request failed (${res.status})`
    try {
      const body = await res.json()
      if (typeof body.detail === 'string') message = body.detail
    } catch {
      /* not JSON */
    }
    throw new Error(message)
  }
  return res.status === 204 ? (undefined as T) : res.json()
}

export const api = {
  list: () => request<SourceSummary[]>('/api/sources'),
  get: (id: string) => request<Source>(`/api/sources/${id}`),
  addYouTube: (url: string, options?: GenerationOptions) =>
    request<SourceSummary>('/api/sources/youtube', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, options }),
    }),
  addFile: (file: File, options?: GenerationOptions) => {
    const form = new FormData()
    form.append('file', file)
    if (options) form.append('options', JSON.stringify(options))
    return request<SourceSummary>('/api/sources/file', { method: 'POST', body: form })
  },
  retry: (id: string, options?: GenerationOptions) =>
    request<SourceSummary>(`/api/sources/${id}/retry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options ? { options } : {}),
    }),
  settings: () => request<UserSettings>('/api/settings'),
  saveSettings: (s: UserSettings) =>
    request<UserSettings>('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(s),
    }),
  reviewQueue: (sourceIds?: string[]) => {
    const q = new URLSearchParams()
    sourceIds?.forEach((id) => q.append('source', id))
    const qs = q.toString()
    return request<ReviewQueue>(`/api/review${qs ? `?${qs}` : ''}`)
  },
  review: (card: ReviewCard, rating: 1 | 2 | 3 | 4) =>
    request<{ due: number; interval: number }>('/api/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source_id: card.source_id, kind: card.kind, index: card.index, rating }),
    }),
  explain: (id: string, topic: string, explanation: string) =>
    request<ExplainFeedback>(`/api/sources/${id}/explain`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic, explanation }),
    }),
  exportUrl: (id: string, format: ExportFormat, include: string[]) =>
    `/api/sources/${id}/export?format=${format}&include=${include.join(',')}`,
  exportAllUrl: (include: string[]) => `/api/export/anki?include=${include.join(',')}`,
  remove: (id: string) => request<void>(`/api/sources/${id}`, { method: 'DELETE' }),
  mediaUrl: (id: string) => `/api/sources/${id}/media`,
}

export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

export const STAGE_LABELS: Record<Stage, string> = {
  queued: 'Waiting in line',
  fetching: 'Fetching from YouTube',
  transcribing: 'Transcribing on your computer',
  writing: 'Writing notes, flashcards and quiz',
  checking: 'Checking every receipt',
  done: 'Done',
}

/** "10m", "3d" style labels for review buttons. */
export function formatInterval(seconds: number): string {
  if (seconds < 60) return '<1m'
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h`
  if (seconds < 86400 * 30) return `${Math.round(seconds / 86400)}d`
  if (seconds < 86400 * 365) return `${Math.round(seconds / (86400 * 30))}mo`
  return `${(seconds / (86400 * 365)).toFixed(1)}y`
}
