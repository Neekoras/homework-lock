import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEMO_CANVAS, DEMO_COURSE_NAMES, demoCourses, demoGrades, demoItems, demoRefresh, demoStudyFile, demoStudyGuide, demoStudyMaterial, disconnectPatch, minimalPdf, enterDemo, leaveDemo, startDemo } from '../src/lib/demo.js'
import { DEFAULT_MODEL, checkGuide, planSessions } from '../src/lib/study.js'
import { calculateGrade, finalWith, gpa, letterFor, solveTarget } from '../src/lib/grades.js'
import { groupOf } from '../src/lib/lock.js'
import { studyView, viewOf } from '../src/lib/store.js'

const NOW = new Date(2026, 10, 18, 15, 0) // Wed 18 Nov 2026, 3:00 pm local
const DAY = 86_400_000

/** What storage holds after a `{ set, remove }` patch is applied, the way the worker applies it. */
function applyPatch(raw, { remove, set }) {
  const next = { ...raw, ...set }
  for (const key of remove) delete next[key]
  return next
}
const applyLeave = (raw) => applyPatch(raw, leaveDemo(raw))
/** Storage after pressing "Try it with sample data". */
const started = (raw, now = NOW) => ({ ...raw, ...startDemo(raw, now) })

test('sample work: unique ids, the shape Canvas work has, and no links to open', () => {
  const items = demoItems(NOW)
  assert.ok(items.length >= 10 && items.length <= 14)
  assert.equal(new Set(items.map((i) => i.id)).size, items.length)
  for (const item of items) {
    assert.deepEqual(Object.keys(item).sort(), ['course', 'courseId', 'dueAt', 'id', 'isTest', 'plannableId', 'points', 'status', 'title', 'type', 'typeLabel', 'url'])
    assert.equal(item.url, null)
    assert.ok(DEMO_COURSE_NAMES.includes(item.course), item.course)
    assert.ok(!Number.isNaN(Date.parse(item.dueAt)))
  }
})

test('sample work covers late, today, tomorrow, a test this week, later, and done', () => {
  const items = demoItems(NOW)
  const open = items.filter((i) => i.status !== 'done')
  const groups = open.map((i) => groupOf(i, NOW))
  assert.equal(groups.filter((g) => g === 'Overdue').length, 1)
  assert.ok(groups.filter((g) => g === 'Today').length >= 2)
  assert.ok(groups.filter((g) => g === 'Tomorrow').length >= 1)
  assert.ok(groups.includes('Later'))
  assert.equal(items.filter((i) => i.status === 'done').length, 2)
  const test = items.find((i) => i.isTest && i.type !== 'quiz')
  const days = (Date.parse(test.dueAt) - NOW.getTime()) / DAY
  assert.ok(days > 0 && days < 7)
})

test('every due date moves with the clock', () => {
  const later = new Date(NOW.getTime() + 9 * DAY)
  const before = demoItems(NOW)
  const after = demoItems(later)
  assert.deepEqual(after.map((i) => i.id), before.map((i) => i.id))
  // Nine days on, give or take the hour a clock change adds or removes.
  const moved = (from, to) => assert.ok(Math.abs(to - from - 9 * DAY) <= 3_600_000)
  before.forEach((item, i) => moved(Date.parse(item.dueAt), Date.parse(after[i].dueAt)))
  const due = (book) => book.groups.flatMap((g) => g.assignments.map((a) => Date.parse(a.dueAt)))
  for (const course of demoCourses(NOW)) {
    const then = due(demoGrades(course.id, later))
    due(demoGrades(course.id, NOW)).forEach((ms, i) => moved(ms, then[i]))
  }
})

