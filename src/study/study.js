// The study page: one test's study guide. It asks Claude to write the guide (with the student's own
// key), shows the plan, and runs the sessions one question at a time. Like the other pages it keeps a
// little state and redraws the whole page from it on every change.

import { onChange, requestOrigins, send } from '../lib/bridge.js'
import { applyTheme, dueLabel, el } from '../lib/render.js'
import { dayKey, daysAway, groupOf, whyImportant } from '../lib/lock.js'
import { holdFocus } from '../lib/focus.js'
import { settle } from '../lib/motion.js'
import { confetti } from '../lib/confetti.js'
import { answerRun, buildPrompt, checkGuide, finishSession, mastery, planSessions, recordAnswer, startRun, todaysSession, trimSources } from '../lib/study.js'

const app = document.getElementById('app')
const itemId = new URLSearchParams(location.search).get('item') ?? ''
const inExtension = Boolean(globalThis.chrome?.runtime?.id)
const ANTHROPIC = ['https://api.anthropic.com/*']
const SETTINGS = '../dashboard/dashboard.html#settings'
const DASHBOARD = '../dashboard/dashboard.html'
const WHAT_IS_SENT = '../privacy/privacy.html#study-guides'

let data = null // what `study-get` sent: { item, entry, aiKey, model, demo }
// Which screen is up, and what it needs. mode: 'home' | 'form' | 'making' | 'error' | 'run' | 'mark' | 'end' | 'failed'
let ui = { mode: 'home' }
let notes = '' // what is in the notes box, kept across a failed try
let asking = null // the inline question on the guide: 'remake' | 'delete' | null
let maker = null // the AbortController of the guide being made
let firstDraw = true
let unsaved = false // the last try at saving progress failed
const opened = new Map() // which disclosures are open, so a redraw doesn't shut them

// ---- small pieces ---------------------------------------------------------------

const SVG = 'http://www.w3.org/2000/svg'
function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG, tag)
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
  node.append(...children)
  return node
}
// The dashboard's icon style: a 24px grid, 2px round strokes, the colour of the words beside it.
const icon = (...paths) =>
  svg('svg', { class: 'icon', viewBox: '0 0 24 24', width: 18, height: 18, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, ...paths.map((d) => svg('path', { d })))
const ICONS = {
  check: () => icon('M5 12.5l4.5 4.5L19 7.5'),
  cross: () => icon('M6 6l12 12M18 6L6 18'),
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
const dateOf = (day) => {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d)
}
/** A session's day as the end of a sentence: "today", "tomorrow", "on Thursday", "on 12 Dec". */
function dayInSentence(day, now) {
  const away = daysAway(dateOf(day), now)
  if (away <= 0) return 'today'
  if (away === 1) return 'tomorrow'
  if (away < 7) return `on ${dateOf(day).toLocaleDateString([], { weekday: 'long' })}`
  return `on ${dateOf(day).toLocaleDateString([], { month: 'short', day: 'numeric' })}`
}

const KIND_WORDS = { learn: 'Learn', relearn: 'Go over misses', mock: 'Practice test' }
const SOURCE_WORDS = { test: 'The test', page: 'Pages', assignment: 'Assignments', announcement: 'Announcements', syllabus: 'Syllabus', discussion: 'Discussions', notes: 'Your notes' }
const SKIPPED_WORDS = { modules: 'modules', pages: 'pages', page: 'pages', announcements: 'announcements', assignments: 'assignments', discussions: 'discussions', syllabus: 'the syllabus', files: 'files', quiz: 'the quiz questions', test: 'the test’s own page' }
const COUNT_WORDS = ['', 'the session', 'both sessions', 'all three sessions']

const questionsOf = (entry) => entry?.guide?.questions ?? []
const byId = (entry) => new Map(questionsOf(entry).map((q) => [q.id, q]))
// Entries from before `lastRight` was recorded only have counts to go on (the same rule lib/study.js uses).
const lastRight = (a) => a?.lastRight ?? (a ? a.right > 0 && a.wrong === 0 : false)
/** Questions answered at least once whose last answer was wrong. */
const missedIds = (entry) => questionsOf(entry).filter((q) => entry.progress?.answers?.[q.id] && !lastRight(entry.progress.answers[q.id])).map((q) => q.id)

/** A bar that is filled by scaling, as the focus bar is. Decoration: the words beside it say the same. */
const bar = (share, cls = '') => el('div', { class: `focus-progress study-bar ${cls}`.trim(), 'aria-hidden': 'true' }, el('span', { style: `transform:scaleX(${Math.max(0, Math.min(1, share)).toFixed(3)})` }))

/** A disclosure that stays as the student left it across redraws. */
function disclosure(name, label, openAtFirst, ...children) {
  const open = opened.get(name) ?? openAtFirst
  return el('details', { class: 'study-more', open, ontoggle: (e) => opened.set(name, e.target.open) }, el('summary', {}, el('span', { text: label })), el('div', { class: 'study-more-body' }, children))
}

const backLink = () => el('a', { class: 'linklike', href: DASHBOARD, text: 'Back to Homework Lock' })
/** What making a guide sends, in one line, with the full list a click away. `notesWords` is how this screen names the notes. */
const sentLine = (cls, lead, notesWords) => el('p', { class: `${cls} study-sent` }, `${lead}Sent to Anthropic: this test’s title, date and points, the course name, what Canvas has for this unit, and ${notesWords}. `, el('a', { class: 'linklike', href: WHAT_IS_SENT, text: 'What gets sent' }))

function header() {
  const item = data.item
  const now = new Date()
  const when = item.dueAt ? [whyImportant({ ...item, points: 0 }, now), dueLabel(item, groupOf(item, now), now)].filter(Boolean) : ['No date yet']
  const meta = [item.course, when[0], when[1], item.points ? `${item.points} pts` : null].filter(Boolean)
  return el(
    'header',
    { class: 'study-head' },
    el('p', { class: 'back' }, backLink()),
    el('h1', { text: item.title }),
    el('p', { class: 'study-meta' }, meta.flatMap((part, i) => [i ? el('span', { class: 'sep', 'aria-hidden': 'true', text: '·' }) : null, el('span', { text: part })])),
    data.demo ? el('p', { class: 'study-sample', text: 'Sample guide' }) : null,
  )
}

// ---- loading and drawing --------------------------------------------------------

/** Ask the worker for this test. A worker that was asleep can drop the first message, so that is asked once more. */
async function getStudy() {
  try {
    const first = await send('study-get', { itemId })
    if (first) return first
  } catch {
    // Asked again below.
  }
  await new Promise((done) => setTimeout(done, 250))
  return send('study-get', { itemId })
}

async function load() {
  let next = await getStudy()
  // The test is no longer in the list: that has its own screen. Anything else is a failed load.
  if (next?.error && next.kind === 'gone') next = { item: null }
  if (!next || next.error) throw new Error('study-get')
  // On sample data the worker hands over the same ready-made guide every time, so what was answered
  // on this page is kept here instead.
  if (next.demo && data?.entry) next.entry = data.entry
  if (next.entry && !next.entry.sessions?.length) next.entry = { ...next.entry, sessions: planSessions(next.entry.guide, next.item?.dueAt ?? null, new Date()) }
  if (next.entry) next.entry.progress = { answers: next.entry.progress?.answers ?? {}, sessionsDone: next.entry.progress?.sessionsDone ?? {} }
  data = next
  skipEmptySessions()
}

/**
 * A stored guide can hold a session with nothing to ask. It is marked finished so the next one comes
 * up; on a day before today, so it doesn't use up today's one session.
 */
function skipEmptySessions() {
  const entry = data?.entry
  if (!entry) return
  const now = new Date()
  const today = dayKey(now)
  const yesterday = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))
  const sessionsDone = { ...entry.progress.sessionsDone }
  let skipped = false
  for (let i = 0; i < entry.sessions.length; i++) {
    if (sessionsDone[i]) continue
    if (startRun(entry, i).queue.length) break
    const day = entry.sessions[i].day
    sessionsDone[i] = typeof day === 'string' && day < today ? day : yesterday
    skipped = true
  }
  if (skipped) keep({ answers: entry.progress.answers, sessionsDone })
}

