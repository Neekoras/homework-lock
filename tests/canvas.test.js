import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CanvasError, FILES_ORIGINS, PDF_MAX_BYTES, allowedFileUrl, canvasClient, readablePdf, isTest, nextPage, normalizeBaseUrl, normalizeItem, parseCanvasJson, pastWork, pickEnrollment, schemeRows, studyIds, subjectPattern, syllabusParts, toBase64, unitBefore } from '../src/lib/canvas.js'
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
    dueAt: '2026-11-20T23:59:00Z', points: 20, url: `${BASE}/courses/1/assignments/5`, status: 'missing', courseId: 1, plannableId: 5,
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
    courseId: 7,
    plannableId: 91,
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

// ---- study material ---------------------------------------------------------------

test('keeps the course and the item’s own number, from Canvas or from the link', () => {
  const raw = { plannable_type: 'quiz', plannable_id: 44, course_id: 7, html_url: '/courses/7/quizzes/44', plannable: { title: 'Quiz 3' } }
  assert.deepEqual(studyIds(normalizeItem(raw, BASE)), { courseId: 7, plannableId: 44 })
  // No course_id on the planner item: the link says which course.
  const { course_id, ...bare } = raw
  assert.equal(normalizeItem(bare, BASE).courseId, 7)
  assert.equal(normalizeItem({ ...bare, html_url: '' }, BASE).courseId, null)
  assert.equal(normalizeItem({ ...bare, html_url: 'https://evil.example/courses/9/x' }, BASE).url, null)
  // Work stored before these were kept: the ids come from its link and its id.
  assert.deepEqual(studyIds({ id: 'assignment-5', type: 'assignment', url: `${BASE}/courses/12/assignments/5` }), { courseId: 12, plannableId: '5' })
  assert.deepEqual(studyIds({ id: 'custom-1-ab', type: 'custom', url: null }), { courseId: null, plannableId: '1-ab' })
  assert.deepEqual(studyIds({ id: 'sub_assignment-8', type: 'sub_assignment', url: null }), { courseId: null, plannableId: '8' })
})

const NOW = new Date('2026-11-18T15:00:00Z')
const TEST = { id: 'assignment-6', type: 'assignment', title: 'Unit 5 test', dueAt: '2026-11-21T09:00:00Z', courseId: 11, plannableId: 6 }
const entry = (position, type, title, extra = {}) => ({ id: 900 + position, position, type, title, ...extra })
const UNIT = [
  entry(1, 'Page', 'Unit 4 notes', { page_url: 'unit-4-notes' }),
  entry(2, 'Assignment', 'Unit 4 test', { content_id: 60 }),
  entry(3, 'Page', '5.1 The unit circle', { page_url: 'the-unit-circle' }),
  entry(4, 'SubHeader', 'Week 2'),
  entry(5, 'File', 'Formula sheet.pdf', { content_id: 77 }),
  entry(6, 'Discussion', 'Where do you see waves?', { content_id: 80 }),
  entry(7, 'Page', 'Unit 5 test review', { page_url: 'review' }),
  entry(8, 'Assignment', 'Problem set 6', { content_id: 61 }),
  entry(9, 'Assignment', 'Unit 5 test', { content_id: 6 }),
  entry(10, 'Page', '6.1 Vectors', { page_url: 'vectors' }),
]
const C = '/api/v1/courses/11'
/** A course where everything can be read. Longer paths first: the fake fetch takes the first prefix that matches. */
const course = (extra = {}) => ({ ...extra, ...Object.fromEntries(Object.entries(COURSE).filter(([path]) => !(path in extra))) })
const COURSE = {
  [`${C}/assignments/61`]: { body: { id: 61, name: 'Problem set 6', due_at: '2026-11-17T23:59:00Z', description: '<p>Simplify each expression.</p>' } },
  [`${C}/assignments/6`]: { body: { id: 6, name: 'Unit 5 test', description: '<p>Covers 5.1 to 5.4.</p>', rubric: [{ description: 'Work shown', long_description: 'Every step is written out' }] } },
  [`${C}/assignments?`]: { body: [] },
  [`${C}/pages/the-unit-circle`]: { body: { title: '5.1 The unit circle', updated_at: '2026-11-10T10:00:00Z', body: '<p>A point at angle t is (cos t, sin t).</p>' } },
  [`${C}/pages/review`]: { body: { title: 'Unit 5 test review', body: '<ul><li>Know the unit circle</li></ul>' } },
  [`${C}/discussion_topics/80`]: { body: { title: 'Where do you see waves?', posted_at: '2026-11-12T10:00:00Z', message: '' } },
  [`${C}/modules`]: { body: [{ id: 1, items: [entry(1, 'Page', 'Welcome', { page_url: 'welcome' })] }, { id: 2, items: UNIT }] },
  '/api/v1/announcements': {
    body: [
      { title: 'Older', posted_at: '2026-11-05T10:00:00Z', message: '<p>Bring a calculator.</p>' },
      { title: 'Newer', posted_at: '2026-11-16T10:00:00Z', message: '<p>Test on Saturday.</p>' },
    ],
  },
  [`${C}?include[]=syllabus_body`]: { body: { id: 11, syllabus_body: '<p>Late work loses points.</p><p>Unit 5: Trigonometry.</p><p>Unit 50: not this one.</p>' } },
}
const paths = (fetch) => fetch.calls.map((call) => call.url.replace(BASE, ''))

