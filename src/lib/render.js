// Building the lists of work that the popup, dashboard and blocked page share.
// All text from Canvas goes in with textContent, never as HTML.

import { GROUPS, groupOf, isDone, ranked, whyImportant } from './lock.js'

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

export function dueLabel(item, group, now = new Date()) {
  if (!item.dueAt) return ''
  const due = new Date(item.dueAt)
  const time = due.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (group === 'Today' || group === 'Tomorrow') return time
  const sameWeek = Math.abs(due - now) < 7 * 86_400_000
  const day = due.toLocaleDateString([], sameWeek && group !== 'Overdue' ? { weekday: 'short' } : { month: 'short', day: 'numeric' })
  return `${day} ${time}`
}

/**
 * A list of work grouped by when it's due.
 * @param {object[]} items
 * @param {{ view: object, onToggle: (item: object, done: boolean) => void, limit?: number, groups?: string[] }} options
 */
export function workList(items, { view, onToggle, limit = Infinity, groups = GROUPS }) {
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
      const meta = [item.course, item.typeLabel, item.points ? `${item.points} pts` : null].filter(Boolean).join(' · ')
      const title = titleOf(item, view)
      list.append(
        el(
          'li',
          { class: [group === 'Overdue' && !done ? 'overdue' : '', done ? 'done' : '', blocking.has(item.id) ? 'counts' : ''].join(' ').trim() },
          checkbox(item, view, done, onToggle),
          el('span', {}, title, el('span', { class: 'meta', text: meta })),
          el('span', { class: 'due', text: dueLabel(item, group, now) }),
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
  const tag = mark ? el('span', { class: `tag ${mark.kind}`, text: mark.kind === 'new' ? 'New' : 'Date changed' }) : null
  const name = item.url
    ? el('a', { class: 'title', href: item.url, target: '_blank', rel: 'noreferrer', text: item.title })
    : el('span', { class: 'title', text: item.title })
  return tag ? el('span', { class: 'title-row' }, name, tag) : name
}

function checkbox(item, view, done, onToggle) {
  const inCanvas = item.status === 'done'
  return el('input', {
    type: 'checkbox',
    checked: done,
    disabled: inCanvas,
    'aria-label': `${item.isTest ? 'Studied for' : 'Done'}: ${item.title}`,
    title: inCanvas ? 'Submitted in Canvas' : item.isTest ? 'Tick when you’ve studied for it today' : 'Tick if you finished it another way (on paper, for example)',
    onchange: (e) => onToggle(item, e.target.checked),
  })
}

/**
 * Open items in one list, most important first, each with the reason it's where it is.
 * @param {object[]} items
 */
export function rankedList(items, { view, onToggle, limit = Infinity }) {
  const now = new Date()
  const order = ranked(items, view.manualDone, now)
  const list = el('ol', { class: 'work ranked' })
  for (const item of order.slice(0, limit)) {
    const why = whyImportant(item, now)
    const meta = [item.course, item.points ? `${item.points} pts` : null].filter(Boolean).join(' · ')
    list.append(
      el(
        'li',
        { class: why === 'Overdue' ? 'overdue' : '' },
        checkbox(item, view, false, onToggle),
        el('span', {}, titleOf(item, view), el('span', { class: 'meta', text: meta })),
        el('span', { class: 'due' }, el('span', { class: 'why', text: why }), item.dueAt ? el('span', { class: 'when', text: dueLabel(item, groupOf(item, now), now) }) : null),
      ),
    )
  }
  return { node: list, shown: Math.min(order.length, limit), total: order.length }
}

/** mm:ss until a time. */
export function timeLeft(until) {
  const seconds = Math.max(0, Math.round((until - Date.now()) / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

/** Keep every [data-until] on the page counting down. Call once per page. */
export function startTicker(onFinish) {
  setInterval(() => {
    for (const node of document.querySelectorAll('[data-until]')) {
      const until = Number(node.dataset.until)
      node.textContent = timeLeft(until)
      if (until <= Date.now() && !node.dataset.fired) {
        node.dataset.fired = '1'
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
    return el(
      'div',
      { class: 'focus running' },
      el('div', {}, el('div', { class: 'focus-label', text: 'Focus time' }), el('div', { class: 'timer', 'data-until': lock.focusUntil, text: timeLeft(lock.focusUntil) })),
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
  return el(
    'div',
    { class: 'focus idle' },
    compact ? null : el('div', {}, el('div', { class: 'focus-label', text: 'Focus time' }), el('p', { class: 'muted', text: `Block your sites for a while, then get a ${view.settings.focusBreakMinutes}-minute break.` })),
    el('div', { class: 'focus-start' }, pick, el('button', { class: 'btn primary', text: 'Start focus', onclick: () => go('start-focus', { minutes: Number(pick.value) }) })),
  )
}

/** The sentence on the lock strip. */
export function lockSentence(view) {
  const n = view.lock.blocking.length
  const things = `${n} thing${n === 1 ? '' : 's'}`
  switch (view.lock.reason) {
    case 'focus':
      return { cls: 'locked', main: 'Focusing', sub: 'your sites are blocked until the timer ends' }
    case 'rest':
      return { cls: 'clear', main: 'On a break', sub: n ? `then ${things} to finish` : 'you earned it' }
    case 'locked':
      return { cls: 'locked', main: 'Locked', sub: `${things} to finish first` }
    case 'pass': {
      const mins = Math.max(1, Math.ceil((view.lock.passUntil - Date.now()) / 60_000))
      return { cls: '', main: 'Let in', sub: `${mins} min left, then ${things} to finish` }
    }
    case 'break': {
      const mins = Math.max(1, Math.ceil((view.lock.breakUntil - Date.now()) / 60_000))
      return { cls: '', main: 'On a break', sub: `${mins} min left, then ${things} to finish` }
    }
    case 'outside-hours':
      return { cls: '', main: 'Unlocked', sub: `outside your lock hours · ${things} still due` }
    case 'off':
      return { cls: '', main: 'Blocking is off', sub: n ? `${things} due` : 'nothing due right now' }
    default:
      return { cls: 'clear', main: 'All clear', sub: 'nothing due right now' }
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
