// "Try it with sample data": a made-up student, classes, homework and grades, so the
// extension can be looked around before Canvas is connected. Nothing here talks to Canvas.
// Also here: what "Disconnect" removes and keeps (`disconnectPatch`), which has the same shape as leaving the sample.
//
// The sample is written in the shapes Canvas sends and run through the same functions as
// real data (see canvas.js), so the rest of the extension treats it like any other school.
// Pure: no storage, no network. Every date is worked out from the `now` passed in.

import { normalizeGroups, normalizeItem, schemeRows } from './canvas.js'
import { calculateGrade, letterFor, normalizeScheme } from './grades.js'
import { DEFAULT_MODEL } from './study.js'

/** The pretend school. The address is never opened: sample work carries no links. */
export const DEMO_CANVAS = { baseUrl: 'https://sample-school.example', name: 'Sam', shortName: 'Sam', avatarUrl: null }

/** A local time some days from `now`: at(now, 1, 9) is tomorrow at 9:00 am. */
const at = (now, days, hour = 23, minute = 59) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour, minute).toISOString()

// ---- classes ------------------------------------------------------------------

// Ids are negative so they can never be mistaken for a real Canvas class.
const CLASSES = [
  { id: -1, name: 'AP Biology', code: 'BIO-401' },
  { id: -2, name: 'Precalculus', code: 'MATH-305' },
  { id: -3, name: 'English 10', code: 'ENG-210' },
  { id: -4, name: 'US History', code: 'HIST-220' },
  { id: -5, name: 'Spanish 2', code: 'SPAN-102' },
]

export const DEMO_COURSE_NAMES = CLASSES.map((c) => c.name)

// ---- gradebooks, as Canvas sends them --------------------------------------------

/** One piece of work in a gradebook. A null score means it hasn't been graded yet. */
const work = (id, name, points, score, due, extra = {}) => ({
  id,
  name,
  points_possible: points,
  due_at: due,
  published: true,
  submission: score === null ? { workflow_state: 'unsubmitted', score: null, ...extra.sub } : { workflow_state: 'graded', score, ...extra.sub },
  ...(extra.mean ? { score_statistics: { mean: extra.mean } } : {}),
})

const LETTERS_BY_TENS = [['A', 0.9], ['B', 0.8], ['C', 0.7], ['D', 0.6], ['F', 0]]