test('study material from the test’s module: the test, then the lessons before it nearest first, then news and the syllabus', async () => {
  const fetch = fakeFetch(course())
  const { sources, skipped } = await canvasClient(BASE, { fetch }).studyMaterial(11, TEST, NOW)
  assert.deepEqual(skipped, [])
  assert.deepEqual(sources.map((s) => [s.kind, s.title]), [
    ['test', 'Unit 5 test'],
    ['assignment', 'Problem set 6'],
    ['page', 'Unit 5 test review'], // a page with "test" in its name is study material, not where the unit starts
    ['page', '5.1 The unit circle'],
    ['page', 'Files in this unit'],
    ['page', 'Other work in this unit'],
    ['announcement', 'Newer'],
    ['announcement', 'Older'],
    ['syllabus', 'Syllabus'],
  ])
  const text = (title) => sources.find((s) => s.title === title).text
  assert.match(text('Unit 5 test'), /Covers 5\.1 to 5\.4\.[\s\S]*Rubric:\n- Work shown: Every step is written out/)
  assert.equal(text('5.1 The unit circle'), 'A point at angle t is (cos t, sin t).')
  assert.equal(text('Files in this unit'), '- Formula sheet.pdf')
  assert.equal(text('Other work in this unit'), '- Where do you see waves?')
  assert.equal(text('Syllabus'), 'Unit 5: Trigonometry.')
  assert.equal(sources[0].date, TEST.dueAt)
  assert.equal(sources[3].date, '2026-11-10T10:00:00Z')
  // Nothing from before the last test, nothing after this one, no quiz questions, and no list of old homework.
  const asked = paths(fetch)
  assert.ok(!asked.some((path) => /unit-4-notes|vectors|assignments\/60|questions|assignments\?/.test(path)), asked.join('\n'))
  assert.ok(asked.length <= 15, String(asked.length))
  assert.ok(asked.some((path) => path.startsWith('/api/v1/announcements?context_codes[]=course_11&start_date=2026-10-28')))
  for (const call of fetch.calls) assert.equal(call.init.credentials, 'include')
})

test('a module can lead up to the test without saying so: only its entries before the test count', () => {
  const ids = { assignment: '6', quiz: null }
  assert.deepEqual(unitBefore(UNIT, ids, 'Unit 5 test').map((e) => e.position), [8, 7, 6, 5, 4, 3])
  assert.equal(unitBefore([UNIT[0], UNIT[2]], ids, 'Unit 5 test'), null)
  assert.equal(unitBefore(undefined, ids, 'Unit 5 test'), null)
  // A quiz is found by its quiz number, and an earlier quiz is where its unit starts.
  const quizzes = [entry(1, 'Page', 'A', { page_url: 'a' }), entry(2, 'Quiz', 'Checkpoint', { content_id: 5 }), entry(3, 'Page', 'B', { page_url: 'b' }), entry(4, 'Quiz', 'Checkpoint 2', { content_id: 6 })]
  assert.deepEqual(unitBefore(quizzes, { assignment: null, quiz: '6' }, 'x').map((e) => e.title), ['B'])
  // An assignment with the same number as the quiz is not the quiz.
  assert.equal(unitBefore([entry(1, 'Assignment', 'Essay', { content_id: 6 })], { assignment: null, quiz: '6' }, 'x'), null)
  // With no number to go on (a quiz from another tool), the title finds it.
  assert.deepEqual(unitBefore([entry(1, 'Page', 'A'), entry(2, 'ExternalTool', 'unit 5 TEST ')], { assignment: null, quiz: null }, 'Unit 5 test').map((e) => e.title), ['A'])
})

