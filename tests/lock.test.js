import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  blockRules, blockedPageUrl, returnUrl, blockingItems, breaksLeft, cleanSite, courseSummaries, current, diffItems, estimate, groupOf, importance, isDone, lockState, logFocus, scheduleUntil, isShellCourse, repeatLabel, markDone, recentFirst, DEFAULT_SETTINGS, passesToday, pauseWait, pruneFresh, ranked,
  recordFocusHistory, startFocus, takeBreak, takePass, beginWait, hasWaited, WAIT_GRACE_MS, passLength, OVERDUE_BLOCK_DAYS, PASS_MIN_MINUTES, PASS_MAX_MINUTES, tonightPlan, weekFocusSeries, weeklySchedule, whyImportant, withDefaults, withinHours,
  byUrgency,
  focusLength,
  progressPercent,
  showsBlocksChip,
  nextOccurrence,
  rollTask,
  urgency,
  daysAway,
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

test('homework more than a week late stops blocking', () => {
  assert.equal(OVERDUE_BLOCK_DAYS, 7)
  const items = [item('six-days', at(-6, 9), { status: 'missing' }), item('just-under', at(-7, 16)), item('just-over', at(-7, 14)), item('a-month', at(-30, 9), { status: 'missing' })]
  assert.deepEqual(blockingItems(items, settings, {}, NOW).map((i) => i.id), ['six-days', 'just-under'])
  // It is still on the lists, as overdue: it just doesn't lock anything.
  assert.equal(groupOf(items[3], NOW), 'Overdue')
  assert.equal(lockState({ items: [items[3]], settings, manualDone: {}, breakState: null, focus: null, pass: null, now: NOW }).reason, 'clear')
})

test('the pause has to be waited out before a pass is given', () => {
  const pausing = { ...settings, blockStyle: 'pause', pauseSeconds: 10 }
  const later = (seconds) => new Date(NOW.getTime() + seconds * 1000)
  assert.equal(hasWaited(null, pausing, NOW), false) // no wait was ever started
  assert.equal(hasWaited({ day: '2026-11-18', count: 0, until: 0 }, pausing, NOW), false)

  const waiting = beginWait(null, pausing, NOW)
  assert.deepEqual(waiting, { day: '2026-11-18', count: 0, until: 0, waitFrom: NOW.getTime() })
  assert.equal(hasWaited(waiting, pausing, later(5)), false)
  assert.equal(hasWaited(waiting, pausing, later(8.9)), false)
  assert.equal(hasWaited(waiting, pausing, later(9)), true) // a second of slack
  assert.equal(hasWaited(waiting, pausing, later(10)), true)
  assert.equal(beginWait(waiting, pausing, later(5)), waiting) // a second tab or a redraw doesn't restart it

  // Taking the pass uses the wait up, and the next one is twice as long.
  const pass = takePass(waiting, pausing, later(10))
  assert.equal(pass.waitFrom, undefined)
  assert.equal(hasWaited(pass, pausing, later(700)), false)
  const again = beginWait(pass, pausing, later(700))
  assert.equal(again.count, 1)
  assert.equal(again.until, pass.until)
  assert.equal(hasWaited(again, pausing, later(712)), false)
  assert.equal(hasWaited(again, pausing, later(720)), true)

  // Yesterday's wait and count don't carry over.
  const tomorrow = new Date(2026, 10, 19, 9, 0)
  assert.equal(hasWaited(again, pausing, tomorrow), false)
  assert.deepEqual(beginWait(again, pausing, tomorrow), { day: '2026-11-19', count: 0, until: pass.until, waitFrom: tomorrow.getTime() })
})

