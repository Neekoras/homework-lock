import { hasOrigins, onChange, requestOrigins, send } from '../lib/bridge.js'
import { ESTIMATE_CHOICES, REPEATS, SITE_PRESETS, cleanSite, groupOf, isDone } from '../lib/lock.js'
import {
  applyTheme,
  courseColor,
  doneList,
  dueLabel,
  el,
  firstName,
  focusControl,
  minutesLabel,
  startTicker,
  strip,
  todoList,
  workList,
} from '../lib/render.js'
import { normalizeBaseUrl } from '../lib/canvas.js'
import { confetti } from '../lib/confetti.js'
import { canvasOrigin, siteOrigins } from '../lib/store.js'

const app = document.getElementById('app')
let savedFlash = null
let showAddTask = false
let animateNext = true // play the entrance once per page load or tab change, not on every redraw
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
let showDoneToday = false
let courseFilter = 'all'
let upcomingMode = 'days' // 'days' | 'course'
let latestTheme = 'system'
let latestSound = true

function lockSvg() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', '18')
  svg.setAttribute('height', '18')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '2')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
  rect.setAttribute('x', '4')
  rect.setAttribute('y', '11')
  rect.setAttribute('width', '16')
  rect.setAttribute('height', '10')
  rect.setAttribute('rx', '2')
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', 'M8 11V7a4 4 0 0 1 8 0v4')
  const keyhole = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
  keyhole.setAttribute('cx', '12')
  keyhole.setAttribute('cy', '16')
  keyhole.setAttribute('r', '1.25')
  keyhole.setAttribute('fill', 'currentColor')
  keyhole.setAttribute('stroke', 'none')
  svg.append(rect, path, keyhole)
  return svg
}

async function render(view) {
  if (!view || view.forceRenderOnly) view = { ...(await send('get-state')), forceRender: Boolean(view?.forceRenderOnly) }
  latestTheme = view.settings?.theme ?? 'system'
  latestSound = view.settings?.focusSound !== false
  applyTheme(latestTheme)
  // Don't redraw under someone typing in a settings or add-task field.
  const active = document.activeElement
  if (active && app.contains(active) && ['INPUT', 'SELECT'].includes(active.tagName) && active.type !== 'checkbox' && !view.forceRender) return
  const page = view.connected ? await dashboard(view) : connect(view)
  app.classList.toggle('enter', animateNext)
  animateNext = false
  app.replaceChildren(page)
  const dialog = app.querySelector('dialog.task-dialog')
  if (dialog) {
    dialog.showModal()
    dialog.querySelector('input')?.focus()
  }
}

// ---- connecting -------------------------------------------------------------