test('every class has a gradebook the grade maths can run on', () => {
  const courses = demoCourses(NOW)
  assert.equal(courses.length, 5)
  assert.equal(new Set(courses.map((c) => c.id)).size, 5)
  const assignmentIds = []
  for (const course of courses) {
    const book = demoGrades(course.id, NOW)
    assert.ok(book, course.name)
    assignmentIds.push(...book.groups.flatMap((g) => g.assignments.map((a) => a.id)))
    const grade = calculateGrade(book.groups, book.weighted)
    assert.ok(Number.isFinite(grade.percent) && grade.percent > 50 && grade.percent <= 100, course.name)
    assert.ok(grade.remaining > 0, `${course.name} has work still to come`)
    for (const rate of [0, 0.5, 1]) assert.ok(Number.isFinite(finalWith(grade, rate)), course.name)
    assert.doesNotThrow(() => solveTarget(grade, 90))
    assert.ok(!JSON.stringify(solveTarget(grade, 90)).includes('NaN'))
    // The class list shows the same number the gradebook works out to.
    assert.ok(Math.abs(course.score - grade.percent) < 0.01)
    assert.equal(course.grade, letterFor(course.score, book.scheme))
  }
  assert.equal(new Set(assignmentIds).size, assignmentIds.length)
  assert.ok(Number.isFinite(gpa(courses).unweighted))
  assert.equal(demoGrades(12345, NOW), null)
})

test('the sample has a weighted class with a dropped score, a points class, and a class where 80 is an A', () => {
  const books = demoCourses(NOW).map((c) => ({ course: c, book: demoGrades(c.id, NOW) }))
  const dropper = books.find(({ book }) => book.weighted && book.groups.some((g) => g.rules.dropLowest === 1))
  assert.ok(dropper)
  assert.equal(calculateGrade(dropper.book.groups, true).groups.flatMap((g) => g.dropped).length, 1)
  assert.ok(books.some(({ book }) => !book.weighted && !book.scheme))
  const own = books.find(({ book }) => book.scheme && letterFor(80, book.scheme) === 'A')
  assert.ok(own)
  assert.equal(own.course.grade, 'A')
  assert.ok(own.course.score < 90)
})

test('the view of the sample is connected, flagged, and shows work keeping sites blocked', () => {
  const view = viewOf(enterDemo(NOW), NOW)
  assert.equal(view.demo, true)
  assert.equal(view.connected, true)
  assert.equal(view.canvas.shortName, 'Sam')
  assert.equal(view.lock.reason, 'locked')
  assert.equal(view.lock.blocking.length, 3)
  assert.equal(view.courses.length, 5)
  assert.equal(view.inbox.length, 2)
  assert.equal(viewOf({}, NOW).demo, false)
})

test('a refresh in the sample only rewrites work and grades, never the flag or the student’s ticks', () => {
  const patch = demoRefresh(NOW)
  assert.deepEqual(Object.keys(patch).sort(), ['courses', 'fetchedAt', 'gradeData', 'items', 'lastError'])
  assert.equal(patch.fetchedAt, NOW.getTime())
  assert.deepEqual(Object.keys(patch.gradeData).sort(), demoCourses(NOW).map((c) => String(c.id)).sort())
})

test('entering then leaving the sample on a fresh install leaves nothing behind', () => {
  const state = started({})
  assert.equal(state.demo, true)
  assert.deepEqual(state.canvas, DEMO_CANVAS)
  assert.deepEqual(state.beforeDemo, {})
  assert.deepEqual(applyLeave(state), {})
  // The worker's own note of whether sites are blocked is neither put aside nor put back.
  assert.deepEqual(applyLeave({ ...started({ wasLocked: true }), wasLocked: false }), { wasLocked: false })
})

