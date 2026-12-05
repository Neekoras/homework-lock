import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { courseColor, courseOrder, focusItem, lockSentence, showsStudyGuide, studyAction, studyGuideHref, studyLink } from '../src/lib/render.js'

const lock = (reason, n = 3) => ({ reason, blocking: Array.from({ length: n }, (_, i) => ({ id: `b${i}` })) })

test('the strip says sites are blocked when they are', () => {
  assert.deepEqual(lockSentence({ lock: lock('locked') }), { cls: 'locked', main: 'Sites blocked', sub: '3 things to finish first' })
})

test('with sample data the strip says what would happen, since nothing is really blocked', () => {
  assert.deepEqual(lockSentence({ demo: true, lock: lock('locked') }), { cls: 'locked', main: 'Preview', sub: 'sites would be blocked until you finish 3 things' })
  assert.equal(lockSentence({ demo: true, lock: lock('locked', 1) }).sub, 'sites would be blocked until you finish 1 thing')
  assert.equal(lockSentence({ demo: true, lock: lock('clear', 0) }).main, 'Not blocking', 'other states read as before')
})

const items = [
  { id: 'a1', title: 'Essay', url: 'https://school.test/a1' },
  { id: 'a2', title: 'Read', url: 'https://school.test/a2' },
  { id: 'c1', title: 'Read' },
]

test('the task a focus session is about is found by its title', () => {
  assert.equal(focusItem({ items, lock: { focusTask: 'Essay' } }), items[0])
  assert.equal(focusItem({ items, lock: { focusTask: null } }), null, 'a session with no task')
  assert.equal(focusItem({ items, lock: { focusTask: 'Lab report' } }), null, 'a task that is no longer listed')
})

test('two tasks with the same title are never guessed between, unless the view says which by id', () => {
  assert.equal(focusItem({ items, lock: { focusTask: 'Read' } }), null)
  assert.equal(focusItem({ items, lock: { focusTask: 'Read', focusTaskId: 'c1' } }), items[2])
  assert.equal(focusItem({ items, lock: { focusTask: 'Essay', focusTaskId: 'gone' } }), null, 'an id that is no longer listed is not replaced by a title match')
})

const names = ['Precalculus', 'AP Biology', 'English 10', 'Physics', 'Spanish II']
const courseView = (list = names, tasks = []) => ({ courses: list.map((name) => ({ name })), items: tasks })

test('each course gets its own colour, by its place in the A to Z list', () => {
  const view = courseView()
  assert.deepEqual(courseOrder(view), ['AP Biology', 'English 10', 'Physics', 'Precalculus', 'Spanish II'])
  const colours = names.map((name) => courseColor(name, view))
  assert.equal(new Set(colours).size, names.length, 'no two courses share a colour')
  // The same courses in another order, in a new view, get the same colours.
  const again = courseView([...names].reverse())
  assert.deepEqual(names.map((name) => courseColor(name, again)), colours)
})

test('personal task categories take a colour too, and colours only repeat past the seventh course', () => {
  const view = courseView(names, [{ id: 't1', course: 'Chores' }, { id: 't2' }])
  assert.deepEqual(courseOrder(view), ['AP Biology', 'Chores', 'English 10', 'Personal', 'Physics', 'Precalculus', 'Spanish II'])
  assert.equal(new Set(courseOrder(view).map((name) => courseColor(name, view))).size, 7)
  const eight = courseView([...names, 'Art', 'Band', 'Chemistry'])
  const order = courseOrder(eight)
  assert.equal(courseColor(order[7], eight), courseColor(order[0], eight))
  assert.equal(courseColor('', view), courseColor('Not a course', view), 'something that is not a course is grey')
})

// The colours are tokens in ui.css, one set for light and one for dark, so that is where they are checked.
const css = readFileSync(new URL('../src/ui.css', import.meta.url), 'utf8')
/** Every value a token is given in ui.css, in order: the light one first, then the dark ones. */
const tokenValues = (name) => [...css.matchAll(new RegExp(`${name}:\\s*(#[0-9a-f]{6})\\b`, 'g'))].map((m) => m[1])
const light = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05)

test('a course colour is a token from ui.css, never a colour typed into the script', () => {
  const view = courseView(['a', 'b', 'c', 'd', 'e', 'f', 'g'])
  const used = [...courseOrder(view).map((name) => courseColor(name, view)), courseColor('', view)]
  assert.deepEqual(used, ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)', 'var(--c6)', 'var(--c7)', 'var(--c-none)'])
  for (const colour of used) assert.ok(tokenValues(colour.slice(4, -1)).length, `${colour} is defined in ui.css`)
})

