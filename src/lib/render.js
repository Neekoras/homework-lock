// Building the lists of work that the popup, dashboard and blocked page share.
// All text from Canvas goes in with textContent, never as HTML.

import { GROUPS, groupOf, isDone } from './lock.js'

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
      const inCanvas = item.status === 'done'
      const meta = [item.course, item.typeLabel, item.points ? `${item.points} pts` : null].filter(Boolean).join(' · ')
      const title = item.url
        ? el('a', { class: 'title', href: item.url, target: '_blank', rel: 'noreferrer', text: item.title })
        : el('span', { class: 'title', text: item.title })
      list.append(
        el(
          'li',
          { class: [group === 'Overdue' && !done ? 'overdue' : '', done ? 'done' : '', blocking.has(item.id) ? 'counts' : ''].join(' ').trim() },
          el('input', {
            type: 'checkbox',
            checked: done,
            disabled: inCanvas,
            'aria-label': `${item.isTest ? 'Studied for' : 'Done'}: ${item.title}`,
            title: inCanvas ? 'Submitted in Canvas' : item.isTest ? 'Tick when you’ve studied for it today' : 'Tick if you finished it another way (on paper, for example)',
            onchange: (e) => onToggle(item, e.target.checked),
          }),
          el('span', {}, title, el('span', { class: 'meta', text: meta })),
          el('span', { class: 'due', text: dueLabel(item, group, now) }),
        ),
      )
    }
    frag.append(list)
  }
  return { node: frag, shown, total: items.filter((i) => groups.includes(groupOf(i, now))).length }
}

/** The sentence on the lock strip. */
export function lockSentence(view) {
  const n = view.lock.blocking.length
  const things = `${n} thing${n === 1 ? '' : 's'}`
  switch (view.lock.reason) {
    case 'locked':
      return { cls: 'locked', main: 'Locked', sub: `${things} to finish first` }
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