function connect(view, message = null) {
  const address = el('input', { type: 'text', placeholder: 'school.instructure.com', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Your school’s Canvas address' })
  const token = el('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Access token (optional)' })
  const error = el('p', { class: 'error', role: 'alert', text: message ?? '' })
  const button = el('button', { class: 'btn primary', type: 'submit', text: 'Connect Canvas' })

  const form = el(
    'form',
    {
      class: 'card connect',
      onsubmit: async (e) => {
        e.preventDefault()
        error.textContent = ''
        let baseUrl
        try {
          baseUrl = normalizeBaseUrl(address.value)
        } catch (err) {
          error.textContent = err.message
          return
        }
        // Chrome only lets an extension read a site the student has approved, and only asks from a click.
        const allowed = await requestOrigins([canvasOrigin(baseUrl)])
        if (!allowed) {
          error.textContent = 'Homework Lock needs permission to read your Canvas site. Choose Allow when Chrome asks.'
          return
        }
        button.disabled = true
        button.textContent = 'Connecting…'
        const result = await send('connect', { url: baseUrl, token: token.value.trim() })
        if (result.error) {
          button.disabled = false
          button.textContent = 'Connect Canvas'
          error.textContent = result.error
          if (result.kind === 'login') error.append(' ', el('a', { href: baseUrl, target: '_blank', rel: 'noreferrer', text: 'Open Canvas to log in' }), '.')
          return
        }
        render({ ...result, forceRender: true })
      },
    },
    el('div', { class: 'brand' }, el('div', { class: 'brand-mark' }, lockSvg()), el('h1', { text: 'Connect your Canvas' })),
    el('p', { class: 'muted', text: 'Homework Lock uses the Canvas login you already have in this browser. There’s no password or key to enter.' }),
    el('label', { class: 'field' }, el('span', { text: 'Your school’s Canvas address' }), address),
    el('ol', {}, el('li', { text: 'Log in to Canvas in this browser, if you aren’t already.' }), el('li', { text: 'Paste the address from the address bar here. A course or login link works too.' }), el('li', { text: 'Choose Allow when Chrome asks to let Homework Lock read that site.' })),
    error,
    button,
    el(
      'details',
      {},
      el('summary', { text: 'It says I’m not logged in, but I am' }),
      el('p', { class: 'muted', text: 'Some schools sign you in on a different address. You can use an access token instead: in Canvas, open Account, then Settings, then New Access Token.' }),
      el('label', { class: 'field' }, el('span', { text: 'Access token (optional)' }), token),
    ),
    el('p', { class: 'muted', text: 'It only reads your name, classes and due dates. It never submits or changes anything, and nothing leaves your browser.' }),
  )
  void view
  return form
}

// ---- the dashboard ------------------------------------------------------------

const validTabs = new Set(['overview', 'upcoming', 'courses', 'settings'])
const initialHash = location.hash.slice(1)
let tab = validTabs.has(initialHash) ? initialHash : 'overview'

async function dashboard(view) {
  const refresh = el('button', {
    class: 'btn',
    text: 'Refresh',
    onclick: async () => {
      refresh.textContent = 'Refreshing…'
      render({ ...(await send('refresh')), forceRender: true })
    },
  })
  const pick = (name) => () => {
    animateNext = tab !== name
    tab = name
    history.replaceState(null, '', name === 'overview' ? '#' : `#${name}`)
    render({ ...view, forceRender: true })
  }

  return el(
    'div',
    {},
    el(
      'header',
      { class: 'topbar' },
      el(
        'div',
        { class: 'brand' },
        el('div', { class: 'brand-mark' }, lockSvg()),
        el('div', {}, el('h1', { text: `Hello, ${firstName(view.canvas)}` }), el('p', { class: 'muted', text: summary(view) })),
      ),
      el(
        'div',
        { class: 'top-actions' },
        el(
          'nav',
          { class: 'tabs', role: 'tablist', 'aria-label': 'Dashboard sections' },
          el('button', { role: 'tab', 'aria-selected': String(tab === 'overview'), onclick: pick('overview'), text: 'To do' }),
          el('button', { role: 'tab', 'aria-selected': String(tab === 'upcoming'), onclick: pick('upcoming'), text: 'Upcoming' }),
          el('button', { role: 'tab', 'aria-selected': String(tab === 'courses'), onclick: pick('courses'), text: 'Courses' }),
          el('button', { role: 'tab', 'aria-selected': String(tab === 'settings'), onclick: pick('settings'), text: 'Settings' }),
        ),
        el('button', {
          class: 'btn',
          text: '+ New task',
          onclick: () => {
            showAddTask = !showAddTask
            render({ ...view, forceRender: true })
          },
        }),
        refresh,
      ),
    ),
    view.lastError ? el('p', { class: 'notice', role: 'alert', text: view.lastError.message }) : null,
    addTaskPanel(view, (next) => render({ ...next, forceRender: true })),
    tab === 'settings' ? await settingsView(view) : tab === 'upcoming' ? upcomingView(view) : tab === 'courses' ? coursesView(view) : overview(view),
  )
}

/** The New task pop-up: a dialog in the middle of the screen, reachable from every tab. */
function addTaskPanel(view, rerender) {
  if (!showAddTask) return null
  const title = el('input', { type: 'text', placeholder: 'e.g. Do the dishes', 'aria-label': 'Task title', autofocus: true })
  const courseNames = [...new Set(view.courses.filter((c) => !c.muted).map((c) => c.name))]
  const course = el('input', { type: 'text', list: 'course-options', placeholder: 'Personal', 'aria-label': 'Course or category' })
  const datalist = el('datalist', { id: 'course-options' }, courseNames.map((n) => el('option', { value: n })))
  const due = el('input', { type: 'datetime-local', 'aria-label': 'Due date' })
  const est = el(
    'select',
    { 'aria-label': 'Estimated time' },
    ESTIMATE_CHOICES.map((m) => el('option', { value: m, selected: m === 30, text: minutesLabel(m) })),
  )
  // Custom repeat: the days of the week it comes round on.
  const days = new Set()
  const dayPicker = el(
    'div',
    { class: 'days', role: 'group', 'aria-label': 'Repeat on', hidden: true },
    DAY_NAMES.map((name, day) =>
      el('button', {
        type: 'button',
        class: 'day',
        'aria-pressed': 'false',
        'aria-label': name,
        title: name,
        text: name.slice(0, 2),
        onclick: (e) => {
          days.has(day) ? days.delete(day) : days.add(day)
          e.currentTarget.setAttribute('aria-pressed', String(days.has(day)))
          err.textContent = ''
        },
      }),
    ),
  )
  const repeat = el(
    'select',
    { 'aria-label': 'Repeats', onchange: (e) => { dayPicker.hidden = e.target.value !== 'custom' } },
    el('option', { value: '', text: 'Doesn’t repeat' }),
    Object.entries(REPEATS).map(([value, text]) => el('option', { value, text })),
  )
  const isTest = el('input', { type: 'checkbox' })
  const err = el('span', { class: 'error', role: 'alert' })
  const close = () => {
    showAddTask = false
    rerender(view)
  }

  const form = el(
    'form',
    {
      method: 'dialog',
      class: 'task-form',
      onsubmit: async (e) => {
        e.preventDefault()
        if (!title.value.trim()) return void (err.textContent = 'Enter a task title.')
        if (repeat.value && !due.value) return void (err.textContent = 'Pick the first date and time for a repeating task.')
        if (repeat.value === 'custom' && !days.size) return void (err.textContent = 'Pick at least one day.')
        const dueIso = due.value ? new Date(due.value).toISOString() : null
        showAddTask = false
        rerender(await send('add-task', { title: title.value.trim(), course: course.value.trim(), dueAt: dueIso, isTest: isTest.checked, estimateMinutes: Number(est.value), repeat: repeat.value || null, repeatDays: [...days] }))
      },
    },
    datalist,
    el('div', { class: 'task-form-head' }, el('h2', { id: 'task-dialog-title', text: 'New task' }), el('button', { type: 'button', class: 'del-btn', 'aria-label': 'Close', text: '×', onclick: close })),
    el('label', { class: 'field' }, el('span', { text: 'Task' }), title),
    el(
      'div',
      { class: 'row' },
      el('label', { class: 'field' }, el('span', { text: 'Class (optional)' }), course),
      el('label', { class: 'field' }, el('span', { text: 'Estimate' }), est),
    ),
    el(
      'div',
      { class: 'row' },
      el('label', { class: 'field' }, el('span', { text: 'When (optional)' }), due),
      el('label', { class: 'field' }, el('span', { text: 'Repeats' }), repeat),
    ),
    dayPicker,
    el('label', { class: 'check' }, isTest, 'Treat as test / study session'),
    err,
    el('div', { class: 'task-form-foot' }, el('button', { type: 'button', class: 'btn', text: 'Cancel', onclick: close }), el('button', { class: 'btn primary', type: 'submit', text: 'Save task' })),
  )
  const dialog = el('dialog', { class: 'task-dialog', 'aria-labelledby': 'task-dialog-title' }, form)
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); close() }) // Esc
  dialog.addEventListener('click', (e) => { if (e.target === dialog) close() }) // the dimmed area around it
  return dialog
}

