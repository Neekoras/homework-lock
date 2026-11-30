import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withDefaults } from '../src/lib/lock.js'
import { addToInbox, dueReminders, freshNotices, inboxView, pruneSent, openSummary } from '../src/lib/notify.js'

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
  assert.match(notices[0].message, /^Bio · Due /)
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
  assert.equal(shown[0].detail, 'Due in 3 hours · Bio')
  assert.equal(shown[0].canTick, false)
  assert.equal(shown[1].detail, 'New · Late · Bio')
  assert.equal(shown[1].late, true)
  assert.equal(shown[1].canTick, true) // nothing to open, so it can be ticked from here
  assert.equal(shown[2].detail, 'A, B, C')
})

test('a reminder three days out names the day, not "tomorrow"', () => {
  const s = withDefaults({ notify: { dailyAt: null, hoursBefore: [72] } })
  const [reminder] = run([item('a', inHours(60))], {}, s)
  assert.match(reminder.title, /^Due Saturday at /)
})
