// Shared UI builders for the popup, dashboard, and blocked page.
// All text from Canvas goes in with textContent, never as HTML.

import { ESTIMATE_CHOICES, GROUPS, repeatLabel, byUrgency, estimate, groupOf, hasPassed, isDone, progressPercent, ranked, showsBlocksChip, urgency, whyImportant } from './lock.js'

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue
    if (key === 'class') node.className = value
    else if (key === 'text') node.textContent = value
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value)
    else node.setAttribute(key, value === true ? '' : value)
  }
  for (const child of children.flat()) if (child != null) node.append(child)
  return node
}

/** Apply light / dark / system and the colour theme to documentElement. */
export function applyTheme(settings) {
  const root = document.documentElement
  const theme = settings?.theme
  if (theme === 'light' || theme === 'dark') root.setAttribute('data-theme', theme)
  else root.removeAttribute('data-theme')
  const palette = settings?.palette
  if (palette && palette !== 'paper') root.setAttribute('data-palette', palette)
  else root.removeAttribute('data-palette')
}

// The colours themselves are tokens in ui.css (--c1 to --c7, light and dark), each at least 3:1 against
// what it sits on. They are only ever used where var() works: an inline `background` or `stroke` style.
const COURSE_PALETTE = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)', 'var(--c6)', 'var(--c7)']
const NO_COURSE = 'var(--c-none)'
const orders = new WeakMap() // view -> its course names in order, worked out once per redraw

/**
 * The student's courses by name, A to Z: the classes from Canvas (hidden ones too, so hiding one
 * doesn't recolour the rest) and the categories of their own tasks.
 */
export function courseOrder(view) {
  if (orders.has(view)) return orders.get(view)
  const names = [...(view.courses ?? []).map((c) => c.name), ...(view.items ?? []).map((i) => i.course || 'Personal')]
  const order = [...new Set(names)].sort((a, b) => a.localeCompare(b))
  orders.set(view, order)
  return order
}

/**
 * A course's colour, by its place in that list. The same courses always get the same colours, and no
 * two share one until there are more courses than colours.
 */
export function courseColor(name, view) {
  const place = name && view ? courseOrder(view).indexOf(name) : -1
  return place < 0 ? NO_COURSE : COURSE_PALETTE[place % COURSE_PALETTE.length]
}

/** Soft two-note chime via Web Audio when a focus timer finishes. */
export function playChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const playTone = (freq, start, dur) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(freq, ctx.currentTime + start)
      gain.gain.setValueAtTime(0.001, ctx.currentTime + start)
      gain.gain.exponentialRampToValueAtTime(0.08, ctx.currentTime + start + 0.03)
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + dur)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(ctx.currentTime + start)
      osc.stop(ctx.currentTime + start + dur)
    }
    playTone(587.33, 0, 0.35)
    playTone(880, 0.16, 0.5)
  } catch {
    // ignore audio restrictions
  }
}

export function dueLabel(item, group, now = new Date()) {
  if (!item.dueAt) return ''
  const due = new Date(item.dueAt)
  const time = due.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (group === 'Today' || group === 'Tomorrow') return time
  const sameWeek = Math.abs(due - now) < 7 * 86_400_000
  const day = due.toLocaleDateString([], sameWeek && group !== 'Overdue' ? { weekday: 'short' } : { month: 'short', day: 'numeric' })
  return `${day} ${time}`
}

function metaNode(item, view, extra = []) {
  const parts = []
  if (item.course) {
    parts.push(
      el(
        'span',
        { class: 'course-chip' },
        el('span', { class: 'course-dot', style: `background:${courseColor(item.course, view)}` }),
        item.course,
      ),
    )
  }
  // A test says "Test" once, in place of Canvas's own word for it ("Assignment"); a real quiz stays "Quiz".
  const kind = item.isTest && item.typeLabel !== 'Quiz' ? 'Test' : item.isCustom ? null : item.typeLabel
  const tail = [kind, item.repeat ? repeatLabel(item) : null, item.points ? `${item.points} pts` : null, ...extra].filter(Boolean).join(', ')
  if (tail) parts.push(el('span', { class: 'meta-tail', text: tail }))
  return el('span', { class: 'meta-row' }, parts)
}