function overview(view) {
  const rerender = (next) => render({ ...next, forceRender: true })
  const toggle = async (item, done, box) => {
    const row = done ? box?.closest('ol.todo > li') : null
    if (row && !calm.matches) {
      // The tick pops and throws confetti while a line draws through the title and the row turns green.
      // Then the row slides out to the right as its space closes, so the rows below glide up.
      // Finishing the last thing on the list gets a bigger burst.
      const last = row.parentElement.children.length === 1
      const at = box.getBoundingClientRect()
      box.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.25, 1.15)' }, { transform: 'scale(1)' }], { duration: 160, easing: 'ease-out' })
      confetti(at.left + at.width / 2, at.top + at.height / 2, last ? { count: 40, spread: 150 } : {})
      row.classList.add('ticked')
      await wait(300)
      const style = getComputedStyle(row)
      row.style.overflow = 'hidden'
      row.animate([{ transform: 'translateX(0)', opacity: 1 }, { transform: 'translateX(56px)', opacity: 0 }], { duration: 240, easing: 'cubic-bezier(0.7, 0, 0.84, 0)', fill: 'forwards' })
      await row.animate(
        [
          { height: `${row.offsetHeight}px`, paddingTop: style.paddingTop, paddingBottom: style.paddingBottom, borderBottomWidth: style.borderBottomWidth },
          { height: '0px', paddingTop: '0px', paddingBottom: '0px', borderBottomWidth: '0px' },
        ],
        { duration: 260, delay: 90, easing: 'cubic-bezier(0.65, 0, 0.35, 1)', fill: 'forwards' },
      ).finished
    }
    rerender(await send('mark-done', { id: item.id, done }))
  }
  const del = async (item) => rerender(await send('delete-task', { id: item.id }))
  const courses = (view.courses ?? []).filter((c) => !c.muted)
  if (courseFilter !== 'all' && !courses.some((c) => c.name === courseFilter)) courseFilter = 'all'
  const shownItems = courseFilter === 'all' ? view.items : view.items.filter((i) => (i.course || 'Personal') === courseFilter)
  const todo = todoList(shownItems, { view, onToggle: toggle, onDelete: del })
  const anyNew = view.items.some((i) => view.fresh[i.id])

  return el(
    'div',
    {},
    el(
      'div',
      { class: 'layout' },
      el(
        'section',
        { class: 'card todo-card', 'aria-label': 'To do' },
        el(
          'div',
          { class: 'todo-head' },
          el('h2', { text: todo.total ? `${todo.total} thing${todo.total === 1 ? '' : 's'} to do` : 'To do' }),
          anyNew
            ? el('button', { class: 'linklike', text: 'Got it', title: 'Clear the New and Date changed tags', onclick: async () => rerender(await send('clear-fresh')) })
            : el('span', { class: 'urgency-key', 'aria-hidden': 'true' }, 'Later', el('span', { class: 'urgency-scale' }), 'Now'),
        ),
        todo.shown ? todo.node : el('p', { class: 'empty', text: courseFilter === 'all' ? 'Nothing left to do. Nice.' : `Nothing due for ${courseFilter}.` }),
        view.doneToday?.length
          ? el(
              'div',
              {},
              el(
                'button',
                {
                  class: 'done-toggle',
                  'aria-expanded': String(showDoneToday),
                  onclick: () => {
                    showDoneToday = !showDoneToday
                    render({ ...view, forceRender: true })
                  },
                },
                el('span', { text: `Done today (${view.doneToday.length})` }),
                el('span', { text: showDoneToday ? 'Hide' : 'Show' }),
              ),
              showDoneToday ? doneList(view.doneToday, { view, onToggle: toggle, onDelete: del }) : null,
            )
          : null,
      ),
      el(
        'aside',
        { class: 'stack', 'aria-label': 'At a glance' },
        progressCard(view, courses),
        el(
          'section',
          { class: 'card todo-focus', 'aria-label': 'Focus' },
          el(
            'div',
            { class: 'todo-focus-status' },
            strip(view),
            view.lock.reason === 'break' ? el('button', { class: 'linklike', text: 'End break', onclick: async () => rerender(await send('end-break')) }) : null,
          ),
          focusControl(view, { send, rerender, compact: true }),
        ),
        tonightCard(view),
      ),
    ),
  )
}