test('a wait left behind expires: it can\'t be used hours later, and opening the pause again starts a fresh one', () => {
  const pausing = { ...settings, blockStyle: 'pause', pauseSeconds: 10 }
  const at = (h, m = 0, sec = 0) => new Date(2026, 10, 18, h, m, sec)
  const morning = beginWait(null, pausing, at(9)) // the pause page was opened at 9:00 and closed
  assert.equal(hasWaited(morning, pausing, at(15)), false) // a pass asked for at 15:00 gets no credit for it
  const fresh = beginWait(morning, pausing, at(15))
  assert.deepEqual(fresh, { day: '2026-11-18', count: 0, until: 0, waitFrom: at(15).getTime() })
  assert.equal(hasWaited(fresh, pausing, at(15, 0, 5)), false)
  assert.equal(hasWaited(fresh, pausing, at(15, 0, 10)), true)

  // The edge: usable for the grace window after the wait is over, and not a moment longer.
  const edge = new Date(at(9).getTime() + 10_000 + WAIT_GRACE_MS)
  assert.equal(hasWaited(morning, pausing, edge), true)
  assert.equal(hasWaited(morning, pausing, new Date(edge.getTime() + 1)), false)
  // An expired wait keeps today's count, so the next wait is still the doubled one.
  const counted = { day: '2026-11-18', count: 2, until: 0, waitFrom: at(9).getTime() }
  assert.equal(beginWait(counted, pausing, at(15)).count, 2)
})

test('a second tab or a redraw can\'t push a live wait back, while it runs or once it is over', () => {
  const pausing = { ...settings, blockStyle: 'pause', pauseSeconds: 10 }
  const later = (seconds) => new Date(NOW.getTime() + seconds * 1000)
  const waiting = beginWait(null, pausing, NOW)
  for (const seconds of [0, 3, 9.5, 10, 60, 10 + WAIT_GRACE_MS / 1000]) assert.equal(beginWait(waiting, pausing, later(seconds)), waiting)
  assert.equal(hasWaited(beginWait(waiting, pausing, later(9.5)), pausing, later(10)), true)
  assert.notEqual(beginWait(waiting, pausing, later(11 + WAIT_GRACE_MS / 1000)), waiting) // only once it has expired
})

test('a wait begun before midnight still counts after it, and the pass is the new day\'s first', () => {
  const pausing = { ...settings, blockStyle: 'pause', pauseSeconds: 5 }
  const before = new Date(2026, 10, 18, 23, 59, 50)
  const after = (sec) => new Date(2026, 10, 19, 0, 0, sec)
  // Two passes taken already, so this wait is 20 seconds.
  const waiting = beginWait({ day: '2026-11-18', count: 2, until: 0 }, pausing, before)
  assert.equal(hasWaited(waiting, pausing, after(5)), false) // 15s in: still judged as a 20s wait, not the new day's 5s
  assert.equal(hasWaited(waiting, pausing, after(15)), true) // 25s in
  assert.equal(beginWait(waiting, pausing, after(5)), waiting) // midnight doesn't restart it either
  const pass = takePass(waiting, pausing, after(15))
  assert.deepEqual(pass, { day: '2026-11-19', count: 1, until: after(15).getTime() + pausing.passMinutes * 60_000 })
  assert.equal(passesToday(pass, after(15)), 1)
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
  const page = 'chrome-extension://abc/src/blocked/blocked.html'
  assert.deepEqual(blockRules(['youtube.com'], false, page), [])
  const rules = blockRules(['youtube.com', 'reddit.com'], true, page)
  assert.deepEqual(rules.map((r) => r.id), [1, 2])
  assert.deepEqual(rules[0].condition.resourceTypes, ['main_frame'])
  // The whole address being opened is carried after the "#".
  assert.equal(rules[1].action.redirect.regexSubstitution, `${page}?site=reddit.com#\\0`)
  const matches = (url) => new RegExp(rules[0].condition.regexFilter).test(url)
  assert.ok(matches('https://www.youtube.com/watch?v=abc'))
  assert.ok(matches('http://youtube.com'))
  assert.ok(matches('https://m.youtube.com/shorts/x#t=3'))
  assert.ok(!matches('https://notyoutube.com/'))
  assert.ok(!matches('https://youtube.com.evil.example/'))
  assert.ok(!matches('https://example.com/?u=https://youtube.com/'))
  assert.equal(blockedPageUrl(page, 'youtube.com', 'https://www.youtube.com/watch?v=abc'), `${page}?site=youtube.com#https://www.youtube.com/watch?v=abc`)
})