/** Whether an item gets the way into a study guide: a test that is still to come and isn't already handed in. */
export function showsStudyGuide(item, now = new Date()) {
  return Boolean(item?.isTest && item.status !== 'done' && !hasPassed(item, now))
}

/** The study page for a test, from any page that sits one folder down in `src/` (dashboard, pop-up). */
export function studyGuideHref(item) {
  return `../study/study.html?item=${encodeURIComponent(item.id)}`
}

export const studyGuideLabel = (item) => `Study guide for ${item.title}`

/**
 * The "Study guide" button on a test's row. `study` is how the page opens it: 'here' (this tab), 'tab'
 * (a new one, for the pop-up, which can't hold a page), or nothing for a list that doesn't offer it.
 * It has no key of its own: the row's `data-key` is how a redraw finds it again.
 */
export function studyLink(item, study, now = new Date(), cls = 'btn small study-link') {
  if (!study || !showsStudyGuide(item, now)) return null
  return el('a', {
    class: cls,
    href: studyGuideHref(item),
    'aria-label': studyGuideLabel(item),
    text: 'Study guide',
    ...(study === 'tab' ? { target: '_blank', rel: 'noopener' } : {}),
  })
}

/**
 * What the blocked page's main button should do for a test, given the worker's `study` view map
 * ({ [itemId]: { state, index, total, kind } }). A test with today's session ready leads to it, a test
 * with no guide leads to making one. Anything else (homework, a session done today or not due yet,
 * every session finished) is null, and the page keeps its usual button. With no map at all (an older
 * worker) nothing is known about guides, so it is null too, rather than offering to make one that exists.
 */
export function studyAction(item, study, now = new Date()) {
  if (!study || !showsStudyGuide(item, now)) return null
  const session = study[item.id]
  if (!session) return { kind: 'make', label: 'Make a study guide', href: studyGuideHref(item) }
  if (session.state === 'ready') return { kind: 'session', label: 'Start today’s study session', href: studyGuideHref(item) }
  return null
}

function estimateSelect(item, view, onEstimate) {
  if (!onEstimate) return null
  const current = estimate(item, view.estimates)
  const choices = [...new Set([...ESTIMATE_CHOICES, current])].sort((a, b) => a - b)
  return el(
    'select',
    {
      class: 'estimate-pill',
      'aria-label': `Time for ${item.title}`,
      onchange: (e) => onEstimate(item, Number(e.target.value)),
    },
    choices.map((m) => el('option', { value: m, selected: m === current, text: `Takes ${minutesLabel(m)}` })),
  )
}

/**
 * A list of work grouped by when it's due.
 * @param {object[]} items
 */
export function workList(items, { view, onToggle, onDelete, onEstimate, study = null, limit = Infinity, groups = GROUPS }) {
  const now = new Date()
  const blocking = new Set(view.lock.blocking.map((i) => i.id))
  const frag = document.createDocumentFragment()
  let shown = 0
  for (const group of groups) {
    const inGroup = items.filter((item) => groupOf(item, now) === group)
    if (!inGroup.length || shown >= limit) continue
    frag.append(el('div', { class: `group-label${group === 'Overdue' ? ' overdue' : ''}`, text: group }))
    const list = el('ul', { class: 'work' })
    for (const item of inGroup) {
      if (shown >= limit) break
      shown++
      const done = isDone(item, view.manualDone, now)
      const title = titleOf(item, view, done ? null : blocksChip(item, view, blocking))
      list.append(
        el(
          'li',
          { class: [group === 'Overdue' && !done ? 'overdue' : '', done ? 'done' : '', blocking.has(item.id) ? 'counts' : ''].join(' ').trim(), 'data-key': item.id },
          checkbox(item, view, done, onToggle),
          el('span', {}, title, metaNode(item, view)),
          studyLink(item, study, now),
          el(
            'span',
            { class: 'due-col' },
            onEstimate && !done ? estimateSelect(item, view, onEstimate) : null,
            el('span', { class: 'due', text: dueLabel(item, group, now) }),
            item.isCustom && onDelete
              ? el('button', { class: 'del-btn', 'aria-label': `Delete ${item.title}`, title: 'Delete task', text: '×', onclick: () => onDelete(item) })
              : null,
          ),
        ),
      )
    }
    frag.append(list)
  }
  return { node: frag, shown, total: items.filter((i) => groups.includes(groupOf(i, now))).length }
}

