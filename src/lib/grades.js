// Grade maths: GPA, the current grade worked out the way Canvas does it, and the reverse
// question, "what do I need on what's left to finish with a B?". Pure: no DOM, no storage.
//
// The shapes used here are the slimmed-down ones canvas.js produces:
//   group       { id, name, weight, rules: { dropLowest, dropHighest, neverDrop }, assignments }
//   assignment  { id, name, points, dueAt, score, graded, excused, missing, mean }

// ---- letters and GPA points ---------------------------------------------------

/** The usual US scale, used when a course has no scheme of its own. */
export const STANDARD_SCHEME = [
  ['A+', 97], ['A', 93], ['A-', 90], ['B+', 87], ['B', 83], ['B-', 80],
  ['C+', 77], ['C', 73], ['C-', 70], ['D+', 67], ['D', 63], ['D-', 60], ['F', 0],
].map(([letter, min]) => ({ letter, min }))

const POINTS = { 'A+': 4, A: 4, 'A-': 3.7, 'B+': 3.3, B: 3, 'B-': 2.7, 'C+': 2.3, C: 2, 'C-': 1.7, 'D+': 1.3, D: 1, 'D-': 0.7, F: 0 }

/** GPA points for a letter like "B+"; null when it isn't a letter grade (e.g. "Pass"). */
export function letterPoints(letter) {
  if (!letter) return null
  const up = String(letter).trim().toUpperCase()
  return POINTS[up] ?? null
}

export function percentPoints(percent) {
  if (percent == null) return null
  return POINTS[letterFor(percent, null)]
}

/**
 * A course's own letter cutoffs, highest first, as { letter, min } in percent.
 * Canvas sends [{ name, value }] with value as 0–1 at some schools and 0–100 at others.
 * Returns null for a scheme that makes no sense, so the standard scale is used instead.
 */
export function normalizeScheme(raw) {
  if (!Array.isArray(raw) || !raw.length) return null
  const rows = raw.filter((r) => r && typeof r.name === 'string' && Number.isFinite(Number(r.value))).map((r) => ({ letter: r.name, value: Number(r.value) }))
  if (!rows.length) return null
  rows.sort((a, b) => b.value - a.value)
  const alreadyPercent = rows[0].value > 1
  const scheme = rows.map((r) => ({ letter: r.letter, min: alreadyPercent ? r.value : r.value * 100 }))
  if (scheme[0].min >= 100 || !scheme.some((r) => r.min > 50)) return null
  return scheme
}

export function letterFor(percent, scheme) {
  if (percent == null) return null
  const rows = scheme ?? STANDARD_SCHEME
  return (rows.find((r) => percent >= r.min) ?? rows[rows.length - 1]).letter
}

/** "B+", "b+", "87" or "87.5%" -> the percent to aim for, or null when it's neither. */
export function parseTarget(input, scheme) {
  const text = String(input ?? '').trim().toUpperCase().replace(/%$/, '')
  if (!text) return null
  const row = (scheme ?? STANDARD_SCHEME).find((r) => r.letter.toUpperCase() === text)
  if (row) return row.min
  if (!/^\d+(\.\d+)?$/.test(text)) return null
  const n = Number(text)
  return n > 0 && n <= 150 ? n : null
}

// ---- GPA ------------------------------------------------------------------------

export const LEVELS = { regular: { name: 'Regular', bonus: 0 }, honors: { name: 'Honors', bonus: 0.5 }, ap: { name: 'AP / IB', bonus: 1 } }

/** A first guess at a course's level from its name; the student can change it. */
export function guessLevel(name) {
  if (/\b(AP|IB|Advanced Placement)\b/.test(name ?? '')) return 'ap'
  if (/\bhonors\b|\bhon\b/i.test(name ?? '') || /\bH\b/.test(name ?? '')) return 'honors'
  return 'regular'
}

/**
 * @param {{ id: any, name: string, score: number|null, grade: string|null }[]} courses
 * @param {Record<string, { level?: string, credits?: number, skip?: boolean, whatIf?: string }>} prefs keyed by course name
 * @returns {{ unweighted: number|null, weighted: number|null, rows: object[] }} `rows` has every course, counted or not.
 */
