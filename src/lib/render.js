// Shared UI builders for the popup, dashboard, and blocked page.
// All text from Canvas goes in with textContent, never as HTML.

import { ESTIMATE_CHOICES, GROUPS, repeatLabel, byUrgency, estimate, groupOf, isDone, ranked, urgency, whyImportant } from './lock.js'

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

/** Subtle deterministic course dot color. */
const COURSE_PALETTE = ['#2563eb', '#0d9488', '#7c3aed', '#d97706', '#db2777', '#059669', '#4f46e5']
export function courseColor(name) {
  if (!name) return '#71717a'
  let hash = 0
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0
  return COURSE_PALETTE[hash % COURSE_PALETTE.length]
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

function metaNode(item, extra = []) {
  const parts = []
  if (item.course) {
    parts.push(
      el(
        'span',
        { class: 'course-chip' },
        el('span', { class: 'course-dot', style: `background:${courseColor(item.course)}` }),
        item.course,
      ),
    )
  }
  const tail = [item.isCustom ? null : item.typeLabel, item.repeat ? repeatLabel(item) : null, item.points ? `${item.points} pts` : null, ...extra].filter(Boolean).join(' · ')
  if (tail) parts.push(el('span', { class: 'meta-tail', text: tail }))
  return el('span', { class: 'meta-row' }, parts)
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
    choices.map((m) => el('option', { value: m, selected: m === current, text: minutesLabel(m) })),
  )
}

/**
 * A list of work grouped by when it's due.
 * @param {object[]} items
 */