/** The title of an item, linked to Canvas, with a tag if it was just posted or its date moved, and the "Blocks sites" chip. */
function titleOf(item, view, chip = null) {
  const mark = view.fresh?.[item.id]
  const tag = mark
    ? el('span', { class: `tag ${mark.kind}`, text: mark.kind === 'new' ? 'New' : 'Date changed' })
    : item.isCustom
      ? el('span', { class: 'tag custom', text: 'Personal' })
      : null
  const name = item.url
    ? el('a', { class: 'title', href: item.url, target: '_blank', rel: 'noreferrer', text: item.title })
    : el('span', { class: 'title', text: item.title })
  return tag || chip ? el('span', { class: 'title-row' }, name, tag, chip) : name
}

/**
 * The tick box. For homework it means "done" (Canvas ticks it itself when work is handed in);
 * for a test it means "studied today", and says so under the title (placed there by CSS) rather than in a hover tip.
 */
function checkbox(item, view, done, onToggle) {
  const box = el('input', {
    type: 'checkbox',
    checked: done,
    'aria-label': `${item.isTest ? 'Studied today' : 'Mark done'}: ${item.title}`,
    onchange: (e) => onToggle(item, e.target.checked, e.target),
  })
  if (!item.isTest || done) return box
  return el(
    'label',
    { class: 'studied-chip' },
    box,
    el('span', { class: 'studied-text', 'aria-hidden': 'true', text: 'Tick when you’ve studied today' }),
  )
}

/** A small padlock, drawn rather than typed so it looks the same everywhere. Decoration only. */
function lockGlyph() {
  const NS = 'http://www.w3.org/2000/svg'
  const shape = (tag, attrs) => {
    const node = document.createElementNS(NS, tag)
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
    return node
  }
  const svg = shape('svg', { viewBox: '0 0 24 24', width: 11, height: 11, fill: 'none', stroke: 'currentColor', 'stroke-width': 2.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })
  svg.append(shape('rect', { x: 4, y: 11, width: 16, height: 10, rx: 2 }), shape('path', { d: 'M8 11V7a4 4 0 0 1 8 0v4' }))
  return svg
}

/** The chip that marks a row as one that keeps the sites blocked. Nothing when it doesn't. */
function blocksChip(item, view, blocking) {
  if ((view.allowedCount === 0 && !view.partialSites?.length) || !showsBlocksChip(item, view, blocking)) return null
  return el('span', { class: 'blocks-chip' }, lockGlyph(), 'Blocks sites')
}

/** The words on a row's chip: always when it's due. What it's worth is already in the line under the title. */
function dueWords(item, now) {
  return whyImportant({ ...item, points: 0 }, now)
}

/**
 * Open items in one list, most important first, each with the reason it's where it is.
 * @param {object[]} items
 */