/** Redraw. `focus: true` moves keyboard focus to the screen's own heading (a new question, a new screen). */
function render({ focus = false, top = false } = {}) {
  const page = ui.mode === 'failed' ? loadFailed() : !data?.item ? unknown() : SCREENS[screen()]()
  const refocus = focus ? null : holdFocus(app)
  app.classList.toggle('enter-soft', firstDraw)
  app.replaceChildren(...page.filter(Boolean))
  settle(app, { enter: firstDraw })
  firstDraw = false
  if (!focus) return refocus()
  const target = app.querySelector('[data-focus]')
  target?.focus({ preventScroll: true })
  // A new screen or question starts at the top; an answer shown under a question is only brought into view.
  if (top) scrollTo({ top: 0, behavior: 'instant' })
  else target?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
}

function screen() {
  if (['making', 'error', 'run', 'mark', 'end'].includes(ui.mode)) return ui.mode
  if (ui.mode === 'form' && (data.aiKey || !inExtension)) return 'form'
  if (data.entry) return 'home'
  return data.aiKey ? 'form' : 'nokey'
}

const go = (next, options = { focus: true, top: true }) => {
  ui = next
  render(options)
}

// ---- 1. unknown test, 2. no key ----------------------------------------------------

/** The worker didn't answer, or answered with something other than "that test is gone". */
function loadFailed() {
  return [
    el('header', { class: 'study-head' }, el('p', { class: 'back' }, backLink()), el('h1', { text: 'Study guide' })),
    el(
      'section',
      { class: 'card study-card', 'aria-labelledby': 'failed-title' },
      el('h2', { id: 'failed-title', tabindex: -1, 'data-focus': true, text: 'Couldn’t load this guide' }),
      el('p', { text: 'Homework Lock didn’t answer. Anything you had saved is still there.' }),
      el('div', { class: 'actions' }, el('button', { class: 'btn primary', type: 'button', 'data-primary': true, text: 'Try again', onclick: () => openPage({ focus: true, top: true }) })),
    ),
  ]
}

function unknown() {
  return [
    el('header', { class: 'study-head' }, el('h1', { tabindex: -1, 'data-focus': true, text: 'Study guide' })),
    el('section', { class: 'card study-card' }, el('p', { text: 'This test isn’t in your list any more.' }), el('div', { class: 'actions' }, el('a', { class: 'btn primary', href: DASHBOARD, text: 'Back to Homework Lock' }))),
  ]
}

function noKey() {
  return [
    header(),
    el(
      'section',
      { class: 'card study-card', 'aria-labelledby': 'nokey-title' },
      el('h2', { id: 'nokey-title', tabindex: -1, 'data-focus': true, text: 'Add a key to make study guides' }),
      el('p', { text: 'Study guides are written by Claude, using your own Anthropic key. Each guide costs a few cents, billed to you by Anthropic.' }),
      sentLine('muted', '', 'any notes you paste'),
      el('div', { class: 'actions' }, el('a', { class: 'btn primary', href: SETTINGS, 'data-primary': true, text: 'Add a key in Settings' })),
    ),
  ]
}

// ---- 3. ready to make ---------------------------------------------------------------

function form() {
  const remaking = Boolean(data.entry)
  const box = el('textarea', { id: 'notes', rows: 7, 'aria-describedby': 'notes-hint', oninput: (e) => (notes = e.target.value) })
  box.value = notes
  return [
    header(),
    el(
      'section',
      { class: 'card study-card', 'aria-labelledby': 'form-title' },
      el('h2', { id: 'form-title', tabindex: -1, 'data-focus': true, text: remaking ? 'Make a new study guide' : 'Make a study guide' }),
      el('p', { text: 'Reads what your class has posted for this unit in Canvas, then writes practice questions spread over the days before the test.' }),
      remaking ? el('p', { class: 'study-note', text: 'A new guide replaces the one you have and clears your progress on it.' }) : null,
      el('div', { class: 'field study-field' }, el('label', { for: 'notes', text: 'Your notes (optional)' }), box, el('p', { id: 'notes-hint', class: 'muted', text: 'Paste class notes or a study sheet. The guide follows them first.' })),
      el(
        'div',
        { class: 'actions' },
        el('button', { class: 'btn primary', type: 'button', 'data-primary': true, text: 'Make study guide', onclick: make }),
        remaking ? el('button', { class: 'btn', type: 'button', text: 'Keep this guide', onclick: () => go({ mode: 'home' }) }) : null,
      ),
      sentLine('muted study-small', 'Uses your Anthropic key. ', 'these notes'),
    ),
  ]
}