test('a big module whose entries Canvas leaves out is asked for them', async () => {
  const fetch = fakeFetch(course({ [`${C}/modules/2/items`]: { body: UNIT }, [`${C}/modules?`]: { body: [{ id: 1, items: [] }, { id: 2 }] } }))
  const { sources, skipped } = await canvasClient(BASE, { fetch }).studyMaterial(11, TEST, NOW)
  assert.deepEqual(skipped, [])
  assert.deepEqual(sources.slice(1, 4).map((s) => s.title), ['Problem set 6', 'Unit 5 test review', '5.1 The unit circle'])
})

test('at most eight lessons are read, the nearest ones', async () => {
  const many = [...Array.from({ length: 12 }, (_, i) => entry(i + 1, 'Page', `Page ${i + 1}`, { page_url: `p${i + 1}` })), entry(13, 'Assignment', 'Unit 5 test', { content_id: 6 })]
  const fetch = fakeFetch(course({ [`${C}/pages/p`]: { body: { body: '<p>Notes</p>' } }, [`${C}/modules`]: { body: [{ id: 2, items: many }] } }))
  const { sources } = await canvasClient(BASE, { fetch }).studyMaterial(11, TEST, NOW)
  assert.deepEqual(sources.filter((s) => /^Page \d+$/.test(s.title)).map((s) => s.title), ['Page 12', 'Page 11', 'Page 10', 'Page 9', 'Page 8', 'Page 7', 'Page 6', 'Page 5'])
  assert.equal(paths(fetch).filter((path) => path.includes('/pages/')).length, 8)
})

const OLD_WORK = [
  { id: 1, name: 'Problem set 3', due_at: '2026-10-20T23:59:00Z', description: '<p>Before the last test.</p>' },
  { id: 60, name: 'Unit 4 test', due_at: '2026-11-01T09:00:00Z', description: '<p>Logs.</p>' },
  { id: 2, name: 'Problem set 5', due_at: '2026-11-10T23:59:00Z', description: '<p>Graph each function.</p>' },
  { id: 3, name: 'Worksheet', due_at: '2026-11-16T23:59:00Z', description: '' },
  { id: 6, name: 'Unit 5 test', due_at: '2026-11-21T09:00:00Z', description: '<p>The test itself.</p>' },
  { id: 4, name: 'No date', due_at: null, description: '<p>x</p>' },
]

test('with the test in no module, the homework due since the last test stands in', async () => {
  const fetch = fakeFetch(course({ [`${C}/assignments?`]: { body: OLD_WORK }, [`${C}/modules`]: { body: [{ id: 1, items: [entry(1, 'Page', 'Welcome', { page_url: 'welcome' })] }] } }))
  const { sources, skipped } = await canvasClient(BASE, { fetch }).studyMaterial(11, TEST, NOW)
  assert.deepEqual(skipped, [])
  assert.deepEqual(sources.map((s) => [s.kind, s.title]), [
    ['test', 'Unit 5 test'],
    ['assignment', 'Problem set 5'],
    ['page', 'Other work in this unit'],
    ['announcement', 'Newer'],
    ['announcement', 'Older'],
    ['syllabus', 'Syllabus'],
  ])
  assert.ok(paths(fetch).includes(`${C}/assignments?order_by=due_at&bucket=past&per_page=50`))
})

const PAST = `${C}/assignments?order_by=due_at&bucket=past&per_page=50`
const pageOf = (n) => `${BASE}${PAST}&page=${n}`
const links = (rels) => Object.entries(rels).map(([rel, n]) => `<${pageOf(n)}>; rel="${rel}"`).join(',')
const NO_MODULE = { [`${C}/modules`]: { body: [{ id: 1, items: [entry(1, 'Page', 'Welcome', { page_url: 'welcome' })] }] } }
const pastCalls = (fetch) => paths(fetch).filter((path) => path.startsWith(PAST))

