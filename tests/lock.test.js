import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  blockRules, blockingItems, breaksLeft, cleanSite, current, diffItems, estimate, passesToday, pauseWait, takePass, tonightPlan, groupOf, importance, isDone, lockState, logFocus, pruneFresh, ranked,
  startFocus, takeBreak, whyImportant, withDefaults, withinHours,
} from '../src/lib/lock.js'

const NOW = new Date(2026, 10, 18, 15, 0) // Wed 18 Nov 2026, 3:00 pm local
const at = (dayOffset, hour) => new Date(2026, 10, 18 + dayOffset, hour, 0).toISOString()
const item = (id, due, extra = {}) => ({ id, title: id, dueAt: due, status: 'todo', isTest: false, ...extra })
const settings = withDefaults()

test('work due today blocks; tomorrow does not, unless the window is wider', () => {
  const items = [item('tonight', at(0, 23)), item('tomorrow', at(1, 9)), item('nextweek', at(6, 9))]
  assert.deepEqual(blockingItems(items, settings, {}, NOW).map((i) => i.id), ['tonight'])
  assert.deepEqual(blockingItems(items, { ...settings, window: '24h' }, {}, NOW).map((i) => i.id), ['tonight', 'tomorrow'])
  assert.deepEqual(blockingItems(items, { ...settings, window: '48h' }, {}, NOW).map((i) => i.id), ['tonight', 'tomorrow'])
})

test('overdue homework blocks, a test that already happened does not', () => {
  const items = [item('late', at(-2, 9), { status: 'missing' }), item('old-quiz', at(-1, 9), { isTest: true })]
  assert.deepEqual(blockingItems(items, settings, {}, NOW).map((i) => i.id), ['late'])
  assert.deepEqual(blockingItems(items, { ...settings, includeOverdue: false }, {}, NOW), [])
})

test('done in Canvas or marked done by hand stops an item blocking', () => {
  const items = [item('submitted', at(0, 23), { status: 'done' }), item('paper', at(0, 23)), item('quiz', at(0, 20), { isTest: true })]
  assert.deepEqual(blockingItems(items, settings, {}, NOW).map((i) => i.id), ['paper', 'quiz'])
  assert.deepEqual(blockingItems(items, settings, { paper: '2026-11-18' }, NOW).map((i) => i.id), ['quiz'])
  // "I studied" on a test only counts for the day it was ticked.
  assert.ok(isDone(items[2], { quiz: '2026-11-18' }, NOW))
  assert.ok(!isDone(items[2], { quiz: '2026-11-17' }, NOW))
  assert.deepEqual(blockingItems(items, { ...settings, includeTests: false }, { paper: '2026-11-18' }, NOW), [])
})

test('lock hours, including ranges that cross midnight', () => {
  assert.ok(withinHours(null, NOW))
  assert.ok(withinHours({ start: '14:00', end: '22:00' }, NOW))
  assert.ok(!withinHours({ start: '16:00', end: '22:00' }, NOW))
  assert.ok(withinHours({ start: '20:00', end: '16:00' }, NOW))
  assert.ok(!withinHours({ start: '20:00', end: '07:00' }, NOW))
})

test('lock state says why', () => {
  const items = [item('tonight', at(0, 23))]
  const base = { items, settings, manualDone: {}, breakState: null, now: NOW }
  assert.equal(lockState(base).reason, 'locked')
  assert.equal(lockState(base).locked, true)
  assert.equal(lockState({ ...base, settings: { ...settings, lockEnabled: false } }).reason, 'off')
  assert.equal(lockState({ ...base, items: [] }).reason, 'clear')
  assert.equal(lockState({ ...base, settings: { ...settings, hours: { start: '18:00', end: '22:00' } } }).reason, 'outside-hours')
  const onBreak = lockState({ ...base, breakState: { until: NOW.getTime() + 60_000 } })
  assert.equal(onBreak.reason, 'break')
  assert.equal(onBreak.locked, false)
  assert.equal(lockState({ ...base, breakState: { until: NOW.getTime() - 1 } }).reason, 'locked') // break ran out
})