// ---- 4. making ----------------------------------------------------------------------

/** How full the bar is after `chars` of the reply: it grows quickly, then ever more slowly, and never reaches the end. */
const written = (chars) => 0.04 + 0.88 * (1 - Math.exp(-chars / 5000))

function making() {
  const reading = ui.step === 'read'
  const step = (label, state, extra = null) =>
    el(
      'li',
      { class: `study-step is-${state}` },
      el('span', { class: 'step-mark', 'aria-hidden': 'true' }, state === 'done' ? ICONS.check() : null),
      el('div', { class: 'step-text' }, el('span', { class: 'step-name', text: label }), el('span', { class: 'step-state', text: state === 'done' ? 'Done' : state === 'now' ? 'Working' : 'Waiting' }), extra),
    )
  return [
    header(),
    el(
      'section',
      { class: 'card study-card', 'aria-labelledby': 'making-title' },
      el('h2', { id: 'making-title', tabindex: -1, 'data-focus': true, text: 'Making your study guide' }),
      el(
        'ol',
        { class: 'study-steps' },
        step('Reading Canvas', reading ? 'now' : 'done'),
        step('Writing questions', reading ? 'wait' : 'now', reading ? null : el('div', { class: 'focus-progress study-bar', role: 'progressbar', 'aria-label': 'Writing questions' }, el('span', { id: 'write-bar', style: `transform:scaleX(${written(ui.chars ?? 0).toFixed(3)})` }))),
      ),
      el('p', { class: 'muted', text: 'This takes about a minute.' }),
      el('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite', text: reading ? 'Reading Canvas' : 'Reading Canvas is done. Writing questions.' }),
      el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'button', text: 'Cancel', onclick: cancelMaking })),
    ),
  ]
}

function cancelMaking() {
  maker?.abort()
  maker = null
  go({ mode: 'form' })
}

/** The worker's errors arrive as `{ error, kind }`. Only the kind is used; one it doesn't name gets the plain screen. */
const WORKER_PROBLEMS = { login: 'canvas-login', address: 'canvas-login', network: 'offline', busy: 'canvas-busy', gone: 'gone', sample: 'sample' }
const workerProblem = (kind) => WORKER_PROBLEMS[kind] ?? 'wrong'

async function make() {
  const mine = (maker = new AbortController())
  const stopped = () => mine.signal.aborted
  const fail = (kind) => stopped() || go({ mode: 'error', kind })
  try {
    // Asked for on this click. Chrome answers straight away when the access is already there.
    const allowed = await requestOrigins(ANTHROPIC).catch(() => false)
    if (!allowed) return fail('permission')
    go({ mode: 'making', step: 'read', chars: 0 })

    const material = await send('study-material', { itemId })
    if (stopped()) return
    if (!material || material.error || !Array.isArray(material.sources)) return fail(workerProblem(material?.kind))
    const pasted = notes.trim()
    // Trimmed here, notes first, so what is saved as "Built from" is what was really sent.
    const sources = trimSources([...(pasted ? [{ kind: 'notes', title: 'Your notes', date: null, text: pasted }] : []), ...material.sources])
    const now = new Date()
    const { system, user } = buildPrompt({ item: data.item, sources, now })
    go({ mode: 'making', step: 'write', chars: 0 }, { focus: false })

    let raw
    // The one seam for working on this page outside the extension: the stand-in worker
    // (dev/fake-chrome.js) hands back a canned guide, so no key is needed and nothing is sent.
    if (!inExtension) raw = await send('study-fake-guide')
    else {
      const { makeGuide } = await import('../lib/claude.js')
      const onProgress = (chars) => {
        ui.chars = chars
        const fill = document.getElementById('write-bar')
        if (fill) fill.style.transform = `scaleX(${written(chars).toFixed(3)})`
      }
      raw = await makeGuide({ apiKey: data.aiKey, model: data.model, system, user, onProgress, signal: mine.signal })
    }
    if (stopped()) return
    const guide = checkGuide(raw)
    const entry = {
      guide,
      sessions: planSessions(guide, data.item.dueAt ?? null, now),
      madeAt: now.toISOString(),
      model: data.model,
      sources: sources.filter((source) => source.kind !== 'notes').map(({ kind, title }) => ({ kind, title })),
      skipped: material.skipped ?? [],
      usedNotes: sources.some((source) => source.kind === 'notes'),
      progress: { answers: {}, sessionsDone: {} },
    }
    const saved = await send('study-save', { itemId, entry })
    if (stopped()) return
    if (saved?.error) return fail(saved.kind === 'gone' ? 'gone' : 'save')
    data = { ...data, entry }
    notes = ''
    maker = null
    opened.clear()
    go({ mode: 'home' })
  } catch (error) {
    // Only the kind of failure is read. The message is never shown: it could carry anything.
    const kind = error?.kind ?? (error?.message === 'empty' ? 'empty' : navigator.onLine === false ? 'offline' : 'bad')
    fail(kind)
  }
}

// ---- 5. errors ----------------------------------------------------------------------

const PROBLEMS = {
  key: ['Anthropic didn’t accept your key', 'Check the key in Settings, then try again.'],
  busy: ['Claude is busy right now', 'Wait a minute, then try again.'],
  offline: ['No internet connection', 'Check your connection, then try again.'],
  refused: ['Claude wouldn’t write a guide for this test', 'Try again, or add your notes so it has more to work from.'],
  unfinished: ['The guide came back unfinished', 'Try again. Nothing was saved, and a second try usually works.'],
  'canvas-login': ['Canvas needs you to sign in again', 'Open Canvas in another tab and sign in, then try again.'],
  'canvas-busy': ['Canvas didn’t answer', 'Wait a minute, then try again.'],
  permission: ['Chrome needs your OK to reach Anthropic', 'Press Try again, then choose Allow when Chrome asks.'],
  save: ['The guide couldn’t be saved', 'Try again. Nothing was kept from this try.'],
  gone: ['This test isn’t in your list any more', 'Canvas no longer lists it, so there is nothing to read for a guide.'],
  sample: ['There’s no sample guide for this test', 'The sample data has guides for its own tests only.'],
  wrong: ['Something went wrong', 'Try again. Nothing was saved from this try.'],
}
// Trying again can't help with these.
const NO_RETRY = ['gone', 'sample']

