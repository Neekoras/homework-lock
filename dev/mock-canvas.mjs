// A fake Canvas for local testing and demos. Made-up student, classes and work.
// Like real Canvas, it uses a browser session: visit /login first (which sets a
// cookie), and API answers are prefixed with "while(1);".
//
//   npm run mock-canvas        then connect the extension to http://localhost:9009
import { createServer } from 'node:http'
import { sampleFor } from './sample-grades.js'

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
      if (course) return json(200, course[2] ? sampleFor(course[1]).groups : { id: Number(course[1]), ...sampleFor(course[1]).course })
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
