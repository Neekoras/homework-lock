// Talking to Canvas, and turning its planner items into the shape the rest of the extension uses.
//
// The extension uses the Canvas session the student already has in this browser
// (cookies), so there is no token to create or paste. Canvas prefixes JSON with
// "while(1);" on cookie-authenticated requests; that prefix is stripped here.

import { normalizeScheme } from './grades.js'

export class CanvasError extends Error {
  /** @param {string} message @param {'login'|'address'|'network'|'server'|'busy'|'unavailable'} kind */
  constructor(message, kind) {
    super(message)
    this.kind = kind
  }
}

const TEST_WORDS = /\b(test|exam|quiz|midterm|final|assessment|frq)\b/i
// sub_assignment is one step of a discussion with checkpoints (the first post, or the replies), each with its own due date.
const WORK_TYPES = new Set(['assignment', 'quiz', 'discussion_topic', 'sub_assignment', 'planner_note', 'calendar_event'])
const TYPE_LABELS = {
  assignment: 'Assignment',
  quiz: 'Quiz',
  discussion_topic: 'Discussion',
  planner_note: 'To-do',
  calendar_event: 'Event',
  sub_assignment: 'Discussion',
}
// The two steps of a checkpointed discussion share a title, so the label says which one this is.
const CHECKPOINT_LABELS = { reply_to_topic: 'Discussion post', reply_to_entry: 'Discussion replies' }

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
  // A zero that Canvas gave automatically for missing work counts as "graded", but it isn't done.
  const done = Boolean(submission.submitted || (submission.graded && !submission.missing) || submission.excused || override.marked_complete)
  let url = item.html_url ?? ''
  if (url.startsWith('/')) url = baseUrl + url
  return {
    id: `${type}-${item.plannable_id}`,
    title,
    type,
    typeLabel: (type === 'sub_assignment' && CHECKPOINT_LABELS[plannable.sub_assignment_tag]) || TYPE_LABELS[type] || 'Item',
    isTest: isTest(type, title),
    course: item.context_name ?? null,
    // plannable_date is this student's own date (their section or an extension); due_at is the class default.
    dueAt: item.plannable_date ?? plannable.due_at ?? plannable.todo_date ?? null,
    points: plannable.points_possible ?? null,
    // Only ever link back to the Canvas site itself.
    url: url.startsWith(baseUrl + '/') ? url : null,
    status: done ? 'done' : submission.missing ? 'missing' : 'todo',
  }
}

/** Canvas sends a course's letter cutoffs as pairs, [["A", 0.94], ...]; older shapes use { name, value }. */
export function schemeRows(raw) {
  if (!Array.isArray(raw)) return null
  return raw.map((row) => (Array.isArray(row) ? { name: row[0], value: row[1] } : row))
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
 * The enrollment whose grade to show. A student can be enrolled more than once in a class
 * (two sections, or an old enrollment next to the current one), so prefer the active one with a score.
 */
export function pickEnrollment(enrollments) {
  const all = Array.isArray(enrollments) ? enrollments.filter(Boolean) : []
  const students = all.filter((e) => e.type === 'student')
  const active = (e) => e.enrollment_state === 'active'
  const scored = (e) => typeof e.computed_current_score === 'number' || typeof e.current_period_computed_current_score === 'number'
  return (
    students.find((e) => active(e) && scored(e)) ??
    students.find(scored) ??
    students.find(active) ??
    students[0] ??
    all[0] ??
    null
  )
}

/**
 * @param {string} baseUrl
 * @param {{ fetch?: typeof fetch, token?: string }} [options] A token is only for schools where the browser session can't be used.
 */
export function canvasClient(baseUrl, { fetch: fetchFn = fetch, token } = {}) {
  /** @param {string} pathOrUrl @param {{ refused?: string }} [options] What to say when Canvas answers 403 or 404 for this particular thing. */
  async function get(pathOrUrl, { refused } = {}) {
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
        token
          ? "Canvas didn't accept that access token."
          : // A redirect can mean "log in first" or simply "wrong address", so the message covers both.
            `We couldn't read Canvas at ${new URL(baseUrl).host}. Check the address is right, and that you're logged in there in this browser.`,
        'login',
      )
    if (response.status === 403 || response.status === 429) {
      // Canvas throttles with a plain-text "403 Forbidden (Rate Limit Exceeded)"; some sites send 429 instead.
      const body = await response.text().catch(() => '')
      if (response.status === 429 || /rate limit exceeded/i.test(body))
        throw new CanvasError('Canvas is busy right now. Homework Lock will try again in a few minutes.', 'busy')
    }
    if (refused && (response.status === 403 || response.status === 404)) throw new CanvasError(refused, 'unavailable')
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

    /**
     * Active courses with the grade Canvas itself shows: the current grading period's when the
     * school uses grading periods (quarters, semesters), the whole course's otherwise.
     * A logged-out session is thrown so the student is told; any other problem just means no courses.
     */
    async courses() {
      try {
        const { data } = await get(
          '/api/v1/courses?enrollment_state=active&include[]=total_scores&include[]=current_grading_period_scores&per_page=100',
        )
        if (!Array.isArray(data)) return []
        return data
          .filter((c) => c && c.name)
          .map((c) => {
            const student = pickEnrollment(c.enrollments)
            const periodId = student?.current_grading_period_id ?? null
            const inPeriod = periodId != null && student.current_period_computed_current_score != null
            // The school chose not to show students a total for this class, so none is kept.
            const hideTotals = Boolean(c.hide_final_grades)
            return {
              id: c.id,
              name: c.name,
              courseCode: c.course_code ?? null,
              score: hideTotals ? null : ((inPeriod ? student.current_period_computed_current_score : student?.computed_current_score) ?? null),
              grade: hideTotals ? null : ((inPeriod ? student.current_period_computed_current_grade : student?.computed_current_grade) ?? null),
              // Only named when the grade above really is the period's: a whole-course grade must not be read as a period's.
              gradingPeriodId: inPeriod ? periodId : null,
              hideTotals,
            }
          })
      } catch (error) {
        if (error instanceof CanvasError && error.kind === 'login') throw error
        return []
      }
    },

    /** Everything needed to work out one course's grade: its categories, their work and scores, and its letter cutoffs. */
    async grades(courseId, { gradingPeriodId } = {}) {
      if (!/^\d+$/.test(String(courseId))) throw new CanvasError('That course can’t be read from Canvas.', 'server')
      // With a grading period, Canvas only lists the work that falls in it for this student.
      const period = /^\d+$/.test(String(gradingPeriodId ?? '')) ? `&grading_period_id=${gradingPeriodId}&scope_assignments_to_student=true` : ''
      let page = `/api/v1/courses/${courseId}/assignment_groups?include[]=assignments&include[]=submission&include[]=score_statistics${period}&per_page=100`
      const raw = []
      for (let i = 0; page && i < 5; i++) {
        // A finished or restricted class answers 403 or 404 here.
        const { data, next } = await get(page, { refused: "Canvas won't share this class's grades." })
        if (Array.isArray(data)) raw.push(...data)
        page = next && next.startsWith(baseUrl + '/') ? next : null
      }
      // The course's settings are a nicety: without them, assume points and the usual letters.
      const course = await get(`/api/v1/courses/${courseId}?include[]=grading_scheme`).then((r) => r.data, () => null)
      return {
        groups: normalizeGroups(raw),
        weighted: Boolean(course?.apply_assignment_group_weights),
        scheme: normalizeScheme(schemeRows(course?.grading_scheme)),
        // The school chose not to show students a total for this class.
        hideTotals: Boolean(course?.hide_final_grades),
      }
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
