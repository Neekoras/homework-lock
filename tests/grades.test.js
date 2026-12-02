import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeGroups } from '../src/lib/canvas.js'
import { STANDARD_SCHEME, applyDropRules, calculateGrade, countsToward, finalWith, gpa, guessLevel, letterFor, normalizeScheme, outlook, parseTarget, roundDown1, roundUp1, soloChoices, solveOne, solveTarget, targetChoices, gradeText, percentText } from '../src/lib/grades.js'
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

test('a Canvas grade that isn’t a letter never counts as an A, whatever the percent', () => {
  const out = gpa([{ name: 'Art', grade: 'B', score: 85 }, { name: 'Gym', grade: 'P', score: 100 }, { name: 'Health', grade: 'CR', score: 97 }, { name: 'Choir', grade: ' ', score: 95 }])
  assert.deepEqual(out.rows.map((r) => r.counted), [true, false, false, true]) // a blank grade falls back to the percent
  assert.deepEqual(out.rows.map((r) => r.letter), ['B', 'P', 'CR', 'A'])
  near(out.unweighted, 3.5)
})

test('drop rules leave out the lowest, never the protected or the last score', () => {
  const g = (id, score, pts = 10) => ({ id, score, points: pts, graded: true })
  assert.deepEqual(applyDropRules([g(1, 10), g(2, 4), g(3, 9)], { dropLowest: 1 }).map((a) => a.id), [1, 3])
  assert.deepEqual(applyDropRules([g(1, 10), g(2, 4), g(3, 9)], { dropLowest: 1, neverDrop: [2] }).map((a) => a.id), [1, 2])
  assert.deepEqual(applyDropRules([g(1, 10), g(2, 4), g(3, 9)], { dropLowest: 1, dropHighest: 1 }).map((a) => a.id), [3])
  assert.deepEqual(applyDropRules([g(1, 4)], { dropLowest: 1 }).map((a) => a.id), [1])
})

test('drop rules follow Canvas: too few scores still drops down to one, and the drop is whatever helps the grade most', () => {
  const g = (id, score, pts = 10) => ({ id, score, points: pts, graded: true })
  // Asked to drop three of two: Canvas keeps the best one rather than dropping nothing.
  assert.deepEqual(applyDropRules([g(1, 4), g(2, 9)], { dropLowest: 3 }).map((a) => a.id), [2])
  // Not enough left for "highest" as well: that part is skipped.
  assert.deepEqual(applyDropRules([g(1, 4), g(2, 9)], { dropLowest: 1, dropHighest: 1 }).map((a) => a.id), [2])
  // The 1/20 is the lowest percent, but dropping the 20/100 leaves 81/120 (67.5%) rather than 100/200 (50%).
  assert.deepEqual(applyDropRules([g(1, 80, 100), g(2, 20, 100), g(3, 1, 20)], { dropLowest: 1 }).map((a) => a.id), [1, 3])
  // Dropping the highest takes whatever leaves the worst grade: the 80/100, not the 19/20.
  assert.deepEqual(applyDropRules([g(1, 80, 100), g(2, 20, 100), g(3, 19, 20)], { dropHighest: 1 }).map((a) => a.id), [2, 3])
  // Work that can't be dropped still counts when choosing: on their own the 5/10 would go,
  // but next to a protected 100/100, losing the 60/100 leaves 105/110 rather than 160/200.
  assert.deepEqual(applyDropRules([g(1, 5, 10), g(2, 60, 100)], { dropLowest: 1 }).map((a) => a.id), [2])
  assert.deepEqual(applyDropRules([g(1, 5, 10), g(2, 60, 100), g(3, 100, 100)], { dropLowest: 1, neverDrop: [3] }).map((a) => a.id), [1, 3])
})