function rawGradebook(courseId, now) {
  const d = (days) => at(now, days)
  switch (Number(courseId)) {
    // Weighted categories, and the lowest homework score is dropped.
    case -1:
      return {
        course: { apply_assignment_group_weights: true, grading_scheme: LETTERS_BY_TENS },
        groups: [
          { id: 11, name: 'Tests', group_weight: 50, rules: {}, assignments: [work(101, 'Unit 1 test', 100, 88, d(-40), { mean: 79 }), work(102, 'Unit 2 test', 100, 91, d(-15), { mean: 81 }), work(103, 'Unit 3 test', 100, null, d(14))] },
          { id: 12, name: 'Labs', group_weight: 20, rules: {}, assignments: [work(111, 'Enzyme lab', 30, 28, d(-25)), work(112, 'Cell respiration lab report', 30, 0, d(-1), { sub: { missing: true } }), work(113, 'Photosynthesis lab', 30, null, d(8))] },
          { id: 13, name: 'Homework', group_weight: 30, rules: { drop_lowest: 1 }, assignments: [work(121, 'Reading notes: Chapter 7', 10, 10, d(-21)), work(122, 'Reading notes: Chapter 8', 10, 4, d(-14)), work(123, 'Reading notes: Chapter 9', 10, 9, d(-7)), work(124, 'Reading notes: Chapter 10', 10, null, d(0))] },
        ],
      }
    // Graded on total points.
    case -2:
      return {
        course: { apply_assignment_group_weights: false },
        groups: [
          { id: 21, name: 'Problem sets', group_weight: 0, rules: {}, assignments: [work(201, 'Problem set 3: Logarithms', 20, 18, d(-20)), work(202, 'Problem set 4: Unit circle', 20, 16, d(-13)), work(203, 'Problem set 5: Graphing sine and cosine', 20, 19, d(-6)), work(204, 'Problem set 6: Trig identities', 20, null, d(0))] },
          { id: 22, name: 'Quizzes', group_weight: 0, rules: {}, assignments: [work(211, 'Quiz 1', 25, 21, d(-18)), work(212, 'Quiz 2', 25, 23, d(-9))] },
          { id: 23, name: 'Tests', group_weight: 0, rules: {}, assignments: [work(221, 'Unit 4 test', 100, 84, d(-24), { mean: 78 }), work(222, 'Unit 5 test', 100, null, at(now, 3, 9, 0))] },
        ],
      }
    case -3:
      return {
        course: { apply_assignment_group_weights: true },
        groups: [
          { id: 31, name: 'Essays', group_weight: 60, rules: {}, assignments: [work(301, 'Personal narrative', 50, 46, d(-28)), work(302, 'Poetry analysis', 50, 44, d(-12)), work(303, 'Essay draft: The American Dream', 40, null, d(6))] },
          { id: 32, name: 'Reading', group_weight: 40, rules: {}, assignments: [work(311, 'Reading response: Of Mice and Men, ch. 1', 10, 10, d(-10)), work(312, 'Reading response: Of Mice and Men, ch. 2', 10, 9, d(-5)), work(313, 'Reading response: Of Mice and Men, ch. 3', 10, null, d(0))] },
        ],
      }
    case -4:
      return {
        course: { apply_assignment_group_weights: false },
        groups: [
          { id: 41, name: 'Assignments', group_weight: 0, rules: {}, assignments: [work(401, 'Map of the thirteen colonies', 20, 19, d(-22)), work(402, 'Primary source analysis', 30, 26, d(-11)), work(403, 'Discussion: Federalists and Anti-Federalists', 10, null, d(2)), work(404, 'Essay: Causes of the American Revolution', 50, null, d(4))] },
          { id: 42, name: 'Quizzes', group_weight: 0, rules: {}, assignments: [work(411, 'Quiz: Colonial America', 20, 17, d(-16)), work(412, 'Quiz: The Constitution', 20, null, at(now, 1, 10, 0))] },
        ],
      }
    // This teacher's own letters: an 80 is an A.
    case -5:
      return {
        course: { apply_assignment_group_weights: false, grading_scheme: [['A', 0.8], ['B', 0.7], ['C', 0.6], ['D', 0.5], ['F', 0]] },
        groups: [
          { id: 51, name: 'Homework', group_weight: 0, rules: {}, assignments: [work(501, 'Vocabulary: la familia', 10, 9, d(-8)), work(502, 'Vocabulary: la comida', 10, null, d(0)), work(503, 'Workbook pages 44 to 46', 10, null, d(1))] },
          { id: 52, name: 'Quizzes', group_weight: 0, rules: {}, assignments: [work(511, 'Quiz: -ar verbs', 20, 16, d(-17)), work(512, 'Quiz: ser and estar', 20, 17, d(-4))] },
          { id: 53, name: 'Projects', group_weight: 0, rules: {}, assignments: [work(521, 'Oral presentation: Mi familia', 25, null, d(10))] },
        ],
      }
    default:
      return null
  }
}

/** One sample class's categories and scores, in the shape `canvasClient().grades()` gives. Null for a class that isn't in the sample. */
export function demoGrades(courseId, now = new Date()) {
  const raw = rawGradebook(courseId, now)
  if (!raw) return null
  return {
    groups: normalizeGroups(raw.groups),
    weighted: Boolean(raw.course.apply_assignment_group_weights),
    scheme: normalizeScheme(schemeRows(raw.course.grading_scheme)),
    hideTotals: false,
  }
}

/** The sample classes, each with the score and letter its own gradebook works out to. */
export function demoCourses(now = new Date()) {
  return CLASSES.map((c) => {
    const book = demoGrades(c.id, now)
    const percent = calculateGrade(book.groups, book.weighted).percent
    const score = Math.round(percent * 100) / 100
    return { id: c.id, name: c.name, courseCode: c.code, score, grade: letterFor(score, book.scheme), gradingPeriodId: null, hideTotals: false }
  })
}