function problem() {
  const [title, todo] = PROBLEMS[ui.kind] ?? PROBLEMS.unfinished
  const retry = !NO_RETRY.includes(ui.kind)
  const back = { class: retry ? 'btn ghost' : 'btn primary', type: 'button', ...(retry ? {} : { 'data-primary': true }) }
  return [
    header(),
    el(
      'section',
      { class: 'card study-card', 'aria-labelledby': 'error-title' },
      el('h2', { id: 'error-title', tabindex: -1, 'data-focus': true, text: title }),
      el('p', { text: todo }),
      el(
        'div',
        { class: 'actions' },
        retry ? el('button', { class: 'btn primary', type: 'button', 'data-primary': true, text: 'Try again', onclick: make }) : null,
        ui.kind === 'key' ? el('a', { class: 'btn', href: SETTINGS, text: 'Open Settings' }) : null,
        // With nothing to go back to on this page, the way out is the list.
        !retry && !data.entry
          ? el('a', { class: 'btn primary', href: DASHBOARD, 'data-primary': true, text: 'Back to Homework Lock' })
          : el('button', { ...back, text: ui.kind === 'refused' ? 'Add notes' : 'Go back', onclick: () => go({ mode: data.entry && ui.kind !== 'refused' ? 'home' : 'form' }) }),
      ),
    ),
  ]
}

// ---- 6. the guide -------------------------------------------------------------------

function builtFrom(entry) {
  const sources = entry.sources ?? []
  const things = sources.length ? `${plural(sources.length, 'thing')} in Canvas` : ''
  const label = `Built from ${[things, entry.usedNotes ? 'your notes' : ''].filter(Boolean).join(' and ') || 'the test’s title'}`
  if (!sources.length) return el('p', { class: 'study-quiet', text: label })
  const kinds = [...new Set(sources.map((s) => s.kind))]
  return disclosure(
    'sources',
    label,
    false,
    el(
      'dl',
      { class: 'study-sources' },
      kinds.map((kind) => el('div', {}, el('dt', { text: SOURCE_WORDS[kind] ?? 'Other' }), sources.filter((s) => s.kind === kind).map((s) => el('dd', { text: s.title || 'Untitled' })))),
      entry.usedNotes ? el('div', {}, el('dt', { text: SOURCE_WORDS.notes }), el('dd', { text: 'What you pasted when you made this guide' })) : null,
    ),
  )
}

function todayCard(entry, today, now) {
  const sessions = entry.sessions
  const head = (text) => el('h2', { id: 'today-title', tabindex: -1, 'data-focus': true, text })
  const misses = missedIds(entry)
  const practise = (label) => el('button', { class: 'btn', type: 'button', text: label, onclick: () => beginPractice() })
  if (today.state === 'ready') {
    const session = today.session
    const answers = entry.progress.answers
    const begun = session.questionIds.some((id) => answers[id]?.lastDay === dayKey(now))
    // The count is the plan's, as the Plan row says it. A later session also opens with a few from before.
    const planned = session.questionIds.length
    const extra = startRun(entry, today.index).queue.filter((id) => !session.questionIds.includes(id)).length
    const count = `${plural(planned, 'question')}${extra ? `, plus ${extra} to go over from last time` : ''}.`
    const what = {
      learn: 'One question at a time. A missed one comes back until you get it right.',
      relearn: extra ? 'Starts with the ones you missed or weren’t sure of, then the rest.' : '',
      mock: 'Like the real thing: no answers until the end.',
    }[session.kind]
    return el(
      'section',
      { class: 'card study-card study-today', 'aria-labelledby': 'today-title' },
      head(`Session ${today.index + 1} of ${sessions.length}: ${KIND_WORDS[session.kind].toLowerCase()}`),
      el('p', {}, el('span', { class: 'num', text: count }), what ? ` ${what}` : null),
      el('div', { class: 'actions' }, el('button', { class: 'btn primary', type: 'button', 'data-primary': true, text: begun ? 'Continue' : 'Start today’s session', onclick: () => beginSession(today.index, begun) })),
    )
  }
  if (today.state === 'finished') {
    return el(
      'section',
      { class: 'card study-card study-today', 'aria-labelledby': 'today-title' },
      head(`You’ve finished ${COUNT_WORDS[sessions.length] ?? 'every session'}.`),
      el('p', { text: misses.length ? `${plural(misses.length, 'question')} still to get right. The score by topic is below.` : 'Nothing left that you missed. The score by topic is below.' }),
      misses.length ? el('div', { class: 'actions' }, practise('Practice misses')) : null,
    )
  }
  const when = dayInSentence(today.session.day, now)
  return el(
    'section',
    { class: 'card study-card study-today', 'aria-labelledby': 'today-title' },
    head(today.state === 'done' ? 'Done for today' : today.index === 0 ? `Your first session is ${when}` : 'Nothing to do today'),
    el('p', { text: `${today.state === 'later' && today.index === 0 ? '' : `Next session ${when}. `}Spacing them out is what makes it stick.` }),
    // Before its day a session can still be started (nothing else was done today); after today's, only practice is offered.
    el('div', { class: 'actions' }, today.state === 'later' ? el('button', { class: 'btn', type: 'button', text: 'Start it now', onclick: () => beginSession(today.index, false) }) : practise('Practice anyway')),
  )
}

function plan(entry, today) {
  const done = entry.progress.sessionsDone
  return el(
    'section',
    { class: 'card study-card', 'aria-labelledby': 'plan-title' },
    el('h2', { id: 'plan-title', text: 'Plan' }),
    el(
      'ol',
      { class: 'study-plan' },
      entry.sessions.map((session, i) => {
        const isDone = Boolean(done[i])
        const isNow = today.state === 'ready' && today.index === i
        return el(
          'li',
          { class: isDone ? 'is-done' : isNow ? 'is-now' : null },
          el('span', { class: 'plan-day num', text: dateOf(session.day).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) }),
          el('span', { class: 'plan-what' }, el('span', { class: 'plan-kind', text: KIND_WORDS[session.kind] ?? 'Session' }), el('span', { class: 'plan-count num', text: plural(session.questionIds.length, 'question') })),
          isDone ? el('span', { class: 'plan-state is-done' }, ICONS.check(), 'Done') : isNow ? el('span', { class: 'plan-state is-now', text: 'Today' }) : el('span', { class: 'plan-state' }),
        )
      }),
    ),
  )
}