/** A student with their own tasks, history and settings, and a real class named like a sample one. */
const REAL = {
  settings: { theme: 'light', palette: 'paper', sites: ['example.com'], mutedCourses: ['Homeroom'], blockStyle: 'block', syncEnabled: true },
  customTasks: [{ id: 'custom-1', title: 'Pack gym bag', isCustom: true, course: 'Personal' }],
  manualDone: { 'custom-1': '2026-11-18' },
  doneAt: { 'custom-1': 2 },
  estimates: { 'custom-1': 15 },
  gradePrefs: { 'AP Biology': { target: 'A' }, 'US History': { level: 'honors' } },
  focusLog: { day: '2026-11-18', sessions: 1, minutes: 25 },
  focusHistory: { '2026-11-17': { sessions: 2, minutes: 50 }, '2026-11-18': { sessions: 1, minutes: 25 } },
  breakState: { day: '2026-11-18', used: 1, until: 0 },
  pass: { day: '2026-11-18', count: 1, until: 0 },
}

test('leaving puts back exactly what was there before, whatever was done in the sample', () => {
  const sampleId = demoItems(NOW)[1].id
  const used = {
    ...started(structuredClone(REAL)),
    settings: { ...REAL.settings, theme: 'dark', palette: 'grape', sites: [], mutedCourses: ['Homeroom', 'AP Biology'], blockStyle: 'pause', syncEnabled: false },
    customTasks: [...REAL.customTasks, { id: 'custom-2', title: 'Made in the sample', isCustom: true, course: 'Spanish 2' }],
    manualDone: { [sampleId]: '2026-11-18' },
    doneAt: { [sampleId]: 1 },
    estimates: { [sampleId]: 45, 'custom-1': 99 },
    gradePrefs: { 'AP Biology': { target: 'C' }, 'Spanish 2': { whatIf: { 502: 10 } } },
    sent: { [`${sampleId}:24`]: 1 },
    notifUrls: { [`${sampleId}:24`]: null },
    known: { [sampleId]: null },
    focus: { minutes: 25, until: NOW.getTime() - 1, breakUntil: NOW.getTime() + 300_000, taskId: sampleId, taskTitle: 'Problem set 6', logged: true },
    focusLog: { day: '2026-11-18', sessions: 3, minutes: 75 },
    focusHistory: { '2026-11-18': { sessions: 3, minutes: 75 } },
    breakState: { day: '2026-11-18', used: 3, until: NOW.getTime() + 60_000 },
    pass: { day: '2026-11-18', count: 4, until: NOW.getTime() + 60_000 },
    wasLocked: false,
  }
  const left = applyLeave(used)
  // Only the look carries over. Sites, hidden classes, blocking and sync choices are as they were.
  assert.deepEqual(left, { ...REAL, settings: { ...REAL.settings, theme: 'dark', palette: 'grape' }, wasLocked: false })
  // Nothing made up is left anywhere, apart from the student's own class that happens to share a name.
  const text = JSON.stringify({ ...left, gradePrefs: null })
  for (const word of ['demo', 'Sam', ...DEMO_COURSE_NAMES, ...demoItems(NOW).map((i) => i.title)]) assert.ok(!text.includes(word), word)
  const view = viewOf(left, NOW)
  assert.equal(view.connected, false)
  assert.equal(view.demo, false)
  assert.deepEqual(view.items.map((i) => i.id), ['custom-1'])
  assert.equal(view.focusLog.minutes, 25)
})

test('pressing "Try it" again inside the sample keeps the copy from before', () => {
  const once = started(structuredClone(REAL))
  const twice = started({ ...once, manualDone: { 'assignment-demo-2': '2026-11-18' }, focusLog: { day: '2026-11-18', sessions: 9, minutes: 225 } })
  assert.deepEqual(twice.beforeDemo, REAL)
  assert.deepEqual(applyLeave(twice), REAL)
})

test('a sample started without a copy from before still keeps the student’s own tasks and settings', () => {
  const left = applyLeave({ ...enterDemo(NOW), settings: REAL.settings, customTasks: REAL.customTasks, focusLog: REAL.focusLog })
  assert.deepEqual(left, { settings: REAL.settings, customTasks: REAL.customTasks })
})