test('the blocked page only sends you on to a real page of the blocked site', () => {
  assert.equal(returnUrl('https://www.youtube.com/watch?v=abc&t=10s', 'youtube.com'), 'https://www.youtube.com/watch?v=abc&t=10s')
  assert.equal(returnUrl('http://youtube.com', 'youtube.com'), 'http://youtube.com/')
  assert.equal(returnUrl('', 'youtube.com'), null)
  assert.equal(returnUrl('not an address', 'youtube.com'), null)
  assert.equal(returnUrl('https://evil.example/watch', 'youtube.com'), null) // another site
  assert.equal(returnUrl('https://youtube.com.evil.example/', 'youtube.com'), null)
  assert.equal(returnUrl('https://notyoutube.com/', 'youtube.com'), null)
  assert.equal(returnUrl('javascript:alert(1)//youtube.com', 'youtube.com'), null)
  assert.equal(returnUrl('https://youtube.com@evil.example/', 'youtube.com'), null)
  assert.equal(returnUrl('https://user:pw@youtube.com/', 'youtube.com'), null)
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

test('the words on a row count calendar days, the way the Upcoming tab groups them', () => {
  // Friday 9 am is 42 hours after Wednesday 3 pm: inside 48 hours, but not tomorrow.
  const friday = item('fri', at(2, 9))
  assert.equal(groupOf(friday, NOW), 'This week')
  assert.equal(whyImportant(friday, NOW), 'In 2 days')
  assert.equal(daysAway(at(2, 9), NOW), 2)
  // Late tomorrow night is more than a day off but still tomorrow's date.
  assert.equal(whyImportant(item('thu', at(1, 23)), NOW), 'Due tomorrow')
  assert.equal(whyImportant(item('tonight', at(0, 23)), new Date(2026, 10, 18, 8, 0)), 'Due today')
  // Every row says the day its group says.
  for (const [offset, hour] of [[1, 0], [1, 9], [1, 23], [2, 0], [2, 14], [3, 9], [6, 23]]) {
    const row = item('x', at(offset, hour))
    const words = whyImportant(row, NOW)
    if (/^Due in \d+ h$/.test(words)) continue // within twelve hours it counts hours instead
    assert.equal(words === 'Due tomorrow', groupOf(row, NOW) === 'Tomorrow', `${offset} days, ${hour}:00`)
    if (offset > 1) assert.equal(words, `In ${offset} days`)
  }
})

test('a test says it is a test, which is why it sits above homework due sooner', () => {
  const quiz = (id, due, extra = {}) => item(id, due, { isTest: true, ...extra })
  assert.equal(whyImportant(quiz('q4', at(4, 9)), NOW), 'Test in 4 days')
  assert.equal(whyImportant(quiz('q1', at(1, 9)), NOW), 'Test tomorrow')
  assert.equal(whyImportant(quiz('q1b', at(1, 9), { points: 80 }), NOW), 'Test tomorrow · 80 pts')
  assert.equal(whyImportant(quiz('q0', at(0, 23)), new Date(2026, 10, 18, 8, 0)), 'Test today')
  assert.equal(whyImportant(quiz('qh', at(0, 21)), NOW), 'Test in 6 h')
  assert.equal(whyImportant(quiz('qm', at(0, 15)), new Date(NOW.getTime() - 30 * 60_000)), 'Test in 30 min')
  // The test four days off outranks the homework two days off; the words now say why.
  assert.ok(urgency(quiz('q4', at(4, 9)), NOW) >= urgency(item('hw', at(2, 9)), NOW))
})

test('the view says which task a focus session is about, by id', () => {
  const focus = startFocus(settings, NOW, 25, { id: 'c1', title: 'Read' })
  const state = (f) => lockState({ items: [], settings, manualDone: {}, breakState: null, focus: f, pass: null, now: NOW })
  assert.equal(state(focus).focusTaskId, 'c1')
  assert.equal(state(focus).focusTask, 'Read')
  assert.equal(state(startFocus(settings, NOW, 25)).focusTaskId, null, 'a session with no task')
  assert.equal(state(null).focusTaskId, null)
  // Once the session is over there is no task any more.
  assert.equal(lockState({ items: [], settings, manualDone: {}, breakState: null, focus, pass: null, now: new Date(focus.until + 1000) }).focusTaskId, null)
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
  const pausing = { ...settings, blockStyle: 'pause', pauseSeconds: 10, passMinutes: 5 }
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
  assert.equal(takePass(null, pausing, NOW, 999).until, NOW.getTime() + PASS_MAX_MINUTES * 60_000) // capped at what the pause screen offers
  assert.equal(takePass(null, pausing, NOW, 1).until, NOW.getTime() + PASS_MIN_MINUTES * 60_000)
  assert.equal(passLength(undefined, { passMinutes: 30 }), 15) // a setting outside the range is pulled in too
  assert.equal(passLength('nonsense', pausing), 5)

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

test('muted courses are excluded from blocking and tonight plan', () => {
  const items = [
    item('bio', at(0, 23), { course: 'AP Biology' }),
    item('hr', at(0, 23), { course: 'Homeroom' }),
  ]
  const mutedSettings = { ...settings, mutedCourses: ['Homeroom'] }
  assert.deepEqual(blockingItems(items, mutedSettings, {}, NOW).map((i) => i.id), ['bio'])
  assert.deepEqual(tonightPlan({ items, manualDone: {}, estimates: {}, settings: mutedSettings, now: NOW }).rows.map((r) => r.item.id), ['bio'])
})

test('focus history rolls over 14 days and builds a 7-day series', () => {
  let history = recordFocusHistory({ '2026-10-01': { sessions: 2, minutes: 50 } }, { minutes: 25 }, NOW)
  history = recordFocusHistory(history, { minutes: 45 }, NOW)
  assert.equal(history['2026-10-01'], undefined)
  assert.deepEqual(history['2026-11-18'], { sessions: 2, minutes: 70 })
  const series = weekFocusSeries(history, NOW)
  assert.equal(series.length, 7)
  assert.equal(series[6].label, 'Today')
  assert.equal(series[6].minutes, 70)
})

test('courseSummaries and weeklySchedule organize items by class and day', () => {
  const items = [
    item('a', at(-1, 9), { course: 'AP Biology', status: 'missing', points: 20 }),
    item('b', at(0, 20), { course: 'AP Biology', status: 'done', points: 10 }),
    item('c', at(1, 10), { course: 'Homeroom', points: 10 }),
  ]
  const courses = [{ id: 1, name: 'AP Biology', courseCode: 'BIO', score: 91.5, grade: 'A-' }]
  const s = { ...settings, mutedCourses: ['Homeroom'] }
  const summary = courseSummaries(items, courses, {}, s, NOW)
  assert.equal(summary[0].name, 'AP Biology')
  assert.equal(summary[0].overdue, 1)
  assert.equal(summary[0].done, 1)
  assert.equal(summary[1].name, 'Homeroom')
  assert.equal(summary[1].muted, true)

  const week = weeklySchedule(items, {}, {}, s, NOW)
  assert.deepEqual(week.map((b) => b.label), ['Overdue'])
  assert.equal(week[0].minutes, 30)
})

test('urgency runs from 0 for work far off to 4 for work due within a day', () => {
  const now = new Date('2026-03-02T16:00:00')
  const due = (hours, extra = {}) => ({ id: `u${hours}`, dueAt: new Date(now.getTime() + hours * 3_600_000).toISOString(), status: 'todo', ...extra })
  assert.equal(urgency(due(-5), now), 4) // overdue
  assert.equal(urgency(due(6), now), 4)
  assert.equal(urgency(due(30), now), 3)
  assert.equal(urgency(due(72), now), 2)
  assert.equal(urgency(due(120), now), 1)
  assert.equal(urgency(due(400), now), 0)
  assert.equal(urgency({ id: 'n', dueAt: null, status: 'todo' }, now), 0)
  // A test counts one step sooner, but not when it's more than two weeks away.
  assert.equal(urgency(due(72, { isTest: true }), now), 3)
  assert.equal(urgency(due(400, { isTest: true }), now), 0)
})

test('byUrgency puts the reddest work first and leaves out finished work', () => {
  const now = new Date('2026-03-02T16:00:00')
  const at = (hours) => new Date(now.getTime() + hours * 3_600_000).toISOString()
  const items = [
    { id: 'far-big', dueAt: at(200), points: 200, status: 'todo' },
    { id: 'soon-small', dueAt: at(30), points: 5, status: 'todo' },
    { id: 'late', dueAt: at(-2), points: 10, status: 'todo' },
    { id: 'handed-in', dueAt: at(3), points: 10, status: 'done' },
  ]
  assert.deepEqual(byUrgency(items, {}, now).map((i) => i.id), ['late', 'soon-small', 'far-big'])
})

test('a repeating task comes round on the next day or week after now, at the same time of day', () => {
  const first = new Date(2026, 2, 2, 17, 0) // Monday 5pm
  const now = new Date(2026, 2, 2, 18, 0)
  assert.equal(new Date(nextOccurrence(first.toISOString(), 'weekly', now)).getTime(), new Date(2026, 2, 9, 17, 0).getTime())
  assert.equal(new Date(nextOccurrence(first.toISOString(), 'daily', now)).getTime(), new Date(2026, 2, 3, 17, 0).getTime())
  // Left undone for three weeks, it skips the missed ones rather than piling up.
  const later = new Date(2026, 2, 24, 9, 0)
  assert.equal(new Date(nextOccurrence(first.toISOString(), 'weekly', later)).getTime(), new Date(2026, 2, 30, 17, 0).getTime())
  // Done early, it still moves on to the following one.
  const early = new Date(2026, 2, 2, 12, 0)
  assert.equal(new Date(nextOccurrence(first.toISOString(), 'weekly', early)).getTime(), new Date(2026, 2, 9, 17, 0).getTime())
})

test('ticking a repeating task moves it on; a one-off task is left for the done mark', () => {
  const now = new Date(2026, 2, 2, 18, 0)
  const tasks = [
    { id: 'dishes', title: 'Do the dishes', dueAt: new Date(2026, 2, 2, 17, 0).toISOString(), repeat: 'weekly' },
    { id: 'once', title: 'Buy a calculator', dueAt: new Date(2026, 2, 3, 17, 0).toISOString(), repeat: null },
  ]
  const rolled = rollTask(tasks, 'dishes', now)
  assert.equal(new Date(rolled[0].dueAt).getTime(), new Date(2026, 2, 9, 17, 0).getTime())
  assert.equal(rolled[1], tasks[1])
  assert.equal(rollTask(tasks, 'once', now), null)
  assert.equal(rollTask(tasks, 'missing', now), null)
})

test('focus hours run on the chosen days between the chosen times, including past midnight', () => {
  const weekdays = { enabled: true, start: '16:00', end: '22:00', days: [1, 2, 3, 4, 5] }
  const wed = (h, m = 0) => new Date(2026, 10, 18, h, m) // a Wednesday
  assert.equal(scheduleUntil(weekdays, wed(15, 59)), null)
  assert.equal(scheduleUntil(weekdays, wed(16, 0)), wed(22).getTime())
  assert.equal(scheduleUntil(weekdays, wed(21, 59)), wed(22).getTime())
  assert.equal(scheduleUntil(weekdays, wed(22, 0)), null)
  assert.equal(scheduleUntil(weekdays, new Date(2026, 10, 21, 18, 0)), null) // Saturday
  assert.equal(scheduleUntil({ ...weekdays, enabled: false }, wed(18)), null)
  assert.equal(scheduleUntil({ ...weekdays, days: [] }, wed(18)), null)
  // 9pm to 1am on Wednesdays: still running after midnight on Thursday, but not on Wednesday morning.
  const late = { enabled: true, start: '21:00', end: '01:00', days: [3] }
  assert.equal(scheduleUntil(late, wed(23)), new Date(2026, 10, 19, 1, 0).getTime())
  assert.equal(scheduleUntil(late, new Date(2026, 10, 19, 0, 30)), new Date(2026, 10, 19, 1, 0).getTime())
  assert.equal(scheduleUntil(late, wed(0, 30)), null)
})

test('focus hours block with nothing due, and waiting out the pause lets the sites through', () => {
  const now = new Date(2026, 10, 18, 18, 0)
  const settings = withDefaults({ blockStyle: 'block', schedule: { enabled: true, start: '16:00', end: '22:00', days: [3] } })
  const base = { items: [], settings, manualDone: {}, breakState: null, focus: null }
  const locked = lockState({ ...base, pass: null, now })
  assert.equal(locked.reason, 'schedule')
  assert.equal(locked.locked, true)
  assert.equal(locked.scheduleUntil, new Date(2026, 10, 18, 22, 0).getTime())
  // The pause applies in focus hours even when homework uses the wall style.
  const pass = { day: '2026-11-18', count: 1, until: now.getTime() + 5 * 60_000 }
  const through = lockState({ ...base, pass, now })
  assert.equal(through.reason, 'pass')
  assert.equal(through.locked, false)
  // Outside the hours, with nothing due, it's clear.
  assert.equal(lockState({ ...base, pass: null, now: new Date(2026, 10, 18, 23, 0) }).reason, 'clear')
  assert.deepEqual(DEFAULT_SETTINGS.schedule.days, [1, 2, 3, 4, 5])
})

test('ticking records when, the done list shows the latest first, and anything can be unticked', () => {
  const now = new Date(2026, 10, 18, 18, 0)
  const paper = { id: 'paper', status: 'todo', dueAt: null }
  const handedIn = { id: 'handed-in', status: 'done', dueAt: null }
  const older = { id: 'older', status: 'todo', dueAt: null }

  let state = markDone({}, {}, older, true, new Date(now.getTime() - 60_000))
  state = markDone(state.manualDone, state.doneAt, paper, true, now)
  assert.equal(isDone(paper, state.manualDone, now), true)
  // Latest tick first; work handed in on Canvas has no time, so it comes after.
  assert.deepEqual(recentFirst([handedIn, older, paper], state.doneAt).map((i) => i.id), ['paper', 'older', 'handed-in'])

  // Unticking a hand-ticked item puts it back.
  state = markDone(state.manualDone, state.doneAt, paper, false, now)
  assert.equal(isDone(paper, state.manualDone, now), false)
  assert.equal(state.doneAt.paper, undefined)

  // Unticking something Canvas calls submitted reopens it; ticking it again restores it.
  assert.equal(isDone(handedIn, state.manualDone, now), true)
  state = markDone(state.manualDone, state.doneAt, handedIn, false, now)
  assert.equal(isDone(handedIn, state.manualDone, now), false)
  state = markDone(state.manualDone, state.doneAt, handedIn, true, now)
  assert.equal(isDone(handedIn, state.manualDone, now), true)
  assert.equal(state.manualDone['handed-in'], undefined)
})

test('year-group pages like Sophomores are not classes and are left out', () => {
  for (const name of ['Sophomores', 'sophomore', 'Sophomore Class', 'Sophomores 2028', 'Class of 2028', 'Freshmen', 'Juniors', 'Senior Class of 2027', '991200 - Sophomores']) {
    assert.equal(isShellCourse(name), true, name)
  }
  for (const name of ['Physics-P', '052082 - English II-ICAP-P', 'Senior Seminar', 'Junior Achievement Economics', 'Personal', '', null]) {
    assert.equal(isShellCourse(name), false, String(name))
  }
  const now = new Date(2026, 10, 18, 18, 0)
  const items = [
    { id: 'a', course: 'Sophomores', dueAt: new Date(2026, 10, 18, 23, 0).toISOString(), status: 'todo' },
    { id: 'b', course: 'Physics-P', dueAt: new Date(2026, 10, 18, 23, 0).toISOString(), status: 'todo' },
  ]
  const settings = withDefaults({})
  assert.deepEqual(blockingItems(items, settings, {}, now).map((i) => i.id), ['b'])
  assert.deepEqual(courseSummaries(items, [{ name: 'Sophomores' }, { name: 'Physics-P' }], {}, settings, now).map((c) => c.name), ['Physics-P'])
})

test('a task on picked days comes round on the next picked day', () => {
  const monday5 = new Date(2026, 2, 2, 17, 0) // Monday
  const days = [1, 4] // Monday and Thursday
  const after = (now) => new Date(nextOccurrence(monday5.toISOString(), 'custom', now, days)).getTime()
  assert.equal(after(new Date(2026, 2, 2, 18, 0)), new Date(2026, 2, 5, 17, 0).getTime()) // Thursday
  assert.equal(after(new Date(2026, 2, 5, 18, 0)), new Date(2026, 2, 9, 17, 0).getTime()) // next Monday
  assert.equal(nextOccurrence(monday5.toISOString(), 'custom', monday5, []), monday5.toISOString()) // no days: left alone
  assert.equal(repeatLabel({ repeat: 'custom', repeatDays: [4, 1] }), 'Every Mon, Thu')
  assert.equal(repeatLabel({ repeat: 'weekly' }), 'Every week')
  assert.equal(repeatLabel({ repeat: null }), null)
})

test('a class whose total the school hides reaches the pages marked hidden, with no grade', () => {
  const stored = [
    { id: 1, name: 'Band', score: 91.2, grade: 'A-', hideTotals: true, gradingPeriodId: 5 },
    { id: 2, name: 'Art', score: 88, grade: 'B+', hideTotals: false, gradingPeriodId: null },
  ]
  const rows = courseSummaries([item('sketch', at(0, 23), { course: 'Art' }), item('own', at(0, 23))], stored, {}, settings, NOW)
  const band = rows.find((c) => c.name === 'Band')
  assert.deepEqual([band.hideTotals, band.gradingPeriodId, band.score, band.grade], [true, 5, null, null])
  const art = rows.find((c) => c.name === 'Art')
  assert.deepEqual([art.hideTotals, art.gradingPeriodId, art.score, art.grade], [false, null, 88, 'B+'])
  const personal = rows.find((c) => c.name === 'Personal')
  assert.deepEqual([personal.hideTotals, personal.gradingPeriodId], [false, null])
})

test('the focus bar is measured against the session that is running, not the default length', () => {
  const start = NOW.getTime()
  const state = (minutes, afterMin) =>
    lockState({ items: [], settings, manualDone: {}, breakState: null, focus: startFocus(settings, NOW, minutes), pass: null, now: new Date(start + afterMin * 60_000) })
  const long = state(60, 0)
  assert.equal(long.focusTotalMs, 60 * 60_000)
  assert.equal(progressPercent(long.focusUntil, long.focusTotalMs, start), 0)
  assert.equal(progressPercent(long.focusUntil, long.focusTotalMs, start + 30 * 60_000), 50)
  const short = state(15, 0)
  assert.equal(progressPercent(short.focusUntil, short.focusTotalMs, start), 0) // was 40% against a 25 minute default
  assert.equal(progressPercent(short.focusUntil, short.focusTotalMs, start + 20 * 60_000), 100) // never past the end
  // An older session with no start time falls back to its minutes; with neither, there is nothing to measure.
  assert.equal(focusLength({ minutes: 45, until: start + 60_000 }), 45 * 60_000)
  assert.equal(focusLength({ until: start + 60_000 }), null)
  assert.equal(progressPercent(start + 60_000, null, start), 0)
  assert.equal(state(25, 26).focusTotalMs, null) // the session is over
})

test('"Blocks sites" marks what keeps the sites blocked, but not with blocking off or on sample data', () => {
  const items = [item('tonight', at(0, 23)), item('nextweek', at(6, 9))]
  const base = { items, settings, manualDone: {}, breakState: null, focus: null, pass: null, now: NOW }
  const shown = (lock, extra = {}) => {
    const view = { settings, lock, ...extra }
    const ids = new Set(lock.blocking.map((i) => i.id))
    return items.filter((i) => showsBlocksChip(i, view, ids)).map((i) => i.id)
  }
  const expected = blockingItems(items, settings, {}, NOW).map((i) => i.id)
  assert.deepEqual(expected, ['tonight'])
  assert.deepEqual(shown(lockState(base)), expected)
  // A pass, a break and the hours outside the blocking hours only put the block off: the chip stays.
  const onPass = lockState({ ...base, pass: { until: NOW.getTime() + 60_000 } })
  assert.equal(onPass.reason, 'pass')
  assert.deepEqual(shown(onPass), expected)
  const onBreak = lockState({ ...base, breakState: { until: NOW.getTime() + 60_000 } })
  assert.equal(onBreak.reason, 'break')
  assert.deepEqual(shown(onBreak), expected)
  const hours = { ...settings, hours: { start: '18:00', end: '22:00' } }
  const outside = lockState({ ...base, settings: hours })
  assert.equal(outside.reason, 'outside-hours')
  assert.deepEqual(shown(outside, { settings: hours }), expected)
  // Switched off, or sample data: nothing is blocked, so nothing says it blocks.
  const off = { ...settings, lockEnabled: false }
  assert.deepEqual(shown(lockState({ ...base, settings: off }), { settings: off }), [])
  assert.deepEqual(shown(lockState(base), { demo: true }), [])
})
