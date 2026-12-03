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
  const rows = raw
    .map((r) => (Array.isArray(r) ? { name: r[0], value: r[1] } : r)) // real Canvas sends pairs: ["A", 0.94]
    .filter((r) => r && typeof r.name === 'string' && Number.isFinite(Number(r.value))).map((r) => ({ letter: r.name, value: Number(r.value) }))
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

/**
 * The letters offered as one-press targets. The standard scale offers whole letters only
 * (A, B, C, D); a course's own scheme keeps its own letters, whole ones when there are many.
 */
export function targetChoices(cutoffs) {
  const passing = (cutoffs ?? []).filter((c) => c.min > 0)
  const whole = passing.filter((c) => !/[+-]$/.test(c.letter))
  const rows = cutoffs === STANDARD_SCHEME || (passing.length > 6 && whole.length > 1) ? whole : passing
  return rows.slice(0, 6)
}

/** Rounded up to one decimal, so scoring the number shown really is enough. */
export const roundUp1 = (n) => Math.ceil(n * 10 - 1e-6) / 10
/** Rounded down to one decimal, so a grade that falls short never reads as reaching. */
export const roundDown1 = (n) => Math.floor(n * 10 + 1e-6) / 10

/** A grade percent, written the same way everywhere: one decimal, "95.0%". */
export const percentText = (n) => `${(Math.round(n * 10) / 10).toFixed(1)}%`

/** A grade in words: the letter first, then the percent ("A- (92.4%)"). Either can be missing; '' with neither. */
export const gradeText = (letter, percent) =>
  letter && percent != null ? `${letter} (${percentText(percent)})` : letter || (percent == null ? '' : percentText(percent))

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
    // Canvas's own grade wins. One that isn't a letter ("Pass", "CR") is shown but earns no points:
    // the percent only stands in when Canvas gives no grade at all.
    const canvasGrade = String(course.grade ?? '').trim()
    const letter = whatIf ?? (canvasGrade ? (letterPoints(canvasGrade) !== null ? canvasGrade.toUpperCase() : canvasGrade) : course.score != null ? letterFor(course.score, null) : null)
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

const sumOf = (list, pick) => list.reduce((s, a) => s + pick(a), 0)

/** Sort order for two pieces `gap` apart in what they add: a gap that is only rounding dust is a tie, settled by id. */
const byWorth = (gap, x, y) => (Math.abs(gap) > 1e-9 ? gap : Number(x.id) - Number(y.id) || 0)

/**
 * The `count` pieces of `pool` that give the best (or, with `best` = -1, the worst) percent
 * together with the `fixed` work that can't be dropped. Dropping the lowest single percent isn't
 * always right when work is worth different points, so this homes in on the answer: take the
 * percent of the current pick, keep the work that helps most at that percent, and repeat until
 * the pick stops changing. Work that helps equally is kept lowest id first, as Canvas does,
 * so the pick never hangs on rounding dust.
 */
function keepBest(pool, count, fixed, best) {
  if (pool.length <= count) return pool
  let kept = pool
  for (let i = 0; i < 100; i += 1) {
    const all = [...kept, ...fixed]
    const possible = sumOf(all, (a) => a.points ?? 0)
    if (!(possible > 0)) break
    const q = sumOf(all, (a) => a.score) / possible
    const worth = (a) => a.score - q * (a.points ?? 0)
    const next = [...pool].sort((x, y) => byWorth(best * (worth(y) - worth(x)), x, y)).slice(0, count)
    const same = kept.length === next.length && next.every((a) => kept.includes(a))
    kept = next
    if (same) break
  }
  return kept
}

/**
 * Graded work left after "drop the lowest N / highest N", the way Canvas does it: work on the
 * never-drop list stays, at least one other score is always kept (asking to drop more than
 * there is drops all but one), and what's dropped is whatever leaves the best percent
 * (for "highest", the worst), which isn't always the lowest single score.
 */