test('a class with more past work than three pages hold: the newest pages are read, not the oldest', async () => {
  const september = Array.from({ length: 50 }, (_, i) => ({ id: 1000 + i, name: `September ${i}`, due_at: '2026-09-10T10:00:00Z', description: '<p>Old.</p>' }))
  const fetch = fakeFetch(course({
    ...NO_MODULE,
    // The last page is short, so the stretch before the test runs back into the page before it.
    [`${PAST}&page=7`]: { body: OLD_WORK.slice(3), link: links({ first: 1, prev: 6 }) },
    [`${PAST}&page=6`]: { body: [...september.slice(0, 5), ...OLD_WORK.slice(0, 3)], link: links({ first: 1, prev: 5, next: 7, last: 7 }) },
    [`${PAST}&page=`]: { body: september, link: links({ next: 3, last: 7 }) },
    [PAST]: { body: september, link: links({ next: 2, last: 7 }) },
  }))
  const { sources, skipped } = await canvasClient(BASE, { fetch }).studyMaterial(11, TEST, NOW)
  assert.deepEqual(skipped, [])
  assert.deepEqual(sources.filter((s) => s.kind === 'assignment').map((s) => s.title), ['Problem set 5'])
  assert.match(sources.find((s) => s.title === 'Other work in this unit').text, /Worksheet/)
  assert.deepEqual(pastCalls(fetch), [PAST, `${PAST}&page=7`, `${PAST}&page=6`], 'three requests, however long the list')
})

test('past work on two pages is read once each; without a last link, or with one that leaves Canvas, the pages are read in order', async () => {
  const old = [{ id: 1, name: 'Problem set 3', due_at: '2026-10-20T23:59:00Z', description: '<p>Before.</p>' }]
  const two = fakeFetch(course({ ...NO_MODULE, [`${PAST}&page=2`]: { body: OLD_WORK.slice(1), link: links({ prev: 1 }) }, [PAST]: { body: old, link: links({ next: 2, last: 2 }) } }))
  const read = await canvasClient(BASE, { fetch: two }).studyMaterial(11, TEST, NOW)
  assert.deepEqual(read.sources.filter((s) => s.kind === 'assignment').map((s) => s.title), ['Problem set 5'])
  assert.deepEqual(pastCalls(two), [PAST, `${PAST}&page=2`])

  for (const last of ['', ',<https://evil.example/api/v1/courses/11/assignments?page=9>; rel="last"']) {
    const fetch = fakeFetch(course({
      ...NO_MODULE,
      [`${PAST}&page=3`]: { body: OLD_WORK.slice(2), link: `<${pageOf(4)}>; rel="next"` },
      [`${PAST}&page=2`]: { body: OLD_WORK.slice(1, 2), link: `<${pageOf(3)}>; rel="next"` },
      [PAST]: { body: old, link: `<${pageOf(2)}>; rel="next"${last}` },
    }))
    const { sources } = await canvasClient(BASE, { fetch }).studyMaterial(11, TEST, NOW)
    assert.deepEqual(sources.filter((s) => s.kind === 'assignment').map((s) => s.title), ['Problem set 5'])
    assert.deepEqual(pastCalls(fetch), [PAST, `${PAST}&page=2`, `${PAST}&page=3`], 'never more than three')
    assert.ok(fetch.calls.every((call) => call.url.startsWith(BASE)))
  }
  // The newest pages failing is one part going missing, not the whole reading.
  const broken = fakeFetch(course({ ...NO_MODULE, [`${PAST}&page=7`]: { status: 500, body: 'oops' }, [PAST]: { body: old, link: links({ next: 2, last: 7 }) } }))
  const soft = await canvasClient(BASE, { fetch: broken }).studyMaterial(11, TEST, NOW)
  assert.deepEqual(soft.skipped, ['assignments'])
  assert.equal(soft.sources[0].kind, 'test')
})

test('homework for a test: since the test before it, else the three weeks before', () => {
  const ids = { assignment: '6', quiz: null }
  assert.deepEqual(pastWork(OLD_WORK, TEST, ids, NOW).map((a) => a.name), ['Worksheet', 'Problem set 5'])
  // No earlier test: three weeks back from the test's date.
  const noTest = OLD_WORK.filter((a) => a.id !== 60)
  assert.deepEqual(pastWork(noTest, TEST, ids, NOW).map((a) => a.name), ['Worksheet', 'Problem set 5'])
  assert.deepEqual(pastWork(noTest, { ...TEST, dueAt: '2026-11-09T09:00:00Z' }, ids, NOW).map((a) => a.name), ['Problem set 3'])
  // Nothing since a quiz yesterday: the three weeks still give something to go on.
  const quizYesterday = [...OLD_WORK, { id: 9, name: 'Checkpoint', quiz_id: 5, due_at: '2026-11-17T09:00:00Z' }]
  assert.deepEqual(pastWork(quizYesterday, TEST, ids, NOW).map((a) => a.name), ['Worksheet', 'Problem set 5'])
  // Never more than eight.
  const lots = Array.from({ length: 12 }, (_, i) => ({ id: 100 + i, name: `Homework ${i}`, due_at: `2026-11-${String(i + 5).padStart(2, '0')}T10:00:00Z` }))
  assert.equal(pastWork(lots, TEST, ids, NOW).length, 8)
  assert.deepEqual(pastWork(null, TEST, ids, NOW), [])
})