export function gpa(courses, prefs = {}) {
  let sum = 0
  let weightedSum = 0
  let credits = 0
  const rows = (courses ?? []).map((course) => {
    const pref = prefs[course.name] ?? {}
    const level = LEVELS[pref.level] ? pref.level : guessLevel(course.name)
    const courseCredits = Number.isFinite(pref.credits) && pref.credits > 0 ? pref.credits : 1
    const whatIf = letterPoints(pref.whatIf) !== null ? pref.whatIf : null
    const letter = whatIf ?? (letterPoints(course.grade) !== null ? String(course.grade).trim().toUpperCase() : course.score != null ? letterFor(course.score, null) : null)
    const points = letterPoints(letter)
    const counted = points !== null && !pref.skip
    // An F earns nothing extra for being in a harder class.
    const weightedPoints = points === null ? null : points > 0 ? points + LEVELS[level].bonus : 0
    if (counted) {
      sum += points * courseCredits
      weightedSum += weightedPoints * courseCredits
      credits += courseCredits
    }
    return { ...course, level, credits: courseCredits, letter, whatIf, points, weightedPoints, counted, skip: Boolean(pref.skip) }
  })
  return { unweighted: credits ? sum / credits : null, weighted: credits ? weightedSum / credits : null, rows }
}

// ---- the current grade ----------------------------------------------------------

const isGraded = (a) => !a.excused && a.graded && a.score != null
/** Not scored yet, and worth something. */
export const isRemaining = (a) => !a.excused && !isGraded(a) && (a.points ?? 0) > 0
/** Ungraded work due this long ago is probably never getting a grade. */
export const STALE_DAYS = 30
export const isStale = (a, now) => isRemaining(a) && Boolean(a.dueAt) && Date.parse(a.dueAt) < now - STALE_DAYS * 86_400_000
/**
 * Which ungraded work the prediction counts: the student's own ticks ({ [assignmentId]: boolean }),
 * and otherwise everything except old work that was never graded.
 */
export const countsToward = (picks, now) => (a) => picks?.[a.id] ?? !isStale(a, now)
/** Scored as a zero only because it's missing: a teacher can still change that. */
const isMissingZero = (a) => isGraded(a) && a.missing && a.score === 0 && (a.points ?? 0) > 0

/**
 * Graded work left after "drop the lowest N / highest N". Work on the never-drop list and
 * extra credit (worth 0 points) is never dropped.
 */
export function applyDropRules(graded, rules) {
  if (!rules || !graded.length) return graded
  const never = new Set((rules.neverDrop ?? []).map(String))
  const share = (a) => (a.points > 0 ? a.score / a.points : Infinity)
  const droppable = (a) => !never.has(String(a.id)) && a.points > 0
  const sorted = [...graded].sort((a, b) => share(a) - share(b))
  const dropped = new Set()
  for (const a of sorted) {
    if (dropped.size >= (rules.dropLowest ?? 0)) break
    if (droppable(a)) dropped.add(a.id)
  }
  let high = 0
  for (const a of [...sorted].reverse()) {
    if (high >= (rules.dropHighest ?? 0)) break
    if (droppable(a) && !dropped.has(a.id)) {
      dropped.add(a.id)
      high += 1
    }
  }
  // Never drop everything: Canvas keeps at least one score in a group.
  if (dropped.size >= graded.length) return graded
  return graded.filter((a) => !dropped.has(a.id))
}

function groupScore(group) {
  const graded = (group.assignments ?? []).filter(isGraded)
  const kept = applyDropRules(graded, group.rules)
  const keptIds = new Set(kept.map((a) => a.id))
  const earned = kept.reduce((s, a) => s + a.score, 0) // no cap: extra credit counts
  const possible = kept.reduce((s, a) => s + (a.points ?? 0), 0)
  return {
    earned,
    possible,
    percent: possible > 0 ? (earned / possible) * 100 : null,
    dropped: graded.filter((a) => !keptIds.has(a.id)).map((a) => a.id),
  }
}

/**
 * The grade so far, and each category with its score and what's left in it.
 * In a weighted course, Canvas divides by the weights of the categories that have grades,
 * not by 100, which is why a grade can look odd early in a term.
 * `counts` says which ungraded work is still to come; the rest is `skipped` and left out of every answer.
 * @returns {{ percent: number|null, weighted: boolean, groups: object[], remaining: number, skipped: number }}
 */
export function calculateGrade(groups, weighted, counts = () => true) {
  const results = (groups ?? []).map((group) => {
    const ungraded = (group.assignments ?? []).filter(isRemaining)
    return { ...group, ...groupScore(group), remaining: ungraded.filter((a) => counts(a)), skipped: ungraded.filter((a) => !counts(a)) }
  })
  let percent = null
  if (weighted) {
    const withData = results.filter((g) => g.percent !== null)
    const totalWeight = withData.reduce((s, g) => s + (g.weight ?? 0), 0)
    if (totalWeight > 0) percent = withData.reduce((s, g) => s + g.percent * (g.weight ?? 0), 0) / totalWeight
  } else {
    const earned = results.reduce((s, g) => s + g.earned, 0)
    const possible = results.reduce((s, g) => s + g.possible, 0)
    if (possible > 0) percent = (earned / possible) * 100
  }
  return { percent, weighted: Boolean(weighted), groups: results, remaining: results.reduce((s, g) => s + g.remaining.length, 0), skipped: results.reduce((s, g) => s + g.skipped.length, 0) }
}

