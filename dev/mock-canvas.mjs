// A fake Canvas for local testing and demos. Made-up student, classes and work.
// Like real Canvas, it uses a browser session: visit /login first (which sets a
// cookie), and API answers are prefixed with "while(1);".
//
//   npm run mock-canvas        then connect the extension to http://localhost:9009
import { createServer } from 'node:http'
import { sampleFor } from './sample-grades.js'
import { minimalPdf } from '../src/lib/demo.js'

const PORT = Number(process.env.PORT ?? 9009)
const hours = (h) => new Date(Date.now() + h * 3_600_000).toISOString()
// Due later today even when the test runs late in the evening.
const today = (h) => new Date(Math.min(Date.now() + h * 3_600_000, new Date().setHours(23, 59, 0, 0))).toISOString()
export const item = (id, type, course, title, due, points, submissions = false) => ({
  plannable_type: type, plannable_id: id, course_id: 11, context_name: course, html_url: `/courses/11/assignments/${id}`,
  submissions, plannable: { title, due_at: due, points_possible: points },
})

export const ITEMS = [
  item(1, 'assignment', 'AP Biology', 'Cell respiration lab report', hours(-20), 30, { missing: true }),
  item(2, 'quiz', 'Intro to Machine Learning', 'Quiz 3: Neural network structure', today(1.5), 20),
  item(3, 'assignment', 'AP US History', 'DBQ: Causes of the Civil War', today(3), 50),
  item(4, 'assignment', 'AP Biology', 'Reading notes: Chapter 9', today(2), 10, { submitted: true }),
  item(5, 'assignment', 'Intro to Machine Learning', 'Problem set 4: Backpropagation', hours(60), 40),
  item(6, 'assignment', 'Precalculus', 'Unit 5 test', hours(100), 100),
  item(9, 'quiz', 'Precalculus', 'Quiz 2: Unit circle', hours(-30), 20), // already happened: never shown
  { plannable_type: 'announcement', plannable_id: 7, plannable: { title: 'Welcome back' } },
]

// ---- what the study guide reads -------------------------------------------------------
// One test has material behind it: "Unit 5 test" (assignment 6, in course 11 like every item above).
// Its module holds the test before it, two pages, a file and a problem set, then the test itself.

const STUDY_COURSE = 11
const STUDY_PAGES = {
  'the-unit-circle': {
    title: '5.1 The unit circle',
    body: '<h2>The unit circle</h2><p>A point on the unit circle at angle &theta; is (cos &theta;, sin &theta;).</p><ul><li>&pi;/6: (&radic;3/2, 1/2)</li><li>&pi;/4: (&radic;2/2, &radic;2/2)</li><li>&pi;/3: (1/2, &radic;3/2)</li></ul><p>Use reference angles and the sign of each quadrant for the rest.</p>',
  },
  'graphing-sine-and-cosine': {
    title: '5.2 Graphing sine and cosine',
    body: '<p>For y = a sin(bx) + d: the amplitude is |a|, the period is 2&pi; &divide; |b|, and the midline is y = d.</p><p>A negative a flips the graph over its midline.</p>',
  },
}
const STUDY_ASSIGNMENTS = {
  6: { id: 6, name: 'Unit 5 test', points_possible: 100, description: '<p>Covers sections 5.1 to 5.4: the unit circle, graphs of sine and cosine, the basic identities, and solving trig equations.</p><p>Part 1 is without a calculator. Show your work on every problem.</p>' },
  61: { id: 61, name: 'Problem set 6: Trig identities', points_possible: 20, description: '<p>Simplify each expression using the Pythagorean, quotient and reciprocal identities.</p><p>Then solve each equation for 0 &le; x &lt; 2&pi;.</p>' },
  60: { id: 60, name: 'Unit 4 test', points_possible: 100, description: '<p>Exponential and logarithmic functions.</p>' },
}
const moduleItem = (id, position, type, title, extra = {}) => ({ id, position, type, title, module_id: 501, ...extra })
const STUDY_MODULES = [
  { id: 500, position: 1, name: 'Start here', items: [moduleItem(900, 1, 'Page', 'Welcome', { page_url: 'welcome' })] },
  {
    id: 501, position: 2, name: 'Unit 5: Trigonometric functions',
    items: [
      moduleItem(901, 1, 'Assignment', 'Unit 4 test', { content_id: 60 }),
      moduleItem(902, 2, 'Page', '5.1 The unit circle', { page_url: 'the-unit-circle' }),
      moduleItem(903, 3, 'Page', '5.2 Graphing sine and cosine', { page_url: 'graphing-sine-and-cosine' }),
      moduleItem(904, 4, 'File', 'Unit 5 formula sheet.pdf', { content_id: 77 }),
      moduleItem(907, 4.5, 'File', 'Unit 5 slides.pptx', { content_id: 78 }),
      moduleItem(905, 5, 'Assignment', 'Problem set 6: Trig identities', { content_id: 61 }),
      moduleItem(906, 6, 'Assignment', 'Unit 5 test', { content_id: 6 }),
    ],
  },
]
const STUDY_SYLLABUS =
  '<h2>Precalculus</h2><p>Late work loses 10% a day.</p><p>Unit 4: Exponential and logarithmic functions.</p><p>Unit 5: Trigonometric functions. The unit circle, graphs of sine and cosine, identities, equations.</p><p>Bring a pencil every day.</p>'

