import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withDefaults } from '../src/lib/lock.js'
import { addToInbox, dueReminders, freshNotices, inboxView, pruneSent, openSummary, studyReminders } from '../src/lib/notify.js'

const NOW = new Date(2026, 10, 18, 15, 0)
const inHours = (h) => new Date(NOW.getTime() + h * 3_600_000).toISOString()
const item = (id, due, extra = {}) => ({ id, title: `Item ${id}`, dueAt: due, status: 'todo', isTest: false, course: 'Bio', url: `https://c/${id}`, ...extra })
const settings = withDefaults({ notify: { dailyAt: null } })
const run = (items, sent = {}, s = settings, now = NOW) => dueReminders({ items, settings: s, manualDone: {}, sent, now })

test('reminds a day before and two hours before, once each', () => {
  const items = [item('a', inHours(20)), item('b', inHours(1.5)), item('c', inHours(40))]
  const first = run(items)
  assert.deepEqual(first.map((r) => r.key), ['a:24', 'b:2'])
  assert.match(first[0].title, /^Due /)
  assert.equal(first[0].url, 'https://c/a')
  // The 2-hour reminder also retires the 24-hour one, so it can't fire late.
  assert.deepEqual(first[1].alsoMark, ['b:24'])
  assert.deepEqual(run(items, { 'a:24': 1, 'b:2': 1 }), [])
})

test('says nothing about finished or past-due work', () => {
  const items = [item('done', inHours(1), { status: 'done' }), item('past', inHours(-3))]
  assert.deepEqual(run(items), [])
  assert.deepEqual(dueReminders({ items: [item('x', inHours(1))], settings, manualDone: { x: 'any' }, sent: {}, now: NOW }), [])
})

test('tests get a review reminder', () => {
  const [r] = run([item('q', inHours(1), { isTest: true })])
  assert.match(r.title, /^Item q starts in /)
  assert.match(r.message, /Time to review/)
})

test('a daily summary goes out once, after the chosen time, only if something is due', () => {
  const daily = withDefaults({ notify: { hoursBefore: [], dailyAt: '16:00' } })
  const items = [item('a', inHours(6)), item('b', inHours(7))]
  assert.deepEqual(run(items, {}, daily), []) // 3 pm: too early
  const atFive = new Date(2026, 10, 18, 17, 0)
  const [summary] = run(items, {}, daily, atFive)
  assert.equal(summary.key, 'daily:2026-11-18')
  assert.equal(summary.title, '2 things to finish today')
  assert.deepEqual(run(items, { 'daily:2026-11-18': 1 }, daily, atFive), [])
  assert.deepEqual(run([], {}, daily, atFive), [])
})

test('turning notifications off silences everything', () => {
  assert.deepEqual(run([item('a', inHours(1))], {}, withDefaults({ notify: { enabled: false } })), [])
})

test('old sent records are pruned', () => {
  const sent = { old: NOW.getTime() - 20 * 86_400_000, recent: NOW.getTime() - 86_400_000 }
  assert.deepEqual(Object.keys(pruneSent(sent, NOW)), ['recent'])
})

test('newly posted and moved work gets a notice with its due date', () => {
  const items = [item('a', inHours(30)), item('q', inHours(50), { isTest: true })]
  const events = [{ id: 'a', kind: 'new' }, { id: 'q', kind: 'moved', from: inHours(20) }, { id: 'missing', kind: 'new' }]
  const notices = freshNotices(events, items, settings)
  assert.equal(notices.length, 2)
  assert.equal(notices[0].title, 'New assignment: Item a')
  assert.match(notices[0].message, /^Bio: Due /)
  assert.equal(notices[0].url, 'https://c/a')
  assert.equal(notices[1].title, 'Due date changed: Item q')
  assert.match(notices[1].message, /Now due /)
  // A date that moves again is a different notice, so it isn't swallowed as already shown.
  assert.notEqual(notices[1].key, freshNotices(events, [items[0], { ...items[1], dueAt: inHours(70) }], settings)[1].key)
  assert.deepEqual(freshNotices(events, items, withDefaults({ notify: { newItems: false } })), [])
  assert.deepEqual(freshNotices(events, items, withDefaults({ notify: { enabled: false } })), [])
})