export function workList(items, { view, onToggle, onDelete, onEstimate, limit = Infinity, groups = GROUPS }) {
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
      const title = titleOf(item, view)
      list.append(
        el(
          'li',
          { class: [group === 'Overdue' && !done ? 'overdue' : '', done ? 'done' : '', blocking.has(item.id) ? 'counts' : ''].join(' ').trim(), 'data-key': item.id },
          checkbox(item, view, done, onToggle),
          el('span', {}, title, metaNode(item, done ? [] : blocksTag(item, view, blocking))),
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

/** The title of an item, linked to Canvas, with a tag if it was just posted or its date moved. */
function titleOf(item, view) {
  const mark = view.fresh?.[item.id]
  const tag = mark
    ? el('span', { class: `tag ${mark.kind}`, text: mark.kind === 'new' ? 'New' : 'Date changed' })
    : item.isCustom
      ? el('span', { class: 'tag custom', text: 'Personal' })
      : null
  const name = item.url
    ? el('a', { class: 'title', href: item.url, target: '_blank', rel: 'noreferrer', text: item.title })
    : el('span', { class: 'title', text: item.title })
  return tag ? el('span', { class: 'title-row' }, name, tag) : name
}

/**
 * The tick box. For homework it means "done" (Canvas ticks it itself when work is handed in);
 * for a test it means "studied today", and says so beside the box rather than in a hover tip.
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
    { class: 'studied-chip', style: 'display:inline-flex;align-items:center;gap:6px;flex:none;font-size:11.5px;color:var(--ink-2);white-space:nowrap;cursor:pointer' },
    box,
    el('span', { 'aria-hidden': 'true', text: 'Studied today' }),
  )
}

/** The words that mark a row as one that keeps the sites blocked. */
function blocksTag(item, view, blocking) {
  return view.settings?.lockEnabled !== false && blocking.has(item.id) ? ['Blocks sites'] : []
}

/**
 * Open items in one list, most important first, each with the reason it's where it is.
 * @param {object[]} items
 */
export function rankedList(items, { view, onToggle, onDelete, onEstimate, limit = Infinity, planIds = null }) {
  const now = new Date()
  const order = ranked(items, view.manualDone, now)
  const blocking = new Set(view.lock.blocking.map((i) => i.id))
  const list = el('ol', { class: 'work ranked' })
  for (const item of order.slice(0, limit)) {
    const why = whyImportant(item, now)
    const showEstimate = onEstimate && (!planIds || planIds.has(item.id))
    list.append(
      el(
        'li',
        { class: [why === 'Overdue' ? 'overdue' : '', blocking.has(item.id) ? 'counts' : ''].join(' ').trim(), 'data-key': item.id },
        checkbox(item, view, false, onToggle),
        el('span', {}, titleOf(item, view), metaNode(item, blocksTag(item, view, blocking))),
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
export function todoList(items, { view, onToggle, onDelete, limit = Infinity }) {
  const now = new Date()
  const order = byUrgency(items, view.manualDone, now)
  const blocking = new Set(view.lock.blocking.map((i) => i.id))
  const list = el('ol', { class: 'work todo' })
  for (const item of order.slice(0, limit)) {
    const level = urgency(item, now)
    const kind = item.isTest && item.typeLabel !== 'Quiz' ? ['Test'] : []
    list.append(
      el(
        'li',
        { 'data-urgency': level, title: URGENCY_WORDS[level], class: blocking.has(item.id) ? 'counts' : null, 'data-key': item.id },
        checkbox(item, view, false, onToggle),
        el('span', {}, titleOf(item, view), metaNode(item, [...kind, ...blocksTag(item, view, blocking)])),
        el(
          'span',
          { class: 'due-col' },
          el('span', { class: 'due' }, el('span', { class: 'why', text: whyImportant(item, now) }), item.dueAt ? el('span', { class: 'when', text: dueLabel(item, groupOf(item, now), now) }) : null),
          item.isCustom && onDelete
            ? el('button', { class: 'del-btn', 'aria-label': `Delete ${item.title}`, title: 'Delete task', text: '×', onclick: () => onDelete(item) })
            : null,
        ),
      ),
    )
  }
  return { node: list, shown: Math.min(order.length, limit), total: order.length }
}

/** Compact list of items completed today (or already submitted in Canvas). */
export function doneList(items, { view, onToggle, onDelete }) {
  const list = el('ul', { class: 'work' })
  for (const item of items) {
    list.append(
      el(
        'li',
        { class: 'done', 'data-key': item.id },
        checkbox(item, view, true, onToggle),
        el('span', {}, titleOf(item, view), metaNode(item, [item.status === 'done' ? 'Submitted in Canvas' : item.isTest ? 'Studied today' : 'Done outside Canvas'])),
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

/** mm:ss until a time. */
export function timeLeft(until) {
  const seconds = Math.max(0, Math.round((until - Date.now()) / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

/** Keep every [data-until] on the page counting down. Call once per page. */
export function startTicker(onFinish, { playSoundOnFinish = () => false } = {}) {
  setInterval(() => {
    for (const node of document.querySelectorAll('[data-until]')) {
      const until = Number(node.dataset.until)
      node.textContent = timeLeft(until)
      const progress = node.dataset.progressId ? document.getElementById(node.dataset.progressId) : null
      if (progress && node.dataset.totalMs) {
        const total = Number(node.dataset.totalMs)
        const pct = Math.max(0, Math.min(100, ((total - Math.max(0, until - Date.now())) / total) * 100))
        progress.style.width = `${pct.toFixed(1)}%`
      }
      if (until <= Date.now() && !node.dataset.fired) {
        node.dataset.fired = '1'
        if (playSoundOnFinish()) playChime()
        setTimeout(onFinish, 600) // let the background worker switch state first
      }
    }
  }, 1000)
}

/** A button that only acts after a visible countdown, which can be cancelled. For "off switches". */
export function slowButton(label, seconds, action, cls = 'btn') {
  const wrap = el('span', { class: 'slow' })
  const idle = () => wrap.replaceChildren(el('button', { class: cls, text: label, onclick: arm }))
  function arm() {
    let left = seconds
    const count = el('strong', { class: 'mono', text: `${left}s` })
    const timer = setInterval(() => {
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

/**
 * The focus-time control: start a session, or see and end the one that's running.
 * @param {{ send: Function, rerender: Function, compact?: boolean }} options
 */
export function focusControl(view, { send, rerender, compact = false }) {
  const lock = view.lock
  const go = async (type, payload) => rerender(await send(type, payload))
  if (lock.reason === 'focus') {
    const totalMs = (view.settings.focusMinutes || 25) * 60_000
    return el(
      'div',
      { class: 'focus running' },
      el(
        'div',
        { style: 'min-width:0;flex:1' },
        el('div', { class: 'focus-label', text: lock.focusTask ? `Focusing · ${lock.focusTask}` : 'Focus session' }),
        el('div', { class: 'timer', 'data-until': lock.focusUntil, 'data-total-ms': totalMs, 'data-progress-id': 'focus-bar', text: timeLeft(lock.focusUntil) }),
        el('div', { class: 'focus-progress' }, el('span', { id: 'focus-bar', style: 'width:12%' })),
      ),
      slowButton('End early', 10, () => go('end-focus'), 'btn small'),
    )
  }
  if (lock.reason === 'rest') {
    return el(
      'div',
      { class: 'focus resting' },
      el('div', {}, el('div', { class: 'focus-label', text: 'Break' }), el('div', { class: 'timer', 'data-until': lock.restUntil, text: timeLeft(lock.restUntil) })),
      el('button', { class: 'btn small', text: 'Skip break', onclick: () => go('end-focus') }),
    )
  }
  const lengths = [...new Set([view.settings.focusMinutes, 15, 25, 45, 60])].sort((a, b) => a - b)
  const pick = el('select', { 'aria-label': 'Focus length' }, lengths.map((m) => el('option', { value: m, selected: m === view.settings.focusMinutes, text: `${m} min` })))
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
      ? el('div', {}, el('div', { class: 'focus-label', text: 'Focus session' }), el('div', { class: 'muted', style: 'font-size:12px', text: `${view.settings.focusBreakMinutes}m break after` }))
      : el('div', {}, el('div', { class: 'focus-label', text: 'Focus session' }), el('p', { class: 'muted', style: 'font-size:12.5px', text: `Blocks distracting sites, then gives a ${view.settings.focusBreakMinutes}-minute break.` })),
    taskPick,
    el(
      'div',
      { class: 'focus-start' },
      pick,
      el('button', {
        class: 'btn primary',
        text: 'Start focus',
        onclick: () => {
          const selected = taskPick?.value ? openTasks.find((t) => t.id === taskPick.value) : null
          go('start-focus', { minutes: Number(pick.value), ...(selected ? { taskId: selected.id, taskTitle: selected.title } : {}) })
        },
      }),
    ),
  )
}

/** The sentence on the lock strip. */
export function lockSentence(view) {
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
      return { cls: 'locked', main: 'Sites blocked', sub: `${things} to finish first` }
    case 'pass': {
      const mins = Math.max(1, Math.ceil((view.lock.passUntil - Date.now()) / 60_000))
      return { cls: '', main: 'Pass', sub: `${mins} min left, then ${things} to finish` }
    }
    case 'break': {
      const mins = Math.max(1, Math.ceil((view.lock.breakUntil - Date.now()) / 60_000))
      return { cls: '', main: 'Pass', sub: `${mins} min left, then ${things} to finish` }
    }
    case 'outside-hours':
      return { cls: '', main: 'Not blocking', sub: `outside your blocking hours · ${things} still due` }
    case 'off':
      return { cls: '', main: 'Not blocking', sub: `turned off in Settings${n ? ` · ${things} due` : ''}` }
    default:
      return { cls: 'clear', main: 'Not blocking', sub: 'nothing due right now' }
  }
}

export function strip(view) {
  const s = lockSentence(view)
  return el('div', { class: `strip ${s.cls}`, role: 'status' }, el('span', { class: 'dot' }), el('span', { text: s.main }), el('span', { class: 'sub', text: s.sub }))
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
