// A stand-in for the background worker with made-up data, used only when a page
// is opened outside the extension (see src/lib/bridge.js). Add ?state=empty,
// ?state=clear, ?state=break, ?state=focus, or ?state=demo (the built-in sample data,
// as after pressing "Try it with sample data") to a page's address to see other states.
//
// For focus mode (the dashboard's full-screen view, opened with #focus at the end of the address):
//   ?state=focus        a session with 18 of 25 minutes left
//   ?state=focus-end    a session with 8 seconds left, to watch it finish
//   ?state=focus-five   a session 8 seconds away from the five-minute mark
//   ?state=rest         the break after a session
//   &sky=day|dusk|night the sky to draw, whatever the time is
//   &palette=ocean|forest|sunset|rose|grape and &theme=light|dark, as picked in Settings
// e.g. src/dashboard/dashboard.html?state=focus&sky=night&palette=forest#focus
//
// For the study page (src/study/study.html?item=t1&state=...):
//   ?state=study-nokey     no Anthropic key saved yet
//   ?state=study-new       a key, no guide: "Make study guide" runs the whole flow with a canned guide (no request)
//   ?state=study-making    the same, but reading Canvas never finishes, so the page stays on "Making"
//   ?state=study-guide     a guide with the first session done and today's session ready
//   ?state=study-thin      a guide written from the test's name alone (basis 'title'), nothing studied yet
//   ?state=study-done      today's session already done, one still to come
//   ?state=study-mock      two sessions done on earlier days, the practice test ready today
//   ?state=study-finished  all three sessions done
//   ?state=study-error     reading Canvas fails with "Canvas is busy"
//   ?state=study-gone      the test is no longer in the list ({ error, kind: 'gone' })
//   ?state=study-asleep    the worker never answers `study-get`: "Couldn't load this guide"
//   ?state=study-nosave    the guide of study-guide, but saving progress fails
//   ?state=study-files     like study-new, and Canvas has three PDFs to pick from (the third can't be fetched)
//   ?state=study-flagged   the guide of study-guide with two questions flagged as wrong and two dropped by the check
//   ?state=study-unchecked the guide of study-guide, made when the check pass couldn't run
//   &check=fail            on any study state: the check pass fails while a guide is made
//   &check=empty           on any study state: the check pass answers nothing, so the guide is kept unchecked
// Claude's replies (the guide, the check, marking a written answer, "Explain more") are canned here,
// answered through the page's one seam (`study-fake`); nothing is sent anywhere.
//   ?state=demo            the sample data: &item=assignment-demo-9 or quiz-demo-6 has a ready-made guide and no key
// &item= is the test's id: t1 (Unit 5 test) has the guides above; anything unknown is "not in your list".

import { beginWait, dayKey, hasWaited, recordFocusHistory, startFocus, takeBreak, takePass, withDefaults } from '../src/lib/lock.js'
import { viewOf } from '../src/lib/store.js'
import { normalizeGroups, schemeRows } from '../src/lib/canvas.js'
import { normalizeScheme } from '../src/lib/grades.js'
import { sampleFor } from './sample-grades.js'
import { todaysSession } from '../src/lib/study.js'
import { demoGrades, demoRefresh, demoStudyGuide, disconnectPatch, leaveDemo, startDemo } from '../src/lib/demo.js'

const now = Date.now()
const due = (hours) => new Date(now + hours * 3_600_000).toISOString()
const dayAgoKey = (days) => dayKey(new Date(now - days * 86_400_000))
const item = (id, title, course, hours, extra = {}) => ({
  id,
  title,
  course,
  dueAt: due(hours),
  type: 'assignment',
  typeLabel: 'Assignment',
  isTest: false,
  points: 20,
  url: 'https://school.instructure.com/x',
  status: 'todo',
  ...extra,
})

