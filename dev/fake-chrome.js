// A stand-in for the background worker with made-up data, used only when a page
// is opened outside the extension (see src/lib/bridge.js). Add ?state=empty,
// ?state=clear, ?state=break, or ?state=focus to a page's address to see other states.

import { beginWait, dayKey, hasWaited, recordFocusHistory, startFocus, takeBreak, takePass, withDefaults } from '../src/lib/lock.js'
import { viewOf } from '../src/lib/store.js'
import { normalizeGroups, schemeRows } from '../src/lib/canvas.js'
import { normalizeScheme } from '../src/lib/grades.js'
import { sampleFor } from './sample-grades.js'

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

const mode = new URLSearchParams(location.search).get('state') ?? 'locked'
const state = {
  canvas: mode === 'empty' ? undefined : { baseUrl: 'https://school.instructure.com', name: 'Alex Rivera', shortName: 'Alex' },
  settings: withDefaults({ mutedCourses: mode === 'empty' ? [] : ['Student Resources'] }),
  manualDone: {},
  fetchedAt: now - 4 * 60_000,
  breakState: mode === 'break' ? { day: dayKey(new Date()), used: 1, until: now + 7 * 60_000 } : null,
  focus: mode === 'focus' ? { minutes: 25, until: now + 18 * 60_000, breakUntil: now + 23 * 60_000, taskTitle: 'DBQ: Causes of the Civil War' } : null,
  focusLog: { day: dayKey(new Date()), sessions: 2, minutes: 50 },
  focusHistory:
    mode === 'empty'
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
  fresh: mode === 'empty' ? {} : { a4: { kind: 'new', at: now }, t1: { kind: 'moved', at: now } },
  inbox:
    mode === 'empty'
      ? []
      : [
          { id: 'q1:24', kind: 'due', itemId: 'q1', title: '', message: '', url: null, at: now },
          { id: 'a3:24', kind: 'due', itemId: 'a3', title: '', message: '', url: null, at: now },
          { id: 'new:a4', kind: 'new', itemId: 'a4', title: '', message: '', url: null, at: now },
          { id: 'open', kind: 'summary', itemId: null, title: '4 things due soon, 1 late', message: 'Cell respiration lab report, Quiz 3, DBQ, and 1 more', url: null, at: now },
        ],
  courses:
    mode === 'empty'
      ? []
      : [
          { id: 1, name: 'AP Biology', courseCode: 'BIO-401', score: 92.4, grade: 'A-' },
          { id: 2, name: 'Intro to Machine Learning', courseCode: 'CS-310', score: 96.2, grade: 'A' },
          { id: 3, name: 'AP US History', courseCode: 'HIST-402', score: 88.5, grade: 'B+' },
          { id: 4, name: 'Precalculus', courseCode: 'MATH-305', score: 84.1, grade: 'B' },
          { id: 5, name: 'Student Resources', courseCode: 'ADV-100', score: null, grade: null },
        ],
  customTasks:
    mode === 'empty'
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
    mode === 'empty'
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

const listeners = []
const changed = () => listeners.forEach((fn) => fn())

export function onChange(callback) {
  listeners.push(callback)
}

export function activeTabSite() {
  return 'medium.com'
}

export async function send(type, payload = {}) {
  if (type === 'mark-done') {
    if (payload.done) {
      state.manualDone[payload.id] = dayKey(new Date())
      state.doneAt = { ...state.doneAt, [payload.id]: Date.now() }
    } else delete state.manualDone[payload.id]
  } else if (type === 'dismiss-notice') {
    state.inbox = state.inbox.filter((entry) => entry.id !== payload.id)
  } else if (type === 'clear-notices') {
    state.inbox = []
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
    if (!hasWaited(state.pass, state.settings, new Date())) return { ...viewOf(state), error: 'Wait out the pause first.' }
    state.pass = takePass(state.pass, state.settings, new Date(), payload.minutes)
  } else if (type === 'connect') {
    state.canvas = { baseUrl: 'https://school.instructure.com', name: 'Alex Rivera', shortName: 'Alex' }
  } else if (type === 'disconnect') {
    state.canvas = undefined
    state.items = []
    state.courses = []
  } else if (type === 'refresh') {
    state.fetchedAt = Date.now()
  }
  if (type === 'course-grades') {
    const sample = sampleFor(payload.id)
    return { grades: { groups: normalizeGroups(sample.groups), weighted: Boolean(sample.course.apply_assignment_group_weights), scheme: normalizeScheme(schemeRows(sample.course.grading_scheme)), at: Date.now() } }
  }
  if (type === 'save-grade-prefs') state.gradePrefs = { ...state.gradePrefs, [payload.course]: { ...state.gradePrefs?.[payload.course], ...payload.patch } }
  if (type === 'test-notification') return { ...viewOf(state), notifyTest: { ok: true, level: 'granted' } }
  if (type !== 'get-state') queueMicrotask(changed)
  return viewOf(state)
}
