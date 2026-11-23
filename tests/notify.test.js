import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withDefaults } from '../src/lib/lock.js'
import { dueReminders, pruneSent } from '../src/lib/notify.js'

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
  assert.match(r.title, /^Item q is in /)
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