function topicRows(rows) {
  return el(
    'ul',
    { class: 'study-topics' },
    rows.map((row) => el('li', {}, el('span', { class: 'topic-name', text: row.topic }), el('span', { class: 'topic-count num', text: `${row.known} of ${row.total}` }), bar(row.total ? row.known / row.total : 0))),
  )
}

function progressCard(entry) {
  const m = mastery(entry)
  return el(
    'section',
    { class: 'card study-card', 'aria-labelledby': 'progress-title' },
    el('h2', { id: 'progress-title', text: 'Progress' }),
    el('p', { class: 'study-known' }, 'Known ', el('strong', { class: 'num', text: String(m.known) }), ` of ${m.total}`),
    bar(m.total ? m.known / m.total : 0, 'is-main'),
    m.byTopic.length ? topicRows(m.byTopic) : null,
  )
}

function outline(entry) {
  const { topics = [], terms = [] } = entry.guide
  if (!topics.length && !terms.length) return null
  const untouched = !Object.keys(entry.progress.sessionsDone).length
  return el(
    'section',
    { class: 'card study-card study-fold' },
    disclosure(
      'outline',
      'What’s on it',
      untouched,
      topics.length ? el('h3', { text: 'Topics' }) : null,
      topics.length ? el('ul', { class: 'study-list' }, topics.map((topic) => el('li', { text: topic }))) : null,
      terms.length ? el('h3', { text: 'Key terms' }) : null,
      terms.length ? el('dl', { class: 'study-terms' }, terms.map((t) => el('div', {}, el('dt', { text: t.term }), el('dd', { text: t.meaning })))) : null,
    ),
  )
}

function guideActions() {
  // A sample guide isn't the student's to remake or delete.
  if (data.demo) return null
  // The question opens with focus on the safe answer; answering "keep" puts focus back on the button that asked.
  const ask = (name) => () => {
    const from = asking
    asking = name
    render()
    const buttons = app.querySelectorAll('.study-ask .btn')
    buttons[name ? buttons.length - 1 : from === 'delete' ? 1 : 0]?.focus()
  }
  if (asking === 'remake') {
    return el(
      'div',
      { class: 'study-ask', role: 'group', 'aria-label': 'Remake guide' },
      el('p', { text: 'Remaking clears your progress on this guide.' }),
      el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'button', text: 'Remake', onclick: () => ((asking = null), go({ mode: 'form' })) }), el('button', { class: 'btn ghost', type: 'button', text: 'Keep this guide', onclick: ask(null) })),
    )
  }
  if (asking === 'delete') {
    return el(
      'div',
      { class: 'study-ask', role: 'group', 'aria-label': 'Delete guide' },
      el('p', { text: 'Delete this guide and your progress on it? This can’t be undone.' }),
      el('div', { class: 'actions' }, el('button', { class: 'btn danger', type: 'button', text: 'Delete guide', onclick: removeGuide }), el('button', { class: 'btn ghost', type: 'button', text: 'Keep it', onclick: ask(null) })),
    )
  }
  return el('div', { class: 'study-ask actions', role: 'group', 'aria-label': 'This guide' }, el('button', { class: 'btn ghost', type: 'button', text: 'Remake guide', onclick: ask('remake') }), el('button', { class: 'btn ghost', type: 'button', text: 'Delete guide', onclick: ask('delete') }))
}

async function removeGuide() {
  asking = null
  await send('study-delete', { itemId })
  data = { ...data, entry: null }
  opened.clear()
  go({ mode: 'home' })
}

function home() {
  const entry = data.entry
  const now = new Date()
  const today = todaysSession(entry, now)
  const skipped = (entry.skipped ?? []).map((name) => SKIPPED_WORDS[name] ?? String(name).toLowerCase().replace(/[^a-z ]+/g, ' ').trim()).filter(Boolean)
  const thin = entry.guide.basis === 'title'
  return [
    header(),
    thin
      ? el(
          'div',
          { class: 'study-note', role: 'note' },
          el('p', { text: 'Canvas had almost nothing for this test, so this guide covers the usual material for the topic. Check it against your notes.' }),
          data.demo ? null : el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'button', text: 'Add notes and remake', onclick: () => go({ mode: 'form' }) })),
        )
      : null,
    todayCard(entry, today, now),
    plan(entry, today),
    progressCard(entry),
    outline(entry),
    el('footer', { class: 'study-foot' }, thin ? null : builtFrom(entry), skipped.length ? el('p', { class: 'study-quiet', text: `Couldn’t read: ${skipped.join(', ')}` }) : null, guideActions()),
  ]
}

// ---- 7. a session -------------------------------------------------------------------

/** Keep the student's progress here and in the worker. Cheap, and it survives a closed tab. */
function keep(progress, studiedToday = false) {
  data.entry = { ...data.entry, progress }
  // A failed save doesn't stop the session: the runner says so quietly until a later save goes through.
  const saved = (ok) => {
    unsaved = !ok
    const line = document.getElementById('unsaved')
    if (line) line.textContent = unsaved ? UNSAVED : ''
  }
  Promise.resolve()
    .then(() => send('study-progress', { itemId, progress, studiedToday }))
    .then((result) => saved(Boolean(result) && !result.error && result.ok !== false), () => saved(false))
}
const UNSAVED = 'Couldn’t save that answer. Your progress may be missing next time.'

function beginSession(index, resume) {
  let run = startRun(data.entry, index)
  if (resume) {
    // Picking a session back up: what was already answered right today isn't asked again.
    const answers = data.entry.progress.answers
    const today = dayKey(new Date())
    const left = run.queue.filter((id) => !(answers[id]?.lastDay === today && lastRight(answers[id])))
    // Everything was answered right before the tab was closed: the session is over, not starting again.
    if (run.queue.length && !left.length) {
      ui = { mode: 'run', run: { ...run, queue: [] }, index, results: new Map() }
      return endRun()
    }
    run = { ...run, queue: left }
  }
  startRunning(run, index)
}