const params = new URLSearchParams(location.search)
const mode = params.get('state') ?? 'locked'
const look = { ...(params.get('palette') ? { palette: params.get('palette') } : {}), ...(params.get('theme') ? { theme: params.get('theme') } : {}) }
if (params.get('sky')) document.documentElement.dataset.forceSky = params.get('sky')
// A session of `minutes` with `left` ms to go, with its start recorded the way a real one is.
const session = (minutes, left) => ({ startedAt: now + left - minutes * 60_000, minutes, until: now + left, breakUntil: now + left + 5 * 60_000, taskTitle: 'DBQ: Causes of the Civil War' })
const FOCUS_STATES = {
  focus: { minutes: 25, until: now + 18 * 60_000, breakUntil: now + 23 * 60_000, taskTitle: 'DBQ: Causes of the Civil War' },
  'focus-end': session(25, 8_000),
  'focus-five': session(25, 5 * 60_000 + 8_000),
  rest: session(25, -60_000),
}
const blank = mode === 'empty' || mode === 'demo' // nothing connected yet
const state = {
  canvas: blank ? undefined : { baseUrl: 'https://school.instructure.com', name: 'Alex Rivera', shortName: 'Alex' },
  settings: withDefaults({ mutedCourses: blank ? [] : ['Student Resources'], ...look }),
  manualDone: {},
  fetchedAt: now - 4 * 60_000,
  breakState: mode === 'break' ? { day: dayKey(new Date()), used: 1, until: now + 7 * 60_000 } : null,
  focus: FOCUS_STATES[mode] ?? null,
  focusLog: { day: dayKey(new Date()), sessions: 2, minutes: 50 },
  focusHistory:
    blank
      ? {}
      : {
          [dayAgoKey(6)]: { sessions: 1, minutes: 25 },
          [dayAgoKey(5)]: { sessions: 3, minutes: 75 },
          [dayAgoKey(4)]: { sessions: 2, minutes: 50 },
          [dayAgoKey(3)]: { sessions: 0, minutes: 0 },
          [dayAgoKey(2)]: { sessions: 4, minutes: 100 },
          [dayAgoKey(1)]: { sessions: 2, minutes: 50 },
          [dayKey(new Date())]: { sessions: 2, minutes: 50 },
        },
  fresh: blank ? {} : { a4: { kind: 'new', at: now }, t1: { kind: 'moved', at: now } },
  inbox:
    blank
      ? []
      : [
          { id: 'q1:24', kind: 'due', itemId: 'q1', title: '', message: '', url: null, at: now },
          { id: 'a3:24', kind: 'due', itemId: 'a3', title: '', message: '', url: null, at: now },
          { id: 'new:a4', kind: 'new', itemId: 'a4', title: '', message: '', url: null, at: now },
          { id: 'open', kind: 'summary', itemId: null, title: '4 things due soon, 1 late', message: 'Cell respiration lab report, Quiz 3, DBQ, and 1 more', url: null, at: now },
        ],
  courses:
    blank
      ? []
      : [
          { id: 1, name: 'AP Biology', courseCode: 'BIO-401', score: 92.4, grade: 'A-' },
          { id: 2, name: 'Intro to Machine Learning', courseCode: 'CS-310', score: 96.2, grade: 'A' },
          { id: 3, name: 'AP US History', courseCode: 'HIST-402', score: 88.5, grade: 'B+' },
          { id: 4, name: 'Precalculus', courseCode: 'MATH-305', score: 84.1, grade: 'B' },
          { id: 5, name: 'Student Resources', courseCode: 'ADV-100', score: null, grade: null },
        ],
  customTasks:
    blank
      ? []
      : [
          {
            id: 'custom-1',
            title: 'Revise common app personal statement',
            type: 'custom',
            typeLabel: 'Task',
            isTest: false,
            isCustom: true,
            course: 'Personal',
            dueAt: due(26),
            points: null,
            url: null,
            status: 'todo',
          },
        ],
  items:
    blank
      ? []
      : [
          item('a1', 'Cell respiration lab report', 'AP Biology', -20, { status: 'missing', points: 30 }),
          item('q1', 'Quiz 3: Neural network structure', 'Intro to Machine Learning', 5, { isTest: true, type: 'quiz', typeLabel: 'Quiz' }),
          item('a2', 'Reading notes: Chapter 9', 'AP Biology', 3, { status: 'done', points: 10 }),
          item('a3', 'DBQ: Causes of the Civil War', 'AP US History', 6, { points: 50 }),
          item('a4', 'Problem set 4: Backpropagation', 'Intro to Machine Learning', 52, { points: 40 }),
          item('t1', 'Unit 5 test', 'Precalculus', 96, { isTest: true, typeLabel: 'Assignment', points: 100 }),
          item('a5', 'Discussion: Reconstruction', 'AP US History', 120, { type: 'discussion_topic', typeLabel: 'Discussion', points: 10 }),
          item('a6', 'Complete honor code acknowledgement', 'Student Resources', 4, { points: 0 }),
        ].map((i) => (mode === 'clear' ? { ...i, status: 'done' } : i)),
}

