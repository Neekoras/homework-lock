import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CanvasError, canvasClient, isTest, nextPage, normalizeBaseUrl, normalizeItem, parseCanvasJson, pickEnrollment, schemeRows } from '../src/lib/canvas.js'
import { letterFor, normalizeScheme } from '../src/lib/grades.js'

const BASE = 'https://school.instructure.com'

test('accepts whatever address the student pastes', () => {
  assert.equal(normalizeBaseUrl('School.Instructure.com/login/canvas'), BASE)
  assert.equal(normalizeBaseUrl('https://canvas.uni.edu/courses/5?x=1'), 'https://canvas.uni.edu')
  assert.equal(normalizeBaseUrl('http://localhost:9009/x'), 'http://localhost:9009')
  assert.equal(normalizeBaseUrl('localhost:9009/courses/5'), 'http://localhost:9009') // local test servers are http
  for (const bad of ['', 'http://school.instructure.com', 'not a url', 'school'])
    assert.throws(() => normalizeBaseUrl(bad), CanvasError)
})

test('strips the while(1); prefix Canvas adds for browser sessions', () => {
  assert.deepEqual(parseCanvasJson('while(1);{"id":7}'), { id: 7 })
  assert.deepEqual(parseCanvasJson('[1,2]'), [1, 2])
})

test('finds the next page in a Link header', () => {
  const header = `<${BASE}/api/v1/planner/items?page=2>; rel="next", <${BASE}/api/v1/planner/items?page=1>; rel="first"`
  assert.equal(nextPage(header), `${BASE}/api/v1/planner/items?page=2`)
  assert.equal(nextPage(`<${BASE}/x>; rel="first"`), null)
  assert.equal(nextPage(null), null)
})

test('tells tests from homework', () => {
  assert.ok(isTest('quiz', 'Chapter 3'))
  assert.ok(isTest('assignment', 'Unit 4 Exam'))
  assert.ok(isTest('assignment', 'Midterm'))
  assert.ok(!isTest('assignment', 'Lab report'))
  assert.ok(!isTest('assignment', 'Protest essay'))
})

test('normalizes planner items', () => {
  const raw = {
    plannable_type: 'assignment', plannable_id: 5, context_name: 'Biology', html_url: '/courses/1/assignments/5',
    submissions: { submitted: false, missing: true }, plannable: { title: 'Lab report', due_at: '2026-11-20T23:59:00Z', points_possible: 20 },
  }
  assert.deepEqual(normalizeItem(raw, BASE), {
    id: 'assignment-5', title: 'Lab report', type: 'assignment', typeLabel: 'Assignment', isTest: false, course: 'Biology',
    dueAt: '2026-11-20T23:59:00Z', points: 20, url: `${BASE}/courses/1/assignments/5`, status: 'missing',
  })
  assert.equal(normalizeItem({ ...raw, submissions: { submitted: true } }, BASE).status, 'done')
  assert.equal(normalizeItem({ ...raw, submissions: false, planner_override: { marked_complete: true } }, BASE).status, 'done')
  assert.equal(normalizeItem({ ...raw, submissions: false }, BASE).status, 'todo')
  assert.equal(normalizeItem({ plannable_type: 'announcement', plannable: {} }, BASE), null)
  // Links only ever point at the Canvas site.
  assert.equal(normalizeItem({ ...raw, html_url: 'https://evil.example/x' }, BASE).url, null)
  assert.equal(normalizeItem({ ...raw, html_url: 'javascript:alert(1)' }, BASE).url, null)
})

function fakeFetch(routes) {
  const calls = []
  const fn = async (url, init) => {
    calls.push({ url, init })
    const path = url.replace(BASE, '')
    const route = Object.entries(routes).find(([prefix]) => path.startsWith(prefix))
    if (!route) return new Response('nope', { status: 404 })
    const { status = 200, body, link } = route[1]
    return new Response(typeof body === 'string' ? body : 'while(1);' + JSON.stringify(body), { status, headers: link ? { Link: link } : {} })
  }
  fn.calls = calls
  return fn
}

test('reads the profile using the browser session, with no token', async () => {
  const fetch = fakeFetch({ '/api/v1/users/self': { body: { id: 1, name: 'Dana Lee', short_name: 'Dana' } } })
  const profile = await canvasClient(BASE, { fetch }).profile()
  assert.deepEqual(profile, { name: 'Dana Lee', shortName: 'Dana', avatarUrl: null })
  assert.equal(fetch.calls[0].init.credentials, 'include')
  assert.equal(fetch.calls[0].init.headers.Authorization, undefined)
})