/** A run outside the plan: what was missed, or a short mix when nothing was. Never counts as a session. */
function beginPractice() {
  const misses = missedIds(data.entry)
  const queue = misses.length ? misses : questionsOf(data.entry).slice(0, 10).map((q) => q.id)
  startRunning({ kind: 'practice', queue, asked: 0, right: 0, missed: [] }, null)
}

function startRunning(run, index) {
  if (!run.queue.length) {
    // Nothing to ask. A session like that is marked finished, and the guide shows what comes next.
    skipEmptySessions()
    return go({ mode: 'home' })
  }
  go({ mode: 'run', run, index, total: new Set(run.queue).size, turn: 0, shown: null, typed: '', picked: null, sure: null, before: null, leaving: false, results: new Map() })
}

const currentQuestion = () => byId(data.entry).get(ui.run.queue[0])

/** An answer to the question on screen. `chosen` is the option picked, for a choice question. */
function answer(right, chosen = null) {
  const q = currentQuestion()
  const before = data.entry.progress
  keep(recordAnswer(before, q.id, right, null, new Date()))
  ui.results.set(q.id, { right, chosen, typed: ui.typed.trim() })
  ui.run = answerRun(ui.run, q.id, right)
  return { q, before }
}

function choose(option) {
  const q = currentQuestion()
  if (!q || ui.shown) return
  if (ui.run.kind === 'mock') {
    // A practice test gives nothing away: the pick can change until Next.
    ui.picked = option
    return render()
  }
  const { before } = answer(option === q.answer, option)
  ui.shown = { q, right: option === q.answer, chosen: option }
  ui.before = before
  render({ focus: true })
}

function reveal() {
  ui.shown = { q: currentQuestion(), revealed: true }
  render({ focus: true })
}

function selfMark(right) {
  answer(right)
  next()
}

/** "How sure were you?": the answer is recorded again from the progress before it, this time with the rating. */
function rate(sure) {
  ui.sure = sure
  keep(recordAnswer(ui.before, ui.shown.q.id, true, sure, new Date()))
  render()
}

function next() {
  if (ui.run.kind === 'mock' && !ui.shown) {
    const q = currentQuestion()
    if (q.kind === 'choice') {
      if (ui.picked == null) return
      answer(ui.picked === q.answer, ui.picked)
    } else {
      // Written answers in a practice test are marked by the student at the end.
      ui.results.set(q.id, { right: null, chosen: null, typed: ui.typed.trim() })
      ui.run = { ...ui.run, queue: ui.run.queue.slice(1) }
    }
  }
  if (!ui.run.queue.length) return finishRun()
  go({ ...ui, turn: ui.turn + 1, shown: null, typed: '', picked: null, sure: null, before: null })
}

function finishRun() {
  const unmarked = [...ui.results].filter(([, result]) => result.right === null)
  if (unmarked.length) return go({ ...ui, mode: 'mark' })
  endRun()
}

function endRun() {
  const session = ui.index != null
  keep(session ? finishSession(data.entry.progress, ui.index, new Date()) : data.entry.progress, true)
  go({ ...ui, mode: 'end' })
  if (session) {
    const at = app.querySelector('[data-focus]')?.getBoundingClientRect()
    if (at) confetti(at.left + Math.min(at.width, 160) / 2, at.top + at.height / 2)
  }
}

function leave() {
  go({ mode: 'home' })
}

function leaveBar() {
  if (!ui.leaving) return el('p', { class: 'run-leave' }, el('button', { class: 'linklike', type: 'button', text: 'Leave session', onclick: () => ((ui.leaving = true), render({ focus: false }), app.querySelector('.run-leave .btn')?.focus()) }))
  return el(
    'div',
    { class: 'run-leave is-asking', role: 'group', 'aria-label': 'Leave session' },
    el('p', { text: 'Leave session? Your answers are saved.' }),
    el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'button', text: 'Leave', onclick: leave }), el('button', { class: 'btn ghost', type: 'button', text: 'Keep going', onclick: () => ((ui.leaving = false), render({ focus: true })) })),
  )
}

/** The explanation and where it came from, under an answer. */
const because = (q) => [q.explanation ? el('p', { class: 'run-why', text: q.explanation }) : null, q.basedOn ? el('p', { class: 'run-from', text: `From: ${q.basedOn}` }) : null]

function options(q) {
  const shown = ui.shown
  if (!shown) {
    return el(
      'div',
      { class: 'run-options', role: 'group', 'aria-label': 'Answers' },
      q.options.map((option, i) =>
        el('button', { class: 'run-option', type: 'button', 'aria-pressed': ui.run.kind === 'mock' ? String(ui.picked === option) : null, 'aria-keyshortcuts': String(i + 1), onclick: () => choose(option) }, el('span', { class: 'option-key', 'aria-hidden': 'true', text: String(i + 1) }), el('span', { class: 'option-text', text: option })),
      ),
    )
  }
  // Locked: each option says what it was in words and with a mark, never by colour alone.
  return el(
    'ul',
    { class: 'run-options is-locked', 'aria-label': 'Answers' },
    q.options.map((option) => {
      const right = option === q.answer
      const mine = option === shown.chosen
      const words = right ? (mine ? 'Your answer, and it’s right' : 'Right answer') : mine ? 'Your answer' : null
      return el('li', { class: `run-option ${right ? 'is-right' : mine ? 'is-wrong' : ''}`.trim() }, el('span', { class: 'option-key', 'aria-hidden': 'true' }, right ? ICONS.check() : mine ? ICONS.cross() : null), el('span', { class: 'option-text' }, option, words ? el('span', { class: 'option-says', text: words }) : null))
    }),
  )
}

function sureRow() {
  return el(
    'div',
    { class: 'run-sure', role: 'group', 'aria-labelledby': 'sure-label' },
    el('span', { id: 'sure-label', class: 'muted', text: 'How sure were you?' }),
    el('div', { class: 'tabs' }, [['guessed', 'Guessed'], ['unsure', 'Unsure'], ['knew', 'Knew it']].map(([value, label]) => el('button', { type: 'button', 'aria-pressed': String(ui.sure === value), text: label, onclick: () => rate(value) }))),
  )
}