test('a part Canvas won’t share is named and the rest still comes back', async () => {
  // The Modules tab is hidden (403) and the syllabus is gone (404).
  const { [`${C}?include[]=syllabus_body`]: gone, ...rest } = course({ [`${C}/assignments?`]: { body: OLD_WORK }, [`${C}/modules`]: { status: 403, body: { status: 'unauthorized' } } })
  const { sources, skipped } = await canvasClient(BASE, { fetch: fakeFetch(rest) }).studyMaterial(11, TEST, NOW)
  assert.deepEqual(skipped.sort(), ['modules', 'syllabus'])
  assert.deepEqual(sources.map((s) => s.title), ['Unit 5 test', 'Problem set 5', 'Other work in this unit', 'Newer', 'Older'])
  // One locked page leaves only that page out.
  const locked = fakeFetch(course({ [`${C}/pages/review`]: { status: 403, body: {} } }))
  const partly = await canvasClient(BASE, { fetch: locked }).studyMaterial(11, TEST, NOW)
  assert.deepEqual(partly.skipped, ['pages'])
  assert.deepEqual(partly.sources.slice(0, 3).map((s) => s.title), ['Unit 5 test', 'Problem set 6', '5.1 The unit circle'])
  // Nothing readable at all is not an error: the guide is then written from the test's name.
  const nothing = await canvasClient(BASE, { fetch: fakeFetch({}) }).studyMaterial(11, TEST, NOW)
  assert.deepEqual({ ...nothing, skipped: nothing.skipped.sort() }, { sources: [], skipped: ['announcements', 'assignments', 'modules', 'syllabus', 'test'], files: [] })
})

test('being logged out, a busy Canvas or no connection is reported, not skipped over', async () => {
  const loggedOut = fakeFetch(course({ [`${C}/modules`]: { status: 401, body: {} } }))
  await assert.rejects(canvasClient(BASE, { fetch: loggedOut }).studyMaterial(11, TEST, NOW), (e) => e instanceof CanvasError && e.kind === 'login')
  const busy = fakeFetch(course({ '/api/v1/announcements': { status: 403, body: '403 Forbidden (Rate Limit Exceeded)\n' } }))
  await assert.rejects(canvasClient(BASE, { fetch: busy }).studyMaterial(11, TEST, NOW), (e) => e.kind === 'busy')
  const offline = async () => { throw new TypeError('failed') }
  await assert.rejects(canvasClient(BASE, { fetch: offline }).studyMaterial(11, TEST, NOW), (e) => e.kind === 'network')
  // A course number that isn't one never reaches Canvas.
  const fetch = fakeFetch(course())
  for (const bad of ['11/../12', -2, null, 'abc']) await assert.rejects(canvasClient(BASE, { fetch }).studyMaterial(bad, TEST, NOW), CanvasError)
  assert.equal(fetch.calls.length, 0)
})