test('every course colour is at least 3:1 against the page, the card and the sunken fill, light and dark', () => {
  // The default surfaces: --surface, --bg, --sunken and --hover in each theme.
  const surfaces = { light: ['#ffffff', '#f3f5fa', '#e8ecf4', '#eef1f7'], dark: ['#111a2e', '#0b1120', '#18233b', '#16203a'] }
  for (const name of ['--c1', '--c2', '--c3', '--c4', '--c5', '--c6', '--c7', '--c-none']) {
    const [day, ...night] = tokenValues(name)
    assert.equal(night.length, 2, `${name} has a dark value for the system setting and for the Dark theme`)
    assert.equal(night[0], night[1], `${name} is the same in both dark blocks`)
    for (const surface of surfaces.light) assert.ok(contrast(day, surface) >= 3, `${name} ${day} on ${surface}: ${contrast(day, surface).toFixed(2)}`)
    for (const surface of surfaces.dark) assert.ok(contrast(night[0], surface) >= 3, `${name} ${night[0]} on ${surface}: ${contrast(night[0], surface).toFixed(2)}`)
  }
})

// ---- "Study guide" on a test's row ----

const at = new Date('2026-03-02T16:00:00Z')
const soon = '2026-03-05T14:00:00Z'
const exam = { id: 'assignment-41', title: 'Unit 4 test', isTest: true, dueAt: soon, status: 'open' }

test('only a test that is still to come gets a study guide', () => {
  assert.equal(showsStudyGuide(exam, at), true)
  assert.equal(showsStudyGuide({ ...exam, dueAt: null }, at), true, 'a test with no date yet')
  assert.equal(showsStudyGuide({ ...exam, isTest: false }, at), false, 'homework')
  assert.equal(showsStudyGuide({ ...exam, dueAt: '2026-03-01T14:00:00Z' }, at), false, 'a test that has passed')
  assert.equal(showsStudyGuide({ ...exam, status: 'done' }, at), false, 'a quiz already handed in on Canvas')
})

test('the study page is one folder over, with the item id made safe for an address', () => {
  assert.equal(studyGuideHref(exam), '../study/study.html?item=assignment-41')
  assert.equal(studyGuideHref({ id: 'quiz 7&x=1/é' }), '../study/study.html?item=quiz%207%26x%3D1%2F%C3%A9')
})

/** Just enough of a page for el() to build one element and let its attributes be read back. */
function withPage(run) {
  const before = globalThis.document
  globalThis.document = {
    createElement: (tag) => ({
      tag,
      attrs: {},
      children: [],
      setAttribute(name, value) {
        this.attrs[name] = String(value)
      },
      append(...nodes) {
        this.children.push(...nodes)
      },
    }),
  }
  try {
    return run()
  } finally {
    globalThis.document = before
  }
}

test('the row button says "Study guide", names its test for a screen reader, and opens in this tab', () => {
  const link = withPage(() => studyLink(exam, 'here', at))
  assert.equal(link.tag, 'a')
  assert.equal(link.textContent, 'Study guide')
  assert.equal(link.attrs.href, '../study/study.html?item=assignment-41')
  assert.equal(link.attrs['aria-label'], 'Study guide for Unit 4 test')
  assert.equal(link.attrs.target, undefined)
  assert.match(link.className, /\bbtn\b/)
  assert.doesNotMatch(link.className, /primary/, 'never the main button')
})

test('from the pop-up it opens a new tab, and a list that does not ask for it gets none', () => {
  const link = withPage(() => studyLink(exam, 'tab', at))
  assert.equal(link.attrs.target, '_blank')
  assert.equal(withPage(() => studyLink(exam, null, at)), null)
  assert.equal(withPage(() => studyLink({ ...exam, isTest: false }, 'here', at)), null, 'homework rows have no button')
})

// ---- the blocked page's main button for a test ----

const ready = { state: 'ready', index: 1, total: 3, kind: 'relearn' }

test('a test with today\'s session ready leads to that session', () => {
  assert.deepEqual(studyAction(exam, { [exam.id]: ready }, at), { kind: 'session', label: 'Start today’s study session', href: '../study/study.html?item=assignment-41' })
})

test('a test with no guide leads to making one', () => {
  assert.deepEqual(studyAction(exam, {}, at), { kind: 'make', label: 'Make a study guide', href: '../study/study.html?item=assignment-41' })
  assert.equal(studyAction(exam, { other: ready }, at).kind, 'make', 'a guide for another test does not count')
})

test('a session done today, not due yet, or all finished keeps the usual button', () => {
  for (const state of ['done', 'later', 'finished']) assert.equal(studyAction(exam, { [exam.id]: { ...ready, state } }, at), null, state)
})

test('homework, a past or handed-in test, or no study map at all keeps the usual button', () => {
  assert.equal(studyAction({ ...exam, isTest: false }, {}, at), null, 'homework')
  assert.equal(studyAction({ ...exam, dueAt: '2026-03-01T14:00:00Z' }, {}, at), null, 'a test that has passed')
  assert.equal(studyAction({ ...exam, status: 'done' }, {}, at), null, 'handed in')
  assert.equal(studyAction(exam, undefined, at), null, 'an older worker sends no map: nothing is known about guides')
  assert.equal(studyAction(null, {}, at), null, 'nothing blocking')
})