if (mode === 'demo') Object.assign(state, startDemo(structuredClone(state), new Date()))

// ---- study guides -------------------------------------------------------------
// Sample data for the study page. Nothing here is sent anywhere, and no key is real.

const dayFromNow = (days) => dayKey(new Date(now + days * 86_400_000))
const STUDY_TOPICS = ['Radians and degrees', 'The unit circle', 'Graphs of sine and cosine', 'Identities', 'Solving equations']
const ask = (topic, kind, prompt, answer, explanation, options = [], basedOn = 'Unit 5 review sheet') => ({ topic: STUDY_TOPICS[topic], kind, prompt, options, answer, explanation, basedOn })
const ANGLES = [
  [30, 'π/6'],
  [45, 'π/4'],
  [60, 'π/3'],
  [90, 'π/2'],
  [120, '2π/3'],
  [135, '3π/4'],
  [150, '5π/6'],
  [180, 'π'],
  [210, '7π/6'],
  [270, '3π/2'],
]
const STUDY_QUESTIONS = [
  ask(0, 'choice', 'How many radians are in a full turn?', '2π', 'A full turn is the whole circumference of the unit circle, which is 2π.', ['π', '2π', '360', 'π/2']),
  ask(1, 'choice', 'What is sin(π/6)?', '1/2', 'At π/6 (30°) the point on the unit circle is (√3/2, 1/2), and sine is the y value.', ['1/2', '√3/2', '√2/2', '1'], 'Notes: unit circle'),
  ask(1, 'recall', 'On the unit circle, which coordinate is cosine?', 'The x coordinate.', 'A point on the unit circle is (cos θ, sin θ).', [], 'Notes: unit circle'),
  ask(2, 'choice', 'What is the period of y = sin(2x)?', 'π', 'The period of sin(bx) is 2π / b, so 2π / 2 = π.', ['2π', 'π', '4π', 'π/2'], 'Section 5.4 homework'),
  ask(2, 'why', 'Why does y = 3 sin(x) reach higher than y = sin(x), but cross the x axis at the same places?', 'The 3 multiplies every y value, so the peaks go from 1 to 3, but 3 times zero is still zero.', 'A number in front of the function changes the amplitude only. The zeros and the period stay where they were.', [], 'Section 5.4 homework'),
  ask(3, 'recall', 'Write the Pythagorean identity.', 'sin²θ + cos²θ = 1', 'It is the equation of the unit circle, x² + y² = 1, with x = cos θ and y = sin θ.'),
  ask(3, 'choice', 'Which of these is equal to tan θ?', 'sin θ / cos θ', 'Tangent is the slope of the line from the origin to the point, which is y over x.', ['cos θ / sin θ', 'sin θ / cos θ', '1 / sin θ']),
  ask(4, 'worked', 'Solve 2 sin(x) − 1 = 0 for x between 0 and 2π.', 'x = π/6 and x = 5π/6', 'Add 1 and divide by 2: sin(x) = 1/2. Sine is 1/2 at π/6. Sine is also positive in the second quadrant, at π − π/6 = 5π/6.', [], 'Practice test B'),
  ask(4, 'worked', 'A Ferris wheel has a radius of 20 m and its centre is 22 m above the ground. It turns once every 40 seconds, and a rider starts at the lowest point when t = 0. Write a function h(t) for the rider’s height in metres after t seconds, and use it to find the first time the rider is 32 m above the ground. Give that time to the nearest tenth of a second, and say how you know there is a second time in the same turn.', 'h(t) = 22 − 20 cos(πt/20). The rider first reaches 32 m at about t = 13.3 s.', 'The midline is 22 and the amplitude is 20. Starting at the lowest point means a negative cosine. The period is 40, so b = 2π/40 = π/20. Set 22 − 20 cos(πt/20) = 32, so cos(πt/20) = −1/2, πt/20 = 2π/3, t = 40/3 ≈ 13.3 s. The wheel is symmetric, so the rider passes 32 m again on the way down at 40 − 13.3 = 26.7 s.', [], 'Practice test B'),
  ask(2, 'recall', 'What is the amplitude of y = −4 cos(x) + 1?', '4', 'Amplitude is the size of the number in front, without its sign. The + 1 moves the midline, not the height of the wave.', [], ''),
  ask(1, 'choice', 'In which quadrant are sine and cosine both negative?', 'Quadrant III', 'Both x and y are negative only in the third quadrant.', ['Quadrant I', 'Quadrant II', 'Quadrant III', 'Quadrant IV'], 'Notes: unit circle'),
  ask(3, 'why', 'Why is cos(−θ) equal to cos(θ)?', 'Going θ clockwise instead of anticlockwise lands on the mirror image across the x axis, which has the same x value.', 'Cosine is an even function: reflecting across the x axis changes y, not x.', [], ''),
  ...ANGLES.map(([degrees, radians]) => ask(0, 'recall', `Convert ${degrees}° to radians.`, radians, `Multiply by π/180: ${degrees} × π/180 = ${radians}.`)),
  ...ANGLES.slice(0, 8).map(([degrees, radians], i) =>
    ask(i % 2 ? 4 : 1, 'choice', `Which angle in degrees is ${radians} radians?`, `${degrees}°`, `Multiply by 180/π: ${radians} × 180/π = ${degrees}°.`, [`${degrees}°`, `${degrees + 15}°`, `${degrees * 2}°`], i % 3 ? 'Unit 5 review sheet' : ''),
  ),
].map((question, i) => ({ id: `q${i + 1}`, ...question }))