test('explains what went wrong', async () => {
  const loggedOut = canvasClient(BASE, { fetch: fakeFetch({ '/api/v1/users/self': { status: 401, body: {} } }) })
  await assert.rejects(loggedOut.profile(), (e) => e.kind === 'login' && /couldn't read Canvas at .+\. Check the address is right, and that you're logged in/.test(e.message))
  const notCanvas = canvasClient(BASE, { fetch: fakeFetch({ '/api/v1/users/self': { body: '<html>hi</html>' } }) })
  await assert.rejects(notCanvas.profile(), (e) => e.kind === 'address')
  const offline = canvasClient(BASE, { fetch: async () => { throw new TypeError('failed') } })
  await assert.rejects(offline.profile(), (e) => e.kind === 'network')
})

test('lists work across pages, dropping old finished items', async () => {
  const now = new Date('2026-11-18T15:00:00')
  const item = (id, title, due, submissions = false) => ({
    plannable_type: 'assignment', plannable_id: id, context_name: 'Bio', html_url: `/a/${id}`, submissions, plannable: { title, due_at: due },
  })
  const fetch = fakeFetch({
    '/api/v1/planner/items?page=2': { body: [item(3, 'Later essay', '2026-11-25T10:00:00')] },
    '/api/v1/planner/items': {
      body: [item(2, 'Due tomorrow', '2026-11-19T10:00:00'), item(1, 'Old and done', '2026-11-10T10:00:00', { submitted: true }), item(4, 'Old and missing', '2026-11-12T10:00:00', { missing: true })],
      link: `<${BASE}/api/v1/planner/items?page=2>; rel="next"`,
    },
  })
  const items = await canvasClient(BASE, { fetch }).items(now)
  assert.deepEqual(items.map((i) => i.title), ['Old and missing', 'Due tomorrow', 'Later essay'])
  assert.equal(fetch.calls.length, 2)
})

test('reads active courses with grades and falls back to [] on error', async () => {
  const fetch = fakeFetch({
    '/api/v1/courses': {
      body: [
        { id: 1, name: 'AP Biology', course_code: 'BIO-401', enrollments: [{ type: 'student', computed_current_score: 92.4, computed_current_grade: 'A-' }] },
        { id: 2, name: 'Homeroom', course_code: 'HR', enrollments: [] },
      ],
    },
  })
  const courses = await canvasClient(BASE, { fetch }).courses()
  assert.deepEqual(courses, [
    { id: 1, name: 'AP Biology', courseCode: 'BIO-401', score: 92.4, grade: 'A-', gradingPeriodId: null, hideTotals: false },
    { id: 2, name: 'Homeroom', courseCode: 'HR', score: null, grade: null, gradingPeriodId: null, hideTotals: false },
  ])
  const broken = canvasClient(BASE, { fetch: fakeFetch({}) })
  assert.deepEqual(await broken.courses(), [])
})

test('real Canvas quirks: auto-zeroed missing work, a student’s own due date, and letter cutoffs sent as pairs', () => {
  const raw = { plannable_type: 'assignment', plannable_id: 9, plannable: { title: 'Lab', due_at: '2026-03-01T10:00:00Z' }, html_url: '/courses/1/assignments/9' }
  // Canvas marks a late-policy zero as graded; it is still missing, not done.
  assert.equal(normalizeItem({ ...raw, submissions: { graded: true, missing: true } }, BASE).status, 'missing')
  assert.equal(normalizeItem({ ...raw, submissions: { graded: true } }, BASE).status, 'done')
  // A section or personal extension shows up as plannable_date.
  assert.equal(normalizeItem({ ...raw, plannable_date: '2026-03-03T10:00:00Z' }, BASE).dueAt, '2026-03-03T10:00:00Z')
  assert.equal(normalizeItem(raw, BASE).dueAt, '2026-03-01T10:00:00Z')
  // A class where 80 is an A.
  const scheme = normalizeScheme(schemeRows([['A', 0.8], ['B', 0.7], ['C', 0.6], ['F', 0]]))
  assert.equal(letterFor(81, scheme), 'A')
  assert.equal(schemeRows(null), null)
  assert.deepEqual(schemeRows([{ name: 'A', value: 0.9 }]), [{ name: 'A', value: 0.9 }])
})