test('a quiz is read by its quiz number, an assignment by its assignment number', async () => {
  const quizRoutes = {
    [`${C}/quizzes/6/questions`]: { body: [{ question_text: 'never read' }] },
    [`${C}/quizzes/6`]: { body: { id: 6, assignment_id: 300, description: '<p>Chapter 7.</p>', question_count: 20, time_limit: 25 } },
    [`${C}/assignments/6`]: { body: { id: 6, name: 'Essay', description: '<p>Write it.</p>' } },
    [`${C}/assignments?`]: { body: [] },
    [`${C}/modules`]: { body: [{ id: 2, items: [entry(1, 'Page', 'Notes', { page_url: 'notes' }), entry(2, 'Assignment', 'Essay', { content_id: 6 }), entry(3, 'Page', 'More notes', { page_url: 'more' }), entry(4, 'Quiz', 'Quiz 3', { content_id: 6 })] }] },
    [`${C}/pages/`]: { body: { body: '<p>Notes.</p>' } },
    '/api/v1/announcements': { body: [] },
  }
  const fetch = fakeFetch(quizRoutes)
  const quiz = { id: 'quiz-6', type: 'quiz', title: 'Quiz 3', dueAt: '2026-11-21T09:00:00Z', courseId: 11, plannableId: 6 }
  const { sources } = await canvasClient(BASE, { fetch }).studyMaterial(11, quiz, NOW)
  assert.equal(sources[0].text, 'Chapter 7.\n\n20 questions. Time limit: 25 minutes.')
  assert.deepEqual(sources.slice(1).map((s) => s.title), ['More notes', 'Essay', 'Notes'])
  const asked = paths(fetch)
  assert.ok(asked.includes(`${C}/quizzes/6`))
  assert.ok(!asked.some((path) => path.includes('questions')))
  assert.ok(!asked.includes(`${C}/assignments/300`)) // the quiz already said what the test is

  // An assignment that is really a classic quiz: the assignment first, then its quiz.
  const linked = fakeFetch({
    [`${C}/assignments/6`]: { body: { id: 6, quiz_id: 44, description: '<p>Chapter 7.</p>' } },
    [`${C}/quizzes/44`]: { body: { id: 44, description: '<p>Chapter 7.</p>', question_count: 10 } },
    [`${C}/modules`]: { body: [{ id: 2, items: [entry(1, 'Page', 'Notes', { page_url: 'notes' }), entry(2, 'Quiz', 'Unit 5 test', { content_id: 44 })] }] },
    [`${C}/pages/`]: { body: { body: '<p>Notes.</p>' } },
  })
  const viaAssignment = await canvasClient(BASE, { fetch: linked }).studyMaterial(11, TEST, NOW)
  assert.equal(viaAssignment.sources[0].text, 'Chapter 7.\n\n10 questions.')
  assert.deepEqual(viaAssignment.sources.map((s) => s.title), ['Unit 5 test', 'Notes'])
  assert.deepEqual(paths(linked).slice(0, 2), [`${C}/assignments/6`, `${C}/quizzes/44`])

  // Work stored before the ids were kept still works: they come from its id.
  const old = fakeFetch(quizRoutes)
  await canvasClient(BASE, { fetch: old }).studyMaterial(11, { id: 'quiz-6', type: 'quiz', title: 'Quiz 3', dueAt: quiz.dueAt }, NOW)
  assert.ok(paths(old).includes(`${C}/quizzes/6`))
})

test('the syllabus is only searched for what the test’s title is about', () => {
  assert.equal(subjectPattern('Test'), null)
  assert.equal(subjectPattern('Final exam review'), null)
  const unit = subjectPattern('Unit 5 Test')
  assert.ok(unit.test('unit 5: trig') && unit.test('Unit5') && !unit.test('Unit 50') && !unit.test('Every unit has a test') && !unit.test('5 points'))
  const named = subjectPattern('Quiz: The Constitution')
  assert.ok(named.test('We read the Constitution in week 3.') && !named.test('Quiz every Friday.') && !named.test('constitutional'))
  assert.equal(syllabusParts('<div><p>Rules.</p><ul><li>Week 3: the Constitution</li><li>Week 4: the Civil War</li></ul></div>', named), '- Week 3: the Constitution')
  assert.equal(syllabusParts(null, named), '')
})

// ---- PDFs from the unit -----------------------------------------------------------------

const pdfInfo = (id, extra = {}) => ({ id, display_name: `File ${id}.pdf`, 'content-type': 'application/pdf', size: 1000 + id, url: `${BASE}/files/${id}/download?download_frd=1`, ...extra })

test('study material lists the unit’s readable PDFs, nearest the test first, at most six, and still names every file', async () => {
  const files = [
    ...Array.from({ length: 8 }, (_, i) => entry(i + 1, 'File', `Unit file ${i + 1}`, { content_id: 70 + i + 1 })),
    entry(20, 'Assignment', 'Unit 5 test', { content_id: 6 }),
  ]
  const fetch = fakeFetch(course({
    [`${C}/modules`]: { body: [{ id: 2, items: files }] },
    [`${C}/files/78`]: { body: pdfInfo(78) }, // nearest
    [`${C}/files/77`]: { body: pdfInfo(77, { 'content-type': 'application/vnd.ms-powerpoint' }) }, // slides: named only
    [`${C}/files/76`]: { body: pdfInfo(76, { locked_for_user: true }) },
    [`${C}/files/75`]: { body: pdfInfo(75, { size: PDF_MAX_BYTES + 1, hidden_for_user: true }) },
    [`${C}/files/74`]: { status: 404, body: {} }, // a file Canvas won't describe is only left out
    [`${C}/files/73`]: { body: pdfInfo(73, { size: PDF_MAX_BYTES }) },
    [`${C}/files/72`]: { body: pdfInfo(72) }, // the seventh and eighth: never asked about
    [`${C}/files/71`]: { body: pdfInfo(71) },
  }))
  const { sources, skipped, files: pdfs } = await canvasClient(BASE, { fetch }).studyMaterial(11, TEST, NOW)
  assert.deepEqual(skipped, [])
  assert.deepEqual(pdfs, [{ id: '78', name: 'File 78.pdf', size: 1078 }, { id: '73', name: 'File 73.pdf', size: PDF_MAX_BYTES }])
  const asked = paths(fetch).filter((path) => path.includes('/files/'))
  assert.deepEqual(asked.map((path) => path.split('/').pop()).sort(), ['73', '74', '75', '76', '77', '78'])
  assert.equal(sources.find((s) => s.title === 'Files in this unit').text.split('\n').length, 8)
  assert.ok(readablePdf(pdfInfo(1)))
  for (const extra of [{ hidden_for_user: true }, { locked_for_user: true }, { size: 0 }, { size: PDF_MAX_BYTES + 1 }, { 'content-type': 'image/png' }]) assert.ok(!readablePdf(pdfInfo(1, extra)), JSON.stringify(extra))
})

