import { activeTabSite, hasOrigins, onChange, openDashboard, requestOrigins, send } from '../lib/bridge.js'
import { applyTheme, doneList, el, firstName, focusControl, groupedTodo, minutesLabel, startTicker, strip } from '../lib/render.js'
import { siteOrigins } from '../lib/store.js'
import { holdFocus } from '../lib/focus.js'
import { createInbox } from '../lib/inbox.js'

const app = document.getElementById('app')
let firstDraw = true // the entrance plays once, when the page opens
let showQuickAdd = false
let showDone = false
let latestSound = true
let currentSite = null

function lockSvg() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', '13')
  svg.setAttribute('height', '13')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '2.2')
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

function ago(ms) {
  const minutes = Math.round((Date.now() - ms) / 60_000)
  return minutes < 1 ? 'just now' : minutes < 60 ? `${minutes} min ago` : `${Math.round(minutes / 60)} h ago`
}

// The bell and the Notification Center, as on the dashboard (src/lib/inbox.js).
const inbox = createInbox({
  root: app,
  send,
  rerender: (next) => render(next),
  redraw: () => render(),
  onSettings: () => openDashboard('#settings'),
  onSeeList: () => render(), // the list is the pop-up itself
  newTab: true, // a study session doesn't fit in the pop-up
})

async function render(view) {
  view ??= await send('get-state')
  applyTheme(view.settings)
  latestSound = view.settings?.focusSound !== false
  if (currentSite === null) currentSite = (await activeTabSite()) ?? ''

  // Asked before the page is cleared: nothing below may wait, or two redraws would both add their content.
  const st = view.settings ?? {}
  const needsSetup = Boolean(view.connected && !view.demo && st.sites?.length && (st.lockEnabled || st.schedule?.enabled) && !(await hasOrigins(siteOrigins(st.sites))))

  const active = document.activeElement
  if (active && app.contains(active) && ['INPUT', 'SELECT'].includes(active.tagName) && active.type !== 'checkbox' && showQuickAdd) return

  app.classList.toggle('enter-soft', firstDraw)
  firstDraw = false
  queueMicrotask(holdFocus(app)) // once the page is rebuilt below, put focus and scrolling back
  app.replaceChildren()

  if (!view.connected) {
    app.append(
      el(
        'div',
        { class: 'welcome' },
        el('div', { class: 'pop-brand' }, el('div', { class: 'pop-mark' }, lockSvg()), el('h1', { text: 'See what’s due, and get it done first' })),
        el('p', { class: 'muted', text: 'Connect your school’s Canvas to list your assignments and tests here, get reminders, and block distracting sites while you work.' }),
        el('button', { class: 'btn primary', onclick: () => openDashboard(), text: 'Connect Canvas' }),
        // Made-up classes and homework, shown on the dashboard: no permission asked, nothing read from Canvas.
        el('button', {
          class: 'linklike',
          type: 'button',
          text: 'Try it with sample data',
          onclick: async () => {
            await send('start-demo')
            openDashboard()
          },
        }),
      ),
    )
    return
  }

  const toggle = async (item, done) => render(await send('mark-done', { id: item.id, done }))
  const del = async (item) => render(await send('delete-task', { id: item.id }))
  // The same list as the dashboard's: grouped by when it's due, homework and tests together, the first six.
  const homework = groupedTodo(view.items, { view, onToggle: toggle, onDelete: del, study: 'tab', limit: 6 })
  const more = (list) =>
    list.total > list.shown ? el('div', { class: 'more' }, el('button', { class: 'linklike', onclick: () => openDashboard(), text: `See all ${list.total}` })) : null

  // Until Chrome has been told it may block the sites, nothing is blocked. The popup closes when
  // Chrome asks for permission, so the asking happens on the dashboard.
  const neverLoaded = Boolean(view.lastError) && !view.fetchedAt
  const refresh = async (e) => {
    e.target.textContent = 'Refreshing…'
    render(await send('refresh'))
  }

  const canvasHost = view.canvas?.baseUrl ? new URL(view.canvas.baseUrl).hostname : null
  const canBlockCurrent = Boolean(
    currentSite &&
      currentSite !== canvasHost &&
      !view.settings.sites.some((s) => currentSite === s || currentSite.endsWith(`.${s}`)),
  )

  app.append(
    ...[
      el(
        'header',
        {},
        el('div', { class: 'pop-brand' }, el('div', { class: 'pop-mark' }, lockSvg()), el('h1', { text: `Hello, ${firstName(view.canvas)}` })),
        el(
          'div',
          { class: 'head-actions' },
          el('button', {
            class: 'btn small',
            text: showQuickAdd ? 'Cancel' : '+ Task',
            onclick: () => {
              showQuickAdd = !showQuickAdd
              render(view)
            },
          }),
          el('button', { class: 'btn small', onclick: () => openDashboard(), text: 'Dashboard' }),
          inbox.button(view),
        ),
      ),
      el('div', { class: 'status-row' }, strip(view)),
      view.demo
        ? el(
            'div',
            { class: 'status-row' },
            el('span', { class: 'muted', style: 'font-size:12px', text: 'You’re looking at sample data.' }),
            el('button', {
              class: 'btn small primary',
              type: 'button',
              text: 'Connect Canvas',
              onclick: async () => {
                await send('leave-demo')
                openDashboard()
              },
            }),
          )
        : null,
      needsSetup
        ? el(
            'div',
            { class: 'status-row', role: 'status' },
            el('span', { class: 'error', text: 'Sites aren’t being blocked yet.' }),
            el('button', { class: 'btn small primary', type: 'button', text: 'Finish setup', onclick: () => openDashboard() }),
          )
        : null,
      showQuickAdd ? quickAddForm(view) : null,
      el(
        'div',
        { class: 'scroll' },
        // Tonight in two figures, as on the dashboard.
        view.plan.rows.length
          ? el(
              'dl',
              { class: 'pop-facts' },
              el('div', {}, el('dt', { text: 'Work due by tomorrow' }), el('dd', { text: `About ${minutesLabel(view.plan.minutes)}` })),
              el('div', {}, el('dt', { text: 'Focus sessions' }), el('dd', { text: `About ${view.plan.sessions}` })),
            )
          : null,
        el('h2', { class: 'section-title', text: 'To do' }),
        el('p', { class: 'muted list-hint', text: 'Tick work you finished outside Canvas. Work submitted in Canvas ticks itself.' }),
        homework.shown
          ? homework.node
          : neverLoaded
            ? el('p', { class: 'empty' }, 'We couldn’t load your assignments yet. ', el('button', { class: 'linklike', type: 'button', text: 'Try again', onclick: refresh }))
            : el('p', { class: 'empty', text: 'Nothing due right now. New assignments show up here automatically.' }),
        more(homework),
        view.doneToday?.length
          ? el(
              'div',
              {},
              el(
                'button',
                {
                  class: 'done-toggle',
                  'data-key': 'done-today', // its words change when pressed; the key is how focus finds it again
                  'aria-expanded': String(showDone),
                  onclick: () => {
                    showDone = !showDone
                    render(view)
                  },
                },
                el('span', { text: `Done today (${view.doneToday.length})` }),
                el('span', { text: showDone ? 'Hide' : 'Show' }),
              ),
              showDone ? doneList(view.doneToday, { view, onToggle: toggle, onDelete: del, study: 'tab' }) : null,
            )
          : null,
      ),
      // Focus sits at the foot, above the status line, as it does in the dashboard's sidebar.
      focusControl(view, { send, rerender: render, compact: true }),
      el(
        'footer',
        {},
        view.lastError
          ? el('span', { class: 'error', text: view.lastError.message })
          : el('span', { class: 'muted', text: view.fetchedAt ? `Updated ${ago(view.fetchedAt)}` : 'Checking Canvas…' }),
        el(
          'span',
          { class: 'foot-actions' },
          // Blocking the site you're on is an occasional thing, so it sits down here as a link, out of the status line's way.
          canBlockCurrent
            ? el('button', {
                class: 'linklike block-site',
                type: 'button',
                title: `Add ${currentSite} to blocked sites`,
                text: `Block ${currentSite}`,
                onclick: async () => {
                  if (!(await requestOrigins(siteOrigins([currentSite])))) return
                  render(await send('save-settings', { settings: { ...view.settings, sites: [...view.settings.sites, currentSite] } }))
                },
              })
            : null,
          el('button', {
            class: 'linklike',
            text: 'Refresh',
            onclick: refresh,
          }),
        ),
      ),
    ].filter(Boolean),
  )
  wakeTicker() // a countdown may have just been drawn
}