// ---- homework and tests, as Canvas's planner sends them ---------------------------

const planned = (id, type, course, title, due, points, submissions = false) => ({
  plannable_type: type,
  plannable_id: `demo-${id}`,
  course_id: CLASSES.find((c) => c.name === course).id,
  context_name: course,
  html_url: '', // no link: there is no real page to open
  plannable_date: due,
  submissions,
  plannable: { title, due_at: due, points_possible: points },
})

function rawItems(now) {
  return [
    planned(1, 'assignment', 'AP Biology', 'Cell respiration lab report', at(now, -1), 30, { missing: true }),
    planned(2, 'assignment', 'Precalculus', 'Problem set 6: Trig identities', at(now, 0), 20),
    planned(3, 'assignment', 'English 10', 'Reading response: Of Mice and Men, ch. 3', at(now, 0), 10),
    planned(4, 'assignment', 'Spanish 2', 'Vocabulary: la comida', at(now, 0), 10, { submitted: true }),
    planned(5, 'assignment', 'AP Biology', 'Reading notes: Chapter 10', at(now, 0), 10, { submitted: true }),
    planned(6, 'quiz', 'US History', 'Quiz: The Constitution', at(now, 1, 10, 0), 20),
    planned(7, 'assignment', 'Spanish 2', 'Workbook pages 44 to 46', at(now, 1), 10),
    planned(8, 'discussion_topic', 'US History', 'Discussion: Federalists and Anti-Federalists', at(now, 2), 10),
    planned(9, 'assignment', 'Precalculus', 'Unit 5 test', at(now, 3, 9, 0), 100),
    planned(10, 'assignment', 'US History', 'Essay: Causes of the American Revolution', at(now, 4), 50),
    planned(11, 'assignment', 'English 10', 'Essay draft: The American Dream', at(now, 6), 40),
    planned(12, 'assignment', 'AP Biology', 'Photosynthesis lab', at(now, 8), 30),
    planned(13, 'assignment', 'Spanish 2', 'Oral presentation: Mi familia', at(now, 10), 25),
  ]
}