test('breaks are limited per day and reset the next day', () => {
  let state = null
  for (let i = 0; i < 3; i++) {
    state = takeBreak(state, settings, NOW)
    assert.equal(state.used, i + 1)
  }
  assert.equal(state.until, NOW.getTime() + 10 * 60_000)
  assert.equal(breaksLeft(state, settings, NOW), 0)
  assert.equal(takeBreak(state, settings, NOW), null)
  const tomorrow = new Date(2026, 10, 19, 9, 0)
  assert.equal(breaksLeft(state, settings, tomorrow), 3)
  assert.equal(takeBreak(state, settings, tomorrow).used, 1)
})

test('cleans up sites the student types', () => {
  assert.equal(cleanSite('https://www.YouTube.com/feed/subscriptions'), 'youtube.com')
  assert.equal(cleanSite(' reddit.com '), 'reddit.com')
  assert.equal(cleanSite('old.reddit.com/r/all'), 'old.reddit.com')
  for (const bad of ['', 'youtube', 'not a site', 'http://', 'a b.com']) assert.equal(cleanSite(bad), null)
})

test('blocking rules exist only while locked and send sites to the blocked page', () => {
  assert.deepEqual(blockRules(['youtube.com'], false), [])
  const rules = blockRules(['youtube.com', 'reddit.com'], true)
  assert.deepEqual(rules.map((r) => r.id), [1, 2])
  assert.deepEqual(rules[0].condition, { requestDomains: ['youtube.com'], resourceTypes: ['main_frame'] })
  assert.equal(rules[1].action.redirect.extensionPath, '/src/blocked/blocked.html?site=reddit.com')
})

test('groups items by when they are due', () => {
  assert.equal(groupOf(item('a', at(-1, 9)), NOW), 'Overdue')
  assert.equal(groupOf(item('a', at(-1, 9), { status: 'done' }), NOW), 'Today') // finished work is never "overdue"
  assert.equal(groupOf(item('a', at(0, 23)), NOW), 'Today')
  assert.equal(groupOf(item('a', at(1, 9)), NOW), 'Tomorrow')
  assert.equal(groupOf(item('a', at(4, 9)), NOW), 'This week')
  assert.equal(groupOf(item('a', at(9, 9)), NOW), 'Later')
  assert.equal(groupOf(item('a', null), NOW), 'No due date')
})

test('settings from an older version get the new defaults', () => {
  const merged = withDefaults({ window: '24h', notify: { dailyAt: null } })
  assert.equal(merged.window, '24h')
  assert.equal(merged.notify.dailyAt, null)
  assert.deepEqual(merged.notify.hoursBefore, [24, 2])
  assert.ok(merged.sites.includes('youtube.com'))
})

test('a focus session blocks whatever is due, then gives a break that unblocks whatever is due', () => {
  const focus = startFocus(settings, NOW)
  assert.equal(focus.until, NOW.getTime() + 25 * 60_000)
  assert.equal(focus.breakUntil, focus.until + 5 * 60_000)
  assert.equal(startFocus(settings, NOW, 45).minutes, 45)
  assert.equal(startFocus(settings, NOW, 9999).minutes, 180) // capped

  const nothingDue = { items: [], settings, manualDone: {}, breakState: null, focus }
  const during = lockState({ ...nothingDue, now: new Date(NOW.getTime() + 60_000) })
  assert.equal(during.reason, 'focus')
  assert.equal(during.locked, true)
  // Focus even overrides "blocking is off" and lock hours: the student asked for it.
  assert.equal(lockState({ ...nothingDue, settings: { ...settings, lockEnabled: false }, now: NOW }).locked, true)

  const workDue = { ...nothingDue, items: [item('tonight', at(0, 23))] }
  const resting = lockState({ ...workDue, now: new Date(focus.until + 60_000) })
  assert.equal(resting.reason, 'rest')
  assert.equal(resting.locked, false)
  assert.equal(resting.restUntil, focus.breakUntil)

  const after = lockState({ ...workDue, now: new Date(focus.breakUntil + 1000) })
  assert.equal(after.reason, 'locked') // back to the due-work rules
  assert.equal(lockState({ ...nothingDue, now: new Date(focus.breakUntil + 1000) }).reason, 'clear')
})

