// Talking to Canvas, and turning its planner items into the shape the rest of the extension uses.
//
// The extension uses the Canvas session the student already has in this browser
// (cookies), so there is no token to create or paste. Canvas prefixes JSON with
// "while(1);" on cookie-authenticated requests; that prefix is stripped here.

import { normalizeScheme } from './grades.js'
import { htmlToText, trimSources } from './study.js'

export class CanvasError extends Error {
  /**
   * @param {string} message
   * @param {'login'|'address'|'network'|'server'|'busy'|'unavailable'|'permission'|'too-big'|'not-pdf'|'bad'} kind
   *   The last four only come from downloading a PDF (`studyFile`).
   */
  constructor(message, kind) {
    super(message)
    this.kind = kind
  }
}

/**
 * Where Instructure-hosted Canvas keeps the bytes of a file: a file's download link redirects there.
 * Chrome only lets the worker read it with this host permission, which the study page asks for when a PDF is ticked.
 */
export const FILES_ORIGINS = ['https://*.inscloudgate.net/*']
/** The largest PDF read, the same cap Anthropic puts on one document. */
export const PDF_MAX_BYTES = 10_000_000
const MOST_FILES = 6

/** Bytes as base64. In slices, because spreading a few megabytes into one call overflows the stack. */
export function toBase64(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let binary = ''
  for (let i = 0; i < view.length; i += 0x8000) binary += String.fromCharCode.apply(null, view.subarray(i, i + 0x8000))
  return btoa(binary)
}

/** Whether a file's final address is one a PDF may come from: the Canvas site itself, or Instructure's file store. */
export function allowedFileUrl(url, baseUrl) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.origin === new URL(baseUrl).origin) return true
  return parsed.protocol === 'https:' && parsed.hostname.endsWith('.inscloudgate.net')
}

/**
 * A response's bytes, stopping as soon as there are more than `max`: a server that leaves out its length, or
 * gives the wrong one, still can't make the worker hold a huge file.
 */
export async function readCapped(response, max) {
  const tooBig = () => new CanvasError('That PDF is bigger than 10 MB.', 'too-big')
  if (!response.body?.getReader) {
    const whole = new Uint8Array(await response.arrayBuffer())
    if (whole.length > max) throw tooBig()
    return whole
  }
  const reader = response.body.getReader()
  const chunks = []
  let total = 0
  for (;;) {
    let step
    try {
      step = await reader.read()
    } catch {
      throw new CanvasError("Couldn't reach Canvas. Check your connection.", 'network')
    }
    if (step.done) break
    total += step.value.length
    if (total > max) {
      reader.cancel().catch(() => {})
      throw tooBig()
    }
    chunks.push(step.value)
  }
  const bytes = new Uint8Array(total)
  let at = 0
  for (const chunk of chunks) {
    bytes.set(chunk, at)
    at += chunk.length
  }
  return bytes
}

