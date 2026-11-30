import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeGroups } from '../src/lib/canvas.js'
import { applyDropRules, calculateGrade, countsToward, gpa, guessLevel, letterFor, normalizeScheme, parseTarget, soloChoices, solveOne, solveTarget } from '../src/lib/grades.js'
import { POINTS_COURSE, WEIGHTED_COURSE } from '../dev/sample-grades.js'

const near = (actual, expected, msg) => assert.ok(Math.abs(actual - expected) < 0.01, `${msg ?? ''} expected ${expected}, got ${actual}`)
const weighted = (picks) => calculateGrade(normalizeGroups(WEIGHTED_COURSE.groups), true, countsToward(picks, Date.now()))
const points = () => calculateGrade(normalizeGroups(POINTS_COURSE.groups), false)

/** Put the solved scores in as real grades and work the grade out again. */
function gradeWith(raw, isWeighted, scores) {
  const groups = normalizeGroups(raw).map((g) => ({ ...g, assignments: g.assignments.map((a) => (a.id in scores ? { ...a, score: scores[a.id], graded: true, missing: false } : a)) }))
  return calculateGrade(groups, isWeighted).percent
}

test('letters come from the course’s own cutoffs, in either form Canvas sends them', () => {
  const scheme = normalizeScheme(WEIGHTED_COURSE.course.grading_scheme)
  assert.deepEqual(scheme.map((r) => r.min), [90, 80, 70, 60, 0])
  assert.deepEqual(normalizeScheme([{ name: 'A', value: 94 }, { name: 'F', value: 0 }]).map((r) => r.min), [94, 0])
  assert.equal(normalizeScheme([{ name: 'A', value: 1 }, { name: 'F', value: 0 }]), null) // nonsense: use the standard scale
  assert.equal(letterFor(89.9, scheme), 'B')
  assert.equal(letterFor(89.9, null), 'B+')
  assert.equal(parseTarget('b+', null), 87)
  assert.equal(parseTarget('A', scheme), 90)
  assert.equal(parseTarget('91.5%', null), 91.5)
  assert.equal(parseTarget('banana', null), null)
})

test('GPA averages letter points by credits; harder classes add to the weighted figure', () => {
  const courses = [
    { name: 'AP Biology', grade: 'A-', score: 92 },
    { name: 'Precalculus', grade: null, score: 84.1 }, // no letter from Canvas: use the percent
    { name: 'Geometry Honors', grade: 'B', score: 85 },
    { name: 'Beginning Band', grade: null, score: null }, // nothing to count
    { name: 'Advisory', grade: 'Pass', score: null },
  ]
  const out = gpa(courses)
  near(out.unweighted, (3.7 + 3 + 3) / 3)
  near(out.weighted, (4.7 + 3 + 3.5) / 3)
  assert.deepEqual(out.rows.map((r) => r.counted), [true, true, true, false, false])
  assert.equal(guessLevel('IB History H'), 'ap')

  const tuned = gpa(courses, { 'AP Biology': { credits: 2, whatIf: 'B' }, Precalculus: { skip: true }, 'Geometry Honors': { level: 'regular' } })
  near(tuned.unweighted, (3 * 2 + 3) / 3)
  near(tuned.weighted, (4 * 2 + 3) / 3)
  assert.equal(gpa([]).unweighted, null)
  // A failed AP class gets no bonus.
  assert.equal(gpa([{ name: 'AP Chem', grade: 'F', score: 40 }]).weighted, 0)
})

test('drop rules leave out the lowest, never the protected or the last score', () => {
  const g = (id, score, pts = 10) => ({ id, score, points: pts, graded: true })
  assert.deepEqual(applyDropRules([g(1, 10), g(2, 4), g(3, 9)], { dropLowest: 1 }).map((a) => a.id), [1, 3])
  assert.deepEqual(applyDropRules([g(1, 10), g(2, 4), g(3, 9)], { dropLowest: 1, neverDrop: [2] }).map((a) => a.id), [1, 2])
  assert.deepEqual(applyDropRules([g(1, 10), g(2, 4), g(3, 9)], { dropLowest: 1, dropHighest: 1 }).map((a) => a.id), [3])
  assert.deepEqual(applyDropRules([g(1, 4)], { dropLowest: 1 }).map((a) => a.id), [1])
})

