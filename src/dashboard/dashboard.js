import { hasOrigins, onChange, requestOrigins, send } from '../lib/bridge.js'
import { ESTIMATE_CHOICES, SITE_PRESETS, cleanSite, groupOf } from '../lib/lock.js'
import {
  applyTheme,
  courseColor,
  doneList,
  dueLabel,
  el,
  firstName,
  focusControl,
  minutesLabel,
  rankedList,
  startTicker,
  strip,
  workList,
} from '../lib/render.js'
import { normalizeBaseUrl } from '../lib/canvas.js'
import { canvasOrigin, siteOrigins } from '../lib/store.js'

const app = document.getElementById('app')
let savedFlash = null
let showAddTask = false
let showDoneToday = false
let courseFilter = 'all'
let upcomingMode = 'days' // 'days' | 'course'
let latestTheme = 'system'
let latestSound = true

function lockSvg() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', '17')
  svg.setAttribute('height', '17')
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
  svg.append(rect, path)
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
  app.replaceChildren(view.connected ? await dashboard(view) : connect(view))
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
          el('button', { role: 'tab', 'aria-selected': String(tab === 'overview'), onclick: pick('overview'), text: 'Overview' }),
          el('button', { role: 'tab', 'aria-selected': String(tab === 'upcoming'), onclick: pick('upcoming'), text: 'Upcoming' }),
          el('button', { role: 'tab', 'aria-selected': String(tab === 'courses'), onclick: pick('courses'), text: 'Courses' }),
          el('button', { role: 'tab', 'aria-selected': String(tab === 'settings'), onclick: pick('settings'), text: 'Settings' }),
        ),
        el('button', {
          class: `btn${showAddTask ? ' primary' : ''}`,
          text: showAddTask ? 'Close' : '+ New task',
          onclick: () => {
            showAddTask = !showAddTask
            render({ ...view, forceRender: true })
          },
        }),
        refresh,
      ),
    ),
    view.lastError ? el('p', { class: 'notice', role: 'alert', text: view.lastError.message }) : null,
    tab === 'settings' ? await settingsView(view) : tab === 'upcoming' ? upcomingView(view) : tab === 'courses' ? coursesView(view) : overview(view),
  )
}

function addTaskPanel(view, rerender) {
  if (!showAddTask) return null
  const title = el('input', { type: 'text', placeholder: 'e.g. Finish biology study guide', 'aria-label': 'Task title' })
  const courseNames = [...new Set(view.courses.filter((c) => !c.muted).map((c) => c.name))]
  const course = el('input', { type: 'text', list: 'course-options', placeholder: 'Personal', 'aria-label': 'Course or category' })
  const datalist = el('datalist', { id: 'course-options' }, courseNames.map((n) => el('option', { value: n })))
  const due = el('input', { type: 'datetime-local', 'aria-label': 'Due date' })
  const est = el(
    'select',
    { 'aria-label': 'Estimated time' },
    ESTIMATE_CHOICES.map((m) => el('option', { value: m, selected: m === 30, text: minutesLabel(m) })),
  )
  const isTest = el('input', { type: 'checkbox' })
  const err = el('span', { class: 'error' })

  return el(
    'form',
    {
      class: 'card add-task-card',
      style: 'margin-bottom:16px',
      onsubmit: async (e) => {
        e.preventDefault()
        if (!title.value.trim()) return void (err.textContent = 'Enter a task title.')
        const dueIso = due.value ? new Date(due.value).toISOString() : null
        showAddTask = false
        rerender(await send('add-task', { title: title.value.trim(), course: course.value.trim(), dueAt: dueIso, isTest: isTest.checked, estimateMinutes: Number(est.value) }))
      },
    },
    datalist,
    el(
      'div',
      { class: 'add-task-grid' },
      el('label', { class: 'field' }, el('span', { text: 'Task' }), title),
      el('label', { class: 'field' }, el('span', { text: 'Course' }), course),
      el('label', { class: 'field' }, el('span', { text: 'Due (optional)' }), due),
      el('label', { class: 'field' }, el('span', { text: 'Estimate' }), est),
    ),
    el(
      'div',
      { class: 'add-task-foot' },
      el('label', { class: 'check' }, isTest, 'Treat as test / study session'),
      el('div', { style: 'display:flex;align-items:center;gap:8px' }, err, el('button', { class: 'btn primary', type: 'submit', text: 'Save task' })),
    ),
  )
}