export function applyDropRules(graded, rules) {
  let low = rules?.dropLowest ?? 0
  let high = rules?.dropHighest ?? 0
  if (!graded.length || !(low || high)) return graded
  const never = new Set((rules.neverDrop ?? []).map(String))
  const fixed = graded.filter((a) => never.has(String(a.id)))
  const pool = graded.filter((a) => !never.has(String(a.id)))
  if (!pool.length) return graded
  low = Math.min(low, pool.length - 1)
  if (low + high >= pool.length) high = 0
  const keepHigh = pool.length - low
  const keepLow = keepHigh - high
  // A category worth no points at all (all extra credit) is dropped by score alone.
  const kept = graded.some((a) => a.points > 0)
    ? keepBest(keepBest(pool, keepHigh, fixed, 1), keepLow, fixed, -1)
    : [...pool].sort((x, y) => x.score - y.score).slice(-keepHigh).slice(0, keepLow)
  return graded.filter((a) => fixed.includes(a) || kept.includes(a))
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
 * In a weighted course, Canvas divides by the weights of the categories that have grades
 * when they total less than 100, which is why a grade can look odd early in a term.
 * Weights that total more than 100 are left as they are, so the grade can pass 100%.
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
    if (totalWeight > 0) percent = withData.reduce((s, g) => s + g.percent * (g.weight ?? 0), 0) / Math.min(totalWeight, 100)
  } else {
    const earned = results.reduce((s, g) => s + g.earned, 0)
    const possible = results.reduce((s, g) => s + g.possible, 0)
    if (possible > 0) percent = (earned / possible) * 100
  }
  return { percent, weighted: Boolean(weighted), groups: results, remaining: results.reduce((s, g) => s + g.remaining.length, 0), skipped: results.reduce((s, g) => s + g.skipped.length, 0) }
}

// ---- working backwards from a target ----------------------------------------------

const need = (assignment, groupName, score, state) => ({
  id: assignment.id,
  name: assignment.name,
  group: groupName,
  points: assignment.points,
  dueAt: assignment.dueAt ?? null,
  score,
  percent: (score / assignment.points) * 100,
  impossible: state === 'over', // more than full marks
  safe: state === 'safe', // the target is met even with a zero here
})

/**
 * The grade worked out again with some work rescored. `scoreOf` gives a piece's new score,
 * null to take its score away, or nothing to leave it as it is. Scored work goes through the
 * same drop rules and weights as real grades, so a prediction can never disagree with them.
 * Work left out of the prediction stays unscored.
 */
function rescored(grade, scoreOf) {
  const rescore = (a, group) => {
    const score = scoreOf(a, group)
    if (score === undefined) return a
    return score === null ? { ...a, score: null, graded: false } : { ...a, score, graded: true, missing: false }
  }
  return calculateGrade(grade.groups.map((group) => ({ ...group, assignments: (group.assignments ?? []).map((a) => rescore(a, group)) })), grade.weighted)
}

/**
 * The final percent if everything that's left scores `rate` of its points: 0 for all zeros, 1 for full marks.
 * Null when that leaves no grade at all: nothing graded and nothing left, or a weighted course
 * whose categories are all worth 0%, which Canvas gives no grade either.
 */
export function finalWith(grade, rate) {
  return rescored(grade, (a, group) => (group.remaining.includes(a) ? rate * a.points : undefined)).percent
}

/** Float dust, in percent: a final this close under the target counts as reaching it. */
const CLOSE = 1e-9
const meets = (percent, target) => (percent ?? -Infinity) >= target - CLOSE
/** The search for a needed score stops at twice full marks. */
const MOST = 2
/** How finely the search steps from zero to full marks before closing in: 1% at a time. */
const STEPS = 100
/** A needed score as the page shows it: rounded up to a tenth, and never past full marks by rounding alone. */
const shown = (score, points) => (score > points ? score : Math.min(roundUp1(score), points))

/** The smallest x between `low` and `high` that `reaches`, given `high` does. */
function smallest(reaches, low, high) {
  for (let i = 0; i < 60; i += 1) {
    const mid = (low + high) / 2
    if (reaches(mid)) high = mid
    else low = mid
  }
  return high
}

/**
 * The least share of full marks (0 to 1) that `reaches` the target: 'safe' when a zero does,
 * 'over' when nothing up to full marks does (the share is then above 1, or Infinity when even
 * double marks falls short). A higher score nearly always means a higher grade, but drop rules
 * can make a grade dip as scores rise, so this walks up from zero a step at a time and then
 * closes in on the first step that reaches, and the share it gives always reaches.
 */
