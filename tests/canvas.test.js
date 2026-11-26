import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CanvasError, canvasClient, isTest, nextPage, normalizeBaseUrl, normalizeItem, parseCanvasJson } from '../src/lib/canvas.js'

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
  await assert.rejects(loggedOut.profile(), (e) => e.kind === 'login' && /not logged in/.test(e.message))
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
    { id: 1, name: 'AP Biology', courseCode: 'BIO-401', score: 92.4, grade: 'A-' },
    { id: 2, name: 'Homeroom', courseCode: 'HR', score: null, grade: null },
  ])
  const broken = canvasClient(BASE, { fetch: fakeFetch({}) })
  assert.deepEqual(await broken.courses(), [])
})
