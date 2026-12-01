import assert from 'node:assert/strict'
import { test } from 'node:test'
import { milestone, sceneProgress, sceneState, skyState, sunPosition } from '../src/dashboard/focus-mode.js'

const at = (hour, minute = 0) => new Date(2026, 10, 30, hour, minute)

test('the sky follows the local clock: day, dusk or dawn, night', () => {
  assert.equal(skyState(at(12)), 'day')
  assert.equal(skyState(at(7, 30)), 'day')
  assert.equal(skyState(at(17, 29)), 'day')
  assert.equal(skyState(at(17, 30)), 'dusk')
  assert.equal(skyState(at(19, 59)), 'dusk')
  assert.equal(skyState(at(20)), 'night')
  assert.equal(skyState(at(0)), 'night')
  assert.equal(skyState(at(5, 29)), 'night')
  assert.equal(skyState(at(5, 30)), 'dusk') // dawn is drawn like dusk
  assert.equal(skyState(at(7, 29)), 'dusk')
})

test('the sun starts high on one side and is on the horizon on the other when time is up', () => {
  const start = sunPosition(0)
  assert.equal(start.across, 0)
  assert.ok(start.height > 0.7 && start.height < 1)
  assert.deepEqual(sunPosition(30), { across: 0.3, height: 1 }) // the top of the arc
  assert.deepEqual(sunPosition(100), { across: 1, height: 0 })
})

test('the sun only goes forward, and only sinks once past the top of its arc', () => {
  let last = sunPosition(30)
  for (let percent = 31; percent <= 100; percent++) {
    const now = sunPosition(percent)
    assert.ok(now.across > last.across)
    assert.ok(now.height < last.height)
    last = now
  }
})

test('the sun stays on its path for numbers outside 0 to 100', () => {
  assert.deepEqual(sunPosition(-20), sunPosition(0))
  assert.deepEqual(sunPosition(140), sunPosition(100))
  assert.deepEqual(sunPosition(undefined), sunPosition(0))
  assert.deepEqual(sunPosition(NaN), sunPosition(0))
})

test('the scene is as far along as the session, done on the break, and at the start with nothing running', () => {
  const now = 1_000_000
  const minutes = (n) => n * 60_000
  assert.equal(sceneProgress({ reason: 'focus', focusUntil: now + minutes(15), focusTotalMs: minutes(60) }, now, minutes(25)), 75)
  // A session that didn't record its length is measured against the usual one.
  assert.equal(sceneProgress({ reason: 'focus', focusUntil: now + minutes(5), focusTotalMs: null }, now, minutes(25)), 80)
  assert.equal(sceneProgress({ reason: 'focus', focusUntil: now - 5, focusTotalMs: minutes(25) }, now, minutes(25)), 100)
  assert.equal(sceneProgress({ reason: 'rest', restUntil: now + minutes(5) }, now, minutes(25)), 100)
  assert.equal(sceneProgress({ reason: 'locked' }, now, minutes(25)), 0)
  assert.equal(sceneProgress(null, now, minutes(25)), 0)
})

test('the five-minute mark is said once, on the tick that crosses it', () => {
  const s = (n) => n * 1000
  assert.equal(milestone(s(301), s(300)), 'five')
  assert.equal(milestone(s(300), s(299)), null) // already said
  assert.equal(milestone(s(900), s(899)), null)
  assert.equal(milestone(null, s(240)), null) // opened with less than five minutes left
  assert.equal(milestone(s(400), s(200)), 'five') // a tab that was in the background still says it
  assert.equal(milestone(s(400), 0), null) // but not when the session is already over
})

test('the view shows a session, the break after it, or nothing yet', () => {
  assert.equal(sceneState({ reason: 'focus' }), 'focus')
  assert.equal(sceneState({ reason: 'rest' }), 'rest')
  assert.equal(sceneState({ reason: 'locked' }), 'idle')
  assert.equal(sceneState({ reason: 'clear' }), 'idle')
  assert.equal(sceneState(undefined), 'idle')
})