test('opening Chrome summarises what is late or due in the next two days, unless turned off', () => {
  const now = new Date(2026, 10, 18, 8, 0)
  const at = (hours) => new Date(now.getTime() + hours * 3_600_000).toISOString()
  const items = [
    { id: 'late', title: 'Lab report', dueAt: at(-5), status: 'todo' },
    { id: 'today', title: 'Essay', dueAt: at(10), status: 'todo' },
    { id: 'done', title: 'Worksheet', dueAt: at(12), status: 'done' },
    { id: 'far', title: 'Project', dueAt: at(200), status: 'todo' },
    { id: 'old-quiz', title: 'Quiz 1', dueAt: at(-3), status: 'todo', isTest: true },
  ]
  const on = withDefaults({})
  assert.deepEqual(openSummary({ items, settings: on, manualDone: {}, now }), { title: '2 things due soon, 1 late', message: 'Lab report, Essay' })
  assert.equal(openSummary({ items: [items[3]], settings: on, manualDone: {}, now }), null)
  assert.equal(openSummary({ items, settings: withDefaults({ notify: { onOpen: false } }), manualDone: {}, now }), null)
  assert.equal(openSummary({ items, settings: withDefaults({ notify: { enabled: false } }), manualDone: {}, now }), null)
})

test('the notification center keeps the newest notice per piece of work, and one summary', () => {
  const first = addToInbox([], [{ key: 'a:24', kind: 'due', itemId: 'a', title: 't', message: 'm', url: 'u' }, { key: 'daily:1', kind: 'summary', title: 's', message: 'm', url: null }], NOW)
  assert.deepEqual(first.map((e) => e.id), ['a:24', 'daily:1'])
  const later = new Date(NOW.getTime() + 3_600_000)
  const second = addToInbox(first, [{ key: 'a:2', kind: 'due', itemId: 'a', title: 't', message: 'm', url: 'u' }, { key: 'open', kind: 'summary', title: 's2', message: 'm' }], later)
  assert.deepEqual(second.map((e) => e.id), ['a:2', 'open'])
  // Two weeks on, the old ones have gone.
  const muchLater = new Date(NOW.getTime() + 15 * 86_400_000)
  assert.deepEqual(addToInbox(second, [{ key: 'b:24', itemId: 'b', title: 't', message: 'm' }], muchLater).map((e) => e.id), ['b:24'])
})

test('the notification center follows the work: fresh wording, gone once done or removed', () => {
  const inbox = addToInbox([], [
    { key: 'a:24', kind: 'due', itemId: 'a', title: 'old', message: 'old' },
    { key: 'new:b', kind: 'new', itemId: 'b', title: 'old', message: 'old' },
    { key: 'c:24', kind: 'due', itemId: 'c', title: 'old', message: 'old' },
    { key: 'gone:24', kind: 'due', itemId: 'gone', title: 'old', message: 'old' },
    { key: 'open', kind: 'summary', title: '3 things due soon', message: 'A, B, C' },
  ], NOW)
  const items = [item('a', inHours(3)), item('b', inHours(-2), { url: null }), item('c', inHours(5)), item('d', inHours(100))]
  const shown = inboxView(inbox, items, { c: '2026-11-18' }, NOW)
  assert.deepEqual(shown.map((n) => n.id), ['a:24', 'new:b', 'open'])
  assert.equal(shown[0].title, 'Item a')
  assert.equal(shown[0].detail, 'Due in 3 hours (Bio)')
  assert.equal(shown[0].canTick, false)
  assert.equal(shown[1].detail, 'New: late (Bio)')
  assert.equal(shown[1].late, true)
  assert.equal(shown[1].canTick, true) // nothing to open, so it can be ticked from here
  assert.equal(shown[2].detail, 'A, B, C')
})

test('a new test in the notification center keeps the capitals of its date', () => {
  const inbox = addToInbox([], [{ key: 'new:t', kind: 'new', itemId: 't', title: 'old', message: 'old' }], NOW)
  const due = new Date(NOW.getTime() + 10 * 86_400_000)
  const [shown] = inboxView(inbox, [item('t', due.toISOString(), { isTest: true })], {}, NOW)
  assert.match(shown.detail, /^New: test [A-Z][a-z]{2} \d{1,2} at /)
  assert.doesNotMatch(shown.detail, /\bis\b/)
})

test('a reminder three days out names the day, not "tomorrow"', () => {
  const s = withDefaults({ notify: { dailyAt: null, hoursBefore: [72] } })
  const [reminder] = run([item('a', inHours(60))], {}, s)
  assert.match(reminder.title, /^Due Saturday at /)
})

// ---- study sessions ---------------------------------------------------------------