/** The canned guide the study page gets in place of a reply from Claude (see `study-fake-guide`). */
export const fakeGuide = {
  basis: 'material',
  topics: STUDY_TOPICS,
  terms: [
    { term: 'Radian', meaning: 'The angle that cuts off an arc as long as the radius. A full turn is 2π radians.' },
    { term: 'Unit circle', meaning: 'The circle of radius 1 centred on the origin. A point on it is (cos θ, sin θ).' },
    { term: 'Amplitude', meaning: 'How far a wave goes above or below its midline.' },
    { term: 'Period', meaning: 'How far along x a wave goes before it repeats.' },
    { term: 'Midline', meaning: 'The horizontal line halfway between a wave’s highest and lowest points.' },
    { term: 'Reference angle', meaning: 'The acute angle between the terminal side and the x axis.' },
    { term: 'Pythagorean identity', meaning: 'sin²θ + cos²θ = 1, true for every angle.' },
    { term: 'Even function', meaning: 'One where f(−x) = f(x). Cosine is even; sine is not.' },
  ],
  questions: STUDY_QUESTIONS,
}

const studyIds = (from, to) => STUDY_QUESTIONS.slice(from, to).map((question) => question.id)
/** Answers as the page records them: the first `count` questions, with every fifth one missed and a few guessed. */
const studyAnswers = (count, day) =>
  Object.fromEntries(STUDY_QUESTIONS.slice(0, count).map((question, i) => [question.id, i % 5 === 3 ? { right: 0, wrong: 1, lastDay: day, sure: null } : { right: 1, wrong: 0, lastDay: day, sure: i % 4 === 1 ? 'guessed' : 'knew' }]))