// The unit's files. Like real Canvas, a file's `url` is a download link on the Canvas site that redirects to where
// the bytes are kept (on Instructure's own sites that is another host; here it is another path on this server).
const STUDY_PDF = minimalPdf('Unit 5 formula sheet: sin^2 x + cos^2 x = 1. Period of sin(bx) is 2 pi / |b|.')
const STUDY_FILES = {
  77: { id: 77, display_name: 'Unit 5 formula sheet.pdf', filename: 'unit-5-formula-sheet.pdf', 'content-type': 'application/pdf', size: STUDY_PDF.length },
  78: { id: 78, display_name: 'Unit 5 slides.pptx', filename: 'unit-5-slides.pptx', 'content-type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation', size: 48_000 },
}
const fileInfo = (id, origin) => STUDY_FILES[id] && { ...STUDY_FILES[id], url: `${origin}/files/${id}/download?download_frd=1&verifier=mock`, locked_for_user: false, hidden_for_user: false }

/** The answer to one of the study guide's questions about the course, or undefined when this fake Canvas has nothing there. */
function studyAnswer(url) {
  const file = url.pathname.match(/^\/api\/v1\/courses\/(\d+)\/files\/(\d+)$/)
  if (file) return Number(file[1]) === STUDY_COURSE ? fileInfo(file[2], url.origin) : undefined
  if (url.pathname === '/api/v1/announcements') {
    if (!url.searchParams.getAll('context_codes[]').includes(`course_${STUDY_COURSE}`)) return []
    return [{ id: 301, title: 'Unit 5 test: what to review', posted_at: hours(-26), message: '<p>The test covers everything since the unit 4 test. Redo problem sets 4 to 6 and know the unit circle by heart.</p>' }]
  }
  const match = url.pathname.match(/^\/api\/v1\/courses\/(\d+)\/(assignments|modules|pages)(?:\/([^/]+))?$/)
  if (!match || Number(match[1]) !== STUDY_COURSE) return undefined
  const [, , kind, id] = match
  if (kind === 'modules') return id ? undefined : STUDY_MODULES
  if (kind === 'pages') return STUDY_PAGES[id] ? { url: id, updated_at: hours(-150), ...STUDY_PAGES[id] } : undefined
  const due = { 6: hours(100), 61: hours(-20), 60: hours(-600) }
  const assignments = Object.values(STUDY_ASSIGNMENTS).map((a) => ({ ...a, course_id: STUDY_COURSE, due_at: due[a.id] }))
  if (id) return assignments.find((a) => String(a.id) === id)
  // The list is only asked for with bucket=past.
  return assignments.filter((a) => Date.parse(a.due_at) < Date.now())
}

