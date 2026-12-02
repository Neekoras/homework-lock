import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describe, locate, match, same } from '../src/lib/focus.js'

// Just enough of an element for the matching rules, which never touch a real page.
const node = (tagName, attrs = {}, textContent = '') => ({ tagName, id: attrs.id ?? '', textContent, getAttribute: (key) => attrs[key] ?? null })

test('an element is described by what survives a redraw', () => {
  const box = node('INPUT', { type: 'checkbox', 'aria-label': 'Mark Essay done' })
  assert.deepEqual(describe(box), { tag: 'INPUT', type: 'checkbox', id: '', label: 'Mark Essay done', name: '', role: '', text: '', key: '' })
  const tab = node('BUTTON', { role: 'tab' }, '  To\n  do ')
  assert.equal(describe(tab).text, 'To do')
  assert.equal(describe(node('BUTTON', {}, 'x'.repeat(90))).text.length, 40)
})

test('what a field holds is not part of its description', () => {
  assert.ok(same(describe(node('SELECT', { name: 'est' }, '15 min30 min')), describe(node('SELECT', { name: 'est' }, '30 min1 h'))))
})

test('the same element is found again in a rebuilt page', () => {
  const before = [node('BUTTON', {}, 'Open'), node('BUTTON', { role: 'tab' }, 'Grades'), node('BUTTON', { role: 'tab' }, 'Settings')]
  const after = [node('BUTTON', { role: 'tab' }, 'Grades'), node('BUTTON', {}, 'Open'), node('BUTTON', { role: 'tab' }, 'Settings')]
  assert.equal(match(locate(before[2], before), after), after[2])
  assert.equal(match(locate(before[0], before), after), after[1])
})

test('lookalikes are told apart by their place in the page', () => {
  const before = [node('BUTTON', {}, 'Open'), node('BUTTON', {}, 'Open'), node('BUTTON', {}, 'Open')]
  const after = [node('BUTTON', {}, 'Open'), node('BUTTON', {}, 'Open'), node('BUTTON', {}, 'Open')]
  const where = locate(before[1], before)
  assert.equal(where.index, 1)
  assert.equal(match(where, after), after[1])
  assert.equal(match(locate(before[2], before), after.slice(0, 2)), null, 'the third of two is nobody')
})

test('no match means no focus, never a near miss', () => {
  const before = [node('BUTTON', { 'aria-label': 'Notifications, 2 waiting' })]
  assert.equal(match(locate(before[0], before), [node('BUTTON', { 'aria-label': 'Notifications' })]), null)
  assert.equal(match(locate(before[0], before), []), null)
  assert.equal(match(locate(before[0], before), [node('A', { 'aria-label': 'Notifications, 2 waiting' })]), null)
})

// A control inside a row: it has no key of its own, the row above it does.
const inRow = (key, tagName, attrs = {}, textContent = '') => ({ ...node(tagName, attrs, textContent), closest: () => node('LI', { 'data-key': key }) })
const del = (key, title = 'Read') => inRow(key, 'BUTTON', { 'aria-label': `Delete ${title}` }, '×')

test('the key comes from the element, or from the row it sits in', () => {
  assert.equal(describe(node('LI', { 'data-key': 'a1' })).key, 'a1')
  assert.equal(describe(del('t7')).key, 't7')
  assert.equal(describe(node('BUTTON', {}, 'Open')).key, '')
})

test('a keyed element is found by its key, wherever it has moved to', () => {
  const before = [del('one'), del('two'), del('three')]
  const after = [del('three'), del('two'), del('one')]
  const where = locate(before[0], before)
  assert.equal(where.index, 0, 'it is the only one with its key')
  assert.equal(match(where, after), after[2])
  assert.equal(match(locate(before[2], before), after), after[0])
})

test('when a keyed row is removed, its lookalike neighbour does not get focus', () => {
  const before = [del('one'), del('two')]
  const after = [del('two')]
  assert.equal(match(locate(before[0], before), after), null, 'the other "Delete Read" is a different task')
  assert.equal(match(locate(before[1], before), after), after[0])
  const boxes = [inRow('q1', 'INPUT', { type: 'checkbox', 'aria-label': 'Count Quiz' }), inRow('q2', 'INPUT', { type: 'checkbox', 'aria-label': 'Count Quiz' })]
  assert.equal(match(locate(boxes[0], boxes), [boxes[1]]), null)
  assert.equal(match(locate(boxes[0], boxes), [boxes[1], boxes[0]]), boxes[0], 'it moved down the list and is still found')
})

test('a keyed element never falls back to one with no key, or the other way round', () => {
  const keyed = [del('one')]
  const bare = [node('BUTTON', { 'aria-label': 'Delete Read' }, '×')]
  assert.equal(match(locate(keyed[0], keyed), bare), null)
  assert.equal(match(locate(bare[0], bare), keyed), null)
})