function overview(view) {
  const rerender = (next) => render({ ...next, forceRender: true })
  const toggle = async (item, done) => rerender(await send('mark-done', { id: item.id, done }))
  const del = async (item) => rerender(await send('delete-task', { id: item.id }))
  const setEstimate = async (item, minutes) => rerender(await send('set-estimate', { id: item.id, minutes }))

  const visibleCourses = [...new Set(view.items.map((i) => i.course).filter(Boolean))].sort()
  if (courseFilter !== 'all' && !visibleCourses.includes(courseFilter)) courseFilter = 'all'
  const filteredItems = courseFilter === 'all' ? view.items : view.items.filter((i) => i.course === courseFilter)

  const planIds = new Set(view.plan.rows.map((r) => r.item.id))
  const homework = rankedList(filteredItems.filter((i) => !i.isTest), { view, onToggle: toggle, onDelete: del, onEstimate: setEstimate, planIds })
  const tests = workList(filteredItems.filter((i) => i.isTest), { view, onToggle: toggle, onDelete: del, onEstimate: setEstimate })
  const posted = view.items.filter((i) => view.fresh[i.id])
  const plan = view.plan
  const sessions = `${plan.sessions} focus session${plan.sessions === 1 ? '' : 's'} of ${view.settings.focusMinutes} min`

  return el(
    'div',
    {},
    addTaskPanel(view, rerender),
    el(
      'div',
      { class: 'layout' },
      el(
        'div',
        { class: 'stack' },
        posted.length
          ? el(
              'section',
              { class: 'card', 'aria-label': 'Just posted' },
              el('div', { class: 'section-header' }, el('h2', { style: 'font-size:14.5px', text: 'Just posted' }), el('button', { class: 'linklike', text: 'Got it', onclick: async () => rerender(await send('clear-fresh')) })),
              el(
                'ul',
                { class: 'work posted' },
                posted.map((item) => {
                  const mark = view.fresh[item.id]
                  const when = item.dueAt ? dueLabel(item, groupOf(item, new Date())) : 'No due date'
                  return el(
                    'li',
                    {},
                    el('span', { class: `tag ${mark.kind}`, text: mark.kind === 'new' ? 'New' : 'Date changed' }),
                    el(
                      'span',
                      {},
                      item.url ? el('a', { class: 'title', href: item.url, target: '_blank', rel: 'noreferrer', text: item.title }) : el('span', { class: 'title', text: item.title }),
                      el('span', { class: 'meta', text: [item.course, item.isTest ? 'Test' : item.typeLabel].filter(Boolean).join(' · ') }),
                    ),
                    el('span', { class: 'due', text: mark.kind === 'moved' ? `Now ${when}` : `Due ${when}` }),
                  )
                }),
              ),
            )
          : null,
        el(
          'div',
          { class: 'card', 'aria-label': 'Tonight’s plan' },
          el(
            'div',
            { class: 'plan-bar' },
            plan.rows.length
              ? el(
                  'div',
                  { class: 'plan-stats' },
                  el('span', { class: 'eyebrow', text: 'Tonight’s budget' }),
                  el('strong', { text: `About ${minutesLabel(plan.minutes)}` }),
                  el('span', { text: sessions }),
                )
              : el('div', { class: 'plan-stats' }, el('span', { class: 'eyebrow', text: 'Tonight’s budget' }), el('span', { text: 'Clear through tomorrow' })),
            visibleCourses.length > 1
              ? el(
                  'div',
                  { class: 'filter-row' },
                  el(
                    'select',
                    {
                      class: 'filter-select',
                      'aria-label': 'Filter by course',
                      onchange: (e) => {
                        courseFilter = e.target.value
                        render({ ...view, forceRender: true })
                      },
                    },
                    el('option', { value: 'all', selected: courseFilter === 'all', text: 'All courses' }),
                    visibleCourses.map((c) => el('option', { value: c, selected: courseFilter === c, text: c })),
                  ),
                )
              : null,
          ),
          el(
            'section',
            { 'aria-label': 'Homework' },
            el('h2', { class: 'section-title' }, 'Homework', el('span', { class: 'muted hint', text: 'Most important first' })),
            homework.shown ? homework.node : el('p', { class: 'empty', text: 'Nothing left to do. Nice.' }),
          ),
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
      ),
      el(
        'div',
        { class: 'stack' },
        focusCard(view, rerender),
        el(
          'section',
          { class: 'card', 'aria-label': 'Tests and quizzes' },
          el('h2', { class: 'section-title', text: 'Tests and quizzes' }),
          tests.shown ? tests.node : el('p', { class: 'empty', text: 'No tests or quizzes in the next four weeks.' }),
        ),
      ),
    ),
  )
}

function focusCard(view, rerender) {
  const log = view.focusLog
  const week = view.focusWeek ?? []
  const maxMin = Math.max(25, ...week.map((d) => d.minutes))
  const weekTotal = week.reduce((sum, d) => sum + d.minutes, 0)

  return el(
    'section',
    { class: 'card focus-card', 'aria-label': 'Focus' },
    el(
      'div',
      { class: 'focus-head' },
      strip(view),
      view.lock.reason === 'break'
        ? el('button', { class: 'linklike', text: 'End break', onclick: async () => rerender(await send('end-break')) })
        : null,
    ),
    focusControl(view, { send, rerender }),
    el(
      'div',
      { class: 'focus-week' },
      el(
        'div',
        { class: 'focus-week-head' },
        el('span', { class: 'muted', text: log.sessions ? `${log.sessions} session${log.sessions === 1 ? '' : 's'} today · ${log.minutes} min` : 'No sessions yet today' }),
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
    el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: has(24), disabled: !n.enabled, onchange: () => flip(24) }), 'A day before something is due'),
    el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: has(2), disabled: !n.enabled, onchange: () => flip(2) }), 'Two hours before'),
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