/** A stored guide for one of the study states. `days` are the three sessions' days, counted from today. */
function studyEntry({ days, done = 0, answered = 0, thin = false, flagged = [], checked = null }) {
  const sessions = [
    { day: dayFromNow(days[0]), kind: 'learn', questionIds: studyIds(0, 15) },
    { day: dayFromNow(days[1]), kind: 'relearn', questionIds: studyIds(15, 30) },
    { day: dayFromNow(days[2]), kind: 'mock', questionIds: studyIds(0, 30).filter((_, i) => i % 2 === 0) },
  ]
  return {
    guide: { ...fakeGuide, basis: thin ? 'title' : 'material' },
    sessions,
    madeAt: new Date(now - 2 * 86_400_000).toISOString(),
    model: 'claude-opus-5-5',
    sources: thin
      ? [{ kind: 'test', title: 'Unit 5 test' }]
      : [
          { kind: 'test', title: 'Unit 5 test' },
          { kind: 'page', title: 'Unit 5 review sheet' },
          { kind: 'page', title: 'Notes: unit circle' },
          { kind: 'assignment', title: 'Section 5.4 homework' },
          { kind: 'assignment', title: 'Practice test B' },
          { kind: 'announcement', title: 'Test moved to Friday, bring a calculator' },
        ],
    skipped: thin ? ['modules', 'announcements'] : mode === 'study-guide' ? ['modules'] : [],
    usedNotes: !thin,
    progress: {
      answers: studyAnswers(answered, dayFromNow(days[Math.max(0, done - 1)])),
      sessionsDone: Object.fromEntries(sessions.slice(0, done).map((session, i) => [i, session.day])),
      ...(flagged.length ? { flagged: Object.fromEntries(flagged.map((id) => [id, dayFromNow(-1)])) } : {}),
    },
    ...(checked ? { checked } : {}),
  }
}

const STUDY_STATES = {
  'study-guide': { days: [-2, 0, 2], done: 1, answered: 15 },
  'study-nosave': { days: [-2, 0, 2], done: 1, answered: 15 },
  'study-thin': { days: [0, 2, 3], thin: true },
  'study-done': { days: [-1, 0, 2], done: 2, answered: 30 },
  'study-mock': { days: [-3, -1, 0], done: 2, answered: 30 },
  'study-finished': { days: [-3, -1, 0], done: 3, answered: 30 },
  'study-flagged': { days: [-2, 0, 2], done: 1, answered: 15, flagged: ['q4', 'q11'], checked: { ran: true, dropped: 2, choices: 14 } },
  'study-unchecked': { days: [-2, 0, 2], done: 1, answered: 15, checked: { ran: false, dropped: 0, choices: 14 } },
}
if (STUDY_STATES[mode]) state.studyGuides = { t1: studyEntry(STUDY_STATES[mode]) }
// A key only where the screen needs one. It is a placeholder: nothing in this file ever calls Anthropic.
if (mode.startsWith('study-') && mode !== 'study-nokey') state.aiKey = 'placeholder-not-a-key'

// The worker's study messages fail as `{ error, kind }`: login, busy, network, gone, sample or bad.
const GONE = { error: 'That test isn’t on your list any more.', kind: 'gone' }
const BAD = { error: 'That request couldn’t be read.', kind: 'bad' }