/** Three plain facts about tonight: how long the work is, the next test, and focus so far. */
function tonightCard(view) {
  const now = new Date()
  const nextTest = view.items
    .filter((i) => i.isTest && i.dueAt && !isDone(i, view.manualDone, now))
    .sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt))[0]
  const group = nextTest ? groupOf(nextTest, now) : null
  const testWhen = nextTest ? [group === 'Today' || group === 'Tomorrow' ? group : null, dueLabel(nextTest, group, now)].filter(Boolean).join(' ') : null
  const log = view.focusLog
  const count = view.plan.rows.length
  const fact = (label, value, note) =>
    el('div', { class: 'fact' }, el('dt', { text: label }), el('dd', {}, el('strong', { text: value }), note ? el('span', { text: note }) : null))

  return el(
    'section',
    { class: 'card tonight-card', 'aria-label': 'Tonight' },
    el('h2', { text: 'Tonight' }),
    el(
      'dl',
      { class: 'facts' },
      fact('Work due by tomorrow', count ? `About ${minutesLabel(view.plan.minutes)}` : 'None', count ? `${count} thing${count === 1 ? '' : 's'}` : null),
      fact('Next test', nextTest ? nextTest.title : 'None coming up', testWhen),
      fact('Focused today', log.minutes ? minutesLabel(log.minutes) : 'Not yet', log.sessions ? `${log.sessions} session${log.sessions === 1 ? '' : 's'}` : null),
    ),
  )
}

const SVG = 'http://www.w3.org/2000/svg'
function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG, tag)
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
  node.append(...children.flat())
  node.also = (fn) => (fn(node), node)
  return node
}

/**
 * One ring of the progress circle: a track, and an arc for the share that's done.
 * The whole ring is a button that picks its course.
 */
function ring(radius, share, color, label, { pressed, dim, onPick }) {
  const title = svg('title')
  title.textContent = label
  return svg(
    'g',
    {
      class: `ring${dim ? ' dim' : ''}`,
      role: 'button',
      tabindex: 0,
      'aria-label': label,
      'aria-pressed': String(pressed),
    },
    title,
    svg('circle', { class: 'ring-hit', cx: 110, cy: 110, r: radius }),
    svg('circle', { class: 'ring-track', cx: 110, cy: 110, r: radius }),
    share > 0
      ? svg('circle', { class: 'ring-done', cx: 110, cy: 110, r: radius, stroke: color, pathLength: 100, style: `--len:${(share * 100).toFixed(1)}`, 'stroke-dasharray': `${(share * 100).toFixed(1)} 100`, transform: 'rotate(-90 110 110)' })
      : document.createComment(''),
  ).also((g) => {
    g.addEventListener('click', onPick)
    g.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      e.preventDefault()
      onPick()
    })
  })
}

/** The circle of how much is done, and every course with what it has left. Rings and rows pick a course. */
function progressCard(view, courses) {
  const done = courses.reduce((sum, c) => sum + c.done, 0)
  const total = done + courses.reduce((sum, c) => sum + c.open, 0)
  const picked = courseFilter === 'all' ? null : courses.find((c) => c.name === courseFilter)
  // What the middle shows: the picked course, or everything.
  const shownDone = picked ? picked.done : done
  const shownTotal = picked ? picked.done + picked.open : total
  const percent = shownTotal ? Math.round((shownDone / shownTotal) * 100) : 0
  const choose = (name) => () => {
    courseFilter = courseFilter === name ? 'all' : name // picking the same one again goes back to everything
    render({ ...view, forceRender: true })
  }
  // The outer ring is everything; inside it, one ring for each course that has work (the busiest four,
  // always including the one that's picked).
  const busiest = courses.filter((c) => c.open + c.done > 0).sort((a, b) => b.open + b.done - (a.open + a.done))
  const withWork = busiest.slice(0, 4)
  if (picked && picked.open + picked.done > 0 && !withWork.includes(picked)) withWork[withWork.length - 1] = picked
  const circle = svg(
    'svg',
    { class: 'progress-ring', viewBox: '0 0 220 220', role: 'group', 'aria-label': 'Progress by course. Pick a ring to see that course.' },
    ring(103, total ? done / total : 0, 'var(--ink)', `All courses: ${done} of ${total} done`, { pressed: !picked, dim: Boolean(picked), onPick: choose('all') }),
    withWork.map((c, i) =>
      ring(89 - i * 14, c.done / (c.open + c.done), courseColor(c.name), `${c.name}: ${c.done} of ${c.open + c.done} done`, {
        pressed: picked === c,
        dim: Boolean(picked) && picked !== c,
        onPick: choose(c.name),
      }),
    ),
  )
  const row = (name, label, note, color) =>
    el(
      'li',
      {},
      el(
        'button',
        { class: 'course-row', 'aria-pressed': String(courseFilter === name), onclick: name === 'all' ? () => { courseFilter = 'all'; render({ ...view, forceRender: true }) } : choose(name) },
        el('span', { class: 'course-dot', style: `background:${color}` }),
        el('span', { class: 'course-row-name', text: label }),
        el('span', { class: 'course-row-note', text: note }),
      ),
    )
  const noteFor = (c) => {
    if (!c.open && !c.done) return 'Nothing due'
    if (!c.open) return `All ${c.done} done`
    return `${c.open} to do${c.overdue ? `, ${c.overdue} late` : ''}`
  }

  return el(
    'section',
    { class: 'card progress-card', 'aria-label': 'Progress' },
    el(
      'div',
      { class: 'progress-figure' },
      circle,
      el(
        'div',
        { class: 'progress-center', role: 'status' },
        shownTotal ? [el('strong', { text: `${percent}%` }), el('span', { text: `${shownDone}/${shownTotal}` })] : el('span', { text: 'Nothing due' }),
      ),
    ),
    picked ? el('p', { class: 'progress-picked' }, el('span', { class: 'course-dot', style: `background:${courseColor(picked.name)}` }), el('strong', { text: picked.name }), el('span', { text: noteFor(picked) })) : null,
    courses.length
      ? el(
          'ul',
          { class: 'course-rows', 'aria-label': 'Courses' },
          row('all', 'All courses', total ? `${total - done} to do` : 'Nothing due', 'var(--ink)'),
          [...courses].sort((a, b) => a.name.localeCompare(b.name)).map((c) => row(c.name, c.name, noteFor(c), courseColor(c.name))),
        )
      : el('p', { class: 'empty', text: 'No courses found in Canvas yet.' }),
  )
}

