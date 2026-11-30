// The Grades tab: GPA across courses, and for one course, the grade so far and what's
// needed on the work that's left to finish on a chosen letter.

import { send } from '../lib/bridge.js'
import { LEVELS, STANDARD_SCHEME, calculateGrade, gpa, letterFor, letterPoints, parseTarget, soloChoices, solveOne, solveTarget } from '../lib/grades.js'
import { courseColor, el } from '../lib/render.js'

let picked = null // course id shown on the left
let soloId = null // the one piece of work asked about
const loaded = new Map() // course id -> { data } | { error } | { loading: true }
const openGroups = new Set() // categories the student has opened, kept across redraws

const round1 = (n) => Math.round(n * 10) / 10
const pct = (n) => `${round1(n)}%`
const pts = (n) => String(round1(n))
const WHAT_IFS = ['A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'D-', 'F']

/** @param {object} view @param {(next: object) => void} rerender */
export function gradesView(view, rerender) {
  const courses = view.courses.filter((c) => !c.muted && c.id != null).sort((a, b) => a.name.localeCompare(b.name))
  if (!courses.length) {
    return el('div', { class: 'card' }, el('p', { class: 'empty', text: 'No classes from Canvas yet. Press Refresh once you’re enrolled in something.' }))
  }
  if (!courses.some((c) => c.id === picked)) picked = (courses.find((c) => c.score != null) ?? courses[0]).id
  const course = courses.find((c) => c.id === picked)
  const savePref = async (name, patch) => rerender(await send('save-grade-prefs', { course: name, patch }))
  const pick = (id) => {
    picked = id
    soloId = null
    rerender(view)
  }
  return el('div', { class: 'layout grades' }, courseCard(view, course, courses, { rerender, savePref, pick }), gpaCard(view, courses, { savePref, pick }))
}

// ---- one course ---------------------------------------------------------------

function load(course, rerender, view, force = false) {
  loaded.set(course.id, { loading: true })
  send('course-grades', { id: course.id, force }).then((result) => {
    loaded.set(course.id, result?.grades ? { data: result.grades } : { error: result?.error ?? 'Canvas didn’t send this course’s grades.' })
    rerender(view)
  })
}

function courseCard(view, course, courses, { rerender, savePref, pick }) {
  const state = loaded.get(course.id)
  if (!state) load(course, rerender, view)

  const head = el(
    'div',
    { class: 'gr-head' },
    el(
      'label',
      { class: 'gr-course' },
      el('span', { class: 'course-dot', style: `background:${courseColor(course.name)}` }),
      el(
        'select',
        { 'aria-label': 'Class', onchange: (e) => pick(Number(e.target.value)) },
        courses.map((c) => el('option', { value: c.id, selected: c.id === course.id, text: c.name })),
      ),
    ),
    el('button', { class: 'btn', type: 'button', text: 'Recheck', title: 'Read this class’s grades from Canvas again', onclick: () => { load(course, rerender, view, true); rerender(view) } }),
  )

  if (!state || state.loading) return el('section', { class: 'card gr-card', 'aria-label': 'Class grade', 'aria-busy': 'true' }, head, el('p', { class: 'empty', text: 'Reading grades from Canvas…' }))
  if (state.error) return el('section', { class: 'card gr-card', 'aria-label': 'Class grade' }, head, el('p', { class: 'notice', role: 'alert', text: state.error }))

  const { groups, weighted, scheme } = state.data
  const grade = calculateGrade(groups, weighted)
  const cutoffs = scheme ?? STANDARD_SCHEME
  const pref = view.gradePrefs?.[course.name] ?? {}
  const target = parseTarget(pref.target, scheme)

  if (grade.percent === null && !grade.remaining) {
    return el('section', { class: 'card gr-card', 'aria-label': 'Class grade' }, head, el('p', { class: 'empty', text: 'Nothing in this class is graded yet, and nothing with points is coming up.' }))
  }

  const canvasGap = grade.percent !== null && course.score != null && Math.abs(grade.percent - course.score) >= 0.5

  return el(
    'section',
    { class: 'card gr-card', 'aria-label': 'Class grade' },
    head,
    el(
      'div',
      { class: 'gr-now' },
      grade.percent === null
        ? el('p', { class: 'gr-figure' }, el('strong', { text: 'No grade yet' }))
        : el('p', { class: 'gr-figure' }, el('strong', { text: pct(grade.percent) }), el('span', { class: 'gr-letter', text: letterFor(grade.percent, scheme) })),
      el('p', { class: 'muted', text: weighted ? 'Weighted by category, the way Canvas does it.' : 'Total points earned out of points graded so far.' }),
    ),
    canvasGap
      ? el('p', { class: 'gr-gap', text: `Canvas shows ${pct(course.score)}. A gap usually means a score that’s hidden or not posted to you yet.` })
      : null,
    ladder(grade.percent, target, cutoffs),
    targetPicker(course, pref, cutoffs, target, savePref),
    target === null ? null : needs(grade, target, scheme, pref, rerender, view),
    breakdown(grade, target),
  )
}

/** The letter cutoffs laid along a line, with where the grade is now and where the target sits. */
function ladder(percent, target, cutoffs) {
  const marks = [percent, target].filter((n) => n !== null)
  const low = Math.max(0, Math.min(60, Math.floor((Math.min(...marks, 60) - 5) / 10) * 10))
  const at = (n) => `${Math.max(0, Math.min(100, ((n - low) / (100 - low)) * 100))}%`
  const shown = cutoffs.filter((c) => c.min > low && c.min < 100)
  const label = [percent !== null ? `Now ${pct(percent)}` : null, target !== null ? `target ${pct(target)}` : null].filter(Boolean).join(', ')
  return el(
    'div',
    { class: 'gr-ladder', role: 'img', 'aria-label': `Grade scale. ${label}.` },
    el(
      'div',
      { class: 'gr-track' },
      percent !== null ? el('span', { class: 'gr-fill', style: `width:${at(percent)}` }) : null,
      shown.map((c) => el('span', { class: 'gr-tick', style: `left:${at(c.min)}` })),
      target !== null ? el('span', { class: 'gr-goal', style: `left:${at(target)}` }) : null,
      percent !== null ? el('span', { class: 'gr-dot', style: `left:${at(percent)}` }) : null,
    ),
    el(
      'div',
      { class: 'gr-letters' },
      // Each letter sits in the middle of its band.
      cutoffs
        .map((c, i) => ({ letter: c.letter, from: Math.max(c.min, low), to: i === 0 ? 100 : cutoffs[i - 1].min }))
        .filter((band) => band.to > low && band.to - band.from > 0)
        .map((band) => el('span', { style: `left:${at((band.from + band.to) / 2)}`, text: band.letter })),
    ),
  )
}

function targetPicker(course, pref, cutoffs, target, savePref) {
  const choices = cutoffs.filter((c) => c.min >= 60).slice(0, 7)
  const typed = el('input', {
    type: 'text',
    inputmode: 'decimal',
    class: 'gr-typed',
    placeholder: 'or a %',
    'aria-label': 'Target as a percent',
    value: pref.target && !choices.some((c) => c.letter === pref.target) ? pref.target : '',
    onchange: (e) => {
      const value = e.target.value.trim()
      if (value && parseTarget(value, cutoffs) === null) return void e.target.setAttribute('aria-invalid', 'true')
      e.target.blur() // let the page redraw with the answer
      savePref(course.name, { target: value || null })
    },
  })
  return el(
    'div',
    { class: 'gr-target' },
    el('span', { class: 'gr-label', id: 'gr-target-label', text: 'Finish with' }),
    el(
      'div',
      { class: 'gr-chips', role: 'group', 'aria-labelledby': 'gr-target-label' },
      choices.map((c) =>
        el('button', {
          type: 'button',
          class: 'gr-chip',
          'aria-pressed': String(pref.target === c.letter),
          title: `${c.letter} starts at ${pct(c.min)}`,
          text: c.letter,
          onclick: () => savePref(course.name, { target: pref.target === c.letter ? null : c.letter }),
        }),
      ),
      typed,
    ),
    target === null ? el('p', { class: 'muted gr-hint', text: 'Pick a grade to see what you need on the work that’s left.' }) : null,
  )
}

const tone = (need) => (need.safe ? 'safe' : need.impossible ? 'over' : need.percent >= 80 ? 'high' : 'fine')
const needText = (need) => (need.safe ? 'Any score' : `${pct(need.percent)} · ${pts(Math.max(0, need.score))}/${pts(need.points)}`)
const needChip = (need) => el('span', { class: `gr-need is-${tone(need)}`, text: needText(need) })

function needs(grade, target, scheme, pref, rerender, view) {
  const goal = `${letterFor(target, scheme)} (${pct(target)})`
  const list = solveTarget(grade, target)
  if (!list.length) {
    return el('div', { class: 'gr-needs' }, el('p', { class: 'gr-answer', text: grade.percent !== null && grade.percent >= target ? `Nothing is left to score, and you’re finishing above ${goal}.` : `Nothing is left to score, so this grade can’t reach ${goal}.` }))
  }
  const allSafe = list.every((n) => n.safe)
  const anyOver = list.some((n) => n.impossible)
  const sameRate = !grade.weighted
  const answer = allSafe
    ? `You finish with ${goal} or better whatever you score on what’s left.`
    : anyOver
      ? sameRate
        ? `${goal} is out of reach: it would take ${pct(list[0].percent)} on everything that’s left.`
        : `${goal} needs more than full marks somewhere. Check the red ones below.`
      : sameRate
        ? `You need ${pct(list[0].percent)} on everything that’s left to finish with ${goal}.`
        : `To finish with ${goal}, here’s what each piece of work needs. Each category is worked out on its own, with the others held where they are.`

  const choices = soloChoices(grade)
  if (!choices.some((c) => String(c.id) === String(soloId))) soloId = null
  const solo = soloId === null ? null : solveOne(grade, target, soloId)
  const groupsOf = [...new Set(choices.map((c) => c.group))]

  return el(
    'div',
    { class: 'gr-needs' },
    el('p', { class: `gr-answer${anyOver ? ' is-over' : allSafe ? ' is-safe' : ''}`, role: 'status', text: answer }),
    el(
      'ul',
      { class: 'gr-list', 'aria-label': 'What each piece of work needs' },
      list.map((need) =>
        el(
          'li',
          {},
          el('div', { class: 'gr-item' }, el('strong', { text: need.name }), el('span', { class: 'muted', text: [need.group, need.dueAt ? `due ${new Date(need.dueAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}` : null].filter(Boolean).join(' · ') })),
          needChip(need),
        ),
      ),
    ),
    choices.length > 1
      ? el(
          'div',
          { class: 'gr-solo' },
          el(
            'label',
            { class: 'field' },
            el('span', { text: 'Just one thing that matters? Pick it' }),
            el(
              'select',
              {
                'aria-label': 'One piece of work',
                onchange: (e) => {
                  soloId = e.target.value || null
                  e.target.blur()
                  rerender(view)
                },
              },
              el('option', { value: '', text: 'Choose a piece of work' }),
              groupsOf.map((group) =>
                el('optgroup', { label: group }, choices.filter((c) => c.group === group).map((c) => el('option', { value: c.id, selected: String(c.id) === String(soloId), text: c.name }))),
              ),
            ),
          ),
          solo
            ? el(
                'p',
                { class: `gr-answer is-solo${solo.impossible ? ' is-over' : solo.safe ? ' is-safe' : ''}`, role: 'status' },
                solo.safe
                  ? `You’d still finish with ${goal} with a zero on ${solo.name}.`
                  : solo.impossible
                    ? `Even full marks on ${solo.name} isn’t enough for ${goal}: it would take ${pct(solo.percent)}.`
                    : `You need ${pct(solo.percent)} (${pts(solo.score)}/${pts(solo.points)}) on ${solo.name}.`,
                el('span', { class: 'muted', text: ' That assumes the rest of what’s left goes like your scores so far.' }),
              )
            : null,
        )
      : null,
  )
}

function breakdown(grade, target) {
  const needById = target === null ? new Map() : new Map(solveTarget(grade, target).map((n) => [n.id, n]))
  return el(
    'div',
    { class: 'gr-groups' },
    el('h3', { class: 'gr-label', text: 'Categories' }),
    grade.groups
      .filter((g) => g.assignments.length)
      .map((group) => {
        const key = String(group.id)
        const dropped = new Set(group.dropped)
        const rows = [...group.remaining, ...group.assignments.filter((a) => !group.remaining.includes(a))]
        return el(
          'details',
          { class: 'gr-group', open: openGroups.has(key), ontoggle: (e) => (e.target.open ? openGroups.add(key) : openGroups.delete(key)) },
          el(
            'summary',
            {},
            el('span', { class: 'gr-group-name', text: group.name }),
            grade.weighted ? el('span', { class: 'muted', text: `${pts(group.weight)}% of grade` }) : null,
            group.remaining.length ? el('span', { class: 'gr-left', text: `${group.remaining.length} left` }) : null,
            el('span', { class: 'gr-group-score mono', text: group.percent === null ? '—' : pct(group.percent) }),
          ),
          el(
            'ul',
            { class: 'gr-rows' },
            rows.map((a) => {
              const need = needById.get(a.id)
              const status = a.excused
                ? el('span', { class: 'muted', text: 'Excused' })
                : a.graded && a.score != null
                  ? el('span', { class: 'mono', text: `${pts(a.score)}/${pts(a.points)}` })
                  : need
                    ? needChip(need)
                    : el('span', { class: 'muted', text: a.points ? `${pts(a.points)} pts, not graded` : 'Not graded' })
              return el(
                'li',
                { class: dropped.has(a.id) ? 'is-dropped' : null },
                el('span', { class: 'gr-row-name', text: a.name }),
                a.missing && a.graded ? el('span', { class: 'gr-tag is-missing', text: 'Missing' }) : null,
                dropped.has(a.id) ? el('span', { class: 'gr-tag', text: 'Dropped' }) : null,
                status,
              )
            }),
          ),
        )
      }),
  )
}

// ---- GPA ------------------------------------------------------------------------

function gpaCard(view, courses, { savePref, pick }) {
  const prefs = view.gradePrefs ?? {}
  const out = gpa(courses, prefs)
  const anyWhatIf = out.rows.some((r) => r.whatIf)
  const figure = (value, label) => el('div', { class: 'gpa-figure' }, el('strong', { text: value === null ? '—' : value.toFixed(2) }), el('span', { text: label }))

  return el(
    'section',
    { class: 'card gpa-card', 'aria-label': 'GPA' },
    el('div', { class: 'gpa-top' }, figure(out.unweighted, 'GPA'), figure(out.weighted, 'Weighted')),
    el(
      'p',
      { class: 'muted gpa-note' },
      out.unweighted === null ? 'No class has a letter grade in Canvas yet.' : anyWhatIf ? 'Includes your what-if grades. ' : 'From the grades Canvas shows right now. ',
      anyWhatIf
        ? el('button', {
            type: 'button',
            class: 'gpa-reset',
            text: 'Back to real grades',
            onclick: async () => {
              for (const row of out.rows.filter((r) => r.whatIf)) await savePref(row.name, { whatIf: null })
            },
          })
        : null,
    ),
    el(
      'ul',
      { class: 'gpa-rows' },
      out.rows.map((row) =>
        el(
          'li',
          { class: `gpa-row${row.id === picked ? ' is-picked' : ''}${row.counted ? '' : ' is-out'}` },
          el(
            'div',
            { class: 'gpa-line' },
            el('button', { type: 'button', class: 'gpa-name', title: 'Show this class', onclick: () => pick(row.id) }, el('span', { class: 'course-dot', style: `background:${courseColor(row.name)}` }), row.name),
            el('span', { class: 'gpa-grade mono', text: row.letter ? `${row.letter}${row.score != null && !row.whatIf ? ` · ${pct(row.score)}` : ''}` : 'No grade' }),
          ),
          row.points === null
            ? null
            : el(
                'div',
                { class: 'gpa-controls' },
                el(
                  'select',
                  { 'aria-label': `Level of ${row.name}`, onchange: (e) => savePref(row.name, { level: e.target.value }) },
                  Object.entries(LEVELS).map(([id, level]) => el('option', { value: id, selected: id === row.level, text: level.name })),
                ),
                el(
                  'select',
                  { 'aria-label': `Credits for ${row.name}`, onchange: (e) => savePref(row.name, { credits: Number(e.target.value) }) },
                  [0.5, 1, 2, 3, 4, 5].map((n) => el('option', { value: n, selected: n === row.credits, text: `${n} credit${n === 1 ? '' : 's'}` })),
                ),
                el(
                  'select',
                  { 'aria-label': `What if ${row.name} were`, onchange: (e) => savePref(row.name, { whatIf: e.target.value || null }) },
                  el('option', { value: '', text: 'What if…' }),
                  WHAT_IFS.map((letter) => el('option', { value: letter, selected: letter === row.whatIf, text: `${letter} (${letterPoints(letter).toFixed(1)})` })),
                ),
                el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: !row.skip, onchange: (e) => savePref(row.name, { skip: !e.target.checked }) }), 'Count'),
              ),
        ),
      ),
    ),
    el('p', { class: 'muted gpa-note', text: 'Honors adds 0.5 and AP / IB adds 1.0 to the weighted figure. Schools differ, so set each class the way yours counts it.' }),
  )
}
