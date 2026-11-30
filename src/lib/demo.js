// "Try it with sample data": a made-up student, classes, homework and grades, so the
// extension can be looked around before Canvas is connected. Nothing here talks to Canvas.
// Also here: what "Disconnect" removes and keeps (`disconnectPatch`), which has the same shape as leaving the sample.
//
// The sample is written in the shapes Canvas sends and run through the same functions as
// real data (see canvas.js), so the rest of the extension treats it like any other school.
// Pure: no storage, no network. Every date is worked out from the `now` passed in.

import { normalizeGroups, normalizeItem, schemeRows } from './canvas.js'
import { calculateGrade, letterFor, normalizeScheme } from './grades.js'

/** The pretend school. The address is never opened: sample work carries no links. */
export const DEMO_CANVAS = { baseUrl: 'https://sample-school.example', name: 'Sam', shortName: 'Sam', avatarUrl: null }

/** A local time some days from `now`: at(now, 1, 9) is tomorrow at 9:00 am. */
const at = (now, days, hour = 23, minute = 59) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour, minute).toISOString()

// ---- classes ------------------------------------------------------------------

// Ids are negative so they can never be mistaken for a real Canvas class.
const CLASSES = [
  { id: -1, name: 'AP Biology', code: 'BIO-401' },
  { id: -2, name: 'Precalculus', code: 'MATH-305' },
  { id: -3, name: 'English 10', code: 'ENG-210' },
  { id: -4, name: 'US History', code: 'HIST-220' },
  { id: -5, name: 'Spanish 2', code: 'SPAN-102' },
]

export const DEMO_COURSE_NAMES = CLASSES.map((c) => c.name)

// ---- gradebooks, as Canvas sends them --------------------------------------------

/** One piece of work in a gradebook. A null score means it hasn't been graded yet. */
const work = (id, name, points, score, due, extra = {}) => ({
  id,
  name,
  points_possible: points,
  due_at: due,
  published: true,
  submission: score === null ? { workflow_state: 'unsubmitted', score: null, ...extra.sub } : { workflow_state: 'graded', score, ...extra.sub },
  ...(extra.mean ? { score_statistics: { mean: extra.mean } } : {}),
})

const LETTERS_BY_TENS = [['A', 0.9], ['B', 0.8], ['C', 0.7], ['D', 0.6], ['F', 0]]

