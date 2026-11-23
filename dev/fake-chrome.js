// A stand-in for the background worker with made-up data, used only when a page
// is opened outside the extension (see src/lib/bridge.js). Add ?state=empty,
// ?state=clear or ?state=break to a page's address to see other states.

import { dayKey, startFocus, takeBreak, withDefaults } from '../src/lib/lock.js'
import { viewOf } from '../src/lib/store.js'

const now = Date.now()
const due = (hours) => new Date(now + hours * 3_600_000).toISOString()
const item = (id, title, course, hours, extra = {}) => ({
  id, title, course, dueAt: due(hours), type: 'assignment', typeLabel: 'Assignment', isTest: false, points: 20,
  url: 'https://school.instructure.com/x', status: 'todo', ...extra,
})

const mode = new URLSearchParams(location.search).get('state') ?? 'locked'
const state = {
  canvas: mode === 'empty' ? undefined : { baseUrl: 'https://school.instructure.com', name: 'Alex Rivera', shortName: 'Alex' },
  settings: withDefaults(),
  manualDone: {},
  fetchedAt: now - 4 * 60_000,
  breakState: mode === 'break' ? { day: dayKey(new Date()), used: 1, until: now + 7 * 60_000 } : null,
  focus: mode === 'focus' ? { minutes: 25, until: now + 18 * 60_000, breakUntil: now + 23 * 60_000 } : null,
  focusLog: { day: dayKey(new Date()), sessions: 2, minutes: 50 },
  fresh: mode === 'empty' ? {} : { a4: { kind: 'new', at: now }, t1: { kind: 'moved', at: now } },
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
        ].map((i) => (mode === 'clear' ? { ...i, status: 'done' } : i)),
}

const listeners = []
const changed = () => listeners.forEach((fn) => fn())

export function onChange(callback) {
  listeners.push(callback)
}

export async function send(type, payload) {
  if (type === 'mark-done') {
    if (payload.done) state.manualDone[payload.id] = dayKey(new Date())
    else delete state.manualDone[payload.id]
  } else if (type === 'save-settings') state.settings = payload.settings
  else if (type === 'take-break') state.breakState = takeBreak(state.breakState, state.settings, new Date()) ?? state.breakState
  else if (type === 'end-break') state.breakState = { ...state.breakState, until: 0 }
  else if (type === 'start-focus') state.focus = startFocus(state.settings, new Date(), payload.minutes)
  else if (type === 'end-focus') state.focus = null
  else if (type === 'clear-fresh') state.fresh = {}
  else if (type === 'set-estimate') state.estimates = { ...state.estimates, [payload.id]: payload.minutes }
  else if (type === 'take-pass') state.pass = { day: dayKey(new Date()), count: (state.pass?.count ?? 0) + 1, until: Date.now() + (payload.minutes ?? state.settings.passMinutes) * 60_000 }
  else if (type === 'connect') state.canvas = { baseUrl: 'https://school.instructure.com', name: 'Alex Rivera', shortName: 'Alex' }
  else if (type === 'disconnect') {
    state.canvas = undefined
    state.items = []
  }
  if (type === 'test-notification') return { ...viewOf(state), notifyTest: { ok: true, level: 'granted' } }
  if (type !== 'get-state') queueMicrotask(changed)
  return viewOf(state)
}