test('shows the current grading period’s grade, like Canvas does, and asks for only that period’s work', async () => {
  const fetch = fakeFetch({
    '/api/v1/courses?': {
      body: [
        {
          id: 1,
          name: 'AP Biology',
          enrollments: [
            {
              type: 'student',
              enrollment_state: 'active',
              computed_current_score: 71,
              computed_current_grade: 'C-',
              current_grading_period_id: 44,
              current_period_computed_current_score: 93.5,
              current_period_computed_current_grade: 'A',
            },
          ],
        },
        // Between grading periods: Canvas names no current period, so the whole-course grade stands.
        { id: 2, name: 'Art', enrollments: [{ type: 'student', computed_current_score: 88, computed_current_grade: 'B+', current_grading_period_id: null, current_period_computed_current_score: null }] },
      ],
    },
    '/api/v1/courses/1/assignment_groups': { body: [] },
    '/api/v1/courses/1': { body: { id: 1 } },
  })
  const client = canvasClient(BASE, { fetch })
  const courses = await client.courses()
  assert.match(fetch.calls[0].url, /include\[\]=total_scores&include\[\]=current_grading_period_scores/)
  assert.deepEqual(courses.map((c) => [c.score, c.grade, c.gradingPeriodId]), [[93.5, 'A', 44], [88, 'B+', null]])

  await client.grades(1, { gradingPeriodId: courses[0].gradingPeriodId })
  assert.match(fetch.calls[1].url, /assignment_groups\?.*&grading_period_id=44&scope_assignments_to_student=true/)
  await client.grades(1)
  assert.doesNotMatch(fetch.calls[3].url, /grading_period_id/)
  await client.grades(1, { gradingPeriodId: '44&x=1' }) // only a plain id is ever put in the address
  assert.doesNotMatch(fetch.calls[5].url, /grading_period_id/)
})

test('flags classes where the school hides totals from students', async () => {
  const fetch = fakeFetch({
    '/api/v1/courses?': { body: [{ id: 1, name: 'Band', hide_final_grades: true, enrollments: [{ type: 'student' }] }, { id: 2, name: 'Art', hide_final_grades: false }] },
    '/api/v1/courses/1/assignment_groups': { body: [] },
    '/api/v1/courses/1': { body: { id: 1, hide_final_grades: true } },
    '/api/v1/courses/2/assignment_groups': { body: [] },
    '/api/v1/courses/2': { body: { id: 2, hide_final_grades: false } },
  })
  const client = canvasClient(BASE, { fetch })
  assert.deepEqual((await client.courses()).map((c) => c.hideTotals), [true, false])
  assert.equal((await client.grades(1)).hideTotals, true)
  assert.equal((await client.grades(2)).hideTotals, false)
})

test('a logged-out session is reported from the course list; other problems still mean no courses', async () => {
  const loggedOut = canvasClient(BASE, { fetch: fakeFetch({ '/api/v1/courses': { status: 401, body: {} } }) })
  await assert.rejects(loggedOut.courses(), (e) => e instanceof CanvasError && e.kind === 'login')
  const failing = canvasClient(BASE, { fetch: fakeFetch({ '/api/v1/courses': { status: 500, body: {} } }) })
  assert.deepEqual(await failing.courses(), [])
  const offline = canvasClient(BASE, { fetch: async () => { throw new TypeError('failed') } })
  assert.deepEqual(await offline.courses(), [])
})

test('says Canvas is busy when it throttles, and that a class won’t share grades when it refuses', async () => {
  const busy = (e) => e.kind === 'busy' && e.message === 'Canvas is busy right now. Homework Lock will try again in a few minutes.'
  for (const status of [403, 429]) {
    const throttled = fakeFetch({ '/api/v1/': { status, body: `${status} Forbidden (Rate Limit Exceeded)\n` } })
    await assert.rejects(canvasClient(BASE, { fetch: throttled }).items(), busy)
    await assert.rejects(canvasClient(BASE, { fetch: throttled }).grades(5), busy)
    await assert.rejects(canvasClient(BASE, { fetch: throttled }).profile(), busy)
  }
  const refused = (e) => e.kind === 'unavailable' && e.message === "Canvas won't share this class's grades."
  const forbidden = fakeFetch({ '/api/v1/courses/5/assignment_groups': { status: 403, body: { status: 'unauthorized' } } })
  await assert.rejects(canvasClient(BASE, { fetch: forbidden }).grades(5), refused)
  await assert.rejects(canvasClient(BASE, { fetch: fakeFetch({}) }).grades(5), refused) // 404
  // Elsewhere a plain 403 or 404 keeps its old meaning.
  await assert.rejects(canvasClient(BASE, { fetch: fakeFetch({ '/api/v1/users/self': { status: 403, body: {} } }) }).profile(), (e) => e.kind === 'server')
  await assert.rejects(canvasClient(BASE, { fetch: fakeFetch({}) }).profile(), (e) => e.kind === 'address')
})