test('without a key, a button that deletes is never picked by its place among lookalikes', () => {
  for (const verb of ['Delete', 'Remove', 'Disconnect', 'Clear']) {
    const before = [node('BUTTON', {}, `${verb} it`), node('BUTTON', {}, `${verb} it`), node('BUTTON', {}, `${verb} it`)]
    assert.equal(match(locate(before[1], before), before), null, `${verb}: three before, three after`)
    assert.equal(match(locate(before[0], before), before.slice(1, 2)), null, `${verb}: one left after the first went`)
  }
  const labelled = [node('BUTTON', { 'aria-label': 'Delete Read' }, '×'), node('BUTTON', { 'aria-label': 'Delete Read' }, '×')]
  assert.equal(match(locate(labelled[0], labelled), labelled.slice(1)), null, 'the verb is read from aria-label too')
})

test('without a key, a lone deleting button and ordinary lookalikes behave as before', () => {
  const lone = [node('BUTTON', {}, 'Clear all')]
  assert.equal(match(locate(lone[0], lone), [node('BUTTON', {}, 'Open'), ...lone]), lone[0], 'the only one before and after is the same button')
  const tabs = [node('BUTTON', {}, 'Cleared'), node('BUTTON', {}, 'Cleared')]
  assert.equal(match(locate(tabs[1], tabs), tabs), tabs[1], 'only whole words count as the verb')
  const boxes = [node('INPUT', { type: 'checkbox' }), node('INPUT', { type: 'checkbox' })]
  assert.equal(match(locate(boxes[1], boxes), boxes), boxes[1])
})

// A control that carries its own key, like the "Done today" toggle.
const keyed = (key, tagName, attrs = {}, textContent = '') => node(tagName, { ...attrs, 'data-key': key }, textContent)

test('a keyed control is found again when only its words changed', () => {
  const before = [node('BUTTON', {}, 'Got it'), keyed('done-today', 'BUTTON', { 'aria-expanded': 'false' }, 'Done today (2)Show')]
  const after = [keyed('done-today', 'BUTTON', { 'aria-expanded': 'true' }, 'Done today (3)Hide'), node('BUTTON', {}, 'Got it')]
  assert.equal(match(locate(before[1], before), after), after[0])
  assert.equal(match(locate(before[1], before), [node('BUTTON', {}, 'Done today (3)Hide')]), null, 'not one with no key')
  assert.equal(match(locate(before[1], before), [keyed('done-today', 'A', {}, 'Done today (3)Hide')]), null, 'nor another kind of element')
  assert.equal(match(locate(before[1], before), [keyed('other', 'BUTTON', {}, 'Done today (3)Hide')]), null, 'nor another key')
})

test('a reworded keyed control is only matched when it is the only one of its kind in its row', () => {
  const before = [inRow('n1', 'BUTTON', {}, 'Mark done'), inRow('n1', 'BUTTON', {}, 'Later')]
  assert.equal(match(locate(before[0], before), [inRow('n1', 'BUTTON', {}, 'Open')]), null, 'two before: the one left may be the other button')
  const lone = [inRow('n1', 'BUTTON', {}, 'Show more')]
  assert.equal(match(locate(lone[0], lone), [inRow('n1', 'BUTTON', {}, 'Show less'), inRow('n1', 'BUTTON', {}, 'Open')]), null, 'two after: no telling which')
  const mixed = [inRow('n1', 'BUTTON', {}, 'Show less'), inRow('n1', 'INPUT', { type: 'checkbox' })]
  assert.equal(match(locate(lone[0], lone), mixed), mixed[0], 'a tick box in the same row is another kind of control')
})

test('a reworded keyed control is never matched to or from one that deletes', () => {
  const kept = [inRow('t1', 'BUTTON', {}, 'Keep')]
  assert.equal(match(locate(kept[0], kept), [del('t1')]), null, 'focus never lands on a delete button it was not on')
  const gone = [del('t1', 'Read')]
  assert.equal(match(locate(gone[0], gone), [del('t1', 'Read chapter 2')]), null, 'a delete button whose name changed is not followed')
  assert.equal(match(locate(gone[0], gone), [inRow('t1', 'BUTTON', {}, 'Undo')]), null)
})

test('a switch keeps its place when it flips, because being checked is not part of its description', () => {
  const flip = (key, name, checked) => inRow(key, 'INPUT', { type: 'checkbox', 'aria-label': `Show ${name} in my list`, ...(checked ? { checked: '' } : {}) })
  const before = [flip('c1', 'Biology', true), flip('c2', 'Homeroom', true), flip('c3', 'Band', false)]
  const after = [flip('c1', 'Biology', true), flip('c2', 'Homeroom', false), flip('c3', 'Band', false)]
  assert.ok(same(describe(before[1]), describe(after[1])))
  assert.equal(match(locate(before[1], before), after), after[1])
  assert.equal(match(locate(before[2], before), after), after[2])
})
