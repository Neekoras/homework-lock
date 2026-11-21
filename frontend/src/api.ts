export type Stage = 'queued' | 'fetching' | 'transcribing' | 'reading' | 'writing' | 'checking' | 'done'
export type Status = 'queued' | 'running' | 'done' | 'error'
export type Verdict = 'supported' | 'partial' | 'unsupported' | 'unchecked'

export interface Block {
  id: string
  start: number
  end: number
  text: string
  page?: number | null
  is_document?: boolean
}

export type SourceKind = 'youtube' | 'file' | 'pdf' | 'text' | 'web'

/** Where a block is: a timestamp for recordings, a page or paragraph for documents. */
export function locator(b: Pick<Block, 'id' | 'start' | 'page' | 'is_document'>): string {
  if (!b.is_document) return formatTime(b.start)
  return b.page ? `p.${b.page}` : `¶${b.id.replace(/^S/, '')}`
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
  kind: SourceKind
  notebook_id: string | null
  letter?: string | null
  title: string
  kit_title?: string | null
  url: string | null
  youtube_id: string | null
  media_type: 'audio' | 'video' | 'document' | null
  status: Status
  stage: Stage
  progress: number
  error: string | null
  transcript_source: 'captions' | 'whisper' | 'document' | null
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

export interface CanvasStatus {
  connected: boolean
  school?: string
  name?: string
  short_name?: string
  avatar_url?: string | null
}

export interface CanvasItem {
  id: string
  title: string
  type: string
  type_label: string
  course_id: string | null
  course: string | null
  due_at: string | null
  points: number | null
  url: string | null
  status: 'todo' | 'missing' | 'done'
  late: boolean
  /** A test, quiz or exam: something to prepare for rather than hand in. */
  is_test: boolean
  notebook_id: string | null
  /** The notebook made to prepare for this test, if there is one. */
  prep_notebook_id: string | null
}

export interface StudySetSummary {
  id: string
  notebook_id: string
  kind: 'flashcards' | 'test'
  title: string
  count: number
  /** How many items passed the check against the sources, and how many were kept but flagged. */
  ok: number
  flagged: number
  created_at: number
}

/** The result of checking one item against the passages it cites. */
export interface ItemCheck {
  status: 'ok' | 'flagged' | 'unchecked'
  note: string
}

export interface SetCite {
  source_id: string
  block_id: string
}

export interface SetCard {
  front: string
  back: string
  cites: SetCite[]
  check?: ItemCheck
}

export interface SetQuestion {
  type: 'multiple_choice' | 'true_false' | 'short_answer'
  question: string
  choices?: string[]
  answer_index?: number
  is_true?: boolean
  model_answer?: string
  key_points?: string[]
  explanation: string
  cites: SetCite[]
  check?: ItemCheck
}

export interface SetRef extends Block {
  source_id: string
  source_title: string
  youtube_id: string | null
}

export interface StudySet extends Omit<StudySetSummary, 'count' | 'ok' | 'flagged'> {
  items: (SetCard | SetQuestion)[]
  refs: Record<string, SetRef>
  notebook_title: string | null
}

export interface CanvasCourse {
  id: string
  name: string
  code: string | null
  notebook_id: string | null
}

export interface CanvasDashboard {
  courses: CanvasCourse[]
  items: CanvasItem[]
  fetched_at: number
}

export interface Notebook {
  id: string
  title: string
  canvas_course_id?: string | null
  /** Set when this notebook is for preparing for one Canvas test. */
  canvas_item_id?: string | null
  due_at?: string | null
  course_name?: string | null
  created_at: number
  updated_at: number
  source_count: number
  kinds: SourceKind[]
  busy: boolean
  review_today: number
}

export type PlanAction =
  | { type: 'ask'; prompt: string }
  | { type: 'source'; source_id: string }
  | { type: 'review' }
  | { type: 'add' }

export interface PlanTask {
  id: string
  day: string // YYYY-MM-DD
  kind: string
  title: string
  detail: string
  minutes: number
  action: PlanAction
  done: boolean
  overdue: boolean
}

export interface StudyPlan {
  tasks: PlanTask[]
  today: string
  done_count: number
  total: number
  /** The few open tasks to do today (older missed ones first), so a missed day doesn't become a wall. */
  today_ids: string[]
}

export interface TodayTask extends PlanTask {
  notebook_id: string
  notebook_title: string
  due_at: string
}

export interface NotebookDetail extends Notebook {
  sources: SourceSummary[]
  sets: StudySetSummary[]
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface ChatSourceRef {
  id: string
  title: string
  kind: SourceKind
  youtube_id: string | null
  blocks: Record<string, { start: number; page: number | null; is_document: boolean; text: string }>
}

export interface ChatState {
  messages: ChatMessage[]
  sets: Record<string, StudySetSummary>
  sources: Record<string, ChatSourceRef>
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

function json(method: string, body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
}

export const api = {
  list: () => request<SourceSummary[]>('/api/sources'),
  get: (id: string) => request<Source>(`/api/sources/${id}`),
  notebooks: () => request<Notebook[]>('/api/notebooks'),
  notebook: (id: string) => request<NotebookDetail>(`/api/notebooks/${id}`),
  createNotebook: (title: string, canvasCourseId?: string) =>
    request<Notebook>('/api/notebooks', json('POST', { title, canvas_course_id: canvasCourseId })),
  /** The notebook for preparing for one Canvas test; made the first time, reused after. */
  prepNotebook: (item: CanvasItem) =>
    request<Notebook>(
      '/api/notebooks',
      json('POST', { title: item.title, canvas_item: { id: item.id, due_at: item.due_at, course: item.course, course_id: item.course_id } }),
    ),
  studySet: (id: string) => request<StudySet>(`/api/sets/${id}`),
  removeSetItem: (id: string, index: number) => request<StudySet>(`/api/sets/${id}/items/${index}`, { method: 'DELETE' }),
  deleteStudySet: (id: string) => request<void>(`/api/sets/${id}`, { method: 'DELETE' }),
  setExportUrl: (id: string, format: 'anki' | 'tsv' | 'csv') => `/api/sets/${id}/export?format=${format}`,
  canvas: () => request<CanvasStatus>('/api/canvas'),
  connectCanvas: (url: string, token: string) => request<CanvasStatus>('/api/canvas/connect', json('POST', { url, token })),
  disconnectCanvas: () => request<void>('/api/canvas', { method: 'DELETE' }),
  canvasDashboard: (refresh = false) => request<CanvasDashboard>(`/api/canvas/dashboard${refresh ? '?refresh=true' : ''}`),
  renameNotebook: (id: string, title: string) => request<Notebook>(`/api/notebooks/${id}`, json('PATCH', { title })),
  /** Set or clear ('') the date of the test this notebook is for. */
  setNotebookDue: (id: string, dueAt: string) => request<Notebook>(`/api/notebooks/${id}`, json('PATCH', { due_at: dueAt })),
  plan: (id: string) => request<StudyPlan>(`/api/notebooks/${id}/plan`),
  rebuildPlan: (id: string) => request<StudyPlan>(`/api/notebooks/${id}/plan/rebuild`, { method: 'POST' }),
  setTaskDone: (id: string, taskId: string, done: boolean) =>
    request<StudyPlan>(`/api/notebooks/${id}/plan/tasks/${encodeURIComponent(taskId)}`, json('POST', { done })),
  planToday: () => request<TodayTask[]>('/api/plan/today'),
  deleteNotebook: (id: string) => request<void>(`/api/notebooks/${id}`, { method: 'DELETE' }),
  chat: (notebookId: string) => request<ChatState>(`/api/notebooks/${notebookId}/chat`),
  clearChat: (notebookId: string) => request<void>(`/api/notebooks/${notebookId}/chat`, { method: 'DELETE' }),
  /** Ask a question; `onText` receives the answer so far each time more arrives. */
  ask: async (notebookId: string, message: string, onText: (soFar: string) => void, lookup = false): Promise<string> => {
    const res = await fetch(`/api/notebooks/${notebookId}/chat`, json('POST', { message, lookup }))
    if (!res.ok || !res.body) {
      const body = await res.json().catch(() => null)
      throw new Error(typeof body?.detail === 'string' ? body.detail : `Request failed (${res.status})`)
    }
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let text = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      text += decoder.decode(value, { stream: true })
      onText(text)
    }
    return text
  },
  notebookAnkiUrl: (id: string) => `/api/notebooks/${id}/export/anki?include=cards,cloze,terms`,
  /** Add a link: YouTube videos and ordinary web pages both go here. */
  addLink: (url: string, notebookId: string, options?: GenerationOptions) =>
    request<SourceSummary>('/api/sources/web', json('POST', { url, notebook_id: notebookId, options })),
  addText: (title: string, text: string, notebookId: string, options?: GenerationOptions) =>
    request<SourceSummary>('/api/sources/text', json('POST', { title, text, notebook_id: notebookId, options })),
  addFile: (file: File, notebookId: string, options?: GenerationOptions) => {
    const form = new FormData()
    form.append('file', file)
    form.append('notebook_id', notebookId)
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
  reviewQueue: (sourceIds?: string[], notebookId?: string) => {
    const q = new URLSearchParams()
    sourceIds?.forEach((id) => q.append('source', id))
    if (notebookId) q.set('notebook', notebookId)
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
  reading: 'Reading the document',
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