export async function startMockCanvas(port = PORT) {
  const handler = (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`)
    const loggedIn = /canvas_session=1/.test(req.headers.cookie ?? '')
    const json = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end('while(1);' + JSON.stringify(body))
    }
    if (url.pathname === '/login') {
      res.writeHead(200, { 'Set-Cookie': 'canvas_session=1; Path=/; HttpOnly', 'Content-Type': 'text/html' })
      return res.end('<h1>Fake Canvas</h1><p>You are now logged in as Alex Rivera.</p>')
    }
    if (url.pathname === '/logout') {
      res.writeHead(200, { 'Set-Cookie': 'canvas_session=; Path=/; Max-Age=0', 'Content-Type': 'text/html' })
      return res.end('<p>Logged out.</p>')
    }
    // A file's download link: logged in, it redirects to the stored bytes; logged out, to the login page.
    const download = url.pathname.match(/^\/files\/(\d+)\/download$/)
    if (download) {
      res.writeHead(302, { Location: loggedIn && STUDY_FILES[download[1]] ? `/file-store/${download[1]}` : '/login' })
      return res.end()
    }
    if (url.pathname === '/file-store/77') {
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': STUDY_PDF.length })
      return res.end(STUDY_PDF)
    }
    if (url.pathname.startsWith('/api/v1/')) {
      if (!loggedIn) return json(401, { errors: [{ message: 'user authorization required' }] })
      if (url.pathname === '/api/v1/users/self') return json(200, { id: 1, name: 'Alex Rivera', short_name: 'Alex' })
      if (url.pathname === '/api/v1/courses') {
        return json(200, [
          { id: 11, name: 'AP Biology', course_code: 'BIO-401', enrollments: [{ type: 'student', computed_current_score: 92.4, computed_current_grade: 'A-' }] },
          { id: 12, name: 'Intro to Machine Learning', course_code: 'CS-310', enrollments: [{ type: 'student', computed_current_score: 96.2, computed_current_grade: 'A' }] },
          { id: 13, name: 'AP US History', course_code: 'HIST-402', enrollments: [{ type: 'student', computed_current_score: 88.5, computed_current_grade: 'B+' }] },
          { id: 16, name: 'Sophomores', course_code: 'SOPH', enrollments: [{ type: 'student' }] },
          { id: 15, name: 'Beginning Band', course_code: 'MUS-101', enrollments: [{ type: 'student' }] },
          { id: 14, name: 'Precalculus', course_code: 'MATH-305', enrollments: [{ type: 'student', computed_current_score: 84.1, computed_current_grade: 'B' }] },
          // A class whose teacher counts an 80 as an A, with no cutoffs shared.
          { id: 18, name: 'Physics', course_code: 'PHYS-201', enrollments: [{ type: 'student', computed_current_score: 81, computed_current_grade: 'A' }] },
        ])
      }
      if (url.pathname === '/api/v1/planner/items') return json(200, ITEMS)
      const course = url.pathname.match(/^\/api\/v1\/courses\/(\d+)(\/assignment_groups)?$/)
      // The syllabus is only sent when asked for, as on real Canvas.
      const syllabus = course && !course[2] && Number(course[1]) === STUDY_COURSE && url.searchParams.getAll('include[]').includes('syllabus_body')
      if (course) return json(200, course[2] ? sampleFor(course[1]).groups : { id: Number(course[1]), ...sampleFor(course[1]).course, ...(syllabus ? { syllabus_body: STUDY_SYLLABUS } : {}) })
      const study = studyAnswer(url)
      if (study !== undefined) return json(200, study)
      return json(404, {})
    }
    // Any other page stands in for "a distracting site" in tests.
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end(`<title>Distraction</title><h1 id="distraction">Endless feed</h1>`)
  }
  // "localhost" can mean IPv4 or IPv6 depending on the browser, so listen on both loopback addresses (and nothing else).
  const servers = []
  for (const host of ['127.0.0.1', '::1']) {
    const server = createServer(handler)
    const up = await new Promise((resolve) => server.once('error', () => resolve(false)).listen(port, host, () => resolve(true)))
    if (up) servers.push(server)
  }
  return { close: () => servers.forEach((s) => s.close()) }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await startMockCanvas()
  console.log(`Fake Canvas on http://localhost:${PORT}  (open /login first)`)
}
