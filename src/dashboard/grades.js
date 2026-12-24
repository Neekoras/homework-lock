// The Grades tab: GPA across courses, and for one course, the grade so far and what's
// needed on the work that's left to finish on a chosen letter.

import { send } from '../lib/bridge.js'
import { LEVELS, STANDARD_SCHEME, calculateGrade, countsToward, gpa, gradeText, letterFor, letterPoints, outlook, parseTarget, percentText, roundDown1, roundUp1, soloChoices, solveOne, solveTarget, targetChoices } from '../lib/grades.js'
import { courseColor, el } from '../lib/render.js'

let picked = null // course id shown on the left
let soloId = null // the one piece of work asked about
const loaded = new Map() // course id -> { data } | { error } | { loading: true }
const openGroups = new Set() // categories the student has opened, kept across redraws

const round1 = (n) => Math.round(n * 10) / 10
const pct = percentText
const pts = (n) => String(round1(n))
// What's needed is rounded up, so scoring the number shown is always enough.
const pctUp = (n) => percentText(roundUp1(n))
const ptsUp = (need) => String(Math.min(roundUp1(need.score), need.points))
const HIDDEN_NOTE = 'Your school doesn’t show grade totals for this class, so Homework Lock doesn’t either. Your scores are still listed below.'
const WHAT_IFS = ['A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'D-', 'F']

/**
 * Does the school hide this class's total from students? Either place Canvas says so counts: the class
 * list, or the class's own settings. If the settings couldn't be read, the list's word still stands.
 */
const totalsHidden = (course) => Boolean(course.hideTotals || loaded.get(course.id)?.data?.hideTotals)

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
      el('span', { class: 'course-dot', style: `background:${courseColor(course.name, view)}` }),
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
  // Some schools turn totals off for students. Don't work out a number the school chose to hide.
  const hidden = totalsHidden(course)
  const pref = view.gradePrefs?.[course.name] ?? {}
  const grade = calculateGrade(groups, weighted, countsToward(pref.left, Date.now()))
  // Canvas's own grade is the one that counts. When its letter doesn't fit the usual scale and
  // Canvas hasn't shared the class's cutoffs (say an 80 is an A), don't guess at letters.
  const canvasLetter = course.grade ? String(course.grade).trim() : null
  const ownScale = !scheme && canvasLetter !== null && course.score != null && canvasLetter.toUpperCase() !== letterFor(course.score, null)
  const cutoffs = scheme ?? (ownScale ? [] : STANDARD_SCHEME)
  const target = parseTarget(pref.target, cutoffs)
  const shown = course.score ?? grade.percent
  const shownLetter = course.score != null ? canvasLetter : letterFor(grade.percent, scheme)

  if (grade.percent === null && !grade.remaining && !grade.skipped) {
    return el('section', { class: 'card gr-card', 'aria-label': 'Class grade' }, head, el('p', { class: 'empty', text: 'Nothing in this class is graded yet, and nothing with points is coming up.' }))
  }

  if (hidden) {
    return el(
      'section',
      { class: 'card gr-card', 'aria-label': 'Class grade' },
      head,
      el('p', { class: 'muted gr-hidden', text: HIDDEN_NOTE }),
      breakdown(grade, null, true),
    )
  }

  const canvasGap = grade.percent !== null && course.score != null && Math.abs(grade.percent - course.score) >= 0.5

  return el(
    'section',
    { class: 'card gr-card', 'aria-label': 'Class grade' },
    head,
    el(
      'div',
      { class: 'gr-now' },
      shown === null
        ? el('p', { class: 'gr-figure' }, el('strong', { text: 'No grade yet' }))
        : el('p', { class: 'gr-figure' }, el('strong', { 'data-tick': `grade-${course.id}`, text: pct(shown) }), shownLetter ? el('span', { class: 'gr-letter', text: shownLetter }) : null),
      el('p', {
        class: 'muted',
        text: course.score != null ? (course.gradingPeriodId != null ? 'Your grade in Canvas for the current grading period.' : 'Your grade in Canvas.') : weighted ? 'Weighted by category, the way Canvas does it.' : 'Total points earned out of points graded so far.',
      }),
      // Said right under the figure, so a letter that doesn't fit the usual scale doesn't look like a mistake.
      ownScale ? el('p', { class: 'muted', text: `This class uses its own letter scale, so ${pct(course.score)} is ${/^[AEFaef]/.test(canvasLetter) ? 'an' : 'a'} ${canvasLetter} here.` }) : null,
    ),
    canvasGap
      ? el('p', { class: 'gr-gap', 'data-appear': `gap-${course.id}`, text: `From the scores you can see, the grade works out to ${pct(grade.percent)}. A gap usually means a score that’s hidden or not posted to you yet.` })
      : null,
    ladder(shown, target, cutoffs),
    targetPicker(course, pref, cutoffs, target, savePref, ownScale),
    target === null ? null : needs(grade, target, cutoffs, pref, rerender, view, (left) => savePref(course.name, { left }), canvasGap),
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
      percent !== null ? el('span', { class: 'gr-fill', 'data-slide': 'gr-fill', style: `width:${at(percent)}` }) : null,
      shown.map((c) => el('span', { class: 'gr-tick', style: `left:${at(c.min)}` })),
      target !== null ? el('span', { class: 'gr-goal', 'data-slide': 'gr-goal', 'data-appear': 'gr-goal', style: `left:${at(target)}` }) : null,
      percent !== null ? el('span', { class: 'gr-dot', 'data-slide': 'gr-dot', style: `left:${at(percent)}` }) : null,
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

function targetPicker(course, pref, cutoffs, target, savePref, ownScale) {
  const choices = targetChoices(cutoffs)
  const typed = el('input', {
    type: 'text',
    inputmode: 'decimal',
    class: 'gr-typed',
    placeholder: cutoffs.length ? 'or a %' : 'a %',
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
    ownScale ? el('p', { class: 'muted gr-hint', text: 'This class has its own letter scale, and Canvas doesn’t share the cutoffs. Type the percent you’re aiming for.' }) : null,
    target === null && !ownScale ? el('p', { class: 'muted gr-hint', text: 'Pick a grade to see what you need on the work that’s left.' }) : null,
  )
}

const tone = (need) => (need.safe ? 'safe' : need.impossible ? 'over' : need.percent >= 80 ? 'high' : 'fine')
const needText = (need) => (need.safe ? 'Any score' : need.impossible ? `Not possible (max ${pts(need.points)})` : `Need ${ptsUp(need)}/${pts(need.points)} (${pctUp(need.percent)})`)
const needChip = (need) => el('span', { class: `gr-need is-${tone(need)}`, text: needText(need) })

const dueText = (iso) => (iso ? `due ${new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' })}` : null)

function needs(grade, target, cutoffs, pref, rerender, view, saveLeft, canvasGap = false) {
  const goal = cutoffs.length ? `${letterFor(target, cutoffs)} (${pct(target)})` : pct(target)
  const list = solveTarget(grade, target)
  const skipped = grade.groups.flatMap((g) => g.skipped.map((a) => ({ id: a.id, name: a.name, group: g.name, dueAt: a.dueAt ?? null })))
  if (!list.length && !skipped.length) {
    return el('div', { class: 'gr-needs' }, el('p', { class: 'gr-answer', text: grade.percent !== null && grade.percent >= target ? `Nothing is left to score, and you’re finishing above ${goal}.` : `Nothing is left to score, so this grade can’t reach ${goal}.` }))
  }
  // One rate covers everything that's left, so the answer is one of three.
  const look = outlook(grade, target)
  const allSafe = look?.state === 'safe'
  const anyOver = look?.state === 'over'
  const everything = skipped.length ? 'everything ticked below' : 'everything that’s left'
  const tick = (id, on) => saveLeft({ ...pref.left, [id]: on })
  const row = (item, need) =>
    el(
      'li',
      { class: need ? null : 'is-out', 'data-key': item.id },
      el(
        'label',
        { class: 'gr-pick' },
        el('input', { type: 'checkbox', checked: Boolean(need), 'aria-label': `Count ${item.name}`, onchange: (e) => tick(item.id, e.target.checked) }),
        el('span', { class: 'gr-item' }, el('strong', { text: item.name }), el('span', { class: 'muted', text: [item.group, dueText(item.dueAt)].filter(Boolean).join(', ') })),
      ),
      need ? needChip(need) : el('span', { class: 'gr-need is-out', text: 'Left out' }),
    )
  const answer = !look
    ? 'Nothing is ticked. Tick the work that will be graded.'
    : allSafe
      ? `You’ve already secured ${goal}: even zeros on what’s left keep you there.`
      : anyOver
        ? look.full == null
          ? `Canvas can’t work out a grade for this class yet (its categories carry no weight), so there’s no target to aim for.`
          : `${goal} is out of reach. Full marks on ${everything} gets you to ${percentText(roundDown1(look.full))}.`
        : `You need ${pctUp(look.rate)} on ${everything} to finish with ${goal}.`

  const choices = soloChoices(grade)
  if (!choices.some((c) => String(c.id) === String(soloId))) soloId = null
  const solo = soloId === null ? null : solveOne(grade, target, soloId)
  const groupsOf = [...new Set(choices.map((c) => c.group))]

  return el(
    'div',
    { class: 'gr-needs', 'data-appear': 'needs' },
    el('p', { class: `gr-answer${anyOver ? ' is-over' : allSafe ? ' is-safe' : ''}`, role: 'status', text: answer }),
    // The list starts from the visible scores, not Canvas's number, so say so when the two differ.
    canvasGap ? el('p', { class: 'muted gr-hint', text: `Worked out from the scores we can see (${pct(grade.percent)}), so treat these as a guide.` }) : null,
    el(
      'ul',
      { class: 'gr-list', 'aria-label': 'What each piece of work needs' },
      // Ticked and unticked work in one order, soonest due first, so a row stays where it is when its tick changes.
      [...list.map((need) => ({ item: need, need })), ...skipped.map((item) => ({ item, need: null }))]
        .sort((a, b) => (a.item.dueAt ?? '9999').localeCompare(b.item.dueAt ?? '9999') || String(a.item.name).localeCompare(String(b.item.name)))
        .map(({ item, need }) => row(item, need)),
    ),
    el('p', { class: 'muted gr-hint', text: 'Untick work only if it’s been cancelled or will never be graded. Work you skip is a zero, so leave it ticked. Ungraded work due over a month ago starts unticked.' }),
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
                { class: `gr-answer is-solo${solo.impossible ? ' is-over' : solo.safe ? ' is-safe' : ''}`, role: 'status', 'data-appear': `solo-${solo.id}` },
                solo.safe
                  ? `You’d still finish with ${goal} with a zero on ${solo.name}.`
                  : solo.impossible
                    ? `Even full marks on ${solo.name} (${pts(solo.points)}) isn’t enough for ${goal}.`
                    : `You need ${pctUp(solo.percent)} (${ptsUp(solo)}/${pts(solo.points)}) on ${solo.name}.`,
                el('span', { class: 'muted', text: ' That assumes the rest of what’s left goes like your scores so far.' }),
              )
            : null,
        )
      : null,
  )
}

/** Each category and its work. With totals hidden by the school, the category percents are left out too. */
function breakdown(grade, target, hidden = false) {
  const needById = target === null ? new Map() : new Map(solveTarget(grade, target).map((n) => [n.id, n]))
  return el(
    'div',
    { class: 'gr-groups' },
    el('h2', { class: 'gr-label', text: 'Categories' }),
    grade.groups
      .filter((g) => g.assignments.length)
      .map((group) => {
        const key = String(group.id)
        const dropped = new Set(group.dropped)
        // Ungraded work (ticked or not) first, then graded, so unticking a row doesn't move it.
        const ungraded = [...group.remaining, ...group.skipped]
        const rows = [...group.assignments.filter((a) => ungraded.includes(a)), ...group.assignments.filter((a) => !ungraded.includes(a))]
        return el(
          'details',
          { class: 'gr-group', 'data-key': `group-${key}`, open: openGroups.has(key), ontoggle: (e) => (e.target.open ? openGroups.add(key) : openGroups.delete(key)) },
          el(
            'summary',
            {},
            el('span', { class: 'gr-group-name', text: group.name }),
            grade.weighted ? el('span', { class: 'muted', text: `${pts(group.weight)}% of grade` }) : null,
            group.remaining.length ? el('span', { class: 'gr-left', text: `${group.remaining.length} left` }) : null,
            hidden ? null : el('span', { class: 'gr-group-score mono', text: group.percent === null ? '—' : pct(group.percent) }),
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
                { class: dropped.has(a.id) ? 'is-dropped' : null, 'data-key': a.id },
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

/** A what-if on a class with hidden totals would sneak it back into the GPA, so drop it. */
function withoutHiddenWhatIfs(courses, prefs) {
  const out = { ...prefs }
  for (const c of courses) if (totalsHidden(c) && out[c.name]) out[c.name] = { ...out[c.name], whatIf: null }
  return out
}

function gpaCard(view, courses, { savePref, pick }) {
  const prefs = view.gradePrefs ?? {}
  // A class whose total the school hides goes in with no grade, so it's listed but never counted.
  const out = gpa(courses.map((c) => (totalsHidden(c) ? { ...c, hideTotals: true, score: null, grade: null } : c)), withoutHiddenWhatIfs(courses, prefs))
  const anyWhatIf = out.rows.some((r) => r.whatIf)
  const figure = (value, label, key) => el('div', { class: 'gpa-figure' }, el('strong', { 'data-tick': `gpa-${key}`, text: value === null ? '—' : value.toFixed(2) }), el('span', { text: label }))

  return el(
    'section',
    { class: 'card gpa-card', 'aria-label': 'GPA' },
    el('div', { class: 'gpa-top' }, figure(out.unweighted, 'GPA this term', 'GPA'), figure(out.weighted, 'With Honors / AP bonus', 'Weighted')),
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
          { class: `gpa-row${row.id === picked ? ' is-picked' : ''}${row.counted ? '' : ' is-out'}`, 'data-key': row.id ?? row.name },
          el(
            'div',
            { class: 'gpa-line' },
            el('button', { type: 'button', class: 'gpa-name', title: 'Show this class', onclick: () => pick(row.id) }, el('span', { class: 'course-dot', style: `background:${courseColor(row.name, view)}` }), row.name),
            el('span', { class: 'gpa-grade mono', text: row.letter ? gradeText(row.letter, row.whatIf ? null : row.score) : row.hideTotals ? 'Hidden by school' : 'No grade' }),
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
                el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: !row.skip, onchange: (e) => savePref(row.name, { skip: !e.target.checked }) }), 'Include in GPA'),
              ),
        ),
      ),
    ),
    el('p', { class: 'muted gpa-note', text: 'Honors adds 0.5 and AP / IB adds 1.0 to the bonus figure. Schools differ, so set each class the way yours counts it.' }),
  )
}
