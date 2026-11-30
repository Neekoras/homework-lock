// Talking to Canvas, and turning its planner items into the shape the rest of the extension uses.
//
// The extension uses the Canvas session the student already has in this browser
// (cookies), so there is no token to create or paste. Canvas prefixes JSON with
// "while(1);" on cookie-authenticated requests; that prefix is stripped here.

import { normalizeScheme } from './grades.js'

export class CanvasError extends Error {
  /** @param {string} message @param {'login'|'address'|'network'|'server'} kind */
  constructor(message, kind) {
    super(message)
    this.kind = kind
  }
}

const TEST_WORDS = /\b(test|exam|quiz|midterm|final|assessment|frq)\b/i
const WORK_TYPES = new Set(['assignment', 'quiz', 'discussion_topic', 'planner_note', 'calendar_event'])
const TYPE_LABELS = {
  assignment: 'Assignment',
  quiz: 'Quiz',
  discussion_topic: 'Discussion',
  planner_note: 'To-do',
  calendar_event: 'Event',
}

/** Accept whatever the student pastes (a bare host, a login link, a course page) and keep the site's origin. */
export function normalizeBaseUrl(raw) {
  let value = (raw ?? '').trim()
  if (!value) throw new CanvasError("Enter your school's Canvas address, like school.instructure.com.", 'address')
  // No scheme typed: real schools are https; a local test server is http.
  if (!/^https?:\/\//i.test(value)) value = `${/^(localhost|127\.0\.0\.1)(:|\/|$)/i.test(value) ? 'http' : 'https'}://${value}`
  let url
  try {
    url = new URL(value)
  } catch {
    throw new CanvasError("That doesn't look like a web address. It should look like school.instructure.com.", 'address')
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  if (!local && !url.hostname.includes('.'))
    throw new CanvasError("That doesn't look like a web address. It should look like school.instructure.com.", 'address')
  if (url.protocol !== 'https:' && !local) throw new CanvasError('Canvas addresses must start with https://.', 'address')
  return url.origin
}

/** Canvas puts "while(1);" in front of JSON for logged-in browser sessions. */
export function parseCanvasJson(text) {
  return JSON.parse(text.replace(/^while\(1\);/, ''))
}

/** The URL of the next page from a Link header, if there is one. */
export function nextPage(linkHeader) {
  const match = (linkHeader ?? '').split(',').find((part) => /rel="next"/.test(part))
  return match ? match.match(/<([^>]+)>/)?.[1] ?? null : null
}

export function isTest(type, title) {
  return type === 'quiz' || TEST_WORDS.test(title ?? '')
}

/** One planner item -> one piece of work, or null for things that aren't work (announcements, pages). */
export function normalizeItem(item, baseUrl) {
  const type = item.plannable_type
  if (!WORK_TYPES.has(type)) return null
  const plannable = item.plannable ?? {}
  const submission = item.submissions && typeof item.submissions === 'object' ? item.submissions : {}
  const override = item.planner_override ?? {}
  const title = plannable.title ?? plannable.name ?? 'Untitled'
  const done = Boolean(submission.submitted || submission.graded || submission.excused || override.marked_complete)
  let url = item.html_url ?? ''
  if (url.startsWith('/')) url = baseUrl + url
  return {
    id: `${type}-${item.plannable_id}`,
    title,
    type,
    typeLabel: TYPE_LABELS[type] ?? 'Item',
    isTest: isTest(type, title),
    course: item.context_name ?? null,
    dueAt: plannable.due_at ?? plannable.todo_date ?? item.plannable_date ?? null,
    points: plannable.points_possible ?? null,
    // Only ever link back to the Canvas site itself.
    url: url.startsWith(baseUrl + '/') ? url : null,
    status: done ? 'done' : submission.missing ? 'missing' : 'todo',
  }
}

/** Canvas assignment groups -> the slim categories the grade maths uses (see grades.js). */
export function normalizeGroups(raw) {
  return (Array.isArray(raw) ? raw : []).map((group) => ({
    id: group.id,
    name: group.name ?? 'Assignments',
    weight: Number(group.group_weight) || 0,
    rules: {
      dropLowest: Number(group.rules?.drop_lowest) || 0,
      dropHighest: Number(group.rules?.drop_highest) || 0,
      neverDrop: group.rules?.never_drop ?? [],
    },
    assignments: (group.assignments ?? [])
      // Work that doesn't count toward the grade, or isn't visible yet, is left out.
      .filter((a) => a && a.published !== false && !a.omit_from_final_grade)
      .map((a) => {
        const sub = a.submission ?? {}
        return {
          id: a.id,
          name: a.name ?? 'Untitled',
          points: Number(a.points_possible) || 0,
          dueAt: a.due_at ?? null,
          score: typeof sub.score === 'number' ? sub.score : null,
          graded: sub.workflow_state === 'graded' && typeof sub.score === 'number',
          excused: Boolean(sub.excused),
          missing: Boolean(sub.missing || sub.late_policy_status === 'missing'),
          mean: typeof a.score_statistics?.mean === 'number' ? a.score_statistics.mean : null,
        }
      }),
  }))
}

/**
 * @param {string} baseUrl
 * @param {{ fetch?: typeof fetch, token?: string }} [options] A token is only for schools where the browser session can't be used.
 */
export function canvasClient(baseUrl, { fetch: fetchFn = fetch, token } = {}) {
  async function get(pathOrUrl) {
    const url = pathOrUrl.startsWith('http') ? pathOrUrl : baseUrl + pathOrUrl
    let response
    try {
      response = await fetchFn(url, {
        credentials: token ? 'omit' : 'include',
        redirect: 'manual',
        headers: { Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      })
    } catch {
      throw new CanvasError("Couldn't reach Canvas. Check the address and your connection.", 'network')
    }
    if (response.status === 401 || response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400))
      throw new CanvasError(
        token ? "Canvas didn't accept that access token." : "You're not logged in to Canvas in this browser. Log in, then try again.",
        'login',
      )
    if (response.status === 404) throw new CanvasError("That address doesn't look like a Canvas site.", 'address')
    if (!response.ok) throw new CanvasError(`Canvas returned an error (${response.status}). Try again in a moment.`, 'server')
    let data
    try {
      data = parseCanvasJson(await response.text())
    } catch {
      throw new CanvasError("That address doesn't look like a Canvas site.", 'address')
    }
    return { data, next: nextPage(response.headers.get('Link')) }
  }

  return {
    async profile() {
      const { data } = await get('/api/v1/users/self')
      if (!data || typeof data !== 'object' || !('id' in data))
        throw new CanvasError("That address doesn't look like a Canvas site.", 'address')
      return { name: data.name ?? '', shortName: data.short_name ?? data.name ?? '', avatarUrl: data.avatar_url ?? null }
    },

    /** Active courses with current total scores/grades when available. */
    async courses() {
      try {
        const { data } = await get('/api/v1/courses?enrollment_state=active&include[]=total_scores&per_page=100')
        if (!Array.isArray(data)) return []
        return data
          .filter((c) => c && c.name)
          .map((c) => {
            const student = (c.enrollments ?? []).find((e) => e.type === 'student') ?? c.enrollments?.[0]
            return {
              id: c.id,
              name: c.name,
              courseCode: c.course_code ?? null,
              score: student?.computed_current_score ?? null,
              grade: student?.computed_current_grade ?? null,
            }
          })
      } catch {
        return []
      }
    },

    /** Everything needed to work out one course's grade: its categories, their work and scores, and its letter cutoffs. */
    async grades(courseId) {
      if (!/^\d+$/.test(String(courseId))) throw new CanvasError('That course can’t be read from Canvas.', 'server')
      let page = `/api/v1/courses/${courseId}/assignment_groups?include[]=assignments&include[]=submission&include[]=score_statistics&per_page=100`
      const raw = []
      for (let i = 0; page && i < 5; i++) {
        const { data, next } = await get(page)
        if (Array.isArray(data)) raw.push(...data)
        page = next && next.startsWith(baseUrl + '/') ? next : null
      }
      // The course's settings are a nicety: without them, assume points and the usual letters.
      const course = await get(`/api/v1/courses/${courseId}?include[]=grading_scheme`).then((r) => r.data, () => null)
      return { groups: normalizeGroups(raw), weighted: Boolean(course?.apply_assignment_group_weights), scheme: normalizeScheme(course?.grading_scheme) }
    },

    /** Work due from two weeks ago (to catch missing work) to four weeks ahead. */
    async items(now = new Date()) {
      const start = new Date(now.getTime() - 14 * 86_400_000).toISOString()
      const end = new Date(now.getTime() + 28 * 86_400_000).toISOString()
      let page = `/api/v1/planner/items?start_date=${encodeURIComponent(start)}&end_date=${encodeURIComponent(end)}&per_page=100`
      const raw = []
      for (let i = 0; page && i < 5; i++) {
        const { data, next } = await get(page)
        if (Array.isArray(data)) raw.push(...data)
        // Follow pagination only within the same Canvas site.
        page = next && next.startsWith(baseUrl + '/') ? next : null
      }
      const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString()
      return raw
        .map((item) => normalizeItem(item, baseUrl))
        .filter(Boolean)
        // Old finished work is noise: keep everything open, plus finished work due from today on.
        .filter((item) => item.status !== 'done' || (item.dueAt ?? '') >= startOfToday)
        .sort((a, b) => (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999'))
    },
  }
}