// ---- working backwards from a target ----------------------------------------------

const need = (assignment, groupName, score) => ({
  id: assignment.id,
  name: assignment.name,
  group: groupName,
  points: assignment.points,
  dueAt: assignment.dueAt ?? null,
  score,
  percent: (score / assignment.points) * 100,
  impossible: score > assignment.points * 1.001,
  safe: score <= 0, // the target is met even with a zero here
})

/** For a weighted course: the share of the grade the other categories already bring, and this one's share. */
function weighting(results, group) {
  const total = results.filter((g) => g.percent !== null || g.id === group.id).reduce((s, g) => s + (g.weight ?? 0), 0) || 100
  const others = results.filter((g) => g.id !== group.id && g.percent !== null).reduce((s, g) => s + (g.percent / 100) * ((g.weight ?? 0) / total), 0)
  return { share: (group.weight ?? 0) / total, others }
}

/**
 * The score needed on every piece of work that's left to finish on `target` percent.
 * Within a category the effort is spread by points, so bigger work carries more.
 * In a weighted course each category is solved on its own, with the others held where they are.
 * @returns {object[]} soonest due first; work with no date last.
 */
export function solveTarget(grade, target) {
  const goal = target / 100
  const out = []
  if (grade.weighted) {
    for (const group of grade.groups) {
      const left = group.remaining.reduce((s, a) => s + a.points, 0)
      if (!left) continue
      const { share, others } = weighting(grade.groups, group)
      if (share <= 0) continue
      const neededInGroup = ((goal - others) / share) * (group.possible + left) - group.earned
      for (const a of group.remaining) out.push(need(a, group.name, neededInGroup * (a.points / left)))
    }
  } else {
    const earned = grade.groups.reduce((s, g) => s + g.earned, 0)
    const possible = grade.groups.reduce((s, g) => s + g.possible, 0)
    const left = grade.groups.reduce((s, g) => s + g.remaining.reduce((t, a) => t + a.points, 0), 0)
    if (left > 0) {
      const rate = (goal * (possible + left) - earned) / left
      for (const group of grade.groups) for (const a of group.remaining) out.push(need(a, group.name, rate * a.points))
    }
  }
  return out.sort((a, b) => (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999'))
}

/** Work the single-assignment question can be asked about: what's left, plus missing work scored as zero. */
export function soloChoices(grade) {
  return grade.groups.flatMap((group) => (group.assignments ?? []).filter((a) => group.remaining.includes(a) || isMissingZero(a)).map((a) => ({ id: a.id, name: a.name, group: group.name, points: a.points })))
}

/**
 * The score needed on one piece of work, assuming everything else that's left goes the way
 * the grades so far have gone (or 75% where there are none yet).
 * @returns {object|null} null when the work isn't found.
 */
export function solveOne(grade, target, assignmentId) {
  const goal = target / 100
  const id = String(assignmentId)
  const group = grade.groups.find((g) => (g.assignments ?? []).some((a) => String(a.id) === id && (g.remaining.includes(a) || isMissingZero(a))))
  if (!group) return null
  const assignment = group.assignments.find((a) => String(a.id) === id)
  // A missing zero is already in the totals: take its points back out so it counts as unscored.
  const takeOut = isMissingZero(assignment) && !group.dropped.includes(assignment.id) ? assignment.points : 0

  if (grade.weighted) {
    const { share, others } = weighting(grade.groups, group)
    if (share <= 0) return null
    const possible = group.possible - takeOut
    const usual = possible > 0 ? group.earned / possible : 0.75
    const rest = group.remaining.filter((a) => String(a.id) !== id).reduce((s, a) => s + a.points, 0)
    const score = ((goal - others) / share) * (possible + rest + assignment.points) - (group.earned + usual * rest)
    return need(assignment, group.name, score)
  }
  const earned = grade.groups.reduce((s, g) => s + g.earned, 0)
  const possible = grade.groups.reduce((s, g) => s + g.possible, 0) - takeOut
  const usual = possible > 0 ? earned / possible : 0.75
  const rest = grade.groups.flatMap((g) => g.remaining).filter((a) => String(a.id) !== id).reduce((s, a) => s + a.points, 0)
  return need(assignment, group.name, goal * (possible + rest + assignment.points) - (earned + usual * rest))
}