/** The study messages, answered the way the worker answers them (see the contract in src/lib/study.js). */
async function study(type, payload) {
  const id = payload.itemId
  const guides = state.studyGuides ?? {}
  // Only this stand-in answers this message. The page sends it from one place, in place of calling Claude.
  if (type === 'study-fake') return fakeClaude(payload)
  if (type !== 'ai-settings' && (typeof id !== 'string' || !id)) return BAD
  const listed = mode === 'study-gone' ? null : ([...(state.items ?? []), ...(state.customTasks ?? [])].find((entry) => entry.id === id) ?? null)
  if (type === 'study-get') {
    if (mode === 'study-asleep') throw new Error('Could not establish connection. Receiving end does not exist.')
    const found = listed
    if (!found) return GONE
    // Sample data: every test has a ready-made guide, with its sessions left for the page to plan.
    const entry = guides[id] ?? (state.demo && found ? demoStudyGuide(id, new Date()) : null)
    return { item: found, entry, aiKey: state.aiKey ?? '', model: state.aiModel ?? 'claude-opus-5-5', demo: Boolean(state.demo) }
  }
  if (type === 'study-material') {
    if (mode === 'study-making') return new Promise(() => {}) // never answers: the page stays on "Reading Canvas"
    await new Promise((done) => setTimeout(done, 900))
    if (!listed) return GONE
    if (mode === 'study-error') return { error: 'Canvas is busy right now. Homework Lock will try again in a few minutes.', kind: 'busy' }
    return {
      sources: [
        { kind: 'test', title: 'Unit 5 test', date: due(96), text: 'Covers sections 5.1 to 5.5. Calculators allowed.' },
        { kind: 'page', title: 'Unit 5 review sheet', date: null, text: 'Radians, the unit circle, graphs of sine and cosine, identities, solving equations.' },
        { kind: 'assignment', title: 'Section 5.4 homework', date: due(-72), text: 'Graph each function and state its amplitude and period.' },
      ],
      skipped: ['modules'],
      files: mode === 'study-files' ? CANVAS_PDFS.map(({ id, name, size }) => ({ id, name, size })) : [],
    }
  }
  if (type === 'study-file') {
    await new Promise((done) => setTimeout(done, 500))
    const file = CANVAS_PDFS.find((one) => one.id === payload.fileId)
    if (!file || file.fails) return { error: 'That file isn’t available.', kind: 'unavailable' }
    return { name: file.name, mediaType: 'application/pdf', data: btoa(SAMPLE_PDF), size: SAMPLE_PDF.length }
  }
  if (type === 'study-save') {
    if (!payload.entry?.guide) return BAD
    state.studyGuides = { ...guides, [id]: payload.entry }
  } else if (type === 'study-progress') {
    if (!payload.progress || typeof payload.progress !== 'object') return BAD
    if (mode === 'study-nosave') return { error: 'That progress couldn’t be saved.', kind: 'busy' }
    if (guides[id]) state.studyGuides = { ...guides, [id]: { ...guides[id], progress: payload.progress } }
    if (payload.studiedToday) state.manualDone[id] = dayKey(new Date())
  } else if (type === 'study-delete') {
    const { [id]: _gone, ...rest } = guides
    state.studyGuides = rest
  } else if (type === 'ai-settings') {
    if (payload.aiKey !== undefined) state.aiKey = payload.aiKey
    if (payload.aiModel !== undefined) state.aiModel = payload.aiModel
  }
  queueMicrotask(changed)
  return view()
}

// PDFs in the unit, as `study-material` lists them. The third one can't be fetched, to show a skipped file.
const CANVAS_PDFS = [
  { id: 'f1', name: 'Unit 5 slides: the unit circle.pdf', size: 2_400_000 },
  { id: 'f2', name: 'Graphing sine and cosine.pdf', size: 860_000 },
  { id: 'f3', name: 'Unit 5 practice test, scanned.pdf', size: 7_900_000, fails: true },
]
// A one-page PDF that says "Unit 5 slides". Small, but a real PDF, as `study-file` returns.
const SAMPLE_PDF = [
  '%PDF-1.4',
  '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj',
  '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj',
  '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 144]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj',
  '4 0 obj<</Length 43>>stream',
  'BT /F1 18 Tf 24 64 Td (Unit 5 slides) Tj ET',
  'endstream endobj',
  '5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj',
  'trailer<</Root 1 0 R>>',
  '%%EOF',
].join('\n')

const wait = (ms, signal) =>
  new Promise((done, fail) => {
    if (signal?.aborted) return fail(new DOMException('Stopped', 'AbortError'))
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', () => (clearTimeout(timer), fail(new DOMException('Stopped', 'AbortError'))), { once: true })
  })
const claudeError = (kind) => Object.assign(new Error(kind), { name: 'GuideError', kind })

const MARK_FEEDBACK = {
  right: 'That matches the answer. You named the key idea.',
  partly: 'You have part of it. Say what the answer depends on, not just the result.',
  wrong: 'That isn’t the answer. Compare it with the model answer above.',
}
const EXPLAIN =
  'Think of the unit circle as a clock face with radius 1. Every angle lands on one point, and that point’s x value is the cosine and its y value is the sine. ' +
  'So when a question asks for a sine, look at how high the point is, not how far across. ' +
  'The option you picked is the x value for the same angle, which is the cosine. Mixing up the two is the most common slip on this kind of question, and drawing the point first stops it.'