function rawGradebook(courseId, now) {
  const d = (days) => at(now, days)
  switch (Number(courseId)) {
    // Weighted categories, and the lowest homework score is dropped.
    case -1:
      return {
        course: { apply_assignment_group_weights: true, grading_scheme: LETTERS_BY_TENS },
        groups: [
          { id: 11, name: 'Tests', group_weight: 50, rules: {}, assignments: [work(101, 'Unit 1 test', 100, 88, d(-40), { mean: 79 }), work(102, 'Unit 2 test', 100, 91, d(-15), { mean: 81 }), work(103, 'Unit 3 test', 100, null, d(14))] },
          { id: 12, name: 'Labs', group_weight: 20, rules: {}, assignments: [work(111, 'Enzyme lab', 30, 28, d(-25)), work(112, 'Cell respiration lab report', 30, 0, d(-1), { sub: { missing: true } }), work(113, 'Photosynthesis lab', 30, null, d(8))] },
          { id: 13, name: 'Homework', group_weight: 30, rules: { drop_lowest: 1 }, assignments: [work(121, 'Reading notes: Chapter 7', 10, 10, d(-21)), work(122, 'Reading notes: Chapter 8', 10, 4, d(-14)), work(123, 'Reading notes: Chapter 9', 10, 9, d(-7)), work(124, 'Reading notes: Chapter 10', 10, null, d(0))] },
        ],
      }
    // Graded on total points.
    case -2:
      return {
        course: { apply_assignment_group_weights: false },
        groups: [
          { id: 21, name: 'Problem sets', group_weight: 0, rules: {}, assignments: [work(201, 'Problem set 3: Logarithms', 20, 18, d(-20)), work(202, 'Problem set 4: Unit circle', 20, 16, d(-13)), work(203, 'Problem set 5: Graphing sine and cosine', 20, 19, d(-6)), work(204, 'Problem set 6: Trig identities', 20, null, d(0))] },
          { id: 22, name: 'Quizzes', group_weight: 0, rules: {}, assignments: [work(211, 'Quiz 1', 25, 21, d(-18)), work(212, 'Quiz 2', 25, 23, d(-9))] },
          { id: 23, name: 'Tests', group_weight: 0, rules: {}, assignments: [work(221, 'Unit 4 test', 100, 84, d(-24), { mean: 78 }), work(222, 'Unit 5 test', 100, null, at(now, 3, 9, 0))] },
        ],
      }
    case -3:
      return {
        course: { apply_assignment_group_weights: true },
        groups: [
          { id: 31, name: 'Essays', group_weight: 60, rules: {}, assignments: [work(301, 'Personal narrative', 50, 46, d(-28)), work(302, 'Poetry analysis', 50, 44, d(-12)), work(303, 'Essay draft: The American Dream', 40, null, d(6))] },
          { id: 32, name: 'Reading', group_weight: 40, rules: {}, assignments: [work(311, 'Reading response: Of Mice and Men, ch. 1', 10, 10, d(-10)), work(312, 'Reading response: Of Mice and Men, ch. 2', 10, 9, d(-5)), work(313, 'Reading response: Of Mice and Men, ch. 3', 10, null, d(0))] },
        ],
      }
    case -4:
      return {
        course: { apply_assignment_group_weights: false },
        groups: [
          { id: 41, name: 'Assignments', group_weight: 0, rules: {}, assignments: [work(401, 'Map of the thirteen colonies', 20, 19, d(-22)), work(402, 'Primary source analysis', 30, 26, d(-11)), work(403, 'Discussion: Federalists and Anti-Federalists', 10, null, d(2)), work(404, 'Essay: Causes of the American Revolution', 50, null, d(4))] },
          { id: 42, name: 'Quizzes', group_weight: 0, rules: {}, assignments: [work(411, 'Quiz: Colonial America', 20, 17, d(-16)), work(412, 'Quiz: The Constitution', 20, null, at(now, 1, 10, 0))] },
        ],
      }
    // This teacher's own letters: an 80 is an A.
    case -5:
      return {
        course: { apply_assignment_group_weights: false, grading_scheme: [['A', 0.8], ['B', 0.7], ['C', 0.6], ['D', 0.5], ['F', 0]] },
        groups: [
          { id: 51, name: 'Homework', group_weight: 0, rules: {}, assignments: [work(501, 'Vocabulary: la familia', 10, 9, d(-8)), work(502, 'Vocabulary: la comida', 10, null, d(0)), work(503, 'Workbook pages 44 to 46', 10, null, d(1))] },
          { id: 52, name: 'Quizzes', group_weight: 0, rules: {}, assignments: [work(511, 'Quiz: -ar verbs', 20, 16, d(-17)), work(512, 'Quiz: ser and estar', 20, 17, d(-4))] },
          { id: 53, name: 'Projects', group_weight: 0, rules: {}, assignments: [work(521, 'Oral presentation: Mi familia', 25, null, d(10))] },
        ],
      }
    default:
      return null
  }
}

/** One sample class's categories and scores, in the shape `canvasClient().grades()` gives. Null for a class that isn't in the sample. */
export function demoGrades(courseId, now = new Date()) {
  const raw = rawGradebook(courseId, now)
  if (!raw) return null
  return {
    groups: normalizeGroups(raw.groups),
    weighted: Boolean(raw.course.apply_assignment_group_weights),
    scheme: normalizeScheme(schemeRows(raw.course.grading_scheme)),
    hideTotals: false,
  }
}

/** The sample classes, each with the score and letter its own gradebook works out to. */
export function demoCourses(now = new Date()) {
  return CLASSES.map((c) => {
    const book = demoGrades(c.id, now)
    const percent = calculateGrade(book.groups, book.weighted).percent
    const score = Math.round(percent * 100) / 100
    return { id: c.id, name: c.name, courseCode: c.code, score, grade: letterFor(score, book.scheme), gradingPeriodId: null, hideTotals: false }
  })
}