function focusWeekCard(view) {
  const log = view.focusLog
  const week = view.focusWeek ?? []
  const maxMin = Math.max(25, ...week.map((d) => d.minutes))
  const weekTotal = week.reduce((sum, d) => sum + d.minutes, 0)

  return el(
    'section',
    { class: 'card focus-card', 'aria-label': 'Focus this week', style: 'margin-top:16px' },
    el(
      'div',
      { class: 'focus-week', style: 'border-top:0' },
      el(
        'div',
        { class: 'focus-week-head' },
        el('span', { class: 'muted', text: log.sessions ? `${log.sessions} focus session${log.sessions === 1 ? '' : 's'} today · ${log.minutes} min` : 'No focus sessions yet today' }),
        el('span', { class: 'mono muted', text: `${minutesLabel(weekTotal)} / 7d` }),
      ),
      el(
        'div',
        { class: 'week-bars', 'aria-label': '7-day focus activity' },
        week.map((day, idx) => {
          const pct = day.minutes ? Math.max(14, Math.round((day.minutes / maxMin) * 100)) : 0
          return el(
            'div',
            { class: `week-bar${idx === week.length - 1 ? ' today' : ''}`, title: `${day.label}: ${day.minutes} min (${day.sessions} sessions)` },
            el('div', { class: 'bar-track' }, pct ? el('div', { class: 'bar-fill', style: `height:${pct}%` }) : null),
            el('span', { class: 'bar-day', text: idx === week.length - 1 ? 'Today' : day.label.slice(0, 3) }),
          )
        }),
      ),
    ),
  )
}

// ---- upcoming tab (weekly & by-class) --------------------------------------

function upcomingView(view) {
  const rerender = (next) => render({ ...next, forceRender: true })
  const toggle = async (item, done) => rerender(await send('mark-done', { id: item.id, done }))
  const del = async (item) => rerender(await send('delete-task', { id: item.id }))
  const setEstimate = async (item, minutes) => rerender(await send('set-estimate', { id: item.id, minutes }))

  const header = el(
    'div',
    { class: 'subview-head' },
    el('div', {}, el('h2', { text: 'What’s coming' }), el('p', { class: 'muted', text: 'Plan ahead across the week or group by class.' })),
    el(
      'div',
      { class: 'tabs' },
      el('button', { 'aria-selected': String(upcomingMode === 'days'), text: 'By day', onclick: () => { upcomingMode = 'days'; render({ ...view, forceRender: true }) } }),
      el('button', { 'aria-selected': String(upcomingMode === 'course'), text: 'By class', onclick: () => { upcomingMode = 'course'; render({ ...view, forceRender: true }) } }),
    ),
  )

  if (upcomingMode === 'course') {
    const byCourse = new Map()
    for (const item of view.items.filter((i) => i.status !== 'done' && !view.manualDone[i.id])) {
      const key = item.course || 'Personal'
      if (!byCourse.has(key)) byCourse.set(key, [])
      byCourse.get(key).push(item)
    }
    return el(
      'div',
      {},
      header,
      byCourse.size
        ? el(
            'div',
            { class: 'upcoming-grid' },
            [...byCourse.entries()].map(([name, list]) => {
              const rendered = workList(list, { view, onToggle: toggle, onDelete: del, onEstimate: setEstimate })
              return el(
                'section',
                { class: 'card day-card' },
                el(
                  'div',
                  { class: 'section-header' },
                  el('span', { class: 'course-chip' }, el('span', { class: 'course-dot', style: `background:${courseColor(name)}` }), el('strong', { text: name })),
                  el('span', { class: 'mono muted', text: `${list.length} open` }),
                ),
                rendered.node,
              )
            }),
          )
        : el('div', { class: 'card' }, el('p', { class: 'empty', text: 'Nothing upcoming across your classes.' })),
      focusWeekCard(view),
    )
  }

  return el(
    'div',
    {},
    header,
    view.weekly?.length
      ? el(
          'div',
          { class: 'upcoming-grid' },
          view.weekly.map((bucket) => {
            const bucketItems = bucket.items.map((r) => r.item)
            const rendered = workList(bucketItems, { view, onToggle: toggle, onDelete: del, onEstimate: setEstimate, groups: ['Overdue', 'Today', 'Tomorrow', 'This week', 'Later', 'No due date'] })
            return el(
              'section',
              { class: `card day-card${bucket.isOverdue ? ' is-overdue' : ''}` },
              el(
                'div',
                { class: 'section-header' },
                el('strong', { text: bucket.label }),
                el('span', { class: 'mono', text: `${bucket.items.length} item${bucket.items.length === 1 ? '' : 's'} · ~${minutesLabel(bucket.minutes)}` }),
              ),
              rendered.node,
            )
          }),
        )
      : el('div', { class: 'card' }, el('p', { class: 'empty', text: 'Nothing scheduled for the next week.' })),
    focusWeekCard(view),
  )
}