/** A response as fetch gives it after redirects: `url` is where it ended up. */
const landed = (url, body, init = {}) => {
  const response = new Response(body, init)
  Object.defineProperty(response, 'url', { value: url })
  return response
}
const pdfBytes = (n = 64) => {
  const bytes = new Uint8Array(n).fill(0x20)
  bytes.set([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]) // %PDF-1.4
  return bytes
}
const STORE = 'https://inst-fs-iad-prod.inscloudgate.net/files/abc/unit5.pdf?token=t'

/** Canvas describing file 77 as `info`, and its download link answering with `download(init)`. */
function fileFetch(info, download) {
  const calls = []
  const fn = async (url, init) => {
    calls.push({ url, init })
    if (url === `${BASE}/api/v1/courses/11/files/77`) return typeof info === 'function' ? info() : new Response('while(1);' + JSON.stringify(info))
    if (url.startsWith(`${BASE}/files/77/download`)) return download(init)
    return new Response('nope', { status: 404 })
  }
  fn.calls = calls
  return fn
}
const kindOf = (promise, kind) => assert.rejects(promise, (e) => e instanceof CanvasError && e.kind === kind)

test('downloading a PDF follows Canvas’s redirect to the file store and sends the bytes as base64', async () => {
  const bytes = pdfBytes()
  const fetch = fileFetch(pdfInfo(77, { display_name: 'Unit 5 notes.pdf' }), () => landed(STORE, bytes, { headers: { 'Content-Length': String(bytes.length) } }))
  const file = await canvasClient(BASE, { fetch }).studyFile(11, 77)
  assert.deepEqual(file, { name: 'Unit 5 notes.pdf', mediaType: 'application/pdf', data: Buffer.from(bytes).toString('base64'), size: bytes.length })
  const download = fetch.calls[1]
  assert.equal(download.init.redirect, 'follow')
  assert.equal(download.init.credentials, 'include')
  assert.equal(fetch.calls[0].init.redirect, 'manual') // the details still come through the usual reader
  assert.deepEqual(FILES_ORIGINS, ['https://*.inscloudgate.net/*'])
  // A school's own Canvas server keeps files on itself.
  const own = fileFetch(pdfInfo(77), () => landed(`${BASE}/files/77/download?download_frd=1`, pdfBytes()))
  assert.equal((await canvasClient(BASE, { fetch: own }).studyFile(11, 77)).size, 64)
})

test('a PDF from anywhere but Canvas or its file store is refused', async () => {
  await kindOf(canvasClient(BASE, { fetch: fileFetch(pdfInfo(77), () => landed('https://evil.example/unit5.pdf', pdfBytes())) }).studyFile(11, 77), 'unavailable')
  await kindOf(canvasClient(BASE, { fetch: fileFetch(pdfInfo(77), () => landed('http://x.inscloudgate.net/a.pdf', pdfBytes())) }).studyFile(11, 77), 'unavailable')
  await kindOf(canvasClient(BASE, { fetch: fileFetch(pdfInfo(77), () => landed('https://inscloudgate.net.evil.example/a.pdf', pdfBytes())) }).studyFile(11, 77), 'unavailable')
  // The download link itself must be on the Canvas site.
  const elsewhere = fileFetch(pdfInfo(77, { url: STORE }), () => assert.fail('not downloaded'))
  await kindOf(canvasClient(BASE, { fetch: elsewhere }).studyFile(11, 77), 'unavailable')
  assert.equal(elsewhere.calls.length, 1)
  assert.ok(allowedFileUrl(STORE, BASE))
  assert.ok(!allowedFileUrl('not a url', BASE))
})