// ---- homework and tests, as Canvas's planner sends them ---------------------------

const planned = (id, type, course, title, due, points, submissions = false) => ({
  plannable_type: type,
  plannable_id: `demo-${id}`,
  context_name: course,
  html_url: '', // no link: there is no real page to open
  plannable_date: due,
  submissions,
  plannable: { title, due_at: due, points_possible: points },
})

function rawItems(now) {
  return [
    planned(1, 'assignment', 'AP Biology', 'Cell respiration lab report', at(now, -1), 30, { missing: true }),
    planned(2, 'assignment', 'Precalculus', 'Problem set 6: Trig identities', at(now, 0), 20),
    planned(3, 'assignment', 'English 10', 'Reading response: Of Mice and Men, ch. 3', at(now, 0), 10),
    planned(4, 'assignment', 'Spanish 2', 'Vocabulary: la comida', at(now, 0), 10, { submitted: true }),
    planned(5, 'assignment', 'AP Biology', 'Reading notes: Chapter 10', at(now, 0), 10, { submitted: true }),
    planned(6, 'quiz', 'US History', 'Quiz: The Constitution', at(now, 1, 10, 0), 20),
    planned(7, 'assignment', 'Spanish 2', 'Workbook pages 44 to 46', at(now, 1), 10),
    planned(8, 'discussion_topic', 'US History', 'Discussion: Federalists and Anti-Federalists', at(now, 2), 10),
    planned(9, 'assignment', 'Precalculus', 'Unit 5 test', at(now, 3, 9, 0), 100),
    planned(10, 'assignment', 'US History', 'Essay: Causes of the American Revolution', at(now, 4), 50),
    planned(11, 'assignment', 'English 10', 'Essay draft: The American Dream', at(now, 6), 40),
    planned(12, 'assignment', 'AP Biology', 'Photosynthesis lab', at(now, 8), 30),
    planned(13, 'assignment', 'Spanish 2', 'Oral presentation: Mi familia', at(now, 10), 25),
  ]
}