/** The sample work, soonest first, in the shape `canvasClient().items()` gives. */
export function demoItems(now = new Date()) {
  return rawItems(now)
    .map((item) => normalizeItem(item, DEMO_CANVAS.baseUrl))
    .filter(Boolean)
    .sort((a, b) => (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999'))
}

const itemId = (n) => `assignment-demo-${n}`

// ---- study guides for the sample tests ----------------------------------------------
//
// In the sample nothing is asked of Canvas or of Claude: each sample test comes with what its class
// "posted" and a short guide already written from it.

const question = (id, topic, kind, prompt, answer, explanation, basedOn, options = []) => ({ id, topic, kind, prompt, options, answer, explanation, basedOn })

const TRIG = {
  unitCircle: '5.1 The unit circle',
  graphs: '5.2 Graphing sine and cosine',
  identities: 'Problem set 6: Trig identities',
  test: 'Unit 5 test',
}
const FOUNDING = {
  notes: 'Chapter 7 notes: From the Articles to the Constitution',
  branches: 'The three branches',
  discussion: 'Discussion: Federalists and Anti-Federalists',
}

const STUDY = {
  // Precalculus, Unit 5 test
  [itemId(9)]: {
    file: { id: 'sample-pdf-9', name: 'Unit 5 formula sheet (sample).pdf', line: 'Sample notes: the unit circle, sine and cosine graphs, trig identities.' },
    sources: (now) => [
      { kind: 'test', title: TRIG.test, date: at(now, 3, 9, 0), text: 'Covers sections 5.1 to 5.4: the unit circle, graphs of sine and cosine, the basic identities, and solving trig equations.\nPart 1 is without a calculator. Show your work on every problem.' },
      { kind: 'assignment', title: TRIG.identities, date: at(now, 0), text: 'Simplify each expression using the Pythagorean, quotient and reciprocal identities.\nThen solve each equation for 0 ≤ x < 2π.' },
      { kind: 'page', title: TRIG.graphs, date: at(now, -6), text: 'For y = a sin(bx) + d: the amplitude is |a|, the period is 2π ÷ |b|, and the midline is y = d.\nA negative a flips the graph over its midline.' },
      { kind: 'page', title: TRIG.unitCircle, date: at(now, -13), text: 'A point on the unit circle at angle θ is (cos θ, sin θ).\nKnow the points at π/6, π/4 and π/3, and use reference angles and the sign of each quadrant for the rest.' },
      { kind: 'announcement', title: 'Unit 5 test: what to review', date: at(now, -1, 15, 0), text: 'The test covers everything since the unit 4 test. Redo problem sets 4 to 6 and know the unit circle by heart.' },
      { kind: 'syllabus', title: 'Syllabus', date: null, text: 'Unit 5: Trigonometric functions. The unit circle, graphs of sine and cosine, identities, equations.' },
    ],
    guide: {
      basis: 'material',
      topics: ['Unit circle', 'Graphing sine and cosine', 'Trig identities', 'Solving trig equations'],
      terms: [
        { term: 'Unit circle', meaning: 'The circle of radius 1 centred on the origin. The point at angle θ is (cos θ, sin θ).' },
        { term: 'Radian', meaning: 'A way to measure angles: 2π radians is one full turn, so π radians is 180°.' },
        { term: 'Reference angle', meaning: 'The acute angle between an angle’s terminal side and the x-axis.' },
        { term: 'Amplitude', meaning: 'Half the distance between a wave’s highest and lowest points: |a| in y = a sin(bx) + d.' },
        { term: 'Period', meaning: 'The length of one full cycle: 2π ÷ |b| for y = a sin(bx) + d.' },
        { term: 'Midline', meaning: 'The horizontal line halfway between a wave’s highest and lowest points: y = d.' },
        { term: 'Pythagorean identity', meaning: 'sin²θ + cos²θ = 1, true for every angle.' },
        { term: 'Secant', meaning: 'The reciprocal of cosine: sec θ = 1 / cos θ.' },
      ],
      questions: [
        question('q1', 'Unit circle', 'choice', 'What is sin(π/6)?', '1/2', 'At π/6 the point on the unit circle is (√3/2, 1/2), and sine is the y-coordinate.', TRIG.unitCircle, ['1/2', '√2/2', '√3/2', '1']),
        question('q2', 'Unit circle', 'recall', 'What are the coordinates of the point on the unit circle at π/4?', '(√2/2, √2/2)', 'At π/4 the x- and y-coordinates are equal, and x² + y² = 1 makes each of them √2/2.', TRIG.unitCircle),
        question('q3', 'Unit circle', 'why', 'Why is cos θ negative in the second quadrant?', 'Cosine is the x-coordinate of the point on the unit circle, and every point in the second quadrant is left of the y-axis.', 'The sign of sine and cosine in each quadrant comes straight from the signs of y and x there.', TRIG.unitCircle),
        question('q4', 'Graphing sine and cosine', 'choice', 'What is the period of y = sin(2x)?', 'π', 'The period is 2π ÷ |b|. Here b = 2, so the period is 2π ÷ 2 = π.', TRIG.graphs, ['π/2', 'π', '2π', '4π']),
        question('q5', 'Graphing sine and cosine', 'recall', 'What is the amplitude of y = −3 cos x?', '3', 'Amplitude is |a|, so it is never negative. The minus sign flips the graph over its midline.', TRIG.graphs),
        question('q6', 'Graphing sine and cosine', 'worked', 'Give the amplitude, period and midline of y = 2 sin(x/2) + 1.', 'Amplitude 2, period 4π, midline y = 1.', 'Amplitude is |a| = 2. Here b = 1/2, so the period is 2π ÷ (1/2) = 4π. The + 1 moves the whole graph up, so the midline is y = 1.', TRIG.graphs),
        question('q7', 'Trig identities', 'recall', 'State the Pythagorean identity.', 'sin²θ + cos²θ = 1', 'The point (cos θ, sin θ) is on the unit circle, where x² + y² = 1.', TRIG.identities),
        question('q8', 'Trig identities', 'choice', 'Which expression equals tan θ?', 'sin θ / cos θ', 'Tangent is sine over cosine. cos θ / sin θ is cotangent, 1 / sin θ is cosecant and 1 / cos θ is secant.', TRIG.identities, ['cos θ / sin θ', '1 / sin θ', 'sin θ / cos θ', '1 / cos θ']),
        question('q9', 'Trig identities', 'worked', 'Simplify (1 − cos²θ) / sin θ.', 'sin θ', 'By the Pythagorean identity, 1 − cos²θ = sin²θ. Then sin²θ ÷ sin θ = sin θ.', TRIG.identities),
        question('q10', 'Trig identities', 'why', 'Why does 1 + tan²θ = sec²θ follow from sin²θ + cos²θ = 1?', 'Divide every term of sin²θ + cos²θ = 1 by cos²θ. That gives tan²θ + 1 = sec²θ.', 'sin²θ ÷ cos²θ is tan²θ, cos²θ ÷ cos²θ is 1, and 1 ÷ cos²θ is sec²θ.', TRIG.identities),
        question('q11', 'Solving trig equations', 'worked', 'Solve 2 sin x − 1 = 0 for 0 ≤ x < 2π.', 'x = π/6 and x = 5π/6', 'Add 1 and divide by 2: sin x = 1/2. Sine is 1/2 at π/6, and again in the second quadrant at π − π/6 = 5π/6.', TRIG.identities),
        question('q12', 'Solving trig equations', 'why', 'Why does cos x = 2 have no solution?', 'Cosine is the x-coordinate of a point on the unit circle, so it is always between −1 and 1.', 'Check the range before solving: sine and cosine never go above 1 or below −1.', ''),
      ],
    },
  },
  // US History, Quiz: The Constitution
  'quiz-demo-6': {
    file: { id: 'sample-pdf-6', name: 'Chapter 7 slides (sample).pdf', line: 'Sample notes: the Articles of Confederation, the three branches, ratification.' },
    sources: (now) => [
      { kind: 'test', title: 'Quiz: The Constitution', date: at(now, 1, 10, 0), text: 'Covers chapter 7: the Articles of Confederation, the Constitutional Convention, the three branches, and ratification.\n20 questions. Time limit: 25 minutes.' },
      { kind: 'discussion', title: FOUNDING.discussion, date: at(now, -2), text: 'Federalists wanted a stronger national government and argued for the Constitution in the Federalist Papers. Anti-Federalists feared it would threaten liberty and wanted a bill of rights. Which side would you have taken, and why?' },
      { kind: 'page', title: FOUNDING.branches, date: at(now, -5), text: 'Legislative: Congress makes the laws. Executive: the president carries them out and can veto a bill. Judicial: the courts interpret the laws.\nEach branch can check the other two. Congress can override a veto with two thirds of both houses.' },
      { kind: 'page', title: FOUNDING.notes, date: at(now, -9), text: 'Under the Articles, Congress could not tax and every change needed all thirteen states. Shays’ Rebellion showed how weak that was.\nPhiladelphia, 1787: the Virginia Plan, the New Jersey Plan, the Great Compromise and the Three-Fifths Compromise.' },
      { kind: 'announcement', title: 'Constitution quiz: what to expect', date: at(now, -1, 14, 0), text: 'Multiple choice and two short answers. Chapter 7 only. Your notes on the three branches will help the most.' },
    ],
    guide: {
      basis: 'material',
      topics: ['Articles of Confederation', 'The Constitutional Convention', 'Three branches', 'Ratification'],
      terms: [
        { term: 'Articles of Confederation', meaning: 'The first national government of the United States, with a weak Congress and no president or national courts.' },
        { term: 'Shays’ Rebellion', meaning: 'An uprising of Massachusetts farmers in 1786 and 1787 that showed how weak the national government was.' },
        { term: 'Great Compromise', meaning: 'The agreement to have a Senate with two seats per state and a House with seats based on population.' },
        { term: 'Three-Fifths Compromise', meaning: 'The agreement to count three fifths of a state’s enslaved people towards its population for seats in the House and for taxes.' },
        { term: 'Separation of powers', meaning: 'Dividing government into legislative, executive and judicial branches.' },
        { term: 'Checks and balances', meaning: 'Each branch’s ways of limiting the other two, such as the veto.' },
        { term: 'Federalism', meaning: 'Sharing power between the national government and the states.' },
        { term: 'Bill of Rights', meaning: 'The first ten amendments to the Constitution, ratified in 1791.' },
      ],
      questions: [
        question('q1', 'Articles of Confederation', 'choice', 'Under the Articles of Confederation, which power did Congress lack?', 'The power to tax', 'Congress could only ask the states for money. It could still declare war and make treaties.', FOUNDING.notes, ['The power to declare war', 'The power to tax', 'The power to make treaties']),
        question('q2', 'Articles of Confederation', 'recall', 'Which uprising of Massachusetts farmers convinced many leaders that the Articles were too weak?', 'Shays’ Rebellion', 'Congress had no money and no army to respond, which alarmed leaders across the states.', FOUNDING.notes),
        question('q3', 'Articles of Confederation', 'why', 'Why was it so hard to fix the Articles of Confederation?', 'Changing them needed all thirteen states to agree, so one state could block any change.', 'This is why the delegates ended up writing a new constitution instead of amending the Articles.', FOUNDING.notes),
        question('q4', 'The Constitutional Convention', 'choice', 'Where and when did the Constitutional Convention meet?', 'Philadelphia, 1787', 'Delegates met in Philadelphia in the summer of 1787, first meaning only to revise the Articles.', FOUNDING.notes, ['Boston, 1776', 'Philadelphia, 1787', 'New York, 1789', 'Washington, 1791']),
        question('q5', 'The Constitutional Convention', 'recall', 'What did the Great Compromise decide?', 'Congress would have two houses: a Senate with two seats for every state, and a House of Representatives with seats based on population.', 'It combined the New Jersey Plan (equal votes for states) with the Virginia Plan (votes by population).', FOUNDING.notes),
        question('q6', 'The Constitutional Convention', 'why', 'Why did small states oppose the Virginia Plan?', 'It based seats in both houses on population, so the large states would always outvote them.', 'The small states answered with the New Jersey Plan, which gave every state one vote.', FOUNDING.notes),
        question('q7', 'Three branches', 'choice', 'Which branch decides whether a law is constitutional?', 'Judicial', 'The courts interpret the laws. The Supreme Court claimed this power, called judicial review, in Marbury v. Madison in 1803.', FOUNDING.branches, ['Legislative', 'Executive', 'Judicial']),
        question('q8', 'Three branches', 'recall', 'How can Congress override a president’s veto?', 'With a two-thirds vote in both the House and the Senate.', 'The veto is a check on Congress, and the override is Congress’s check on the president.', FOUNDING.branches),
        question('q9', 'Three branches', 'worked', 'A bill passes Congress and the president vetoes it. Walk through how it can still become law.', 'It goes back to Congress, and it becomes law if two thirds of the House and two thirds of the Senate vote to override the veto.', 'Step 1: both houses pass the bill. Step 2: the president vetoes it and sends it back. Step 3: each house votes again, and two thirds of each must agree. If either house falls short, the bill dies.', FOUNDING.branches),
        question('q10', 'Three branches', 'why', 'Why did the framers split power among three branches?', 'So that no one person or group could hold all the power: each branch can check the other two.', 'They had just fought a war against a king, and did not want power gathered in one place again.', FOUNDING.branches),
        question('q11', 'Ratification', 'choice', 'Who wrote the Federalist Papers?', 'Hamilton, Madison and Jay', 'Alexander Hamilton, James Madison and John Jay wrote them to persuade New York to ratify the Constitution.', FOUNDING.discussion, ['Jefferson, Adams and Franklin', 'Washington, Henry and Mason', 'Hamilton, Madison and Jay']),
        question('q12', 'Ratification', 'recall', 'What did Anti-Federalists want added to the Constitution?', 'A bill of rights protecting individual liberties.', 'The promise of one helped win ratification, and the first ten amendments were ratified in 1791.', FOUNDING.discussion),
      ],
    },
  },
}

/** What "Canvas" has about a sample test, in the shape `canvasClient().studyMaterial()` gives. Null for anything that isn't a sample test. */
export function demoStudyMaterial(id, now = new Date()) {
  const sample = STUDY[id]
  return sample ? { sources: sample.sources(now), skipped: [], files: [{ id: sample.file.id, name: sample.file.name, size: samplePdf(sample).length }] } : null
}

/**
 * A one-page PDF with one line of text on it, built by hand so it is a real, readable file.
 * Only plain ASCII goes in: anything else is dropped rather than risk an unreadable file.
 * @returns {Uint8Array}
 */
export function minimalPdf(line) {
  const text = String(line ?? '').replace(/[^\x20-\x7e]/g, '').replace(/[\\()]/g, (c) => `\\${c}`)
  const stream = `BT /F1 14 Tf 72 720 Td (${text}) Tj ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let out = '%PDF-1.4\n'
  const offsets = objects.map((body, i) => {
    const at = out.length
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
    return at
  })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(out)
}

const samplePdf = (sample) => minimalPdf(sample.file.line)

/**
 * The PDF a sample test's class "posted", in the shape `canvasClient().studyFile()` gives.
 * Null when that test or file isn't in the sample. Nothing is downloaded.
 */
export function demoStudyFile(id, fileId) {
  const sample = STUDY[id]
  if (!sample || sample.file.id !== String(fileId)) return null
  const bytes = samplePdf(sample)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return { name: sample.file.name, mediaType: 'application/pdf', data: btoa(binary), size: bytes.length }
}

/**
 * The ready-made guide for a sample test, as a stored study guide. Null for anything that isn't a sample test.
 * `sessions` is left empty: the study page plans them from the test's date.
 */
export function demoStudyGuide(id, now = new Date()) {
  const sample = STUDY[id]
  if (!sample) return null
  return {
    guide: structuredClone(sample.guide),
    sessions: [],
    madeAt: now.toISOString(),
    model: DEFAULT_MODEL,
    sources: sample.sources(now).map(({ kind, title }) => ({ kind, title })),
    skipped: [],
    usedNotes: false,
    progress: { answers: {}, sessionsDone: {} },
  }
}

// ---- storage: entering, refreshing, leaving ---------------------------------------

/** What a refresh writes while the sample is on: the same work and grades, with dates counted from now. */
export function demoRefresh(now = new Date()) {
  const courses = demoCourses(now)
  const gradeData = Object.fromEntries(courses.map((c) => [c.id, { ...demoGrades(c.id, now), at: now.getTime() }]))
  return { items: demoItems(now), courses, gradeData, fetchedAt: now.getTime(), lastError: null }
}

/** The sample itself, as it is written to storage. `startDemo` adds the copy of what was there before. */
export function enterDemo(now = new Date()) {
  const t = now.getTime()
  return {
    demo: true,
    canvas: DEMO_CANVAS,
    ...demoRefresh(now),
    // The student's own study guides are in `beforeDemo`; the sample starts with none saved, so theirs can't be changed from here.
    studyGuides: {},
    // A couple of "New" tags and notifications, so those parts of the page have something in them.
    fresh: { [itemId(12)]: { kind: 'new', at: t }, 'discussion_topic-demo-8': { kind: 'new', at: t } },
    inbox: [
      { id: 'demo:due', kind: 'due', itemId: itemId(2), title: '', message: '', url: null, at: t },
      { id: 'demo:new', kind: 'new', itemId: itemId(12), title: '', message: '', url: null, at: t },
    ],
  }
}

// Storage keys the worker keeps for itself. The sample never changes what they mean, so they are neither saved nor put back.
const HOUSEKEEPING = ['wasLocked']
// Settings that only change how the pages look. A change made while looking at the sample is kept.
const COSMETIC = ['theme', 'palette']

/**
 * What to write when the student presses "Try it with sample data": the sample, and (the first time only)
 * a copy of everything storage held before, under `beforeDemo`, so leaving can put it back exactly.
 * @param {Record<string, any>} raw  everything in storage
 */
export function startDemo(raw = {}, now = new Date()) {
  if (raw.demo) return enterDemo(now) // already in the sample: the copy from before must not be replaced
  const before = Object.fromEntries(Object.entries(raw).filter(([key]) => key !== 'demo' && key !== 'beforeDemo' && !HOUSEKEEPING.includes(key)))
  return { beforeDemo: before, ...enterDemo(now) }
}

/** The settings from before the sample, with only the look (theme, colours) carried over from the sample. */
function settingsAfterDemo(before, during) {
  if (!during) return before
  const look = Object.fromEntries(COSMETIC.filter((key) => during[key] !== undefined).map((key) => [key, during[key]]))
  return { ...(before ?? {}), ...look }
}

/**
 * How to leave the sample without any of it following the student into their real account:
 * storage goes back to exactly what it held before the sample (`beforeDemo`), and every other key is removed.
 * Ticks, time guesses, grade targets, focus time, passes, breaks, hidden classes, blocking settings
 * and study progress from the sample all go; only a change of theme or colours is kept.
 * Write `set` first, then remove: the `demo` flag goes last, so a leave that is cut short can be done again.
 * @param {Record<string, any>} raw  everything in storage
 * @returns {{ remove: string[], set: Record<string, any> }}
 */
export function leaveDemo(raw = {}) {
  if (!raw.demo) return { remove: [], set: {} }
  // No copy from before (a sample started by an older build): the student's own tasks and settings are all that's surely theirs.
  const before = raw.beforeDemo ?? Object.fromEntries(['settings', 'customTasks'].filter((key) => key in raw).map((key) => [key, raw[key]]))
  const set = { ...before }
  const settings = raw.beforeDemo ? settingsAfterDemo(before.settings, raw.settings) : raw.settings
  if (settings) set.settings = settings
  return { remove: Object.keys(raw).filter((key) => !(key in set) && !HOUSEKEEPING.includes(key)), set }
}

// ---- disconnecting from Canvas -----------------------------------------------------

// Keys that hold only what came from Canvas, or what was built on top of it.
// Study guides are written from what Canvas shows, so they go too. The student's Anthropic key is their own and stays.
const CANVAS_KEYS = ['canvas', 'items', 'courses', 'fetchedAt', 'lastError', 'sent', 'notifUrls', 'known', 'fresh', 'inbox', 'gradeData', 'studyGuides']

/** The entries of `map` that belong to the student's own tasks. */
const ownOnly = (map, ownIds) => Object.fromEntries(Object.entries(map).filter(([id]) => ownIds.has(id)))

/**
 * What "Disconnect" does to storage. Everything that came from Canvas goes: the work, classes, scores and
 * notifications, study guides, ticks and time guesses on Canvas work, the names of hidden Canvas classes, and the title
 * of the assignment a focus session was for. The student's own tasks stay, with their ticks and time guesses;
 * so do focus totals (minutes only), passes and breaks used, the other settings, and the Grades tab choices
 * (`gradePrefs`, kept by class name in case the student reconnects).
 * @param {Record<string, any>} raw  everything in storage
 * @returns {{ remove: string[], set: Record<string, any> }}
 */
export function disconnectPatch(raw = {}) {
  const own = raw.customTasks ?? []
  const ownIds = new Set(own.map((task) => task.id))
  const set = {}
  for (const key of ['manualDone', 'doneAt', 'estimates']) if (raw[key]) set[key] = ownOnly(raw[key], ownIds)
  if (raw.focus && !ownIds.has(raw.focus.taskId) && (raw.focus.taskId !== undefined || raw.focus.taskTitle !== undefined)) {
    const { taskId, taskTitle, ...session } = raw.focus
    set.focus = session
  }
  // A hidden class name is kept only if one of the student's own tasks uses it.
  const ownCourses = new Set(own.map((task) => task.course))
  const muted = raw.settings?.mutedCourses
  if (Array.isArray(muted) && muted.some((name) => !ownCourses.has(name))) set.settings = { ...raw.settings, mutedCourses: muted.filter((name) => ownCourses.has(name)) }
  return { remove: CANVAS_KEYS.filter((key) => key in raw), set }
}