/**
 * Claude, as far as this page needs it: the calls lib/claude.js makes, with canned replies.
 * `onProgress` and `onText` are called as a streamed reply would call them.
 */
async function fakeClaude({ call, signal, onProgress, onText, user }) {
  if (call === 'makeGuide') {
    for (let chars = 2000; chars <= 12000; chars += 2000) {
      await wait(150, signal)
      onProgress?.(chars)
    }
    return structuredClone(fakeGuide)
  }
  if (call === 'checkAnswers') {
    await wait(700, signal)
    if (params.get('check') === 'fail') throw claudeError('busy')
    // A reply with no answers in it: the guide is kept unchecked rather than emptied.
    if (params.get('check') === 'empty') return []
    // The second model disagrees with two keys, so those two are dropped.
    const disagree = new Set(['q4', 'q7'])
    return fakeGuide.questions.filter((q) => q.kind === 'choice').map((q) => ({ id: q.id, choice: disagree.has(q.id) ? q.options.find((o) => o !== q.answer) : q.answer }))
  }
  if (call === 'markAnswer') {
    await wait(800, signal)
    const typed = /<student_answer>\n([\s\S]*?)\n<\/student_answer>/.exec(user ?? '')?.[1] ?? ''
    const words = typed.trim().split(/\s+/).filter(Boolean).length
    const verdict = words >= 6 ? 'right' : words >= 3 ? 'partly' : 'wrong'
    return { verdict, feedback: MARK_FEEDBACK[verdict] }
  }
  if (call === 'explainQuestion') {
    let soFar = ''
    for (const word of EXPLAIN.split(' ')) {
      await wait(35, signal)
      soFar += (soFar ? ' ' : '') + word
      onText?.(soFar)
    }
    return soFar
  }
  throw claudeError('bad')
}

/** What the worker adds to the view for each stored guide: where its sessions stand, no guide content. */
function studyView() {
  const now = new Date()
  return Object.fromEntries(
    Object.entries(state.studyGuides ?? {}).map(([id, entry]) => {
      const today = todaysSession(entry, now)
      return [id, { state: today.state, index: today.index, total: entry.sessions?.length ?? 0, kind: today.session?.kind ?? null }]
    }),
  )
}
const view = () => {
  const out = viewOf(state)
  return out.study ? out : { ...out, study: studyView() }
}

const listeners = []
const changed = () => listeners.forEach((fn) => fn())

export function onChange(callback) {
  listeners.push(callback)
}

export function activeTabSite() {
  return 'medium.com'
}

/** Apply a `{ set, remove }` patch the way the worker does. The pages expect a few keys always to be there. */
function rewrite({ set, remove }) {
  Object.assign(state, set)
  for (const key of remove) delete state[key]
  Object.assign(state, { settings: withDefaults(state.settings), manualDone: state.manualDone ?? {}, items: state.items ?? [], courses: state.courses ?? [], customTasks: state.customTasks ?? [], inbox: state.inbox ?? [] })
}

/** Leave the sample data the way the worker does: everything goes back to what it was before the sample. */
function clearDemo() {
  if (state.demo) rewrite(leaveDemo(state))
}