/** The sample work, soonest first, in the shape `canvasClient().items()` gives. */
export function demoItems(now = new Date()) {
  return rawItems(now)
    .map((item) => normalizeItem(item, DEMO_CANVAS.baseUrl))
    .filter(Boolean)
    .sort((a, b) => (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999'))
}

const itemId = (n) => `assignment-demo-${n}`

// ---- storage: entering, refreshing, leaving ---------------------------------------

/** What a refresh writes while the sample is on: the same work and grades, with dates counted from now. */
export function demoRefresh(now = new Date()) {
  const courses = demoCourses(now)
  const gradeData = Object.fromEntries(courses.map((c) => [c.id, { ...demoGrades(c.id, now), at: now.getTime() }]))
  return { items: demoItems(now), courses, gradeData, fetchedAt: now.getTime(), lastError: null }
}

/** The sample itself, as it is written to storage. `startDemo` adds the copy of what was there before. */
export function enterDemo(now = new Date()) {
  const t = now.getTime()
  return {
    demo: true,
    canvas: DEMO_CANVAS,
    ...demoRefresh(now),
    // A couple of "New" tags and notifications, so those parts of the page have something in them.
    fresh: { [itemId(12)]: { kind: 'new', at: t }, 'discussion_topic-demo-8': { kind: 'new', at: t } },
    inbox: [
      { id: 'demo:due', kind: 'due', itemId: itemId(2), title: '', message: '', url: null, at: t },
      { id: 'demo:new', kind: 'new', itemId: itemId(12), title: '', message: '', url: null, at: t },
    ],
  }
}

// Storage keys the worker keeps for itself. The sample never changes what they mean, so they are neither saved nor put back.
const HOUSEKEEPING = ['wasLocked']
// Settings that only change how the pages look. A change made while looking at the sample is kept.
const COSMETIC = ['theme', 'palette']

/**
 * What to write when the student presses "Try it with sample data": the sample, and (the first time only)
 * a copy of everything storage held before, under `beforeDemo`, so leaving can put it back exactly.
 * @param {Record<string, any>} raw  everything in storage
 */
export function startDemo(raw = {}, now = new Date()) {
  if (raw.demo) return enterDemo(now) // already in the sample: the copy from before must not be replaced
  const before = Object.fromEntries(Object.entries(raw).filter(([key]) => key !== 'demo' && key !== 'beforeDemo' && !HOUSEKEEPING.includes(key)))
  return { beforeDemo: before, ...enterDemo(now) }
}

/** The settings from before the sample, with only the look (theme, colours) carried over from the sample. */
function settingsAfterDemo(before, during) {
  if (!during) return before
  const look = Object.fromEntries(COSMETIC.filter((key) => during[key] !== undefined).map((key) => [key, during[key]]))
  return { ...(before ?? {}), ...look }
}

/**
 * How to leave the sample without any of it following the student into their real account:
 * storage goes back to exactly what it held before the sample (`beforeDemo`), and every other key is removed.
 * Ticks, time guesses, grade targets, focus time, passes, breaks, hidden classes and blocking settings
 * from the sample all go; only a change of theme or colours is kept.
 * Write `set` first, then remove: the `demo` flag goes last, so a leave that is cut short can be done again.
 * @param {Record<string, any>} raw  everything in storage
 * @returns {{ remove: string[], set: Record<string, any> }}
 */
export function leaveDemo(raw = {}) {
  if (!raw.demo) return { remove: [], set: {} }
  // No copy from before (a sample started by an older build): the student's own tasks and settings are all that's surely theirs.
  const before = raw.beforeDemo ?? Object.fromEntries(['settings', 'customTasks'].filter((key) => key in raw).map((key) => [key, raw[key]]))
  const set = { ...before }
  const settings = raw.beforeDemo ? settingsAfterDemo(before.settings, raw.settings) : raw.settings
  if (settings) set.settings = settings
  return { remove: Object.keys(raw).filter((key) => !(key in set) && !HOUSEKEEPING.includes(key)), set }
}

// ---- disconnecting from Canvas -----------------------------------------------------

// Keys that hold only what came from Canvas, or what was built on top of it.
const CANVAS_KEYS = ['canvas', 'items', 'courses', 'fetchedAt', 'lastError', 'sent', 'notifUrls', 'known', 'fresh', 'inbox', 'gradeData']

/** The entries of `map` that belong to the student's own tasks. */
const ownOnly = (map, ownIds) => Object.fromEntries(Object.entries(map).filter(([id]) => ownIds.has(id)))

/**
 * What "Disconnect" does to storage. Everything that came from Canvas goes: the work, classes, scores and
 * notifications, ticks and time guesses on Canvas work, the names of hidden Canvas classes, and the title
 * of the assignment a focus session was for. The student's own tasks stay, with their ticks and time guesses;
 * so do focus totals (minutes only), passes and breaks used, the other settings, and the Grades tab choices
 * (`gradePrefs`, kept by class name in case the student reconnects).
 * @param {Record<string, any>} raw  everything in storage
 * @returns {{ remove: string[], set: Record<string, any> }}
 */
export function disconnectPatch(raw = {}) {
  const own = raw.customTasks ?? []
  const ownIds = new Set(own.map((task) => task.id))
  const set = {}
  for (const key of ['manualDone', 'doneAt', 'estimates']) if (raw[key]) set[key] = ownOnly(raw[key], ownIds)
  if (raw.focus && !ownIds.has(raw.focus.taskId) && (raw.focus.taskId !== undefined || raw.focus.taskTitle !== undefined)) {
    const { taskId, taskTitle, ...session } = raw.focus
    set.focus = session
  }
  // A hidden class name is kept only if one of the student's own tasks uses it.
  const ownCourses = new Set(own.map((task) => task.course))
  const muted = raw.settings?.mutedCourses
  if (Array.isArray(muted) && muted.some((name) => !ownCourses.has(name))) set.settings = { ...raw.settings, mutedCourses: muted.filter((name) => ownCourses.has(name)) }
  return { remove: CANVAS_KEYS.filter((key) => key in raw), set }
}