export function rankedList(items, { view, onToggle, onDelete, onEstimate, study = null, limit = Infinity, planIds = null }) {
  const now = new Date()
  const order = ranked(items, view.manualDone, now)
  const blocking = new Set(view.lock.blocking.map((i) => i.id))
  const list = el('ol', { class: 'work ranked' })
  for (const item of order.slice(0, limit)) {
    const why = dueWords(item, now)
    const showEstimate = onEstimate && (!planIds || planIds.has(item.id))
    list.append(
      el(
        'li',
        { class: [why === 'Overdue' ? 'overdue' : '', blocking.has(item.id) ? 'counts' : ''].join(' ').trim(), 'data-key': item.id },
        checkbox(item, view, false, onToggle),
        el('span', {}, titleOf(item, view, blocksChip(item, view, blocking)), metaNode(item, view)),
        studyLink(item, study, now),
        el(
          'span',
          { class: 'due-col' },
          showEstimate ? estimateSelect(item, view, onEstimate) : null,
          el('span', { class: 'due' }, el('span', { class: 'why', text: why }), item.dueAt ? el('span', { class: 'when', text: dueLabel(item, groupOf(item, now), now) }) : null),
          item.isCustom && onDelete
            ? el('button', { class: 'del-btn', 'aria-label': `Delete ${item.title}`, title: 'Delete task', text: '×', onclick: () => onDelete(item) })
            : null,
        ),
      ),
    )
  }
  return { node: list, shown: Math.min(order.length, limit), total: order.length }
}

const URGENCY_WORDS = ['Plenty of time', 'This week', 'Coming up', 'Soon', 'Now']

/**
 * Everything still to do in one list, most urgent first. Each row is coloured from green (plenty of
 * time) to red (due now); the words on the row say the same thing, so colour is never the only cue.
 * @param {object[]} items
 */
export function todoList(items, { view, onToggle, onDelete, study = null, limit = Infinity }) {
  const now = new Date()
  const order = byUrgency(items, view.manualDone, now)
  const blocking = new Set(view.lock.blocking.map((i) => i.id))
  const list = el('ol', { class: 'work todo' })
  for (const item of order.slice(0, limit)) {
    const level = urgency(item, now)
    list.append(
      el(
        'li',
        { 'data-urgency': level, title: URGENCY_WORDS[level], class: blocking.has(item.id) ? 'counts' : null, 'data-key': item.id },
        checkbox(item, view, false, onToggle),
        el('span', {}, titleOf(item, view, blocksChip(item, view, blocking)), metaNode(item, view)),
        studyLink(item, study, now),
        el(
          'span',
          { class: 'due-col' },
          el('span', { class: 'due' }, el('span', { class: 'why', text: dueWords(item, now) }), item.dueAt ? el('span', { class: 'when', text: dueLabel(item, groupOf(item, now), now) }) : null),
          item.isCustom && onDelete
            ? el('button', { class: 'del-btn', 'aria-label': `Delete ${item.title}`, title: 'Delete task', text: '×', onclick: () => onDelete(item) })
            : null,
        ),
      ),
    )
  }
  return { node: list, shown: Math.min(order.length, limit), total: order.length }
}

/**
 * The to-do list grouped by when each thing is due (Overdue, Today, Tomorrow, This week, Later), each group
 * with a heading in its urgency colour and a count, most urgent first inside it. `limit` caps the rows across
 * all groups (the pop-up shows a few); `total` is how many there are in all.
 */
export function groupedTodo(items, { view, onToggle, onDelete, study = null, limit = Infinity }) {
  const now = new Date()
  let left = limit
  let total = 0
  const groups = []
  for (const name of GROUPS) {
    const list = todoList(
      items.filter((i) => groupOf(i, now) === name),
      { view, onToggle, onDelete, study, limit: Math.max(left, 0) },
    )
    total += list.total
    if (!list.shown) continue
    left -= list.shown
    groups.push(
      el(
        'section',
        { class: 'todo-group', 'data-group': name, 'aria-label': `${name}, ${list.total}` },
        el('h3', { class: 'group-head' }, el('span', { class: 'group-dot', 'aria-hidden': 'true' }), el('span', { text: name }), el('span', { class: 'group-count', text: String(list.total) }), groups.length ? null : el('span', { class: 'next-work', text: 'Start here' })),
        list.node,
      ),
    )
  }
  const shown = Math.min(total, limit)
  return { node: el('div', { class: 'todo-groups' }, groups), shown, total }
}