const day = (offset) => {
  const d = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + offset)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const guideFor = (sessionsDone = {}) => ({
  guide: { questions: [] },
  sessions: [{ day: day(-2), kind: 'learn', questionIds: [] }, { day: day(0), kind: 'relearn', questionIds: [] }, { day: day(2), kind: 'mock', questionIds: [] }],
  progress: { answers: {}, sessionsDone },
})
const unitTest = item('t', inHours(80), { title: 'Unit 5 test', isTest: true, course: 'Precalculus' })
const study = ({ at = new Date(2026, 10, 18, 16, 30), s = withDefaults({}), guides = { t: guideFor({ 0: day(-2) }) }, sent = {}, manualDone = {}, items = [unitTest] } = {}) =>
  studyReminders({ items, guides, settings: s, manualDone, sent, now: at, studyUrl: (id) => `chrome-extension://x/src/study/study.html?item=${id}` })

test('a study session due today is reminded once, with the daily summary, and opens the session', () => {
  const [reminder, ...rest] = study()
  assert.equal(rest.length, 0)
  assert.equal(reminder.title, 'Study session 2 of 3: Unit 5 test')
  assert.equal(reminder.message, 'Precalculus: about 10 minutes')
  assert.equal(reminder.clickUrl, 'chrome-extension://x/src/study/study.html?item=t')
  assert.equal(reminder.url, 'https://c/t')
  assert.equal(reminder.kind, 'study')
  assert.equal(reminder.key, 'study:t:2026-11-18')
  // Before the summary time (4 PM by default): nothing yet.
  assert.deepEqual(study({ at: new Date(2026, 10, 18, 15, 59) }), [])
  // Once a day.
  assert.deepEqual(study({ sent: { 'study:t:2026-11-18': 1 } }), [])
  // With no daily summary, it waits for 3 PM.
  const noSummary = withDefaults({ notify: { dailyAt: null } })
  assert.deepEqual(study({ s: noSummary, at: new Date(2026, 10, 18, 14, 59) }), [])
  assert.equal(study({ s: noSummary, at: new Date(2026, 10, 18, 15, 0) }).length, 1)
  // A summary set for the morning brings it forward.
  assert.equal(study({ s: withDefaults({ notify: { dailyAt: '07:30' } }), at: new Date(2026, 10, 18, 8, 0) }).length, 1)
})

test('no study reminder when it is off, done today, not yet due, finished, or the test is gone or over', () => {
  assert.equal(withDefaults({}).studyReminders, true)
  assert.deepEqual(study({ s: withDefaults({ studyReminders: false }) }), [])
  assert.deepEqual(study({ s: withDefaults({ notify: { studyReminders: false } }) }), [])
  assert.deepEqual(study({ s: withDefaults({ notify: { enabled: false } }) }), [])
  assert.deepEqual(study({ guides: { t: guideFor({ 0: day(0) }) } }), []) // a session already done today
  assert.deepEqual(study({ guides: { t: { ...guideFor(), sessions: [{ day: day(1), kind: 'learn', questionIds: [] }] } } }), []) // 'later'
  assert.deepEqual(study({ guides: { t: guideFor({ 0: day(-2), 1: day(-1), 2: day(-1) }) } }), []) // finished
  assert.deepEqual(study({ guides: { t: { ...guideFor(), sessions: [] } } }), [])
  assert.deepEqual(study({ manualDone: { t: '2026-11-18' } }), []) // ticked as studied today
  assert.deepEqual(study({ items: [] }), [])
  assert.deepEqual(study({ items: [{ ...unitTest, dueAt: inHours(-1) }] }), [])
  assert.deepEqual(study({ guides: null }), [])
  // A missed day rolls forward: the first session, never done, is still today's.
  assert.equal(study({ guides: { t: guideFor() } })[0].title, 'Study session 1 of 3: Unit 5 test')
})

test('a study reminder in the Notification Center keeps its wording, opens the session, and lasts the day', () => {
  const [reminder] = study()
  const inbox = addToInbox([], [reminder], NOW)
  assert.equal(inbox[0].studyUrl, reminder.clickUrl)
  const [shown] = inboxView(inbox, [unitTest], {}, NOW)
  assert.deepEqual(shown, {
    id: 'study:t:2026-11-18', kind: 'study', itemId: 't', title: 'Study session 2 of 3: Unit 5 test', detail: 'Precalculus: about 10 minutes',
    url: 'https://c/t', studyUrl: reminder.clickUrl, late: false, isTest: true, canTick: false,
  })
  assert.deepEqual(inboxView(inbox, [unitTest], {}, new Date(NOW.getTime() + 86_400_000)), [])
  assert.deepEqual(inboxView(inbox, [unitTest], { t: '2026-11-18' }, NOW), [])
})