function leastShare(reaches) {
  if (reaches(0)) return { state: 'safe', share: 0 }
  for (let step = 1; step <= STEPS; step += 1) {
    if (reaches(step / STEPS)) return { state: 'reach', share: smallest(reaches, (step - 1) / STEPS, step / STEPS) }
  }
  return { state: 'over', share: reaches(MOST) ? smallest(reaches, 1, MOST) : Infinity }
}

const hasLeft = (grade) => grade.groups.some((g) => g.remaining.length)

/** The final percent with each piece that's left given the score `scoreOf` says. */
const finalOf = (grade, scoreOf) => rescored(grade, (a, group) => (group.remaining.includes(a) ? scoreOf(a) : undefined)).percent

/**
 * The share of its points needed on every piece that's left to finish on `target`. A share only
 * counts as reaching when the scores hold as the page shows them too: each rounded up to a
 * tenth of a point, or the one percent rounded up to a tenth.
 */
function neededRate(grade, target) {
  const ways = (rate) => [(a) => rate * a.points, (a) => shown(rate * a.points, a.points), (a) => (shown(rate * 100, 100) / 100) * a.points]
  return leastShare((rate) => ways(rate).every((scoreOf) => meets(finalOf(grade, scoreOf), target)))
}

/**
 * The score needed on every piece of work that's left to finish on `target` percent: one rate
 * for the whole course, so each piece needs the same percent of its own points and scoring
 * that everywhere reaches the target, drop rules included. Over 100% means out of reach; zero
 * means the target is already safe.
 * @returns {object[]} soonest due first; work with no date last.
 */
export function solveTarget(grade, target) {
  if (!hasLeft(grade)) return []
  const { state, share } = neededRate(grade, target)
  const out = grade.groups.flatMap((group) => group.remaining.map((a) => need(a, group.name, share * a.points, state)))
  return out.sort((a, b) => (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999'))
}

/**
 * The short answer for a target: 'safe' (met even with zeros on what's left), 'reach'
 * (needs `rate` percent on everything left) or 'over' (not even full marks gets there).
 * `full` is the final percent with full marks on everything left. Null when nothing is left.
 */
export function outlook(grade, target) {
  if (!hasLeft(grade)) return null
  const { state, share } = neededRate(grade, target)
  return { state, rate: share * 100, full: finalWith(grade, 1) }
}

/** Work the single-assignment question can be asked about: what's left, plus missing work scored as zero. */
export function soloChoices(grade) {
  return grade.groups.flatMap((group) => (group.assignments ?? []).filter((a) => group.remaining.includes(a) || isMissingZero(a)).map((a) => ({ id: a.id, name: a.name, group: group.name, points: a.points })))
}

/** The share assumed on other unscored work when there are no grades to go by. */
const USUAL = 0.75

/**
 * The score needed on one piece of work, assuming everything else that's left goes the way
 * the grades so far have gone (or 75% where there are none yet).
 * @returns {object|null} null when the work isn't found.
 */
export function solveOne(grade, target, assignmentId) {
  const id = String(assignmentId)
  const isIt = (a) => String(a.id) === id
  const group = grade.groups.find((g) => (g.assignments ?? []).some((a) => isIt(a) && (g.remaining.includes(a) || isMissingZero(a))))
  if (!group) return null
  if (grade.weighted && (group.weight ?? 0) <= 0) return null
  const assignment = group.assignments.find(isIt)
  // How things have gone so far, leaving this piece out: a missing zero counts as unscored.
  const sofar = rescored(grade, (a) => (isIt(a) ? null : undefined))
  const usualOf = (list) => {
    const possible = sumOf(list, (g) => g.possible)
    return possible > 0 ? sumOf(list, (g) => g.earned) / possible : USUAL
  }
  // A weighted course takes each category at its own percent; a points course has one for everything.
  const usual = new Map(sofar.groups.map((g) => [g.id, usualOf(grade.weighted ? [g] : sofar.groups)]))
  const finalAt = (score) => rescored(grade, (a, g) => (isIt(a) ? score : g.remaining.includes(a) ? usual.get(g.id) * a.points : undefined)).percent
  // As with the whole course, the score has to hold once it's rounded up for showing.
  const full = assignment.points
  const { state, share } = leastShare((part) => meets(finalAt(part * full), target) && meets(finalAt(shown(part * full, full)), target))
  return need(assignment, group.name, share * assignment.points, state)
}