test('a weighted grade uses category weights, drops, and only categories with grades', () => {
  const grade = weighted()
  const [tests, labs, homework] = grade.groups
  near(tests.percent, 90.5)
  near(labs.percent, (28 / 60) * 100) // the missing lab counts as a zero
  near(homework.percent, 95) // the 4/10 is dropped
  assert.deepEqual(homework.dropped, [302])
  near(grade.percent, (90.5 * 50 + (28 / 60) * 100 * 30 + 95 * 20) / 100)
  assert.equal(grade.remaining, 3)
  // With only tests graded, the grade is just the tests.
  const early = calculateGrade(normalizeGroups(WEIGHTED_COURSE.groups).map((g) => (g.id === 1 ? g : { ...g, assignments: [] })), true)
  near(early.percent, 90.5)
})

test('a points course is total earned over total possible', () => {
  near(points().percent, (84 / 100) * 100)
})

test('solving a points course: scoring what it says lands exactly on the target', () => {
  const needs = solveTarget(points(), 87)
  assert.deepEqual(needs.map((n) => n.id), [502, 403]) // soonest due first
  near(needs[0].percent, needs[1].percent) // the same rate on everything left
  near(gradeWith(POINTS_COURSE.groups, false, Object.fromEntries(needs.map((n) => [n.id, n.score]))), 87)
  assert.ok(solveTarget(points(), 99).every((n) => n.impossible))
  assert.ok(solveTarget(points(), 50).every((n) => n.safe))
})

test('solving a weighted course works one category at a time', () => {
  const needs = solveTarget(weighted(), 85)
  const final = needs.find((n) => n.id === 103)
  // Scoring that on the final, with the other categories where they are, gives 85.
  near(gradeWith(WEIGHTED_COURSE.groups, true, { 103: final.score }), 85)
  assert.equal(final.group, 'Tests')
})

test('one assignment: assumes the rest go like the average so far, and a missing zero can be redone', () => {
  const grade = weighted()
  assert.deepEqual(soloChoices(grade).map((c) => c.id), [103, 202, 203, 304])
  const final = solveOne(grade, 85, 103)
  near(gradeWith(WEIGHTED_COURSE.groups, true, { 103: final.score }), 85)
  // The missing lab: handing it in for what's needed, with the other lab at the average of the rest (28/30).
  const lab = solveOne(grade, 85, 202)
  near(gradeWith(WEIGHTED_COURSE.groups, true, { 202: lab.score, 203: 28 }), 85)
  assert.equal(solveOne(grade, 85, 101), null) // already graded
  const one = solveOne(points(), 87, 403)
  near(gradeWith(POINTS_COURSE.groups, false, { 403: one.score, 502: 20 * 0.84 }), 87)
})

test('old ungraded work is left out of the prediction until it is ticked, and anything can be unticked', () => {
  const ids = (grade) => solveTarget(grade, 85).map((n) => n.id).sort()
  // The summer reading check was due three months ago and never graded.
  assert.deepEqual(ids(weighted()), [103, 203, 304])
  assert.equal(weighted().skipped, 1)
  assert.deepEqual(ids(weighted({ 305: true })), [103, 203, 304, 305])
  assert.deepEqual(ids(weighted({ 203: false })), [103, 304])
  // Leaving work out never changes the grade so far, only what is asked of the rest.
  assert.equal(weighted({ 203: false }).percent, weighted().percent)
  assert.ok(!soloChoices(weighted({ 203: false })).some((c) => c.id === 203))
  assert.equal(solveOne(weighted({ 203: false }), 85, 203), null)
})