// ---- courses tab (grades & muting) ------------------------------------------

function coursesView(view) {
  const rerender = (next) => render({ ...next, forceRender: true })
  return el(
    'div',
    {},
    el(
      'div',
      { class: 'subview-head' },
      el('div', {}, el('h2', { text: 'Courses & Grades' }), el('p', { class: 'muted', text: 'Mute non-homework shells (like Homeroom) so they never block distracting sites.' })),
    ),
    view.courses?.length
      ? el(
          'div',
          { class: 'courses-grid' },
          view.courses.map((c) => {
            const gradeText = c.score != null ? `${Number(c.score).toFixed(1)}%${c.grade ? ` · ${c.grade}` : ''}` : c.grade || 'No grade'
            return el(
              'section',
              { class: `card course-card${c.muted ? ' muted-course' : ''}` },
              el(
                'div',
                { class: 'course-head' },
                el(
                  'div',
                  {},
                  el('div', { class: 'course-name' }, el('span', { class: 'course-dot', style: `background:${courseColor(c.name)}` }), c.name),
                  c.courseCode ? el('div', { class: 'muted', style: 'font-size:12px;margin-top:2px', text: c.courseCode }) : null,
                ),
                el('span', { class: 'grade-badge', text: gradeText }),
              ),
              el(
                'div',
                { class: 'course-counts' },
                el('span', { text: `${c.open} open` }),
                c.overdue ? el('span', { class: 'error', text: `${c.overdue} overdue` }) : null,
                el('span', { text: `${c.done} done` }),
              ),
              el(
                'div',
                { class: 'course-foot' },
                el('span', { class: 'muted', style: 'font-size:12px', text: c.muted ? 'Excluded from lock & lists' : 'Included in lock' }),
                el(
                  'label',
                  { class: 'check' },
                  el('input', {
                    type: 'checkbox',
                    checked: c.muted,
                    onchange: async () => rerender(await send('toggle-mute-course', { course: c.name })),
                  }),
                  'Mute',
                ),
              ),
            )
          }),
        )
      : el('div', { class: 'card' }, el('p', { class: 'empty', text: 'No courses loaded yet.' })),
  )
}

// ---- settings ---------------------------------------------------------------

async function settingsView(view) {
  return el(
    'div',
    { class: 'settings-wrap' },
    appearanceAndFocusPanel(view),
    await blockingPanel(view),
    remindersPanel(view),
    canvasPanel(view),
  )
}

function summary(view) {
  const open = view.items.filter((i) => i.status !== 'done' && !view.manualDone[i.id])
  const overdue = open.filter((i) => i.dueAt && new Date(i.dueAt) < new Date() && !i.isTest).length
  const tests = open.filter((i) => i.isTest && i.dueAt && new Date(i.dueAt) > new Date()).length
  const parts = [`${view.lock.blocking.length} due ${view.settings.window === 'today' ? 'today' : 'soon'}`]
  if (overdue) parts.push(`${overdue} overdue`)
  if (tests) parts.push(`${tests} test${tests === 1 ? '' : 's'} coming up`)
  return parts.join(' · ')
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** Focus hours: block the sites at set times on set days, whatever is due. */
function focusHours(view) {
  const sch = view.settings.schedule
  const set = (patch) => save(view, { schedule: { ...sch, ...patch } })
  const flip = (day) => set({ days: sch.days.includes(day) ? sch.days.filter((d) => d !== day) : [...sch.days, day].sort() })
  return [
    el('h2', { style: 'margin-top:4px', text: 'Focus hours' }),
    el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: sch.enabled, onchange: (e) => set({ enabled: e.target.checked }) }), 'Block these sites at set times, whatever is due'),
    sch.enabled
      ? el(
          'div',
          { class: 'sub-settings' },
          el(
            'div',
            { class: 'row' },
            el('label', { class: 'field' }, el('span', { text: 'From' }), el('input', { type: 'time', value: sch.start, 'aria-label': 'Focus hours start', onchange: (e) => e.target.value && set({ start: e.target.value }) })),
            el('label', { class: 'field' }, el('span', { text: 'Until' }), el('input', { type: 'time', value: sch.end, 'aria-label': 'Focus hours end', onchange: (e) => e.target.value && set({ end: e.target.value }) })),
          ),
          el(
            'div',
            { class: 'days', role: 'group', 'aria-label': 'Days' },
            DAY_NAMES.map((name, day) => el('button', { type: 'button', class: 'day', 'aria-pressed': String(sch.days.includes(day)), 'aria-label': name, title: name, text: name.slice(0, 2), onclick: () => flip(day) })),
          ),
          sch.days.length ? null : el('p', { class: 'muted', text: 'Pick at least one day, or nothing is blocked.' }),
          el('p', { class: 'muted', text: `Opening a blocked site in these hours makes you wait ${view.settings.pauseSeconds} seconds, doubling each time that day. Then you choose 5 to 15 minutes before it’s blocked again.` }),
          el('label', { class: 'field' }, el('span', { text: 'First wait (seconds)' }), number(view.settings.pauseSeconds, 5, 120, (v) => save(view, { pauseSeconds: v }))),
        )
      : null,
  ]
}

async function save(view, patch) {
  const settings = { ...view.settings, ...patch, notify: { ...view.settings.notify, ...(patch.notify ?? {}) } }
  savedFlash = Date.now()
  render({ ...(await send('save-settings', { settings })), forceRender: true })
}