/** Compact list of items completed today (or already submitted in Canvas). */
export function doneList(items, { view, onToggle, onDelete, study = null }) {
  const now = new Date()
  const list = el('ul', { class: 'work' })
  for (const item of items) {
    list.append(
      el(
        'li',
        { class: 'done', 'data-key': item.id },
        checkbox(item, view, true, onToggle),
        el('span', {}, titleOf(item, view), metaNode(item, view, [item.status === 'done' ? 'Submitted in Canvas' : item.isTest ? 'Studied today' : 'Done outside Canvas'])),
        studyLink(item, study, now),
        el(
          'span',
          { class: 'due-col' },
          item.isCustom && onDelete
            ? el('button', { class: 'del-btn', 'aria-label': `Delete ${item.title}`, title: 'Delete task', text: '×', onclick: () => onDelete(item) })
            : null,
        ),
      ),
    )
  }
  return list
}

/**
 * How far through a countdown we are, as a CSS transform: the bar is full width and scaled from its left edge.
 * The ticker and the first paint share this so the bar never jumps.
 */
function progressScale(until, totalMs) {
  return `scaleX(${(progressPercent(until, totalMs, Date.now()) / 100).toFixed(3)})`
}

/** mm:ss until a time. */
export function timeLeft(until) {
  const seconds = Math.max(0, Math.round((until - Date.now()) / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

/**
 * Keep every [data-until] on the page counting down. Call once per page; it returns a function to call
 * after each redraw, since a redraw may have added a countdown.
 *
 * The clock only runs while there is something to count and someone to see it. With no countdown left
 * it stops. In a hidden tab it stops too, apart from one wake-up at the moment the next countdown ends,
 * so the chime and the change of state still come on time; back in view it catches up at once.
 */
export function startTicker(onFinish, { playSoundOnFinish = () => false } = {}) {
  let every = null // the once-a-second clock, while the tab is in view
  let atEnd = null // the single wake-up, while it is hidden
  const stop = () => {
    clearInterval(every)
    clearTimeout(atEnd)
    every = atEnd = null
  }
  /** Paint every countdown once. Returns when the next one ends, or null when none is still running. */
  const tick = () => {
    const now = Date.now()
    let next = null
    for (const node of document.querySelectorAll('[data-until]')) {
      const until = Number(node.dataset.until)
      node.textContent = timeLeft(until)
      const progress = node.dataset.progressId ? document.getElementById(node.dataset.progressId) : null
      if (progress && node.dataset.totalMs) progress.style.transform = progressScale(until, Number(node.dataset.totalMs))
      if (until > now) next = Math.min(next ?? until, until)
      else if (!node.dataset.fired) {
        node.dataset.fired = '1'
        if (playSoundOnFinish()) playChime()
        setTimeout(onFinish, 600) // let the background worker switch state first
      }
    }
    return next
  }
  const wake = () => {
    const next = tick()
    if (next === null) return stop()
    if (document.hidden) {
      clearInterval(every)
      clearTimeout(atEnd)
      every = null
      atEnd = setTimeout(wake, next - Date.now())
    } else {
      clearTimeout(atEnd)
      atEnd = null
      // Each tick paints, and stops the clock once the last countdown has run out.
      every ??= setInterval(() => tick() === null && stop(), 1000)
    }
  }
  document.addEventListener('visibilitychange', wake)
  wake()
  return wake
}

/** A button that only acts after a visible countdown, which can be cancelled. For "off switches". */
export function slowButton(label, seconds, action, cls = 'btn') {
  const wrap = el('span', { class: 'slow' })
  const idle = () => wrap.replaceChildren(el('button', { class: cls, text: label, onclick: arm }))
  function arm() {
    let left = seconds
    const count = el('strong', { class: 'mono', text: `${left}s` })
    const timer = setInterval(() => {
      // A redraw can remove “Never mind”. Never fire a hidden countdown.
      if (!count.isConnected) return clearInterval(timer)
      left -= 1
      count.textContent = `${left}s`
      if (left <= 0) {
        clearInterval(timer)
        action()
      }
    }, 1000)
    wrap.replaceChildren(
      el('span', { class: 'muted' }, `${label} in `, count, ' '),
      el('button', { class: 'btn small', text: 'Never mind', onclick: () => { clearInterval(timer); idle() } }),
    )
  }
  idle()
  return wrap
}

/** The "how long" menu for a new focus session: the usual lengths plus the student's own default, which starts picked. */
export function focusLengthPicker(view) {
  const lengths = [...new Set([view.settings.focusMinutes, 15, 25, 45, 60])].sort((a, b) => a - b)
  return el('select', { 'aria-label': 'Focus length' }, lengths.map((m) => el('option', { value: m, selected: m === view.settings.focusMinutes, text: `${m} min` })))
}

/**
 * The focus-time control: start a session, or see and end the one that's running.
 * @param {{ send: Function, rerender: Function, compact?: boolean }} options
 */
export function focusControl(view, { send, rerender, compact = false }) {
  const lock = view.lock
  const go = async (type, payload) => rerender(await send(type, payload))
  if (lock.reason === 'focus') {
    // This session's own length, not the default one: a 60 minute session fills over 60 minutes.
    const totalMs = lock.focusTotalMs || (view.settings.focusMinutes || 25) * 60_000
    return el(
      'div',
      { class: 'focus running' },
      el(
        'div',
        { style: 'min-width:0;flex:1' },
        el('div', { class: 'focus-label', text: lock.focusTask ? `Focusing on ${lock.focusTask}` : 'Focus session' }),
        el('div', { class: 'timer', 'data-until': lock.focusUntil, 'data-total-ms': totalMs, 'data-progress-id': 'focus-bar', text: timeLeft(lock.focusUntil) }),
        el('div', { class: 'focus-progress' }, el('span', { id: 'focus-bar', style: `transform:${progressScale(lock.focusUntil, totalMs)}` })),
      ),
      slowButton('End early', 10, () => go('end-focus', { deadline: lock.focusUntil }), 'btn small'),
    )
  }
  if (lock.reason === 'rest') {
    return el(
      'div',
      { class: 'focus resting' },
      el('div', {}, el('div', { class: 'focus-label', text: 'Break' }), el('div', { class: 'timer', 'data-until': lock.restUntil, text: timeLeft(lock.restUntil) })),
      el('button', { class: 'btn small', text: 'Skip break', onclick: () => go('end-focus', { restUntil: lock.restUntil }) }),
    )
  }
  const pick = focusLengthPicker(view)
  const openTasks = ranked(view.items, view.manualDone, new Date())
  const taskPick =
    !compact && openTasks.length
      ? el(
          'select',
          { 'aria-label': 'Focus on task', class: 'focus-task-select' },
          el('option', { value: '', text: 'Focus on any work…' }),
          openTasks.slice(0, 6).map((t) => el('option', { value: t.id, text: t.title })),
        )
      : null

  return el(
    'div',
    { class: 'focus idle' },
    compact
      ? el('div', {}, el('div', { class: 'focus-label', text: 'Focus session' }), el('div', { class: 'muted', style: 'font-size:12px', text: `then a ${view.settings.focusBreakMinutes} min break` }))
      : el('div', {}, el('div', { class: 'focus-label', text: 'Focus session' }), el('p', { class: 'muted', style: 'font-size:12.5px', text: `A ${view.settings.focusBreakMinutes} min break follows the timer.` })),
    taskPick,
    el(
      'div',
      { class: 'focus-start' },
      pick,
      el('button', {
        // On sample data the banner's Connect Canvas is the one main button.
        class: view.demo ? 'btn' : 'btn primary',
        text: 'Start focus',
        onclick: () => {
          const selected = taskPick?.value ? openTasks.find((t) => t.id === taskPick.value) : null
          go('start-focus', { minutes: Number(pick.value), ...(selected ? { taskId: selected.id, taskTitle: selected.title } : {}) })
        },
      }),
    ),
  )
}

/**
 * The item a focus session is about, or null. By its id when the view carries one, otherwise by its
 * title, and then only when exactly one item has that title: a guess between two is worse than none.
 */
export function focusItem(view) {
  const title = view.lock?.focusTask
  if (!title) return null
  const items = view.items ?? []
  const id = view.lock.focusTaskId
  if (id != null) return items.find((item) => item.id === id) ?? null
  const named = items.filter((item) => item.title === title)
  return named.length === 1 ? named[0] : null
}

/** The sentence on the lock strip. */
export function lockSentence(view) {
  if (view.lock.passSite) {
    const mins = Math.max(1, Math.ceil((view.lock.passUntil - Date.now()) / 60_000))
    return { cls: '', main: `Pass for ${view.lock.passSite}`, sub: `${mins} min left` }
  }
  if (view.demo && view.lock.reason === 'focus') return { cls: 'focusing', main: 'Preview', sub: 'no sites are blocked' }
  if (view.lock.locked && view.partialSites?.length) {
    return { cls: 'locked', main: 'Partially blocking', sub: 'only where Chrome allows access' }
  }
  if (view.lock.locked && view.allowedCount === 0) {
    return { cls: '', main: 'Not blocking', sub: view.settings.sites.length ? 'Chrome permission needed' : 'add sites in Settings' }
  }
  if (view.lock.locked && view.missingSites?.length) {
    return { cls: 'locked', main: `${view.allowedCount} of ${view.settings.sites.length} sites blocked`, sub: 'finish setup for the rest' }
  }
  const n = view.lock.blocking.length
  const things = `${n} thing${n === 1 ? '' : 's'}`
  switch (view.lock.reason) {
    case 'focus':
      return { cls: 'focusing', main: 'Focusing', sub: 'sites blocked until timer ends' }
    case 'rest':
      return { cls: 'clear', main: 'On a break', sub: n ? `then ${things} to finish` : 'you earned it' }
    case 'schedule': {
      const until = new Date(view.lock.scheduleUntil).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      return { cls: 'focusing', main: 'Blocked hours', sub: `sites blocked until ${until}` }
    }
    case 'locked':
      // Sample data blocks nothing, so the strip says what would happen rather than what is happening.
      if (view.demo) return { cls: 'locked', main: 'Preview', sub: `sites would be blocked until you finish ${things}` }
      return { cls: 'locked', main: 'Sites blocked', sub: `${things} to finish first` }
    case 'pass': {
      const mins = Math.max(1, Math.ceil((view.lock.passUntil - Date.now()) / 60_000))
      return { cls: '', main: 'Pass', sub: `${mins} min left, then ${things} to finish` }
    }
    case 'break': {
      const mins = Math.max(1, Math.ceil((view.lock.breakUntil - Date.now()) / 60_000))
      return { cls: '', main: 'All-sites break', sub: `${mins} min left, then ${things} to finish` }
    }
    case 'outside-hours':
      return { cls: '', main: 'Not blocking', sub: `outside your blocking hours, ${things} still due` }
    case 'off':
      return { cls: '', main: 'Not blocking', sub: `turned off in Settings${n ? `, ${things} due` : ''}` }
    default:
      return { cls: 'clear', main: 'Not blocking', sub: 'nothing due right now' }
  }
}

export function strip(view) {
  const s = lockSentence(view)
  return el('div', { class: `strip ${s.cls}`, role: 'status' }, el('span', { class: 'dot' }), el('span', { class: 'strip-text' }, el('span', { text: s.main }), ' ', el('span', { class: 'sub', text: s.sub })))
}

export function firstName(canvas) {
  return (canvas?.shortName || canvas?.name || '').trim().split(/\s+/)[0] || 'there'
}

/** "45 min", "2 h", "2 h 10 min". */
export function minutesLabel(minutes) {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return [h ? `${h} h` : null, m || !h ? `${m} min` : null].filter(Boolean).join(' ')
}