export async function send(type, payload = {}) {
  if (type.startsWith('study-') || type === 'ai-settings') return study(type, payload)
  if (type === 'mark-done') {
    if (payload.done) {
      state.manualDone[payload.id] = dayKey(new Date())
      state.doneAt = { ...state.doneAt, [payload.id]: Date.now() }
    } else delete state.manualDone[payload.id]
  } else if (type === 'dismiss-notice') {
    state.inbox = state.inbox.filter((entry) => entry.id !== payload.id)
  } else if (type === 'clear-notices') {
    state.inbox = []
  } else if (type === 'edit-schedule') {
    const schedule = { ...state.settings.schedule, ...payload.patch }
    const { day } = payload
    if (day != null) schedule.days = schedule.days.includes(day) ? schedule.days.filter((d) => d !== day) : [...schedule.days, day].sort()
    state.settings = { ...state.settings, schedule }
  } else if (type === 'save-settings') {
    state.settings = withDefaults(payload.settings)
  } else if (type === 'toggle-mute-course') {
    const cur = state.settings.mutedCourses ?? []
    const mutedCourses = cur.includes(payload.course) ? cur.filter((c) => c !== payload.course) : [...cur, payload.course]
    state.settings = { ...state.settings, mutedCourses }
  } else if (type === 'add-task') {
    const id = `custom-${Date.now()}`
    state.customTasks = [
      ...state.customTasks,
      {
        id,
        title: (payload.title ?? '').trim() || 'Untitled task',
        type: 'custom',
        typeLabel: payload.isTest ? 'Study' : 'Task',
        isTest: Boolean(payload.isTest),
        isCustom: true,
        course: (payload.course ?? '').trim() || 'Personal',
        dueAt: payload.dueAt || null,
        repeat: payload.repeat || null,
        points: null,
        url: null,
        status: 'todo',
      },
    ]
    if (payload.estimateMinutes) state.estimates = { ...state.estimates, [id]: Number(payload.estimateMinutes) }
  } else if (type === 'delete-task') {
    state.customTasks = state.customTasks.filter((t) => t.id !== payload.id)
    delete state.manualDone[payload.id]
  } else if (type === 'take-break') {
    state.breakState = takeBreak(state.breakState, state.settings, new Date()) ?? state.breakState
  } else if (type === 'end-break') {
    state.breakState = { ...state.breakState, until: 0 }
  } else if (type === 'start-focus') {
    state.focus = startFocus(state.settings, new Date(), payload.minutes, payload.taskTitle ? { id: payload.taskId, title: payload.taskTitle } : null)
  } else if (type === 'end-focus') {
    if (state.focus?.until > Date.now()) {
      // Simulate ending early
      state.focus = null
    } else {
      state.focus = null
    }
  } else if (type === 'clear-fresh') {
    state.fresh = {}
  } else if (type === 'set-estimate') {
    state.estimates = { ...state.estimates, [payload.id]: payload.minutes }
  } else if (type === 'begin-wait') {
    state.pass = beginWait(state.pass, state.settings, new Date())
  } else if (type === 'take-pass') {
    if (!hasWaited(state.pass, state.settings, new Date())) return { ...view(), error: 'Wait out the pause first.' }
    state.pass = takePass(state.pass, state.settings, new Date(), payload.minutes)
  } else if (type === 'connect') {
    clearDemo()
    state.canvas = { baseUrl: 'https://school.instructure.com', name: 'Alex Rivera', shortName: 'Alex' }
  } else if (type === 'start-demo') {
    // A copy, not the live objects: what is put aside must not change while the sample is used.
    if (!state.canvas || state.demo) Object.assign(state, startDemo(structuredClone(state), new Date()))
  } else if (type === 'leave-demo') {
    clearDemo()
  } else if (type === 'disconnect') {
    clearDemo()
    rewrite(disconnectPatch(state))
  } else if (type === 'erase-all') {
    // Everything goes, settings included: back to a fresh install.
    for (const key of Object.keys(state)) delete state[key]
    Object.assign(state, { settings: withDefaults(), manualDone: {}, items: [], courses: [], customTasks: [] })
  } else if (type === 'refresh') {
    if (state.demo) Object.assign(state, demoRefresh(new Date()))
    state.fetchedAt = Date.now()
  }
  if (type === 'course-grades' && state.demo) {
    const sample = demoGrades(payload.id, new Date())
    return sample ? { grades: { ...sample, at: Date.now() } } : { error: 'That class isn’t in the sample data.' }
  }
  if (type === 'course-grades') {
    const sample = sampleFor(payload.id)
    return { grades: { groups: normalizeGroups(sample.groups), weighted: Boolean(sample.course.apply_assignment_group_weights), scheme: normalizeScheme(schemeRows(sample.course.grading_scheme)), at: Date.now() } }
  }
  if (type === 'save-grade-prefs') state.gradePrefs = { ...state.gradePrefs, [payload.course]: { ...state.gradePrefs?.[payload.course], ...payload.patch } }
  if (type === 'test-notification') return { ...view(), notifyTest: { ok: true, level: 'granted' } }
  if (type !== 'get-state') queueMicrotask(changed)
  return view()
}