test('disconnecting removes what came from Canvas and keeps what the student made', () => {
  const connected = {
    ...structuredClone(REAL),
    settings: { ...REAL.settings, mutedCourses: ['Homeroom', 'Personal'] },
    canvas: { baseUrl: 'https://school.example', name: 'Alex Rivera', shortName: 'Alex', token: 'secret' },
    items: [{ id: 'assignment-7', title: 'Lab report', course: 'AP Biology' }],
    courses: [{ id: 1, name: 'AP Biology' }],
    manualDone: { 'custom-1': '2026-11-18', 'assignment-7': '2026-11-18' },
    doneAt: { 'custom-1': 2, 'assignment-7': 3 },
    estimates: { 'custom-1': 15, 'assignment-7': 40 },
    focus: { minutes: 25, until: NOW.getTime() + 60_000, breakUntil: NOW.getTime() + 360_000, taskId: 'assignment-7', taskTitle: 'Lab report' },
    fetchedAt: 1, lastError: null, sent: { 'assignment-7:24': 1 }, notifUrls: { 'assignment-7:24': 'https://school.example/a/7' },
    known: { 'assignment-7': null }, fresh: { 'assignment-7': { kind: 'new', at: 1 } },
    inbox: [{ id: 'open', kind: 'summary', title: '1 thing due soon', message: 'Lab report', at: 1 }],
    gradeData: { 1: { at: 1, groups: [] } },
    wasLocked: true,
  }
  const left = applyPatch(connected, disconnectPatch(connected))
  assert.deepEqual(left, {
    ...REAL,
    settings: { ...REAL.settings, mutedCourses: ['Personal'] }, // "Homeroom" was a Canvas class; "Personal" is the student's own
    focus: { minutes: 25, until: connected.focus.until, breakUntil: connected.focus.breakUntil }, // the session runs on, without the assignment's title
    wasLocked: true,
  })
  const text = JSON.stringify({ ...left, gradePrefs: null })
  for (const word of ['Lab report', 'Alex', 'secret', 'school.example', 'assignment-7', 'Homeroom', 'AP Biology']) assert.ok(!text.includes(word), word)
  // Grade choices are kept on purpose, by class name, for a student who reconnects.
  assert.deepEqual(left.gradePrefs, REAL.gradePrefs)
})

test('disconnecting leaves a focus session on the student’s own task alone, and is harmless with nothing stored', () => {
  const focus = { minutes: 25, until: 1, breakUntil: 2, taskId: 'custom-1', taskTitle: 'Pack gym bag' }
  const patch = disconnectPatch({ ...REAL, settings: { ...REAL.settings, mutedCourses: [] }, focus })
  assert.deepEqual(patch.remove, [])
  assert.equal(patch.set.focus, undefined)
  assert.equal(patch.set.settings, undefined)
  assert.deepEqual(patch.set.estimates, REAL.estimates)
  assert.deepEqual(disconnectPatch({}), { remove: [], set: {} })
  assert.deepEqual(disconnectPatch(undefined), { remove: [], set: {} })
})

test('leaving is harmless when the sample was never on', () => {
  assert.deepEqual(leaveDemo({}), { remove: [], set: {} })
  assert.deepEqual(leaveDemo(undefined), { remove: [], set: {} })
})

// ---- study guides -------------------------------------------------------------------