/** A module's file the student could read and send: a PDF small enough, not locked or hidden. */
export function readablePdf(file) {
  return (
    Boolean(file) &&
    file['content-type'] === 'application/pdf' &&
    Number(file.size) > 0 &&
    Number(file.size) <= PDF_MAX_BYTES &&
    !file.locked_for_user &&
    !file.hidden_for_user
  )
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

/** The URL a Link header gives for `rel` ("next", "prev", "last"), if there is one. */
export function pageLink(linkHeader, rel) {
  const match = (linkHeader ?? '').split(',').find((part) => part.includes(`rel="${rel}"`))
  return match ? match.match(/<([^>]+)>/)?.[1] ?? null : null
}

/** The URL of the next page from a Link header, if there is one. */
export const nextPage = (linkHeader) => pageLink(linkHeader, 'next')

export function isTest(type, title) {
  return type === 'quiz' || TEST_WORDS.test(title ?? '')
}

const isId = (value) => /^\d+$/.test(String(value ?? ''))
/** The course number in a Canvas link, like /courses/12/assignments/5. */
const courseInUrl = (url) => Number(String(url ?? '').match(/\/courses\/(\d+)(?:[/?#]|$)/)?.[1]) || null

/**
 * The course a piece of work belongs to and its own number in Canvas, for reading what to study.
 * Work stored before these were kept gets them from its link and its id.
 */
export function studyIds(item) {
  const type = item?.type ?? ''
  const id = String(item?.id ?? '')
  return {
    courseId: item?.courseId ?? courseInUrl(item?.url),
    plannableId: item?.plannableId ?? (type && id.startsWith(`${type}-`) ? id.slice(type.length + 1) : null),
  }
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
    // Where to look in Canvas for what a test covers (see `studyMaterial`).
    courseId: item.course_id ?? plannable.course_id ?? courseInUrl(item.html_url),
    plannableId: item.plannable_id ?? null,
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

// ---- what to study for a test -----------------------------------------------------
//
// Everything below reads what Canvas already shows the student about a test and the lessons before it.
// It never reads quiz questions.

// A problem with one part (a hidden Modules tab, a locked page) only leaves that part out.
// These mean nothing at all can be read, so they are passed on instead.
const STOPS_EVERYTHING = new Set(['login', 'busy', 'network'])
const WONT_SHARE = { refused: "Canvas won't share that part of this class." }
const DAY_MS = 86_400_000
const MOST_LESSONS = 8
const MOST_ANNOUNCEMENTS = 5

const source = (kind, title, date, text) => ({ kind, title: String(title ?? '').trim() || 'Untitled', date: date ?? null, text: String(text ?? '').trim() })
/** Things that have a name but no words to read (a PDF, an assignment with no description), so the guide still knows they exist. */
const nameList = (title, names) => (names.length ? source('page', title, null, names.map((name) => `- ${name}`).join('\n')) : null)

/** The test's own description, rubric and (for a classic quiz) its length. */
function testSource(item, assignment, quiz) {
  const description = htmlToText(assignment?.description ?? '')
  const quizDescription = htmlToText(quiz?.description ?? '')
  const rubric = (Array.isArray(assignment?.rubric) ? assignment.rubric : [])
    .map((row) => [row?.description, htmlToText(row?.long_description ?? '')].filter(Boolean).join(': '))
    .filter(Boolean)
  const facts = [
    quiz?.question_count > 0 ? `${quiz.question_count} questions.` : '',
    quiz?.time_limit > 0 ? `Time limit: ${quiz.time_limit} minutes.` : '',
  ].filter(Boolean)
  const text = [
    description,
    // A graded quiz and its assignment usually carry the same description.
    quizDescription && quizDescription !== description ? quizDescription : '',
    rubric.length ? `Rubric:\n${rubric.map((line) => `- ${line}`).join('\n')}` : '',
    facts.join(' '),
  ].filter(Boolean).join('\n\n')
  return source('test', item.title, item.dueAt, text)
}

/** Whether a module entry is graded work that looks like a test. A page called "Test review" is study material, not a test. */
const isGradedTest = (entry) => entry?.type === 'Quiz' || (['Assignment', 'ExternalTool'].includes(entry?.type) && isTest('', entry.title))

function isTheTest(entry, ids, title) {
  if (entry?.type === 'Assignment' && ids.assignment) return String(entry.content_id) === ids.assignment
  if (entry?.type === 'Quiz' && ids.quiz) return String(entry.content_id) === ids.quiz
  const same = String(entry?.title ?? '').trim().toLowerCase() === String(title ?? '').trim().toLowerCase()
  return same && ['Assignment', 'Quiz', 'ExternalTool'].includes(entry?.type)
}

/**
 * The entries of one module that lead up to the test, nearest first, back to the test before it.
 * Null when the test isn't in this module.
 */
export function unitBefore(entries, ids, title) {
  if (!Array.isArray(entries)) return null
  const inOrder = [...entries].sort((a, b) => (a?.position ?? 0) - (b?.position ?? 0))
  const at = inOrder.findIndex((entry) => isTheTest(entry, ids, title))
  if (at < 0) return null
  const before = []
  for (let i = at - 1; i >= 0 && !isGradedTest(inOrder[i]); i--) before.push(inOrder[i])
  return before
}

/**
 * Homework from the stretch a test covers, newest first: what was due since the test before it,
 * or in the three weeks before this one when there was no earlier test (or nothing since it).
 */
export function pastWork(assignments, item, ids, now) {
  const end = item.dueAt ? new Date(item.dueAt).getTime() : now.getTime()
  const due = (a) => new Date(a.due_at).getTime()
  const earlier = (Array.isArray(assignments) ? assignments : [])
    .filter((a) => a && a.due_at && due(a) < end)
    .filter((a) => String(a.id) !== ids.assignment && !(ids.quiz && String(a.quiz_id) === ids.quiz))
  const looksLikeTest = (a) => isTest(a.quiz_id ? 'quiz' : '', a.name)
  const lastTest = Math.max(0, ...earlier.filter(looksLikeTest).map(due))
  const homework = earlier.filter((a) => !looksLikeTest(a)).sort((a, b) => due(b) - due(a))
  const sinceTest = lastTest ? homework.filter((a) => due(a) > lastTest) : []
  return (sinceTest.length ? sinceTest : homework.filter((a) => due(a) > end - 21 * DAY_MS)).slice(0, MOST_LESSONS)
}

// Words that say nothing about the subject of a test.
const COMMON_WORDS = new Set('the and for with from that this your you are our all one two unit chapter module week lesson section part review practice study guide day'.split(' '))
const NUMBERED = /\b(unit|chapter|module|week|lesson|section|part)\s*(\d+)\b/gi

/** A pattern for the words in a test's title that name its subject ("Unit 5", "constitution"), or null when there are none. */
export function subjectPattern(title) {
  const text = String(title ?? '').toLowerCase()
  const numbered = [...text.matchAll(NUMBERED)].map((match) => `${match[1]}\\s*${match[2]}`)
  const words = (text.match(/[a-zÀ-ɏ]{3,}/g) ?? []).filter((word) => !COMMON_WORDS.has(word) && !TEST_WORDS.test(word))
  const all = [...new Set([...numbered, ...words])]
  return all.length ? new RegExp(`(?<![a-z0-9])(?:${all.join('|')})(?![a-z0-9])`, 'i') : null
}

/** The paragraphs of a syllabus that mention the test's subject. A whole syllabus is mostly rules and dates. */
export function syllabusParts(html, pattern) {
  return String(html ?? '')
    .split(/<\/(?:p|li|tr|h[1-6]|div|ul|ol|table)>|<br\s*\/?>\s*<br\s*\/?>/i)
    .map((part) => htmlToText(part).trim())
    .filter((part) => part && pattern.test(part))
    .slice(0, 6)
    .join('\n\n')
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
    const links = response.headers.get('Link')
    return { data, next: nextPage(links), prev: pageLink(links, 'prev'), last: pageLink(links, 'last') }
  }

  /** A page link Canvas sent, if it stays on the same Canvas site; otherwise null. */
  const sameSite = (url) => (url && url.startsWith(baseUrl + '/') ? url : null)

  /** Every page of a list. Pagination is only followed within the same Canvas site. */
  async function getAll(path, options, pages = 5) {
    const rows = []
    let page = path
    for (let i = 0; page && i < pages; i++) {
      const { data, next } = await get(page, options)
      if (Array.isArray(data)) rows.push(...data)
      page = sameSite(next)
    }
    return rows
  }

  /**
   * The newest end of a list Canvas can only give oldest first (assignments sort by due date, with no
   * newest-first option): the first page, then the last page and the one before it, found from the
   * rel="last" and rel="prev" links. Three requests at most, however long the list is.
   */
  async function getNewest(path, options) {
    const first = await get(path, options)
    const rows = Array.isArray(first.data) ? [...first.data] : []
    const next = sameSite(first.next)
    if (!next) return rows // it all fitted on one page
    const last = sameSite(first.last)
    // Canvas leaves rel="last" out when counting the list would be slow: read on in order as far as the budget goes.
    if (!last) return [...rows, ...(await getAll(next, options, 2))]
    const end = await get(last, options)
    // With two pages in all, the one before the last is the first, which is already here.
    const before = last === next ? null : sameSite(end.prev)
    const middle = before ? (await get(before, options)).data : []
    return [...rows, ...(Array.isArray(middle) ? middle : []), ...(Array.isArray(end.data) ? end.data : [])]
  }

  /** Run one part of the reading. If Canvas won't share it, note its name in `skipped` and carry on with null. */
  const softly = (skipped) => async (name, read) => {
    try {
      return await read()
    } catch (error) {
      if (!(error instanceof CanvasError) || STOPS_EVERYTHING.has(error.kind)) throw error
      if (!skipped.includes(name)) skipped.push(name)
      return null
    }
  }

  /** The module entries leading up to the test, or null when no module holds it. */
  async function readUnit(course, ids, title) {
    const modules = await getAll(`${course}/modules?include[]=items&include[]=content_details&per_page=50`, WONT_SHARE, 3)
    for (const module of modules) {
      const before = unitBefore(module?.items, ids, title)
      if (before) return before
    }
    // Canvas leaves `items` out of a module that holds a lot of them. An upcoming test is most likely in the newest ones, so ask those.
    const bare = modules.filter((module) => !Array.isArray(module?.items) && isId(module?.id)).slice(-3).reverse()
    for (const module of bare) {
      const before = unitBefore(await getAll(`${course}/modules/${module.id}/items?include[]=content_details&per_page=100`, WONT_SHARE, 2), ids, title)
      if (before) return before
    }
    return null
  }

  /** The words of one module entry: a page's body, or the description of an assignment or discussion. */
  async function readLesson(course, entry) {
    if (entry.type === 'Page') {
      const { data } = await get(`${course}/pages/${encodeURIComponent(entry.page_url)}`, WONT_SHARE)
      return source('page', data?.title ?? entry.title, data?.updated_at, htmlToText(data?.body ?? ''))
    }
    if (entry.type === 'Assignment') {
      const { data } = await get(`${course}/assignments/${entry.content_id}`, WONT_SHARE)
      return source('assignment', data?.name ?? entry.title, data?.due_at, htmlToText(data?.description ?? ''))
    }
    const { data } = await get(`${course}/discussion_topics/${entry.content_id}`, WONT_SHARE)
    return source('discussion', data?.title ?? entry.title, data?.posted_at, htmlToText(data?.message ?? ''))
  }

  async function readAnnouncements(courseId, now) {
    const since = new Date(now.getTime() - 21 * DAY_MS).toISOString()
    const { data } = await get(`/api/v1/announcements?context_codes[]=course_${courseId}&start_date=${encodeURIComponent(since)}&per_page=10`, WONT_SHARE)
    return (Array.isArray(data) ? data : [])
      .filter(Boolean)
      .sort((a, b) => String(b.posted_at ?? '').localeCompare(String(a.posted_at ?? '')))
      .slice(0, MOST_ANNOUNCEMENTS)
      .map((a) => source('announcement', a.title, a.posted_at, htmlToText(a.message ?? '')))
  }

  async function readSyllabus(course, title) {
    const pattern = subjectPattern(title)
    if (!pattern) return null // nothing in the title to look for, so nothing is asked
    const { data } = await get(`${course}?include[]=syllabus_body`, WONT_SHARE)
    return source('syllabus', 'Syllabus', null, syllabusParts(data?.syllabus_body, pattern))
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
      // A finished or restricted class answers 403 or 404 here.
      const raw = await getAll(
        `/api/v1/courses/${courseId}/assignment_groups?include[]=assignments&include[]=submission&include[]=score_statistics${period}&per_page=100`,
        { refused: "Canvas won't share this class's grades." },
      )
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

    /**
     * What Canvas has about a test and the lessons leading up to it, most useful first, for writing a study guide:
     * the test's own description, the pages and homework before it in its module (or, with no module, the homework
     * due since the last test), recent announcements, and the parts of the syllabus that mention it.
     * About a dozen requests, plus one for each of up to 6 files in the unit. A part Canvas won't share is named in
     * `skipped`; a logged-out or busy Canvas is thrown. `files` are the unit's PDFs the student could send, nearest first.
     * @returns {Promise<{ sources: { kind: string, title: string, date: string|null, text: string }[], skipped: string[], files: { id: string, name: string, size: number }[] }>}
     */
    async studyMaterial(courseId, item, now = new Date()) {
      if (!isId(courseId)) throw new CanvasError('That course can’t be read from Canvas.', 'server')
      const course = `/api/v1/courses/${courseId}`
      const skipped = []
      const part = softly(skipped)
      const { plannableId } = studyIds(item)
      // A quiz is listed under its quiz number, everything else under its assignment number.
      const ids = { assignment: item.type === 'assignment' && isId(plannableId) ? String(plannableId) : null, quiz: item.type === 'quiz' && isId(plannableId) ? String(plannableId) : null }

      const assignment = ids.assignment ? await part('test', () => get(`${course}/assignments/${ids.assignment}`, WONT_SHARE).then((r) => r.data)) : null
      if (isId(assignment?.quiz_id)) ids.quiz = String(assignment.quiz_id)
      // The quiz's description and length only: its questions are never asked for.
      const quiz = ids.quiz ? await part('test', () => get(`${course}/quizzes/${ids.quiz}`, WONT_SHARE).then((r) => r.data)) : null
      if (!ids.assignment && isId(quiz?.assignment_id)) ids.assignment = String(quiz.assignment_id)

      const [unit, news, syllabus] = await Promise.all([
        part('modules', () => readUnit(course, ids, item.title)),
        part('announcements', () => readAnnouncements(courseId, now)),
        part('syllabus', () => readSyllabus(course, item.title)),
      ])

      const entries = unit ?? []
      const readable = entries
        .filter((entry) => (entry?.type === 'Page' && entry.page_url) || (['Assignment', 'Discussion'].includes(entry?.type) && isId(entry.content_id)))
        .slice(0, MOST_LESSONS)
      const lessons = []
      // Three at a time, so Canvas isn't asked for everything at once.
      for (let i = 0; i < readable.length; i += 3) {
        lessons.push(...(await Promise.all(readable.slice(i, i + 3).map((entry) => part('pages', () => readLesson(course, entry))))))
      }
      const read = lessons.filter(Boolean)
      // PDFs the student could pick to send with the guide: each one's details are asked for, nearest the test first.
      // Only listed here; nothing is downloaded until the student ticks one (see `studyFile`).
      const candidates = entries.filter((entry) => entry?.type === 'File' && isId(entry.content_id)).slice(0, MOST_FILES)
      const details = []
      for (let i = 0; i < candidates.length; i += 3) {
        details.push(...(await Promise.all(candidates.slice(i, i + 3).map((entry) => get(`${course}/files/${entry.content_id}`, WONT_SHARE).then((r) => r.data, () => null)))))
      }
      const pdfs = details
        .filter(readablePdf)
        .map((file) => ({ id: String(file.id), name: String(file.display_name ?? file.filename ?? 'Untitled.pdf'), size: Number(file.size) }))
      // Every file is still named (slides, a locked PDF, and a PDF the student leaves unticked): the names alone say what the unit covered.
      const files = entries.filter((entry) => entry?.type === 'File' && entry.title).map((entry) => entry.title)

      // No module holds the test, or nothing readable comes before it: use the homework from the same stretch instead.
      // A year-long class has more past work than a few pages hold, and the stretch before the test is at the end of it.
      const homework = read.length
        ? []
        : ((await part('assignments', async () => pastWork(await getNewest(`${course}/assignments?order_by=due_at&bucket=past&per_page=50`, WONT_SHARE), item, ids, now))) ?? []).map((a) =>
            source('assignment', a.name, a.due_at, htmlToText(a.description ?? '')),
          )

      const wordless = [...read, ...homework].filter((s) => !s.text).map((s) => s.title)
      const sources = [
        testSource(item, assignment, quiz),
        ...read,
        nameList('Files in this unit', files),
        ...homework,
        nameList('Other work in this unit', wordless),
        ...(news ?? []),
        syllabus,
      ].filter((s) => s && s.text)
      return { sources: trimSources(sources), skipped, files: pdfs }
    },

    /**
     * Download one PDF from a course, for the student to send with their guide: its details first, then its bytes.
     * Canvas answers a file's download link with a redirect, to the file store on Instructure's own sites
     * (`*.inscloudgate.net`) or to itself on a school's own server, so the redirect is followed here (`get()` reads
     * any redirect as "logged out"). Anything that ends up somewhere else is refused.
     * Throws a CanvasError whose kind is 'permission', 'too-big', 'not-pdf', 'unavailable', 'login', 'network' or 'bad'.
     * @param {{ hasOrigins?: (origins: string[]) => Promise<boolean> }} [options] Whether Chrome has given the file store's host permission.
     * @returns {Promise<{ name: string, mediaType: 'application/pdf', data: string, size: number }>}
     */
    async studyFile(courseId, fileId, { hasOrigins = async () => true } = {}) {
      if (!isId(courseId) || !isId(fileId)) throw new CanvasError('That file can’t be read from Canvas.', 'bad')
      let file
      try {
        file = (await get(`/api/v1/courses/${courseId}/files/${fileId}`, { refused: "Canvas won't share that file." })).data
      } catch (error) {
        const kind = error?.kind === 'login' ? 'login' : error?.kind === 'network' || error?.kind === 'busy' ? 'network' : 'unavailable'
        throw new CanvasError(error?.message ?? 'That file can’t be read from Canvas.', kind)
      }
      if (!file || typeof file !== 'object' || file.locked_for_user || file.hidden_for_user || typeof file.url !== 'string' || !file.url)
        throw new CanvasError('That file isn’t open to you in Canvas.', 'unavailable')
      if (file['content-type'] && file['content-type'] !== 'application/pdf') throw new CanvasError('That file isn’t a PDF.', 'not-pdf')
      if (Number(file.size) > PDF_MAX_BYTES) throw new CanvasError('That PDF is bigger than 10 MB.', 'too-big')
      // The download link itself must be on the Canvas site; only its redirect may go to the file store.
      if (!allowedFileUrl(file.url, baseUrl) || new URL(file.url).origin !== new URL(baseUrl).origin)
        throw new CanvasError('That file is kept somewhere Homework Lock doesn’t read from.', 'unavailable')

      let response
      try {
        response = await fetchFn(file.url, {
          credentials: token ? 'omit' : 'include',
          redirect: 'follow',
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        })
      } catch {
        // Chrome refuses the file store without its host permission, and says only that the request failed.
        if (!(await hasOrigins(FILES_ORIGINS).catch(() => false)))
          throw new CanvasError('Homework Lock needs permission to read files from Canvas.', 'permission')
        throw new CanvasError("Couldn't reach Canvas. Check your connection.", 'network')
      }
      const finalUrl = response.url || file.url
      if (!allowedFileUrl(finalUrl, baseUrl)) throw new CanvasError('That file is kept somewhere Homework Lock doesn’t read from.', 'unavailable')
      // Logged out: Canvas answers 401, or sends the download to its login page.
      if (response.status === 401 || (new URL(finalUrl).origin === new URL(baseUrl).origin && /^\/login(\/|$)/.test(new URL(finalUrl).pathname)))
        throw new CanvasError(`Log in to Canvas at ${new URL(baseUrl).host} in this browser, then try again.`, 'login')
      if (!response.ok) throw new CanvasError(`Canvas couldn't send that file (${response.status}).`, 'unavailable')
      if (Number(response.headers.get('Content-Length')) > PDF_MAX_BYTES) throw new CanvasError('That PDF is bigger than 10 MB.', 'too-big')

      const bytes = await readCapped(response, PDF_MAX_BYTES)
      // "%PDF": anything else (an HTML page, a renamed Word file) can't be sent as a PDF.
      if (bytes.length < 4 || bytes[0] !== 0x25 || bytes[1] !== 0x50 || bytes[2] !== 0x44 || bytes[3] !== 0x46)
        throw new CanvasError('That file isn’t a PDF.', 'not-pdf')
      return { name: String(file.display_name ?? file.filename ?? 'Untitled.pdf'), mediaType: 'application/pdf', data: toBase64(bytes), size: bytes.length }
    },

    /** Work due from two weeks ago (to catch missing work) to four weeks ahead. */
    async items(now = new Date()) {
      const start = new Date(now.getTime() - 14 * 86_400_000).toISOString()
      const end = new Date(now.getTime() + 28 * 86_400_000).toISOString()
      const raw = await getAll(`/api/v1/planner/items?start_date=${encodeURIComponent(start)}&end_date=${encodeURIComponent(end)}&per_page=100`)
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