test('category weights over 100 are not scaled down; under 100 they are scaled up', () => {
  const group = (id, weight, score) => ({ id, name: `G${id}`, weight, rules: {}, assignments: [{ id: id * 10, name: 'x', points: 100, score, graded: true }] })
  near(calculateGrade([group(1, 60, 90), group(2, 60, 80)], true).percent, 102) // 54 + 48, as Canvas shows it
  near(calculateGrade([group(1, 30, 90), group(2, 30, 80)], true).percent, 85)
  // The solver uses the same rule.
  const open = [group(1, 60, 90), { id: 2, name: 'G2', weight: 60, rules: {}, assignments: [{ id: 20, name: 'y', points: 50, score: null, graded: false }] }]
  const [n] = solveTarget(calculateGrade(open, true), 96)
  near(n.percent, 70) // 54 + 60 x 0.7 = 96
  near(calculateGrade(open.map((g) => ({ ...g, assignments: g.assignments.map((a) => (a.id === 20 ? { ...a, score: n.score, graded: true } : a)) })), true).percent, 96)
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

test('solving a weighted course: one rate across every category lands exactly on the target', () => {
  const needs = solveTarget(weighted(), 85)
  assert.deepEqual(needs.map((n) => n.id), [304, 203, 103]) // soonest due first
  for (const n of needs) near(n.percent, needs[0].percent) // the same percent on everything left
  near(needs[0].percent, 96.9)
  assert.ok(needs.every((n) => !n.impossible && !n.safe))
  assert.equal(needs.find((n) => n.id === 103).group, 'Tests')
  // Scoring that on all of it gives 85.
  near(gradeWith(WEIGHTED_COURSE.groups, true, Object.fromEntries(needs.map((n) => [n.id, n.score]))), 85)
  // Out of reach only when full marks everywhere falls short; safe only when zeros everywhere are enough.
  near(finalWith(weighted(), 1), 86.29)
  // Zeros everywhere: the homework category drops one of the new zeros, not the old low score.
  near(finalWith(weighted(), 0), 47.29)
  near(gradeWith(WEIGHTED_COURSE.groups, true, Object.fromEntries(needs.map((n) => [n.id, 0]))), 47.29)
  assert.ok(solveTarget(weighted(), 86).every((n) => !n.impossible))
  assert.ok(solveTarget(weighted(), 87).every((n) => n.impossible))
  assert.ok(solveTarget(weighted(), 47).every((n) => n.safe))
  assert.ok(solveTarget(weighted(), 48).every((n) => !n.safe))
})

test('a category with nothing graded yet joins the weights once its work is scored', () => {
  const work = (id, points, score) => ({ id, name: `w${id}`, points, score, graded: score !== null })
  const groups = [
    { id: 1, name: 'Tests', weight: 50, rules: {}, assignments: [work(1, 100, 80), work(2, 100, null)] },
    { id: 2, name: 'Project', weight: 50, rules: {}, assignments: [work(3, 50, null)] },
  ]
  const grade = calculateGrade(groups, true)
  near(grade.percent, 80) // only tests so far
  const needs = solveTarget(grade, 85)
  near(needs[0].percent, 86.67) // 0.5 x (80 + 100r) / 200 + 0.5 x r = 0.85
  near(needs[1].percent, 86.67)
  const scored = groups.map((g) => ({ ...g, assignments: g.assignments.map((a) => (a.graded ? a : { ...a, score: needs.find((n) => n.id === a.id).score, graded: true })) }))
  near(calculateGrade(scored, true).percent, 85)
  // One piece alone: the project is taken at 75% until it has a grade.
  const one = solveOne(grade, 85, 2)
  near(calculateGrade(groups.map((g) => ({ ...g, assignments: g.assignments.map((a) => (a.id === 2 ? { ...a, score: one.score, graded: true } : a.id === 3 ? { ...a, score: 37.5, graded: true } : a)) })), true).percent, 85)
})

test('the short answer is one of three: already safe, reachable, or out of reach with what full marks would get', () => {
  assert.equal(outlook(weighted(), 40).state, 'safe')
  const reach = outlook(weighted(), 85)
  assert.equal(reach.state, 'reach')
  near(reach.rate, 96.9)
  const over = outlook(weighted(), 90)
  assert.equal(over.state, 'over')
  near(over.full, 86.29)
  assert.equal(outlook(points(), 87).state, 'reach')
  near(outlook(points(), 99).full, 90) // 84 + 60 of 160
  assert.equal(outlook(calculateGrade(normalizeGroups(WEIGHTED_COURSE.groups), true, () => false), 85), null) // nothing counted
})

test('needed scores round up and reachable grades round down, so the numbers shown hold', () => {
  assert.equal(roundUp1(12.01), 12.1)
  assert.equal(roundUp1(12.1), 12.1)
  assert.equal(roundUp1(0.3), 0.3) // not pushed up by floating-point dust
  assert.equal(roundDown1(87.99), 87.9)
  assert.equal(roundDown1(88), 88)
  // Scoring the rounded-up points on everything reaches the target.
  const needs = solveTarget(weighted(), 85)
  assert.ok(gradeWith(WEIGHTED_COURSE.groups, true, Object.fromEntries(needs.map((n) => [n.id, roundUp1(n.score)]))) >= 85)
})

test('target chips: whole letters on the standard scale, a course’s own letters otherwise', () => {
  assert.deepEqual(targetChoices(STANDARD_SCHEME).map((c) => c.letter), ['A', 'B', 'C', 'D'])
  assert.deepEqual(targetChoices(normalizeScheme(WEIGHTED_COURSE.course.grading_scheme)).map((c) => c.letter), ['A', 'B', 'C', 'D'])
  const own = [{ letter: 'A', min: 90 }, { letter: 'A-', min: 85 }, { letter: 'B', min: 75 }, { letter: 'F', min: 0 }]
  assert.deepEqual(targetChoices(own).map((c) => c.letter), ['A', 'A-', 'B'])
  assert.deepEqual(targetChoices([]), [])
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

// ---- drop rules and what's left ------------------------------------------------------

const piece = (id, points, score = null) => ({ id, name: `w${id}`, points, score, graded: score !== null })
/** Score what's left as the answer says and work the grade out again from scratch. */
const scoredAs = (groups, isWeighted, scoreOf) =>
  calculateGrade(groups.map((g) => ({ ...g, assignments: g.assignments.map((a) => (a.graded || scoreOf(a) === undefined ? a : { ...a, score: scoreOf(a), graded: true })) })), isWeighted).percent

test('drop rules count the work still to come: dropping the highest asks for more, not less', () => {
  const groups = [{ id: 1, name: 'Quizzes', weight: 100, rules: { dropHighest: 1 }, assignments: [piece(1, 20, 8), piece(2, 20), piece(3, 100)] }]
  const grade = calculateGrade(groups, true)
  near(finalWith(grade, 0.75), 57.5) // 75% on both: the 75/100 is the one dropped, leaving 23 of 40
  near(scoredAs(groups, true, (a) => 0.75 * a.points), 57.5)
  const look = outlook(grade, 70)
  assert.equal(look.state, 'reach')
  assert.ok(look.rate > 75)
  const needs = solveTarget(grade, 70)
  near(scoredAs(groups, true, (a) => needs.find((n) => n.id === a.id).score), 70)
  assert.ok(scoredAs(groups, true, (a) => roundUp1(needs.find((n) => n.id === a.id).score)) >= 70 - 1e-6)
})

test('drop rules count the work still to come: a low score that will be dropped stops holding the grade back', () => {
  const groups = [{ id: 1, name: 'Quizzes', weight: 100, rules: { dropLowest: 1 }, assignments: [piece(1, 10, 2), piece(2, 10)] }]
  for (const isWeighted of [true, false]) {
    const grade = calculateGrade(groups, isWeighted)
    const look = outlook(grade, 90)
    assert.equal(look.state, 'reach')
    near(look.rate, 90)
    near(look.full, 100)
    near(solveTarget(grade, 90)[0].score, 9)
    // The same piece asked about on its own.
    const one = solveOne(grade, 90, 2)
    near(one.score, 9)
    assert.ok(!one.impossible && !one.safe)
    // A zero on it would be the one dropped, leaving the 2/10.
    assert.equal(outlook(grade, 20).state, 'safe')
    assert.ok(solveOne(grade, 20, 2).safe)
    assert.equal(outlook(grade, 101).state, 'over')
    assert.ok(solveOne(grade, 101, 2).impossible)
  }
})

test('a weighted course whose categories are all worth 0% has no grade, so no score reaches a target', () => {
  const groups = [
    { id: 1, name: 'Tests', weight: 0, rules: {}, assignments: [piece(1, 100, 80), piece(2, 100)] },
    { id: 2, name: 'Labs', weight: 0, rules: {}, assignments: [piece(3, 50)] },
  ]
  const grade = calculateGrade(groups, true)
  assert.equal(grade.percent, null)
  assert.equal(finalWith(grade, 1), null) // Canvas shows no grade either
  const needs = solveTarget(grade, 70)
  assert.deepEqual(needs.map((n) => n.id).sort(), [2, 3]) // the work is still listed
  assert.ok(needs.every((n) => n.impossible && !n.safe))
  const look = outlook(grade, 70)
  assert.equal(look.state, 'over')
  assert.equal(look.full, null)
})

/** A small repeatable random number maker, so a failure can be found again. */
function seeded(seed) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function randomCourse(rand) {
  const int = (low, high) => low + Math.floor(rand() * (high - low + 1))
  let id = 0
  const groups = Array.from({ length: int(1, 4) }, (_, g) => {
    const assignments = Array.from({ length: int(1, 6) }, () => {
      const points = [5, 10, 20, 25, 50, 100][int(0, 5)]
      const max = rand() < 0.1 ? points * 1.1 : points // now and then some extra credit
      return piece((id += 1), points, rand() < 0.55 ? Math.round(rand() * max * 10) / 10 : null)
    })
    const rules = { dropLowest: int(0, 2), dropHighest: rand() < 0.3 ? int(1, 2) : 0, neverDrop: rand() < 0.3 ? [assignments[int(0, assignments.length - 1)].id] : [] }
    return { id: g + 1, name: `g${g + 1}`, weight: rand() < 0.1 ? 0 : int(1, 8) * 10, rules, assignments }
  })
  return { groups, isWeighted: rand() < 0.5, target: int(30, 105) }
}

test('whatever the drop rules, the answer holds when it is put back through the grade', () => {
  const rand = seeded(20261130)
  const seen = { safe: 0, reach: 0, over: 0 }
  let solo = 0
  for (let i = 0; i < 600; i += 1) {
    const { groups, isWeighted, target } = randomCourse(rand)
    const grade = calculateGrade(groups, isWeighted)
    const look = outlook(grade, target)
    const where = `course ${i} (${isWeighted ? 'weighted' : 'points'}, target ${target}): ${JSON.stringify(groups)}`
    if (!grade.remaining) {
      assert.equal(look, null, where)
      continue
    }
    const needs = solveTarget(grade, target)
    assert.equal(needs.length, grade.remaining, where)
    const at = (rate) => scoredAs(groups, isWeighted, (a) => rate * a.points) ?? -Infinity
    const asked = scoredAs(groups, isWeighted, (a) => needs.find((n) => n.id === a.id).score) ?? -Infinity
    seen[look.state] += 1
    assert.ok(needs.every((n) => n.safe === (look.state === 'safe') && n.impossible === (look.state === 'over')), where)
    if (look.state === 'safe') assert.ok(at(0) >= target - 1e-6, where)
    if (look.state === 'over') assert.ok(at(1) < target, where)
    if (look.state === 'reach') {
      assert.ok(look.rate > 0 && look.rate <= 100, where)
      assert.ok(asked >= target - 1e-6, `${asked} falls short. ${where}`)
      assert.ok(at(0) < target, where) // not already safe
      // The numbers as the page shows them, rounded up, still get there.
      assert.ok(scoredAs(groups, isWeighted, (a) => Math.min(roundUp1(needs.find((n) => n.id === a.id).score), a.points)) >= target - 1e-6, where)
      assert.ok(at(roundUp1(look.rate) / 100) >= target - 1e-6, where)
    }
    if (Number.isFinite(at(1))) near(look.full, at(1), where)
    // With one piece left, the single-assignment answer has nothing to assume, so it must agree.
    if (grade.remaining === 1) {
      const one = solveOne(grade, target, needs[0].id)
      if (one === null) continue // a category worth 0%
      solo += 1
      assert.equal(one.safe, look.state === 'safe', where)
      assert.equal(one.impossible, look.state === 'over', where)
      if (look.state === 'reach') near(one.score, needs[0].score, where)
    }
  }
  // Every kind of answer came up, often enough to mean something.
  assert.ok(seen.safe > 20 && seen.reach > 20 && seen.over > 20 && solo > 20, JSON.stringify({ ...seen, solo }))
})

test('a grade percent always has one decimal, and the letter comes first', () => {
  assert.equal(percentText(95), '95.0%')
  assert.equal(percentText(92.4), '92.4%')
  assert.equal(percentText(78.349), '78.3%')
  assert.equal(percentText(0), '0.0%')
  assert.equal(gradeText('A-', 92.4), 'A- · 92.4%')
  assert.equal(gradeText('B', null), 'B')
  assert.equal(gradeText(null, 84), '84.0%')
  assert.equal(gradeText(null, null), '')
})
