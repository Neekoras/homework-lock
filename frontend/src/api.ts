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
export interface StudyKit {
  title: string
  summary: string
  sections: NoteSection[]
  key_terms: KeyTerm[]
  flashcards: Flashcard[]
  quiz: QuizQuestion[]
  highlights: Highlight[]
}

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
  addYouTube: (url: string) =>
    request<SourceSummary>('/api/sources/youtube', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    }),
  addFile: (file: File) => {
    const form = new FormData()
    form.append('file', file)
    return request<SourceSummary>('/api/sources/file', { method: 'POST', body: form })
  },
  retry: (id: string) => request<SourceSummary>(`/api/sources/${id}/retry`, { method: 'POST' }),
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