test('finished focus sessions are tallied per day', () => {
  let log = logFocus(null, { minutes: 25 }, NOW)
  log = logFocus(log, { minutes: 45 }, NOW)
  assert.deepEqual(log, { day: '2026-11-18', sessions: 2, minutes: 70 })
  assert.deepEqual(logFocus(log, { minutes: 25 }, new Date(2026, 10, 19, 9, 0)), { day: '2026-11-19', sessions: 1, minutes: 25 })
})

test('homework is ranked most important first, with a reason', () => {
  const items = [
    item('small-tomorrow', at(1, 9), { points: 5 }),
    item('big-in-3-days', at(3, 9), { points: 100 }),
    item('tonight', at(0, 21), { points: 10 }),
    item('overdue-small', at(-1, 9), { points: 5, status: 'missing' }),
    item('overdue-big', at(-2, 9), { points: 50, status: 'missing' }),
    item('next-week', at(8, 9), { points: 10 }),
    item('finished', at(0, 20), { status: 'done', points: 500 }),
  ]
  assert.deepEqual(ranked(items, {}, NOW).map((i) => i.id), ['overdue-big', 'overdue-small', 'tonight', 'small-tomorrow', 'big-in-3-days', 'next-week'])
  // Ticking something off takes it out of the ranking.
  assert.ok(!ranked(items, { tonight: '2026-11-18' }, NOW).some((i) => i.id === 'tonight'))
  // Worth breaks ties: of things due at the same time, a test comes first, then the bigger assignment.
  const tie = [item('a', at(1, 9), { points: 10 }), item('b', at(1, 9), { points: 80 }), item('c', at(1, 9), { points: 10, isTest: true })]
  assert.deepEqual(ranked(tie, {}, NOW).map((i) => i.id), ['c', 'b', 'a'])
  assert.ok(importance(items[4], NOW) > importance(items[2], NOW))

  assert.equal(whyImportant(items[3], NOW), 'Overdue')
  assert.equal(whyImportant(items[2], NOW), 'Due in 6 h')
  assert.equal(whyImportant(item('x', at(0, 15) /* now */, {}), new Date(NOW.getTime() - 30 * 60_000)), 'Due in 30 min')
  assert.equal(whyImportant(items[0], NOW), 'Due tomorrow')
  assert.equal(whyImportant(item('y', at(1, 9), { points: 80 }), NOW), 'Tomorrow · 80 pts')
  assert.equal(whyImportant(items[1], NOW), 'Worth 100 pts')
  assert.equal(whyImportant(items[5], NOW), 'In 8 days')
})

test('spots newly posted work and moved due dates, but not on the first load', () => {
  const a = item('a', at(1, 9))
  const b = item('b', at(2, 9))
  const first = diffItems(undefined, [a, b])
  assert.deepEqual(first.events, []) // connecting for the first time isn't news
  assert.deepEqual(first.known, { a: a.dueAt, b: b.dueAt })

  const moved = { ...b, dueAt: at(4, 9) }
  const c = item('c', at(3, 9))
  const alreadyDone = item('d', at(3, 9), { status: 'done' })
  const second = diffItems(first.known, [a, moved, c, alreadyDone])
  assert.deepEqual(second.events, [{ id: 'b', kind: 'moved', from: b.dueAt }, { id: 'c', kind: 'new' }])
  assert.deepEqual(diffItems(second.known, [a, moved, c, alreadyDone]).events, []) // told once
})

test('new and moved marks last two days and disappear with the item', () => {
  const fresh = { a: { kind: 'new', at: NOW.getTime() - 3_600_000 }, old: { kind: 'new', at: NOW.getTime() - 50 * 3_600_000 }, gone: { kind: 'new', at: NOW.getTime() } }
  assert.deepEqual(Object.keys(pruneFresh(fresh, [item('a', at(1, 9)), item('old', at(1, 9))], NOW)), ['a'])
})

test('tests and quizzes that have already happened are dropped; late homework stays', () => {
  const items = [
    item('old-quiz', at(-1, 9), { isTest: true, status: 'missing' }),
    item('quiz-this-morning', at(0, 9), { isTest: true }),
    item('quiz-tonight', at(0, 20), { isTest: true }),
    item('late-homework', at(-1, 9), { status: 'missing' }),
    item('no-date-test', null, { isTest: true }),
  ]
  assert.deepEqual(current(items, NOW).map((i) => i.id), ['quiz-tonight', 'late-homework', 'no-date-test'])
})