const savedNote = () => (savedFlash && Date.now() - savedFlash < 2500 ? el('span', { class: 'saved', role: 'status', text: 'Saved' }) : null)

function appearanceAndFocusPanel(view) {
  const s = view.settings
  return el(
    'section',
    { class: 'card panel', 'aria-label': 'Appearance and focus' },
    el('div', { class: 'panel-head' }, el('h2', { text: 'Appearance & Focus' })),
    el(
      'div',
      { class: 'row' },
      el(
        'label',
        { class: 'field' },
        el('span', { text: 'Theme' }),
        select(s.theme ?? 'system', [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']], (v) => save(view, { theme: v })),
      ),
      el(
        'div',
        { class: 'field' },
        el('span', { text: 'Sound' }),
        el('label', { class: 'check', style: 'height:32px' }, el('input', { type: 'checkbox', checked: s.focusSound !== false, onchange: (e) => save(view, { focusSound: e.target.checked }) }), 'Chime when focus ends'),
      ),
    ),
    el(
      'div',
      { class: 'row' },
      el('label', { class: 'field' }, el('span', { text: 'Default focus length (minutes)' }), number(s.focusMinutes, 5, 180, (v) => save(view, { focusMinutes: v }))),
      el('label', { class: 'field' }, el('span', { text: 'Break after focus (minutes)' }), number(s.focusBreakMinutes, 1, 60, (v) => save(view, { focusBreakMinutes: v }))),
    ),
  )
}

async function blockingPanel(view) {
  const s = view.settings
  const granted = await hasOrigins(siteOrigins(s.sites))
  const input = el('input', { type: 'text', placeholder: 'Add a site, like twitch.tv', 'aria-label': 'Site to block' })
  const addError = el('p', { class: 'error', role: 'alert' })
  const add = async (e) => {
    e.preventDefault()
    const site = cleanSite(input.value)
    if (!site) return void (addError.textContent = 'Enter a site address, like twitch.tv.')
    if (s.sites.includes(site)) return void (addError.textContent = 'That site is already on the list.')
    if (!(await requestOrigins(siteOrigins([site])))) return void (addError.textContent = 'Chrome needs your OK to block that site.')
    save(view, { sites: [...s.sites, site] })
  }

  const addPreset = async (packSites) => {
    const missing = packSites.filter((x) => !s.sites.includes(x))
    if (!missing.length) return
    if (!(await requestOrigins(siteOrigins(missing)))) return void (addError.textContent = 'Chrome needs your OK to block those sites.')
    save(view, { sites: [...s.sites, ...missing] })
  }

  return el(
    'section',
    { class: 'card panel', 'aria-label': 'Blocked websites' },
    el('div', { class: 'panel-head' }, el('h2', { text: 'Blocked websites' }), savedNote()),
    el('p', { class: 'muted', text: 'Blocked during focus sessions, and while work is due when enabled below.' }),
    el('ul', { class: 'sites' }, s.sites.map((site) => el('li', {}, site, el('button', { 'aria-label': `Stop blocking ${site}`, text: '×', onclick: () => save(view, { sites: s.sites.filter((x) => x !== site) }) })))),
    el('form', { class: 'add-site', onsubmit: add }, input, el('button', { class: 'btn', type: 'submit', text: 'Add' })),
    el(
      'div',
      { class: 'presets' },
      el('span', { class: 'muted', text: 'Quick packs:' }),
      Object.entries(SITE_PRESETS).map(([label, pack]) => el('button', { class: 'btn small', type: 'button', text: `+ ${label}`, onclick: () => addPreset(pack) })),
    ),
    addError,
    !granted
      ? el(
          'div',
          { class: 'notice' },
          'Chrome hasn’t been told it can block these sites yet, so nothing is blocked.',
          el('button', { class: 'btn small primary', text: 'Allow blocking', onclick: async () => { await requestOrigins(siteOrigins(s.sites)); save(view, {}) } }),
        )
      : null,
    focusHours(view),
    el('h2', { style: 'margin-top:4px', text: 'Block while work is due' }),
    el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: s.lockEnabled, onchange: (e) => save(view, { lockEnabled: e.target.checked }) }), 'Block these sites until my work is done'),
    s.lockEnabled
      ? el(
          'div',
          { class: 'sub-settings' },
          el(
            'label',
            { class: 'field' },
            el('span', { text: 'Block while something is due' }),
            select(s.window, [['today', 'Today'], ['24h', 'In the next 24 hours'], ['48h', 'In the next 48 hours']], (v) => save(view, { window: v })),
          ),
          el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: s.includeOverdue, onchange: (e) => save(view, { includeOverdue: e.target.checked }) }), 'Count overdue assignments'),
          el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: s.includeTests, onchange: (e) => save(view, { includeTests: e.target.checked }) }), 'Count tests (until I tick “studied” that day)'),
          el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: Boolean(s.hours), onchange: (e) => save(view, { hours: e.target.checked ? { start: '15:00', end: '22:00' } : null }) }), 'Only during certain hours'),
          s.hours
            ? el(
                'div',
                { class: 'row' },
                el('label', { class: 'field' }, el('span', { text: 'From' }), el('input', { type: 'time', value: s.hours.start, onchange: (e) => save(view, { hours: { ...s.hours, start: e.target.value } }) })),
                el('label', { class: 'field' }, el('span', { text: 'Until' }), el('input', { type: 'time', value: s.hours.end, onchange: (e) => save(view, { hours: { ...s.hours, end: e.target.value } }) })),
              )
            : null,
          el(
            'label',
            { class: 'field' },
            el('span', { text: 'When I open a blocked site' }),
            select(s.blockStyle, [['pause', 'Make me wait, then let me in for a few minutes'], ['block', 'Block it until my work is done']], (v) => save(view, { blockStyle: v })),
          ),
          s.blockStyle === 'pause'
            ? el(
                'div',
                { class: 'row' },
                el('label', { class: 'field' }, el('span', { text: 'First wait (seconds), doubles each time' }), number(s.pauseSeconds, 5, 120, (v) => save(view, { pauseSeconds: v }))),
                el('label', { class: 'field' }, el('span', { text: 'Then let me in for (minutes)' }), number(s.passMinutes, 1, 30, (v) => save(view, { passMinutes: v }))),
              )
            : el(
                'div',
                { class: 'row' },
                el('label', { class: 'field' }, el('span', { text: 'Break length (minutes)' }), number(s.breakMinutes, 1, 60, (v) => save(view, { breakMinutes: v }))),
                el('label', { class: 'field' }, el('span', { text: 'Breaks per day' }), number(s.breaksPerDay, 0, 20, (v) => save(view, { breaksPerDay: v }))),
              ),
        )
      : null,
    view.lock.reason === 'break' ? el('button', { class: 'btn', text: 'End my break now', onclick: async () => render({ ...(await send('end-break')), forceRender: true }) }) : null,
  )
}