function run() {
  const kind = ui.run.kind
  const mock = kind === 'mock'
  const shown = ui.shown
  const q = shown?.q ?? currentQuestion()
  // A missed question comes back, so the number is how many different questions have come up: it never
  // passes the total. The bar is how many are finished with.
  const left = new Set(ui.run.queue).size
  const answeredNow = shown && !shown.revealed
  const doneCount = ui.total - left
  const number = Math.min(ui.total, new Set([...ui.results.keys(), q.id]).size)
  const again = ui.results.has(q.id) && !answeredNow
  const last = answeredNow ? !ui.run.queue.length : mock && ui.run.queue.length === 1
  const open = q.kind !== 'choice'
  const typedBox = () => {
    const box = el('textarea', { id: 'typed', rows: 4, 'aria-describedby': 'typed-hint', oninput: (e) => (ui.typed = e.target.value) })
    box.value = ui.typed
    return el('div', { class: 'field study-field' }, el('label', { for: 'typed', text: 'Your answer (optional)' }), box, el('p', { id: 'typed-hint', class: 'muted', text: 'Only for you. It isn’t checked or sent anywhere.' }))
  }
  const nextButton = (disabled = false) => el('button', { class: 'btn primary', type: 'button', 'data-primary': true, disabled, text: last ? (mock ? 'Finish test' : 'Finish session') : 'Next', onclick: next })

  let body
  if (!open && !shown) {
    body = [options(q), mock ? el('div', { class: 'actions' }, nextButton(ui.picked == null)) : null]
  } else if (!open) {
    body = [
      options(q),
      el(
        'div',
        { class: `run-result ${shown.right ? 'is-right' : 'is-wrong'}`, 'data-appear': `result:${ui.turn}` },
        el('p', { class: 'run-verdict', id: 'verdict', tabindex: -1, 'data-focus': true }, shown.right ? ICONS.check() : ICONS.cross(), shown.right ? 'Right' : `Not quite. The answer is: ${q.answer}`),
        because(q),
      ),
      shown.right ? sureRow() : null,
      el('div', { class: 'actions' }, nextButton()),
    ]
  } else if (mock) {
    body = [typedBox(), el('div', { class: 'actions' }, nextButton())]
  } else if (!shown) {
    body = [typedBox(), el('div', { class: 'actions' }, el('button', { class: 'btn primary', type: 'button', 'data-primary': true, text: 'Show answer', onclick: reveal }))]
  } else {
    body = [
      ui.typed.trim() ? el('div', { class: 'run-mine' }, el('p', { class: 'run-label', text: 'You wrote' }), el('p', { class: 'run-typed', text: ui.typed.trim() })) : null,
      el('div', { class: 'run-result', 'data-appear': `answer:${ui.turn}` }, el('p', { class: 'run-label', id: 'verdict', tabindex: -1, 'data-focus': true, text: 'Answer' }), el('p', { class: 'run-answer', text: q.answer }), because(q)),
      el(
        'div',
        { class: 'run-mark', role: 'group', 'aria-labelledby': 'mark-label' },
        el('p', { id: 'mark-label', class: 'muted', text: 'How did you do?' }),
        el(
          'div',
          { class: 'actions' },
          el('button', { class: 'btn', type: 'button', 'aria-keyshortcuts': '1', onclick: () => selfMark(true) }, el('span', { class: 'option-key', 'aria-hidden': 'true', text: '1' }), 'Got it'),
          el('button', { class: 'btn', type: 'button', 'aria-keyshortcuts': '2', onclick: () => selfMark(false) }, el('span', { class: 'option-key', 'aria-hidden': 'true', text: '2' }), 'Missed it'),
        ),
      ),
    ]
  }

  return [
    header(),
    el(
      'section',
      { class: 'card study-card run-card', 'aria-label': kind === 'practice' ? 'Practice' : KIND_WORDS[kind] },
      el('div', { class: 'run-top' }, el('p', { class: 'run-count num', text: `Question ${number} of ${ui.total}` }), el('p', { class: 'run-topic', text: q.topic })),
      bar(ui.total ? doneCount / ui.total : 0),
      el('p', { class: 'study-quiet run-unsaved', id: 'unsaved', role: 'status', text: unsaved ? UNSAVED : '' }),
      mock ? el('p', { class: 'study-quiet', text: 'Practice test: answers at the end' }) : again ? el('p', { class: 'study-quiet', text: 'You missed this one earlier. Try it again.' }) : null,
      el('h2', { class: `run-prompt${q.prompt.length > 180 ? ' is-long' : ''}`, id: 'prompt', tabindex: -1, 'data-focus': shown ? null : true, 'data-appear': `q:${ui.turn}`, text: q.prompt }),
      body,
    ),
    leaveBar(),
  ]
}

/** After a practice test: the student marks what they wrote against the model answers. */
function mark() {
  const questions = byId(data.entry)
  const waiting = [...ui.results].filter(([, result]) => result.right === null || result.marked)
  const set = (id, right) => () => {
    ui.results.set(id, { ...ui.results.get(id), right, marked: true })
    render()
  }
  const finish = () => {
    for (const [id, result] of ui.results) {
      if (!(result.right === null || result.marked)) continue
      const right = result.right === true
      keep(recordAnswer(data.entry.progress, id, right, null, new Date()))
      ui.results.set(id, { ...result, right, marked: false })
      ui.run = { ...ui.run, asked: ui.run.asked + 1, right: ui.run.right + (right ? 1 : 0), missed: right ? ui.run.missed : [...ui.run.missed, id] }
    }
    endRun()
  }
  return [
    header(),
    el(
      'section',
      { class: 'card study-card', 'aria-labelledby': 'mark-title' },
      el('h2', { id: 'mark-title', tabindex: -1, 'data-focus': true, text: 'Check your written answers' }),
      el('p', { class: 'muted', text: 'Compare what you wrote with the answer, then mark each one. Anything you don’t mark counts as missed.' }),
      el(
        'ol',
        { class: 'study-review' },
        waiting.map(([id, result]) => {
          const q = questions.get(id)
          return el(
            'li',
            { 'data-key': id },
            el('p', { class: 'review-prompt', text: q.prompt }),
            el('p', { class: 'run-label', text: 'You wrote' }),
            el('p', { class: 'run-typed', text: result.typed || 'Nothing' }),
            el('p', { class: 'run-label', text: 'Answer' }),
            el('p', { class: 'run-answer', text: q.answer }),
            because(q),
            el('div', { class: 'tabs', role: 'group', 'aria-label': `How did you do on ${q.prompt.slice(0, 60)}` }, el('button', { type: 'button', 'aria-pressed': String(result.right === true), text: 'Got it', onclick: set(id, true) }), el('button', { type: 'button', 'aria-pressed': String(result.right === false), text: 'Missed it', onclick: set(id, false) })),
          )
        }),
      ),
      el('div', { class: 'actions' }, el('button', { class: 'btn primary', type: 'button', 'data-primary': true, text: 'See your score', onclick: finish })),
    ),
  ]
}