test('a file that isn’t a PDF, or is locked, is refused', async () => {
  await kindOf(canvasClient(BASE, { fetch: fileFetch(pdfInfo(77), () => landed(STORE, '<html>Log in</html>')) }).studyFile(11, 77), 'not-pdf')
  await kindOf(canvasClient(BASE, { fetch: fileFetch(pdfInfo(77), () => landed(STORE, '')) }).studyFile(11, 77), 'not-pdf')
  await kindOf(canvasClient(BASE, { fetch: fileFetch(pdfInfo(77, { 'content-type': 'text/plain' }), () => assert.fail()) }).studyFile(11, 77), 'not-pdf')
  await kindOf(canvasClient(BASE, { fetch: fileFetch(pdfInfo(77, { locked_for_user: true }), () => assert.fail()) }).studyFile(11, 77), 'unavailable')
  await kindOf(canvasClient(BASE, { fetch: fileFetch(() => new Response('{}', { status: 404 }), () => assert.fail()) }).studyFile(11, 77), 'unavailable')
  await kindOf(canvasClient(BASE, { fetch: fileFetch(pdfInfo(77), () => landed(STORE, 'gone', { status: 403 })) }).studyFile(11, 77), 'unavailable')
  await kindOf(canvasClient(BASE, { fetch: fileFetch(pdfInfo(77), () => assert.fail()) }).studyFile(11, 'x'), 'bad')
})

test('a PDF over 10 MB is refused, by its details, its header, or once its bytes go past the cap', async () => {
  await kindOf(canvasClient(BASE, { fetch: fileFetch(pdfInfo(77, { size: PDF_MAX_BYTES + 1 }), () => assert.fail()) }).studyFile(11, 77), 'too-big')
  const byHeader = fileFetch(pdfInfo(77), () => landed(STORE, pdfBytes(), { headers: { 'Content-Length': String(PDF_MAX_BYTES + 1) } }))
  await kindOf(canvasClient(BASE, { fetch: byHeader }).studyFile(11, 77), 'too-big')
  // No length given: reading stops at the first megabyte past the cap, however much more the server would send.
  let pulled = 0
  const endless = new ReadableStream({
    pull(controller) {
      pulled++
      controller.enqueue(pulled === 1 ? pdfBytes(1_000_000) : new Uint8Array(1_000_000))
    },
  })
  await kindOf(canvasClient(BASE, { fetch: fileFetch(pdfInfo(77), () => landed(STORE, endless)) }).studyFile(11, 77), 'too-big')
  assert.ok(pulled <= 12, String(pulled))
})

test('downloading a PDF says when the student is logged out, offline, or Chrome hasn’t given access to the file store', async () => {
  await kindOf(canvasClient(BASE, { fetch: fileFetch(() => new Response('{}', { status: 401 }), () => assert.fail()) }).studyFile(11, 77), 'login')
  await kindOf(canvasClient(BASE, { fetch: fileFetch(pdfInfo(77), () => landed(`${BASE}/login/canvas`, '<html>Log in</html>')) }).studyFile(11, 77), 'login')
  await kindOf(canvasClient(BASE, { fetch: fileFetch(pdfInfo(77), () => landed(STORE, 'no', { status: 401 })) }).studyFile(11, 77), 'login')
  const refused = () => fileFetch(pdfInfo(77), () => Promise.reject(new TypeError('Failed to fetch')))
  let asked = null
  const without = async (origins) => ((asked = origins), false)
  await kindOf(canvasClient(BASE, { fetch: refused() }).studyFile(11, 77, { hasOrigins: without }), 'permission')
  assert.deepEqual(asked, FILES_ORIGINS)
  await kindOf(canvasClient(BASE, { fetch: refused() }).studyFile(11, 77, { hasOrigins: async () => true }), 'network')
  await kindOf(canvasClient(BASE, { fetch: async () => Promise.reject(new TypeError('offline')) }).studyFile(11, 77), 'network')
})

test('base64 of a few megabytes, without running out of stack', () => {
  const bytes = new Uint8Array(3_000_001)
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31) & 255
  assert.equal(toBase64(bytes), Buffer.from(bytes).toString('base64'))
  assert.equal(toBase64(bytes.buffer), Buffer.from(bytes).toString('base64'))
  assert.equal(toBase64(new Uint8Array(0)), '')
})