function quickAddForm(view) {
  const title = el('input', { type: 'text', placeholder: 'Task title…', 'aria-label': 'Task title' })
  const course = el('input', { type: 'text', placeholder: 'Course (optional)', 'aria-label': 'Course' })
  const est = el(
    'select',
    { 'aria-label': 'Minutes', style: 'width:auto' },
    [15, 30, 45, 60].map((m) => el('option', { value: m, selected: m === 30, text: `${m} min` })),
  )
  return el(
    'form',
    {
      class: 'quick-add',
      onsubmit: async (e) => {
        e.preventDefault()
        if (!title.value.trim()) return
        showQuickAdd = false
        const todayEnd = new Date()
        todayEnd.setHours(23, 59, 0, 0)
        render(await send('add-task', { title: title.value.trim(), course: course.value.trim(), dueAt: todayEnd.toISOString(), estimateMinutes: Number(est.value) }))
      },
    },
    el('div', { class: 'quick-add-row' }, title, el('button', { class: 'btn primary small', type: 'submit', text: 'Add' })),
    el('div', { class: 'quick-add-sub' }, course, est, el('span', { class: 'muted', style: 'font-size:11.5px', text: 'Due today' })),
  )
}

// Don't redraw while a countdown ("End early in 8s") is running, or it would reset.
const busy = () => Boolean(document.querySelector('.slow strong'))
onChange(() => busy() || render())
const wakeTicker = startTicker(() => render(), { playSoundOnFinish: () => latestSound })
render()
// Check Canvas again when the popup opens, so work just handed in is already ticked.
send('refresh-if-stale').then((view) => busy() || render(view))