test('every sample test comes with a ready-made guide and the material it was built from', () => {
  const tests = demoItems(NOW).filter((item) => item.isTest)
  assert.equal(tests.length, 2)
  for (const item of tests) {
    assert.ok(item.courseId < 0, 'a sample class is never mistaken for a real one')
    const entry = demoStudyGuide(item.id, NOW)
    const material = demoStudyMaterial(item.id, NOW)
    assert.deepEqual(Object.keys(entry).sort(), ['guide', 'madeAt', 'model', 'progress', 'sessions', 'skipped', 'sources', 'usedNotes'])
    assert.deepEqual(entry.sessions, []) // the study page plans them
    assert.deepEqual(entry.progress, { answers: {}, sessionsDone: {} })
    assert.equal(entry.model, DEFAULT_MODEL)
    assert.deepEqual(material.skipped, [])
    assert.equal(material.sources[0].kind, 'test')
    assert.equal(material.sources[0].title, item.title)
    assert.equal(material.sources[0].date, item.dueAt)
    assert.deepEqual(entry.sources, material.sources.map(({ kind, title }) => ({ kind, title })))
    for (const source of material.sources) assert.ok(source.text && source.title, source.title)

    const { guide } = entry
    // The guide passes the same check a guide from Claude has to, untouched.
    assert.deepEqual(checkGuide(structuredClone(guide)), guide)
    assert.equal(guide.basis, 'material')
    assert.equal(guide.topics.length, 4)
    assert.equal(guide.terms.length, 8)
    assert.equal(guide.questions.length, 12)
    assert.deepEqual([...new Set(guide.questions.map((q) => q.kind))].sort(), ['choice', 'recall', 'why', 'worked'])
    assert.deepEqual([...new Set(guide.questions.map((q) => q.topic))], guide.topics)
    const titles = new Set(material.sources.map((s) => s.title))
    for (const q of guide.questions) {
      assert.ok(q.basedOn === '' || titles.has(q.basedOn), q.basedOn)
      if (q.kind === 'choice') assert.ok(q.options.length >= 3 && q.options.length <= 4 && q.options.includes(q.answer), q.id)
      else assert.deepEqual(q.options, [])
    }
    // The right answer isn't always the first one.
    assert.ok(new Set(guide.questions.filter((q) => q.kind === 'choice').map((q) => q.options.indexOf(q.answer))).size > 1)
    assert.ok(planSessions(guide, item.dueAt, NOW).length >= 1)
  }
  // Each call gives its own copy: answering in the sample can't change the ready-made guide.
  demoStudyGuide(tests[0].id, NOW).guide.questions.length = 0
  assert.equal(demoStudyGuide(tests[0].id, NOW).guide.questions.length, 12)
  assert.equal(demoStudyGuide('assignment-demo-2', NOW), null)
  assert.equal(demoStudyMaterial('assignment-5', NOW), null)
})

test('the student’s own study guides and key are put aside by the sample and put back exactly', () => {
  const guides = { 'assignment-5': { guide: { topics: ['Cells'] }, progress: { answers: { q1: { right: 1, wrong: 0 } }, sessionsDone: {} } } }
  const real = { ...structuredClone(REAL), studyGuides: guides, aiKey: 'not-a-real-key', aiModel: 'claude-sonnet-5-5' }
  const inSample = started(structuredClone(real))
  assert.deepEqual(inSample.studyGuides, {}) // theirs can't be seen or changed from the sample
  assert.deepEqual(inSample.beforeDemo.studyGuides, guides)
  // Progress on a sample guide, and one "made" in the sample, both go on leaving.
  const sampleTest = demoItems(NOW).find((item) => item.isTest).id
  const used = { ...inSample, studyGuides: { [sampleTest]: { ...demoStudyGuide(sampleTest, NOW), progress: { answers: { q1: { right: 1 } }, sessionsDone: { 0: '2026-11-18' } } } } }
  const left = applyLeave(used)
  assert.deepEqual(left, real)
  // With no guides before, none are left behind.
  assert.deepEqual(applyLeave({ ...started({}), studyGuides: used.studyGuides }), {})
  // Pressing "Try it" again keeps the copy from before.
  assert.deepEqual(applyLeave(started(used)), real)
})

test('disconnecting removes study guides and keeps the student’s key', () => {
  const raw = { canvas: { baseUrl: 'https://x.example' }, studyGuides: { 'assignment-5': {} }, aiKey: 'not-a-real-key', aiModel: 'claude-haiku-5-5' }
  assert.deepEqual(applyPatch(raw, disconnectPatch(raw)), { aiKey: 'not-a-real-key', aiModel: 'claude-haiku-5-5' })
})