function end() {
  const entry = data.entry
  const now = new Date()
  const kind = ui.run.kind
  const m = mastery(entry)
  const questions = byId(entry)
  const asked = [...ui.results.keys()]
  const missed = asked.filter((id) => ui.run.missed.includes(id))
  const firstTime = asked.length - missed.length
  const today = todaysSession(entry, now)
  const upNext =
    today.state === 'finished'
      ? kind === 'practice'
        ? ''
        : `That was the last session. ${data.item.dueAt ? `The test is ${dayInSentence(dayKey(new Date(data.item.dueAt)), now)}.` : ''}`.trim()
      : `Next session ${dayInSentence(today.session.day > dayKey(now) ? today.session.day : dayKey(new Date(now.getTime() + 86_400_000)), now)}: ${KIND_WORDS[today.session.kind].toLowerCase()}.`
  const topics = [...new Set(asked.map((id) => questions.get(id).topic))].map((topic) => {
    const ids = asked.filter((id) => questions.get(id).topic === topic)
    return { topic, total: ids.length, known: ids.filter((id) => !missed.includes(id)).length }
  })
  return [
    header(),
    el(
      'section',
      { class: 'card study-card', 'aria-labelledby': 'end-title' },
      el('h2', { id: 'end-title', tabindex: -1, 'data-focus': true, text: kind === 'practice' ? 'Practice done' : 'Session done' }),
      // Nothing was asked in this sitting when a session is picked back up with every answer already in.
      !asked.length
        ? null
        : kind === 'mock'
          ? el('p', { class: 'study-known' }, 'Score ', el('strong', { class: 'num', text: String(firstTime) }), ` of ${asked.length}`)
          : el('p', {}, el('span', { class: 'num', text: `${firstTime} of ${asked.length}` }), ' right first time.'),
      kind === 'mock' && topics.length ? topicRows(topics) : null,
      el('p', { class: 'num', text: `Known ${m.known} of ${m.total} in the whole guide.` }),
      upNext ? el('p', { class: 'muted', text: upNext }) : null,
      el('div', { class: 'actions' }, el('button', { class: 'btn primary', type: 'button', 'data-primary': true, text: 'Back to guide', onclick: () => go({ mode: 'home' }) })),
    ),
    kind === 'mock' && missed.length
      ? el(
          'section',
          { class: 'card study-card', 'aria-labelledby': 'missed-title' },
          el('h2', { id: 'missed-title', text: 'What you missed' }),
          el(
            'ol',
            { class: 'study-review' },
            missed.map((id) => {
              const q = questions.get(id)
              const result = ui.results.get(id)
              const yours = result.chosen ?? result.typed
              return el('li', {}, el('p', { class: 'review-prompt', text: q.prompt }), yours ? el('p', { class: 'run-label', text: 'You answered' }) : null, yours ? el('p', { class: 'run-typed', text: yours }) : null, el('p', { class: 'run-label', text: 'Answer' }), el('p', { class: 'run-answer', text: q.answer }), because(q))
            }),
          ),
        )
      : null,
  ]
}

const SCREENS = { nokey: noKey, form, making, error: problem, home, run, mark, end }

// ---- keyboard -----------------------------------------------------------------------

document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.altKey) return
  const typing = ['TEXTAREA', 'INPUT', 'SELECT'].includes(event.target?.tagName)
  const inRun = ui.mode === 'run'
  if (event.key === 'Escape' && inRun) {
    event.preventDefault()
    ui.leaving = !ui.leaving
    render({ focus: !ui.leaving })
    if (ui.leaving) app.querySelector('.run-leave .btn')?.focus()
    return
  }
  if (event.key === 'Enter') {
    // Enter on a button, link or disclosure is that control's own. In a text box it is a new line, unless held with Ctrl or Cmd.
    const own = event.target?.closest?.('button, a, summary')
    if (own || (typing && !(event.metaKey || event.ctrlKey))) return
    const primary = app.querySelector('[data-primary]:not(:disabled)')
    if (!primary) return
    event.preventDefault()
    primary.click()
    return
  }
  if (!inRun || typing || event.metaKey || event.ctrlKey || ui.leaving) return
  const n = Number(event.key)
  if (!Number.isInteger(n) || n < 1) return
  const q = currentQuestion()
  if (!ui.shown && q?.kind === 'choice' && n <= q.options.length) {
    event.preventDefault()
    choose(q.options[n - 1])
    if (ui.run.kind === 'mock') app.querySelectorAll('.run-option')[n - 1]?.focus()
  } else if (ui.shown?.revealed && n <= 2) {
    event.preventDefault()
    selfMark(n === 1)
  }
})

// ---- start --------------------------------------------------------------------------

try {
  applyTheme((await send('get-state'))?.settings)
} catch {
  // No settings to read: the page follows the computer's light or dark mode.
}

/** Load the test and draw it; a load that fails gets its own screen with a way to try again. */
async function openPage(options) {
  try {
    await load()
    ui = { mode: 'home' }
  } catch {
    ui = { mode: 'failed' }
  }
  if (data?.item) document.title = `${data.item.title} · Study guide · Homework Lock`
  render(options)
}
await openPage()

// Another page changed something (a key was added in Settings, the list was refreshed). Not while
// a session or a guide is in progress, and not under someone typing.
onChange(async () => {
  if (ui.mode !== 'home' || asking || document.activeElement?.tagName === 'TEXTAREA') return
  try {
    await load()
    applyTheme((await send('get-state'))?.settings)
  } catch {
    return
  }
  if (ui.mode === 'home') render()
})