function remindersPanel(view) {
  const n = view.settings.notify
  const has = (h) => n.hoursBefore.includes(h)
  const flip = (h) => save(view, { notify: { hoursBefore: has(h) ? n.hoursBefore.filter((x) => x !== h) : [...n.hoursBefore, h] } })
  const testNote = el('p', { class: 'muted', role: 'status', text: 'If nothing appears, check that notifications are allowed for Chrome in your computer’s settings.' })
  return el(
    'section',
    { class: 'card panel', 'aria-label': 'Reminders' },
    el('h2', { text: 'Reminders & Sync' }),
    el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: n.enabled, onchange: (e) => save(view, { notify: { enabled: e.target.checked } }) }), 'Send me notifications'),
    el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: n.newItems, disabled: !n.enabled, onchange: (e) => save(view, { notify: { newItems: e.target.checked } }) }), 'When something new is posted or a due date changes'),
    el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: n.onOpen, disabled: !n.enabled, onchange: (e) => save(view, { notify: { onOpen: e.target.checked } }) }), 'What’s due soon, each time I open Chrome'),
    el('h3', { class: 'sub-head', text: 'Before something is due' }),
    [[72, 'Three days before'], [24, 'A day before'], [2, 'Two hours before'], [1, 'One hour before']].map(([hours, label]) =>
      el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: has(hours), disabled: !n.enabled, onchange: () => flip(hours) }), label),
    ),
    el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: Boolean(n.dailyAt), disabled: !n.enabled, onchange: (e) => save(view, { notify: { dailyAt: e.target.checked ? '16:00' : null } }) }), 'A daily summary of what’s due'),
    n.dailyAt ? el('label', { class: 'field' }, el('span', { text: 'Summary time' }), el('input', { type: 'time', value: n.dailyAt, disabled: !n.enabled, onchange: (e) => save(view, { notify: { dailyAt: e.target.value } }) })) : null,
    el('button', {
      class: 'btn',
      text: 'Send a test notification',
      onclick: async () => {
        const { notifyTest: t } = await send('test-notification')
        testNote.className = t?.ok && t.level === 'granted' ? 'muted' : 'error'
        testNote.textContent = !t
          ? 'Couldn’t reach the extension. Reload it on chrome://extensions and try again.'
          : t.level !== 'granted'
            ? 'Chrome is blocking this extension’s notifications. Turn them on in Chrome’s settings under Privacy and security, Site settings, Notifications.'
            : !t.ok
              ? `Chrome couldn’t show it: ${t.error}`
              : 'Sent. If nothing appeared, your computer is hiding it: on a Mac, open System Settings, Notifications, Google Chrome, and turn on Allow notifications. Also check that a Focus or Do Not Disturb mode isn’t on.'
      },
    }),
    testNote,
    el('div', { style: 'padding-top:8px;border-top:1px solid var(--line)' }, el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: view.settings.syncEnabled !== false, onchange: (e) => save(view, { syncEnabled: e.target.checked }) }), 'Sync settings & blocklist across Chrome profiles')),
  )
}

function canvasPanel(view) {
  return el(
    'section',
    { class: 'card panel', 'aria-label': 'Canvas' },
    el('h2', { text: 'Canvas' }),
    el('p', {}, `Connected as ${view.canvas.name} at `, el('span', { class: 'mono', text: new URL(view.canvas.baseUrl).hostname }), '.'),
    el('button', { class: 'btn', text: 'Disconnect', onclick: async () => render({ ...(await send('disconnect')), forceRender: true }) }),
  )
}

function select(value, options, onPick) {
  return el('select', { onchange: (e) => onPick(e.target.value) }, options.map(([v, label]) => el('option', { value: v, selected: v === value, text: label })))
}

function number(value, min, max, onPick) {
  return el('input', { type: 'number', min, max, value, onchange: (e) => onPick(Math.max(min, Math.min(max, Number(e.target.value) || min))) })
}

// Don't redraw while a countdown ("End early in 8s") is running, or it would reset.
const busy = () => Boolean(document.querySelector('.slow strong'))
onChange(() => busy() || render())
startTicker(() => render({ forceRenderOnly: true }), { playSoundOnFinish: () => latestSound })
render()