test('each sample test has one small, real PDF to pick, and it is handed over without any request', () => {
  for (const item of demoItems(NOW).filter((i) => i.isTest)) {
    const [file, ...more] = demoStudyMaterial(item.id, NOW).files
    assert.equal(more.length, 0)
    assert.match(file.name, /\(sample\)\.pdf$/)
    const got = demoStudyFile(item.id, file.id)
    assert.equal(got.mediaType, 'application/pdf')
    assert.equal(got.name, file.name)
    const bytes = Buffer.from(got.data, 'base64')
    assert.equal(bytes.length, got.size)
    assert.equal(got.size, file.size)
    assert.ok(got.size < 2000)
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-')
    assert.match(bytes.toString(), /\(Sample notes: [^)]+\) Tj/)
    assert.equal(demoStudyFile(item.id, 'sample-pdf-0'), null)
  }
  assert.equal(demoStudyFile('assignment-demo-2', 'sample-pdf-9'), null)
})

test('the hand-built PDF is well formed: its cross-reference table points at each object', () => {
  const text = new TextDecoder().decode(minimalPdf('Unit (5) notes \\ é'))
  assert.ok(text.startsWith('%PDF-1.4\n') && text.endsWith('%%EOF\n'))
  assert.match(text, /\(Unit \\\(5\\\) notes \\\\ \) Tj/) // brackets and backslashes escaped, anything not ASCII dropped
  const xref = Number(text.match(/startxref\n(\d+)/)[1])
  assert.ok(text.slice(xref).startsWith('xref\n0 6\n'))
  const offsets = [...text.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]))
  assert.equal(offsets.length, 5)
  offsets.forEach((at, i) => assert.ok(text.slice(at).startsWith(`${i + 1} 0 obj`), String(i)))
  const stream = text.match(/<< \/Length (\d+) >>\nstream\n([\s\S]*?)\nendstream/)
  assert.equal(Number(stream[1]), stream[2].length)
})

test('the view says where each study guide is today, without any of the guide', () => {
  const view = viewOf(enterDemo(NOW), NOW)
  // In the sample, each sample test counts as having its ready-made guide, planned from the test's date.
  const tests = demoItems(NOW).filter((i) => i.isTest)
  assert.deepEqual(Object.keys(view.study).sort(), tests.map((t) => t.id).sort())
  for (const t of tests) {
    const { state, index, total, kind } = view.study[t.id]
    assert.equal(state, 'ready')
    assert.equal(index, 0)
    assert.equal(kind, 'learn')
    assert.equal(total, planSessions(demoStudyGuide(t.id, NOW).guide, t.dueAt, NOW).length)
  }
  assert.ok(!JSON.stringify(view.study).includes('Pythagorean'))
  assert.deepEqual(viewOf({}, NOW).study, {})

  const today = viewOf({}, NOW).focusLog.day
  const sessions = [{ day: '2026-11-16', kind: 'learn', questionIds: ['q1'] }, { day: today, kind: 'relearn', questionIds: ['q1'] }, { day: '2026-11-20', kind: 'mock', questionIds: ['q1'] }]
  const entry = (sessionsDone) => ({ guide: { questions: [{ id: 'q1' }] }, sessions, progress: { answers: {}, sessionsDone } })
  const guides = {
    ready: entry({ 0: '2026-11-16' }),
    done: entry({ 0: '2026-11-16', 1: today }),
    later: { ...entry({}), sessions: [{ day: '2026-11-19', kind: 'learn', questionIds: ['q1'] }] },
    finished: entry({ 0: '2026-11-16', 1: '2026-11-17', 2: '2026-11-17' }),
    broken: { sessions },
  }
  assert.deepEqual(studyView({ studyGuides: guides }, [], NOW), {
    ready: { state: 'ready', index: 1, total: 3, kind: 'relearn' },
    done: { state: 'done', index: 2, total: 3, kind: 'mock' },
    later: { state: 'later', index: 0, total: 1, kind: 'learn' },
    finished: { state: 'finished', index: -1, total: 3, kind: null },
  })
})
