import type { StudyKit } from '../api'

/** A prompt with one expected answer: flashcards, key terms, cloze sentences. */
export interface QAItem {
  id: string
  kind: 'card' | 'term' | 'cloze'
  prompt: string
  answer: string
  cites: string[]
  claimId: string
}

export interface MCQuestion {
  id: string
  prompt: string
  choices: string[]
  answer: number
  explanation?: string
  cites: string[]
  claimId: string
}

const CLOZE = /\{\{c\d+::(.*?)(?:::(.*?))?\}\}/g

export function clozeAnswers(text: string): string[] {
  return [...text.matchAll(CLOZE)].map((m) => m[1])
}

export function clozeBlanked(text: string, blank = '_____'): string {
  return text.replace(CLOZE, (_m, _a, hint) => (hint ? `[${hint}]` : blank))
}

export function clozeFilled(text: string): string {
  return text.replace(CLOZE, (_m, a) => a)
}

export function qaItems(kit: StudyKit, kinds: QAItem['kind'][] = ['card', 'term', 'cloze']): QAItem[] {
  const out: QAItem[] = []
  if (kinds.includes('card'))
    kit.flashcards.forEach((c, i) =>
      out.push({ id: `card.${i}`, kind: 'card', prompt: c.front, answer: c.back, cites: c.cites, claimId: `card.${i}` }),
    )
  if (kinds.includes('term'))
    kit.key_terms.forEach((t, i) =>
      out.push({ id: `term.${i}`, kind: 'term', prompt: t.definition, answer: t.term, cites: t.cites, claimId: `term.${i}` }),
    )
  if (kinds.includes('cloze'))
    (kit.cloze ?? []).forEach((c, i) =>
      out.push({
        id: `cloze.${i}`,
        kind: 'cloze',
        prompt: clozeBlanked(c.text),
        answer: clozeAnswers(c.text).join(', '),
        cites: c.cites,
        claimId: `cloze.${i}`,
      }),
    )
  return out
}

export function shuffle<T>(items: T[]): T[] {
  const a = [...items]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/** Multiple choice from a Q&A item, with wrong answers drawn from other items of the same kind. */
export function mcFromQA(item: QAItem, pool: QAItem[]): MCQuestion | null {
  const sameKind = pool.filter((p) => p.kind === item.kind && p.id !== item.id)
  const others = sameKind.length >= 3 ? sameKind : pool.filter((p) => p.id !== item.id)
  const distractors = shuffle([...new Set(others.map((o) => o.answer))].filter((a) => norm(a) !== norm(item.answer))).slice(0, 3)
  if (distractors.length < 2) return null
  const choices = shuffle([item.answer, ...distractors])
  return { id: `mc-${item.id}`, prompt: item.prompt, choices, answer: choices.indexOf(item.answer), cites: item.cites, claimId: item.claimId }
}

export function quizQuestions(kit: StudyKit): MCQuestion[] {
  return kit.quiz.map((q, i) => ({
    id: `quiz.${i}`,
    prompt: q.question,
    choices: q.choices,
    answer: q.answer_index,
    explanation: q.explanation,
    cites: q.cites,
    claimId: `quiz.${i}`,
  }))
}

export function trueFalseAsMC(kit: StudyKit): MCQuestion[] {
  return (kit.true_false ?? []).map((t, i) => ({
    id: `tf.${i}`,
    prompt: t.statement,
    choices: ['True', 'False'],
    answer: t.is_true ? 0 : 1,
    explanation: t.explanation,
    cites: t.cites,
    claimId: `tf.${i}`,
  }))
}

// ---- typed-answer checking ------------------------------------------------

export function norm(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\b(a|an|the)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function levenshtein(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j]
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = tmp
    }
  }
  return row[b.length]
}

export type Grade = 'right' | 'close' | 'wrong'

/** Forgiving check of a typed answer: ignores case, punctuation, articles and small typos. */
export function gradeTyped(typed: string, expected: string): Grade {
  const a = norm(typed)
  const b = norm(expected)
  if (!a) return 'wrong'
  if (a === b) return 'right'
  const sim = 1 - levenshtein(a, b) / Math.max(a.length, b.length)
  if (sim >= 0.85) return 'right'
  const expectedWords = new Set(b.split(' ').filter((w) => w.length > 2))
  const typedWords = new Set(a.split(' '))
  const overlap = expectedWords.size ? [...expectedWords].filter((w) => typedWords.has(w)).length / expectedWords.size : 0
  if (sim >= 0.6 || overlap >= 0.6) return 'close'
  return 'wrong'
}

// ---- small persistence helpers (per-browser conveniences only) ---------------

export function loadLocal<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

export function saveLocal(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* storage unavailable */
  }
}