test('keeps discussion checkpoints, labelled by which step they are', () => {
  const checkpoint = (id, tag) => ({
    plannable_type: 'sub_assignment',
    plannable_id: id,
    context_name: 'AP US History',
    plannable_date: '2026-03-05T04:59:00Z',
    html_url: '/courses/7/assignments/90',
    submissions: { submitted: false, missing: false },
    plannable: { id, title: 'Reconstruction debate', due_at: '2026-03-04T04:59:00Z', points_possible: 5, sub_assignment_tag: tag },
  })
  const post = normalizeItem(checkpoint(91, 'reply_to_topic'), BASE)
  assert.deepEqual(post, {
    id: 'sub_assignment-91',
    title: 'Reconstruction debate',
    type: 'sub_assignment',
    typeLabel: 'Discussion post',
    isTest: false,
    course: 'AP US History',
    dueAt: '2026-03-05T04:59:00Z',
    points: 5,
    url: `${BASE}/courses/7/assignments/90`,
    status: 'todo',
  })
  assert.equal(normalizeItem(checkpoint(92, 'reply_to_entry'), BASE).typeLabel, 'Discussion replies')
  assert.equal(normalizeItem(checkpoint(93, undefined), BASE).typeLabel, 'Discussion')
})

test('with several enrollments in one class, uses the active student one that has a score', async () => {
  const student = (state, score) => ({ type: 'student', enrollment_state: state, ...(score == null ? {} : { computed_current_score: score, computed_current_grade: 'B' }) })
  assert.equal(pickEnrollment([student('active'), student('active', 85)]).computed_current_score, 85)
  assert.equal(pickEnrollment([student('completed', 60), student('active', 85)]).computed_current_score, 85)
  assert.equal(pickEnrollment([{ type: 'teacher', enrollment_state: 'active' }, student('active')]).type, 'student')
  assert.equal(pickEnrollment([student('completed', 60), student('active')]).computed_current_score, 60)
  assert.equal(pickEnrollment([{ type: 'observer' }]).type, 'observer')
  assert.equal(pickEnrollment(undefined), null)

  const fetch = fakeFetch({ '/api/v1/courses': { body: [{ id: 1, name: 'Chemistry', enrollments: [student('active'), student('active', 85)] }] } })
  const [course] = await canvasClient(BASE, { fetch }).courses()
  assert.deepEqual([course.score, course.grade], [85, 'B'])
})

test('a hidden total is not kept, even when Canvas sends one', async () => {
  const enrollments = [{ type: 'student', computed_current_score: 91.2, computed_current_grade: 'A-' }]
  const fetch = fakeFetch({
    '/api/v1/courses?': { body: [{ id: 1, name: 'Band', hide_final_grades: true, enrollments }, { id: 2, name: 'Art', enrollments }] },
  })
  const courses = await canvasClient(BASE, { fetch }).courses()
  assert.deepEqual(courses.map((c) => [c.hideTotals, c.score, c.grade]), [[true, null, null], [false, 91.2, 'A-']])
})

test('a grading period with no score of its own is not named: the whole-course grade stands as just that', async () => {
  const fetch = fakeFetch({
    '/api/v1/courses?': {
      body: [
        // A new quarter with nothing graded yet: Canvas names the period but has no score for it.
        { id: 1, name: 'AP Biology', enrollments: [{ type: 'student', computed_current_score: 71, computed_current_grade: 'C-', current_grading_period_id: 44, current_period_computed_current_score: null }] },
      ],
    },
  })
  const [course] = await canvasClient(BASE, { fetch }).courses()
  assert.deepEqual([course.score, course.grade, course.gradingPeriodId], [71, 'C-', null])
})