test('pause style: waiting out the pause opens the sites for a few minutes, and is counted', () => {
  const pausing = { ...settings, blockStyle: 'pause', passMinutes: 5 }
  const base = { items: [item('tonight', at(0, 23))], manualDone: {}, breakState: null, focus: null }
  assert.equal(lockState({ ...base, settings: pausing, pass: null, now: NOW }).reason, 'locked')

  const pass = takePass(null, pausing, NOW)
  assert.deepEqual(pass, { day: '2026-11-18', count: 1, until: NOW.getTime() + 5 * 60_000 })
  const during = lockState({ ...base, settings: pausing, pass, now: new Date(NOW.getTime() + 60_000) })
  assert.equal(during.reason, 'pass')
  assert.equal(during.locked, false)
  assert.equal(lockState({ ...base, settings: pausing, pass, now: new Date(pass.until + 1000) }).reason, 'locked')

  // A pass means nothing in block style, and never opens the sites during focus time.
  assert.equal(lockState({ ...base, settings: { ...settings, blockStyle: 'block' }, pass, now: NOW }).reason, 'locked')
  assert.equal(lockState({ ...base, settings: pausing, pass, focus: startFocus(pausing, NOW), now: NOW }).reason, 'focus')

  assert.equal(takePass(pass, pausing, NOW).count, 2)
  assert.equal(takePass(null, pausing, NOW, 15).until, NOW.getTime() + 15 * 60_000) // a length picked on the pause screen
  assert.equal(takePass(null, pausing, NOW, 999).until, NOW.getTime() + 30 * 60_000) // capped

  // The wait doubles each time it's been waited out today, up to five minutes, and starts over the next day.
  const waits = [0, 1, 2, 3, 5, 9].map((count) => pauseWait(pausing, { day: '2026-11-18', count, until: 0 }, NOW))
  assert.deepEqual(waits, [10, 20, 40, 80, 300, 300])
  assert.equal(pauseWait(pausing, null, NOW), 10)
  assert.equal(pauseWait(pausing, { day: '2026-11-17', count: 6, until: 0 }, NOW), 10)
  assert.equal(passesToday(pass, NOW), 1)
  assert.equal(passesToday(pass, new Date(2026, 10, 19, 9, 0)), 0)
  assert.equal(takePass(pass, pausing, new Date(2026, 10, 19, 9, 0)).count, 1) // a new day starts the count again
})

test('tonight\'s plan adds up late work and what is due by the end of tomorrow', () => {
  assert.equal(estimate(item('a', at(0, 20), { points: 5 })), 15)
  assert.equal(estimate(item('a', at(0, 20), { points: 30 })), 30)
  assert.equal(estimate(item('a', at(0, 20), { points: 50 })), 45)
  assert.equal(estimate(item('a', at(0, 20), { points: 100 })), 60)
  assert.equal(estimate(item('a', at(0, 20), {})), 30)
  assert.equal(estimate(item('a', at(0, 20), { isTest: true, points: 100 })), 45)
  assert.equal(estimate(item('a', at(0, 20), { points: 5 }), { a: 90 }), 90) // the student's own number wins

  const items = [
    item('late', at(-1, 9), { points: 30, status: 'missing' }),
    item('tonight', at(0, 23), { points: 50 }),
    item('tomorrow-test', at(1, 10), { isTest: true }),
    item('next-week', at(6, 9), { points: 100 }),
    item('finished', at(0, 22), { points: 100, status: 'done' }),
    item('old-quiz', at(-1, 9), { isTest: true }),
  ]
  const plan = tonightPlan({ items, manualDone: {}, estimates: { tonight: 60 }, settings, now: NOW })
  assert.deepEqual(plan.rows.map((r) => [r.item.id, r.minutes]), [['late', 30], ['tonight', 60], ['tomorrow-test', 45]])
  assert.equal(plan.minutes, 135)
  assert.equal(plan.sessions, 6) // 135 minutes in 25-minute sessions
  assert.deepEqual(tonightPlan({ items: [], manualDone: {}, estimates: {}, settings, now: NOW }), { rows: [], minutes: 0, sessions: 0 })
})
