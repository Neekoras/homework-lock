import { flip, positions, settle } from '../lib/motion.js'
import { holdFocus } from '../lib/focus.js'
import { hasOrigins, onChange, requestOrigins, send } from '../lib/bridge.js'
import { ESTIMATE_CHOICES, GROUPS, PALETTES, REPEATS, SITE_PRESETS, byUrgency, cleanSite, groupOf, isDone } from '../lib/lock.js'
import {
  applyTheme,
  courseColor,
  doneList,
  dueLabel,
  el,
  firstName,
  focusControl,
  minutesLabel,
  slowButton,
  startTicker,
  strip,
  studyLink,
  timeLeft,
  todoList,
  workList,
} from '../lib/render.js'
import { normalizeBaseUrl } from '../lib/canvas.js'
import { gradeText } from '../lib/grades.js'
import { confetti } from '../lib/confetti.js'
import { gradesView } from './grades.js'
import { createFocusMode } from './focus-mode.js'
import { canvasOrigin, siteOrigins } from '../lib/store.js'
import { DEFAULT_MODEL, MODELS } from '../lib/study.js'

const app = document.getElementById('app')
let savedFlash = null
let showAddTask = false
let taskOpener = 'topbar' // which "+ New task" button opened the dialog, so focus can go back to it
let showInbox = false
let inboxOpening = false // the panel grows out of the bell once, not on every redraw
let animateNext = true // play the entrance once, on the first draw after the page loads
let fadeNext = false // a change of tab: the new tab's content fades in, quickly, and nothing else replays
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const EXIT = 'cubic-bezier(0.7, 0, 0.84, 0)' // leaving: slow out of rest, then gone
let showDoneToday = false
let courseFilter = 'all'
let upcomingMode = 'days' // 'days' | 'course'
let latestSound = true
let latestView = null // the state last drawn, for opening focus mode from the address bar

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
  latestSound = view.settings?.focusSound !== false
  latestView = view
  applyTheme(view.settings)
  // Focus mode sits outside #app and is never rebuilt; it only hears about the new state.
  focusMode.update(view)
  if (!view.connected && focusMode.isOpen()) focusMode.close()
  // Don't redraw under someone typing in a settings or add-task field.
  const active = document.activeElement
  if (active && app.contains(active) && ['INPUT', 'SELECT'].includes(active.tagName) && active.type !== 'checkbox' && !view.forceRender) return
  const page = view.connected ? await dashboard(view) : connect(view)
  const entering = animateNext
  const fading = fadeNext && !entering
  app.classList.toggle('enter', entering)
  animateNext = false
  fadeNext = false
  const refocus = holdFocus(app) // put keyboard focus and scrolling back once the new page is in
  app.replaceChildren(page)
  // The tab pill slides to the new tab; what's under the bar fades in once. Nothing inside it moves.
  if (fading && !calm.matches) app.querySelector('#tabpanel')?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: 'ease-out' })
  settle(app, { enter: entering || fading })
  wakeTicker() // a countdown may have just been drawn
  const dialog = app.querySelector('dialog.task-dialog')
  if (dialog) {
    dialog.showModal()
    dialog.querySelector('input')?.focus()
  }
  refocus()
}

// ---- connecting -------------------------------------------------------------

function connect(view, message = null) {
  const address = el('input', { type: 'text', placeholder: 'e.g. canvas.myschool.edu', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Your school’s Canvas address' })
  const token = el('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Access token (optional)' })
  const error = el('p', { class: 'error', role: 'alert', text: message ?? '' })
  const button = el('button', { class: 'btn primary', type: 'submit', text: 'Connect Canvas' })
  // A look around first: made-up classes and homework, with no permission asked and nothing read from Canvas.
  const tryDemo = el('button', {
    class: 'btn',
    type: 'button',
    text: 'Try it with sample data',
    onclick: async () => {
      tryDemo.disabled = true
      const result = await send('start-demo')
      if (!result || result.error) {
        tryDemo.disabled = false
        error.textContent = 'That didn’t work. Try again.'
        return
      }
      await render({ ...result, forceRender: true })
    },
  })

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
        const ready = () => {
          button.disabled = false
          button.textContent = 'Connect Canvas'
        }
        // Whatever goes wrong, the button comes back so the student can try again.
        try {
          // Chrome only lets an extension read a site the student has approved, and only asks from a click.
          const allowed = await requestOrigins([canvasOrigin(baseUrl)])
          if (!allowed) {
            error.textContent = 'Chrome didn’t give permission. Press Connect Canvas again and choose Allow.'
            return
          }
          button.disabled = true
          button.textContent = 'Connecting…'
          const result = await send('connect', { url: baseUrl, token: token.value.trim() })
          if (!result || result.error) {
            ready()
            error.textContent = result?.error ?? 'That didn’t work. Try again.'
            if (result?.kind === 'login') error.append(' ', el('a', { href: baseUrl, target: '_blank', rel: 'noreferrer', text: 'Open Canvas to log in' }), '.')
            return
          }
          await render({ ...result, forceRender: true })
        } catch {
          ready()
          error.textContent = 'That didn’t work. Try again.'
        }
      },
    },
    el('div', { class: 'brand' }, el('div', { class: 'brand-mark' }, lockSvg()), el('h1', { text: 'Connect your Canvas' })),
    el('p', { class: 'muted', text: 'Homework Lock uses the Canvas login you already have in this browser. There’s no password or key to enter.' }),
    el(
      'ol',
      {},
      el('li', { text: 'Open Canvas the way you normally do and log in.' }),
      el('li', { text: 'Copy the address from the top of that tab and paste it here. Any Canvas page works.' }),
      el('li', { text: 'Chrome will ask to “read and change” that site. That’s Chrome’s standard wording; Homework Lock only reads.' }),
    ),
    el('label', { class: 'field' }, el('span', { text: 'Your school’s Canvas address' }), address),
    error,
    button,
    el('div', { class: 'demo-try' }, tryDemo, el('span', { class: 'muted', text: 'No Canvas login needed. The classes and grades are made up.' })),
    el(
      'details',
      {},
      el('summary', { text: 'Still not working? Use an access token' }),
      el('p', { class: 'muted', text: 'Some schools sign you in on a different address. You can use an access token instead: in Canvas, open Account, then Settings, then New Access Token.' }),
      el('label', { class: 'field' }, el('span', { text: 'Access token (optional)' }), token),
    ),
    el('p', { class: 'muted' }, 'It never changes anything in Canvas. ', privacyLink()),
  )
  void view
  // Tasks and settings outlive a disconnect, so deleting them has to be reachable from here too.
  return el('div', { class: 'connect-page' }, form, el('p', { class: 'connect-erase' }, eraseButton('linklike')))
}

const privacyLink = () => el('a', { class: 'linklike', href: '../privacy/privacy.html', target: '_blank', rel: 'noopener', text: 'How Homework Lock handles your data' })

// Deleting is slow on purpose: a ten-second countdown that can be cancelled.
const eraseButton = (cls = 'btn danger') => slowButton('Delete all my data', 10, async () => render({ ...(await send('erase-all')), forceRender: true }), cls)

/** Clears the sample data and goes back to the connect screen. */
const leaveDemo = async () => render({ ...(await send('leave-demo')), forceRender: true })

/** Shown on every tab while the sample data is on, so made-up work is never mistaken for the student's own. */
function demoBanner() {
  return el(
    'div',
    { class: 'demo-banner', role: 'region', 'aria-label': 'Sample data' },
    el('p', {}, el('strong', { text: 'You’re looking at sample data.' }), ' The classes, homework and grades are made up, and no sites are really blocked. This is a preview.'),
    el('button', {
      class: 'btn primary',
      type: 'button',
      text: 'Connect Canvas',
      title: 'Clear the sample data and connect your own Canvas',
      onclick: leaveDemo,
    }),
  )
}

// ---- focus mode -----------------------------------------------------------------

// The full-screen view over the dashboard. It lives at #focus so a reload keeps it, and it is not a tab.
const focusMode = createFocusMode({
  send,
  rerender: (next) => render({ ...next, forceRender: true }),
  refresh: () => render({ forceRenderOnly: true }),
  onClose: leftFocusMode,
})
let focusOpener = 'tile' // which button opened it, so focus can go back there

/** Open focus mode over the To do tab. `view` is the newest state, when the caller has just changed it. */
function openFocusMode(from, view = null, options = {}) {
  focusOpener = from
  history.replaceState(null, '', '#focus')
  const moved = tab !== 'overview'
  tab = 'overview'
  focusMode.open(view, options)
  if (moved) render({ forceRenderOnly: true })
}

function leftFocusMode() {
  if (location.hash === '#focus') history.replaceState(null, '', '#')
  const opener = app.querySelector(`[data-focus-opener="${focusOpener}"]`) ?? app.querySelector('[data-focus-opener]')
  opener?.focus()
}

// Typing #focus into the address bar, or going back from it.
addEventListener('hashchange', () => {
  const wanted = location.hash === '#focus'
  if (wanted && !focusMode.isOpen() && latestView?.connected) openFocusMode('tile', latestView)
  else if (!wanted && focusMode.isOpen()) focusMode.close()
})

// ---- the dashboard ------------------------------------------------------------

const validTabs = new Set(['overview', 'upcoming', 'courses', 'grades', 'settings'])
const initialHash = location.hash.slice(1)
let tab = validTabs.has(initialHash) ? initialHash : 'overview'

async function dashboard(view) {
  const refresh = el('button', {
    class: 'btn ghost',
    text: 'Refresh',
    onclick: async () => {
      refresh.textContent = 'Refreshing…'
      render({ ...(await send('refresh')), forceRender: true })
    },
  })
  const pick = (name) => () => {
    fadeNext = tab !== name
    tab = name
    history.replaceState(null, '', name === 'overview' ? '#' : `#${name}`)
    return render({ ...view, forceRender: true })
  }

  return el(
    'div',
    { class: 'shell' },
    // The sidebar: where you are, your classes, and focus. On a phone it opens up into the page (see dashboard.css).
    el(
      'aside',
      { class: 'sidebar', 'aria-label': 'Navigation' },
      el('div', { class: 'side-brand' }, el('div', { class: 'brand-mark' }, lockSvg()), el('span', { class: 'side-name', text: 'Homework Lock' })),
      el('button', {
        class: 'btn side-new',
        'data-opens': 'task-dialog',
        'data-from': 'topbar',
        text: '+ New task',
        onclick: () => openTaskDialog(view, 'topbar'),
      }),
      tabBar(pick, view),
      courseNav(view, pick),
      sideFocus(view),
    ),
    el(
      'div',
      { class: 'main' },
      el(
        'header',
        { class: 'topbar' },
        el('div', { class: 'brand' }, el('div', {}, el('h1', { text: `Hello, ${firstName(view.canvas)}` }), el('p', { class: 'muted', text: summary(view) }))),
        el('div', { class: 'top-actions' }, refresh, inboxButton(view)),
      ),
      view.lastError ? el('p', { class: 'notice', role: 'alert', text: view.lastError.message }) : null,
      view.demo ? demoBanner() : await setupCard(view, pick('settings')),
      addTaskPanel(view, (next) => render({ ...next, forceRender: true })),
      el(
        'div',
        { id: 'tabpanel', role: 'tabpanel', 'aria-labelledby': `tab-${tab}` },
        tab === 'settings' ? await settingsView(view) : tab === 'upcoming' ? upcomingView(view) : tab === 'courses' ? coursesView(view) : tab === 'grades' ? gradesView(view, (next) => render({ ...next, forceRender: true })) : overview(view),
      ),
    ),
  )
}

/** Your classes in the sidebar: pick one to see only its work on the To do list; pick it again for everything. */
function courseNav(view, pick) {
  const courses = (view.courses ?? []).filter((c) => !c.muted)
  if (courseFilter !== 'all' && !courses.some((c) => c.name === courseFilter)) courseFilter = 'all'
  const done = courses.reduce((sum, c) => sum + c.done, 0)
  const total = done + courses.reduce((sum, c) => sum + c.open, 0)
  const noteFor = (c) => {
    if (!c.open && !c.done) return 'Nothing due'
    if (!c.open) return `All ${c.done} done`
    return `${c.open} to do${c.overdue ? `, ${c.overdue} late` : ''}`
  }
  const choose = (name) => async () => {
    courseFilter = name === 'all' || courseFilter === name ? 'all' : name
    if (tab !== 'overview') return pick('overview')()
    return render({ ...view, forceRender: true })
  }
  const row = (name, label, note, color) =>
    el(
      'li',
      { 'data-key': `course-${name}` },
      el(
        'button',
        { class: 'course-row', 'aria-pressed': String(courseFilter === name), onclick: choose(name) },
        el('span', { class: 'course-dot', style: `background:${color}` }),
        el('span', { class: 'course-row-name', text: label }),
        el('span', { class: 'course-row-note', text: note }),
      ),
    )
  return el(
    'section',
    { class: 'side-courses', 'aria-labelledby': 'side-courses-h' },
    el('h2', { class: 'side-label', id: 'side-courses-h', text: 'Classes' }),
    courses.length
      ? el(
          'ul',
          { class: 'course-rows', 'aria-label': 'Courses' },
          row('all', 'All courses', total ? `${total - done} to do` : 'Nothing due', 'var(--ink)'),
          [...courses].sort((a, b) => a.name.localeCompare(b.name)).map((c) => row(c.name, c.name, noteFor(c), courseColor(c.name, view))),
        )
      : el('p', { class: 'empty', text: 'No courses found in Canvas yet.' }),
  )
}

/** Focus, at the foot of the sidebar: whether sites are blocked, and a session to start. */
function sideFocus(view) {
  const rerender = (next) => render({ ...next, forceRender: true })
  return el(
    'section',
    { class: 'side-focus todo-focus', 'aria-label': 'Focus' },
    el(
      'div',
      { class: 'todo-focus-status' },
      strip(view),
      view.lock.reason === 'break' ? el('button', { class: 'linklike', text: 'End pass', onclick: async () => rerender(await send('end-break')) }) : null,
    ),
    focusControl(view, { send, rerender, compact: true }),
    view.lock.reason === 'focus' ? el('button', { class: 'linklike focus-open-link', type: 'button', 'data-focus-opener': 'card', text: 'Open focus mode', onclick: () => openFocusMode('card', view) }) : null,
  )
}

/** How many things are still to do: the number beside "To do" in the sidebar. */
const openCount = (view) => byUrgency(view.items, view.manualDone, new Date()).length

const NAV_ICONS = {
  overview: () => icon(svg('rect', { x: 4, y: 4, width: 16, height: 16, rx: 3 }), svg('path', { d: 'M8.5 12l2.5 2.5 4.5-5' })),
  upcoming: () => icon(svg('rect', { x: 4, y: 5, width: 16, height: 15, rx: 2 }), svg('path', { d: 'M4 10h16M9 3v4M15 3v4' })),
  courses: () => icon(svg('path', { d: 'M5 4.5h10a3 3 0 0 1 3 3V20H8a3 3 0 0 1-3-3z' }), svg('path', { d: 'M5 17a3 3 0 0 1 3-3h10' })),
  grades: () => icon(svg('path', { d: 'M5 20V11M12 20V5M19 20v-6' })),
  settings: () => ICONS.gear(),
}

const TABS = [
  ['overview', 'To do'],
  ['upcoming', 'Upcoming'],
  ['courses', 'Courses'],
  ['grades', 'Grades'],
  ['settings', 'Settings'],
]

/**
 * The five sections as real tabs: Tab reaches only the selected one, and Left, Right, Home and End
 * move along the row and open the tab they land on.
 */
function tabBar(pick, view) {
  const names = TABS.map(([name]) => name)
  const onkeydown = (e) => {
    const at = names.indexOf(tab)
    const next = (at + 1) % names.length
    const prev = (at - 1 + names.length) % names.length
    // Up and Down in the sidebar; Left and Right where the bar lies across the top (a phone).
    const to = { ArrowRight: next, ArrowDown: next, ArrowLeft: prev, ArrowUp: prev, Home: 0, End: names.length - 1 }[e.key]
    if (to === undefined || e.altKey || e.ctrlKey || e.metaKey) return
    e.preventDefault()
    // The page is rebuilt; keyboard focus follows to the tab that is now selected.
    pick(names[to])().then(() => document.getElementById(`tab-${names[to]}`)?.focus())
  }
  return el(
    'div',
    { class: 'tabs side-nav', role: 'tablist', 'aria-label': 'Dashboard sections', 'aria-orientation': 'vertical', onkeydown },
    TABS.map(([name, text]) =>
      el(
        'button',
        { type: 'button', role: 'tab', id: `tab-${name}`, 'aria-selected': String(tab === name), 'aria-controls': 'tabpanel', tabindex: tab === name ? '0' : '-1', onclick: pick(name) },
        NAV_ICONS[name](),
        el('span', { class: 'tab-name', text }),
        name === 'overview' && view?.plan ? el('span', { class: 'tab-count', 'aria-hidden': 'true', text: String(openCount(view)) }) : null,
      ),
    ),
  )
}

/** Open (or close) the New task pop-up. The top bar's button and the empty To do list both use it. */
function openTaskDialog(view, from) {
  taskOpener = from
  showAddTask = !showAddTask
  render({ ...view, forceRender: true })
}

/**
 * The last step of setting up: Chrome has to be asked, from a click, before any site can be blocked.
 * Shown on every tab until the student says yes, because until then "Locked" blocks nothing.
 */
async function setupCard(view, openSettings) {
  const s = view.settings
  if (!s.sites?.length || !(s.lockEnabled || s.schedule?.enabled)) return null
  if (await hasOrigins(siteOrigins(s.sites))) return null
  // Only ask for the sites Chrome hasn't already been told about.
  const allowed = await Promise.all(s.sites.map((site) => hasOrigins(siteOrigins([site]))))
  const missing = s.sites.filter((_, i) => !allowed[i])
  const error = el('p', { class: 'error', role: 'alert' })
  return el(
    'section',
    { class: 'card setup-card', 'aria-label': 'Allow blocking' },
    el('h2', { text: 'One more step: allow blocking' }),
    el('p', { class: 'muted', text: 'Chrome needs your OK before Homework Lock can block these sites while work is due:' }),
    el('ul', { class: 'sites' }, s.sites.map((site) => el('li', { text: site }))),
    error,
    el(
      'div',
      { class: 'setup-actions' },
      el('button', {
        class: 'btn primary',
        type: 'button',
        text: 'Allow blocking',
        onclick: async () => {
          try {
            const ok = await requestOrigins(siteOrigins(missing.length ? missing : s.sites))
            if (!ok) return void (error.textContent = 'Chrome didn’t give permission. Press Allow blocking again and choose Allow.')
            // Saving the settings again makes the background worker put the blocking rules in place.
            render({ ...(await send('save-settings', { settings: s })), forceRender: true })
          } catch {
            error.textContent = 'That didn’t work. Try again.'
          }
        },
      }),
      el('button', { class: 'linklike', type: 'button', text: 'Change the sites', onclick: openSettings }),
    ),
  )
}

// ---- notification center ------------------------------------------------------

const icon = (...shapes) =>
  svg('svg', { viewBox: '0 0 24 24', width: 18, height: 18, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, shapes)
const ICONS = {
  bell: () => icon(svg('path', { d: 'M6 9a6 6 0 0 1 12 0c0 5 2 6.5 2 6.5H4S6 14 6 9' }), svg('path', { d: 'M10 19.5a2 2 0 0 0 4 0' })),
  gear: () =>
    icon(
      svg('circle', { cx: 12, cy: 12, r: 3 }),
      svg('path', { d: 'M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1' }),
    ),
  close: () => icon(svg('path', { d: 'M6 6l12 12M18 6L6 18' })),
  work: () => icon(svg('path', { d: 'M12 3l9 5-9 5-9-5 9-5z' }), svg('path', { d: 'M3 12.5l9 5 9-5' }), svg('path', { d: 'M3 17l9 5 9-5' })),
  test: () => icon(svg('rect', { x: 5, y: 3, width: 14, height: 18, rx: 2 }), svg('path', { d: 'M9 8h6M9 12h6M9 16h3' })),
  summary: () => icon(svg('path', { d: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01' })),
}

async function closeInbox() {
  if (!showInbox) return
  showInbox = false
  const panel = app.querySelector('.inbox')
  const wasInside = Boolean(panel?.parentElement?.contains(document.activeElement))
  if (panel && !calm.matches) await panel.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(-4px) scale(0.98)' }], { duration: 120, easing: EXIT, fill: 'forwards' }).finished
  await render({ forceRenderOnly: true })
  // The panel is gone; if focus went with it, hand it to the new bell rather than the top of the page.
  if (wasInside && document.activeElement === document.body) app.querySelector('.inbox-bell')?.focus()
}
document.addEventListener('pointerdown', (e) => {
  if (showInbox && !e.target.closest?.('.inbox-wrap')) closeInbox()
})
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !showInbox || document.querySelector('dialog[open]')) return
  closeInbox()
})

/** The bell in the top bar, and the Notification Center that drops out of it. */
function inboxButton(view) {
  const notices = view.inbox ?? []
  const rerender = (next) => render({ ...next, forceRender: true })
  const bell = el(
    'button',
    {
      class: 'btn inbox-bell',
      type: 'button',
      'aria-label': notices.length ? `Notifications, ${notices.length} waiting` : 'Notifications',
      'aria-expanded': String(showInbox),
      'aria-haspopup': 'dialog',
      onclick: () => {
        if (showInbox) return void closeInbox()
        showInbox = true
        inboxOpening = true
        rerender(view).then(() => app.querySelector('.inbox')?.focus())
      },
    },
    ICONS.bell(),
    notices.length ? el('span', { class: 'inbox-dot', text: String(notices.length) }) : null,
  )
  if (!showInbox) return el('div', { class: 'inbox-wrap' }, bell)

  // A card fades and slides out to the right. Only transform and opacity move, so nothing is laid out again.
  const leave = (card, delay = 0) => {
    if (calm.matches) return Promise.resolve()
    return card.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(28px)' }], { duration: 150, delay, easing: EXIT, fill: 'forwards' }).finished
  }
  // Then it is taken out, and the cards that are left glide from where they were to where they are now.
  const CARDS = '.notice-card[data-key]'
  const leaveThen = async (card, change) => {
    await leave(card)
    const before = positions(app, CARDS)
    await rerender(await change())
    flip(app, CARDS, before)
  }

  const card = (notice) => {
    const node = el(
      'li',
      { class: `notice-card${notice.late ? ' is-late' : ''}`, 'data-key': notice.id },
      el('span', { class: 'notice-icon' }, (notice.kind === 'summary' ? ICONS.summary : notice.isTest ? ICONS.test : ICONS.work)()),
      el('div', { class: 'notice-text' }, el('strong', { text: notice.title, title: notice.title }), el('span', { text: notice.detail, title: notice.detail })),
      notice.url
        ? el('a', { class: 'notice-action', href: notice.url, target: '_blank', rel: 'noreferrer', text: 'Open in Canvas' })
        : notice.canTick
          ? el('button', {
              class: 'notice-action',
              type: 'button',
              text: 'Mark done',
              onclick: () => leaveThen(node, () => send('mark-done', { id: notice.itemId, done: true })),
            })
          : el('button', {
              class: 'notice-action',
              type: 'button',
              text: 'See list',
              onclick: () => {
                showInbox = false
                fadeNext = tab !== 'overview'
                tab = 'overview'
                history.replaceState(null, '', '#')
                rerender(view)
              },
            }),
      el(
        'button',
        {
          class: 'notice-dismiss',
          type: 'button',
          'aria-label': `Dismiss: ${notice.title}`,
          onclick: () => leaveThen(node, () => send('dismiss-notice', { id: notice.id })),
        },
        ICONS.close(),
      ),
    )
    return node
  }

  const list = el(
    'ul',
    { class: 'notice-list' },
    notices.map((notice, i) => {
      const node = card(notice)
      node.style.setProperty('--i', Math.min(i, 6))
      return node
    }),
  )
  const panel = el(
    'section',
    { class: `inbox${inboxOpening ? ' opening' : ''}`, role: 'dialog', 'aria-label': 'Notification Center', tabindex: '-1' },
    el(
      'div',
      { class: 'inbox-head' },
      el('h2', { text: 'Notification Center' }),
      el('span', { class: 'inbox-count', text: String(notices.length), 'aria-hidden': 'true' }),
      el(
        'button',
        {
          class: 'inbox-tool',
          type: 'button',
          'aria-label': 'Notification settings',
          title: 'Notification settings',
          onclick: () => {
            showInbox = false
            fadeNext = tab !== 'settings'
            tab = 'settings'
            history.replaceState(null, '', '#settings')
            rerender(view)
          },
        },
        ICONS.gear(),
      ),
      el('button', { class: 'inbox-tool', type: 'button', 'aria-label': 'Close notifications', title: 'Close', onclick: closeInbox }, ICONS.close()),
    ),
    notices.length
      ? list
      : el('p', { class: 'inbox-empty' }, el('strong', { text: 'You’re all caught up' }), 'Reminders about your work will show up here.'),
    notices.length
      ? el(
          'div',
          { class: 'inbox-foot' },
          el('button', {
            class: 'inbox-clear',
            type: 'button',
            text: 'Clear All',
            onclick: async () => {
              await Promise.all([...list.children].map((node, i) => leave(node, Math.min(i, 6) * 40)))
              rerender(await send('clear-notices'))
            },
          }),
        )
      : null,
  )
  inboxOpening = false
  return el('div', { class: 'inbox-wrap' }, bell, panel)
}

/** The New task pop-up: a dialog in the middle of the screen, reachable from every tab. */
function addTaskPanel(view, rerender) {
  if (!showAddTask) return null
  const title = el('input', { type: 'text', placeholder: 'e.g. Do the dishes', 'aria-label': 'Task title', autofocus: true })
  const courseNames = [...new Set(view.courses.filter((c) => !c.muted).map((c) => c.name))]
  const course = el('input', { type: 'text', list: 'course-options', placeholder: 'e.g. Chores (leave empty for Personal)', 'aria-label': 'Course or category' })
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
  // Closing by Esc, Cancel, the × or saving: the dialog is gone, so focus goes back to the button that opened it.
  const closeWith = async (next) => {
    showAddTask = false
    await rerender(next)
    const openers = [...app.querySelectorAll('[data-opens="task-dialog"]')]
    ;(openers.find((button) => button.dataset.from === taskOpener) ?? openers[0])?.focus()
  }
  const close = () => closeWith(view)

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
        closeWith(await send('add-task', { title: title.value.trim(), course: course.value.trim(), dueAt: dueIso, isTest: isTest.checked, estimateMinutes: Number(est.value), repeat: repeat.value || null, repeatDays: [...days] }))
      },
    },
    datalist,
    el('div', { class: 'task-form-head' }, el('h2', { id: 'task-dialog-title', text: 'New task' }), el('button', { type: 'button', class: 'del-btn', 'aria-label': 'Close', text: '×', onclick: close })),
    el('label', { class: 'field' }, el('span', { text: 'Task' }), title),
    el(
      'div',
      { class: 'row' },
      el('label', { class: 'field' }, el('span', { text: 'Class (optional)' }), course),
      el('label', { class: 'field' }, el('span', { text: 'How long it takes' }), est),
    ),
    el(
      'div',
      { class: 'row' },
      el('label', { class: 'field' }, el('span', { text: 'Due (optional)' }), due),
      el('label', { class: 'field' }, el('span', { text: 'Repeats' }), repeat),
    ),
    dayPicker,
    el('label', { class: 'check' }, isTest, 'This is a test to study for'),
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
      // Then the row fades and slides out to the right, it is taken out, and the rows below glide up to
      // where they now belong. Only transform and opacity move. Finishing the last thing gets a bigger burst.
      const last = app.querySelectorAll('ol.todo > li').length === 1
      const at = box.getBoundingClientRect()
      box.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.25, 1.15)' }, { transform: 'scale(1)' }], { duration: 160, easing: 'ease-out' })
      confetti(at.left + at.width / 2, at.top + at.height / 2, last ? { count: 40, spread: 150 } : {})
      row.classList.add('ticked')
      await wait(300)
      await row.animate([{ transform: 'translateX(0)', opacity: 1 }, { transform: 'translateX(24px)', opacity: 0 }], { duration: 150, easing: EXIT, fill: 'forwards' }).finished
      // What sits under the row: the rest of the list, "Done today", and on a narrow page the cards below.
      const MOVED = '.todo-card [data-key], .layout > .stack'
      const before = positions(app, MOVED)
      before.delete(String(item.id)) // if it shows up again under "Done today" it doesn't fly there
      await rerender(await send('mark-done', { id: item.id, done }))
      flip(app, MOVED, before)
      return
    }
    rerender(await send('mark-done', { id: item.id, done }))
  }
  const del = async (item) => rerender(await send('delete-task', { id: item.id }))
  const courses = (view.courses ?? []).filter((c) => !c.muted)
  if (courseFilter !== 'all' && !courses.some((c) => c.name === courseFilter)) courseFilter = 'all'
  const shownItems = courseFilter === 'all' ? view.items : view.items.filter((i) => (i.course || 'Personal') === courseFilter)
  // One list per "when": Overdue, Today, Tomorrow, This week, Later. Each keeps the most urgent first.
  const now = new Date()
  const groups = GROUPS.map((name) => [name, todoList(shownItems.filter((i) => groupOf(i, now) === name), { view, onToggle: toggle, onDelete: del, study: 'here' })]).filter(([, list]) => list.shown)
  const todo = {
    shown: groups.reduce((sum, [, list]) => sum + list.shown, 0),
    node: el(
      'div',
      { class: 'todo-groups' },
      groups.map(([name, list]) =>
        el(
          'section',
          { class: 'todo-group', 'data-group': name, 'aria-label': `${name}, ${list.shown}` },
          el('h3', { class: 'group-head' }, el('span', { class: 'group-dot', 'aria-hidden': 'true' }), el('span', { text: name }), el('span', { class: 'group-count', text: String(list.shown) })),
          list.node,
        ),
      ),
    ),
  }
  const anyNew = view.items.some((i) => view.fresh[i.id])
  // Nothing has ever arrived from Canvas: say so, rather than pretending the list is finished.
  const neverLoaded = Boolean(view.lastError) && !view.fetchedAt
  const emptyNote = neverLoaded
    ? el(
        'p',
        { class: 'empty' },
        'We couldn’t load your assignments yet. ',
        el('button', {
          class: 'linklike',
          type: 'button',
          text: 'Try again',
          onclick: async (e) => {
            e.target.textContent = 'Refreshing…'
            rerender(await send('refresh'))
          },
        }),
      )
    : courseFilter === 'all'
      ? el(
          'div',
          { class: 'empty-state' },
          el('h3', { text: 'Nothing due' }),
          el('p', { class: 'muted', text: 'New assignments show up here automatically.' }),
          el('button', { class: 'btn', type: 'button', 'data-opens': 'task-dialog', 'data-from': 'empty', text: '+ New task', onclick: () => openTaskDialog(view, 'empty') }),
        )
      : el('p', { class: 'empty', text: `Nothing due for ${courseFilter}.` })

  return el(
    'div',
    {},
    tonightCard(view), // the night at a glance, above the list so it's read first
    el(
      'div',
      { class: 'layout' },
      el(
        'section',
        { class: 'card todo-card', 'aria-label': 'To do' },
        el(
          'div',
          { class: 'todo-head' },
          el('h2', { text: 'To do' }),
          anyNew ? el('button', { class: 'linklike', text: 'Mark all as seen', title: 'Clear the New and Date changed tags', onclick: async () => rerender(await send('clear-fresh')) }) : null,
        ),
        todo.shown ? el('p', { class: 'muted todo-hint', text: 'Tick work you finished outside Canvas. Work submitted in Canvas ticks itself.' }) : null,
        todo.shown ? todo.node : emptyNote,
        view.doneToday?.length
          ? el(
              'div',
              {},
              el(
                'button',
                {
                  class: 'done-toggle',
                  'data-key': 'done-today', // its words change when pressed; the key is how focus finds it again
                  'aria-expanded': String(showDoneToday),
                  onclick: () => {
                    showDoneToday = !showDoneToday
                    render({ ...view, forceRender: true })
                  },
                },
                el('span', { text: `Done today (${view.doneToday.length})` }),
                el('span', { text: showDoneToday ? 'Hide' : 'Show' }),
              ),
              showDoneToday ? doneList(view.doneToday, { view, onToggle: toggle, onDelete: del, study: 'here' }) : null,
            )
          : null,
      ),
      el('aside', { class: 'stack', 'aria-label': 'At a glance' }, progressCard(view, courses)),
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
  const count = view.plan.rows.length
  const fact = (label, value, note, action = null) =>
    el(
      'div',
      { class: action ? 'fact fact-study' : 'fact' },
      el('dt', { text: label }),
      el('dd', {}, el('strong', { text: value, title: value }), note ? el('span', { text: note, title: note }) : null, action),
    )

  return el(
    'section',
    { class: 'card tonight-card', 'aria-label': 'Tonight' },
    el('h2', { text: 'Tonight' }),
    el(
      'dl',
      { class: 'facts' },
      fact('Work due by tomorrow', count ? `About ${minutesLabel(view.plan.minutes)}` : 'None', null),
      // The tile leads with when it is; which test it is goes underneath.
      fact('Next test', nextTest ? testWhen : 'None coming up', nextTest ? nextTest.title : null, nextTest ? studyLink(nextTest, 'here', now, 'btn small fact-action') : null),
      focusFact(view),
    ),
  )
}

/**
 * The "Focused today" tile: today's tally and the way into focus mode.
 * While a session runs it shows the time left instead, with the tally underneath.
 */
function focusFact(view) {
  const log = view.focusLog
  const lock = view.lock
  const running = lock.reason === 'focus'
  const tally = log.minutes ? minutesLabel(log.minutes) : 'Not yet'
  const sessions = log.sessions ? `${log.sessions} session${log.sessions === 1 ? '' : 's'}` : null
  // The countdown is kept up to date by focus mode's own tick, not by a redraw.
  const value = running ? el('strong', { 'data-focus-left': lock.focusUntil, text: timeLeft(lock.focusUntil) }) : el('strong', { text: tally, title: tally })
  const note = running ? (log.minutes ? `left · ${tally} today` : 'left in this session') : sessions
  const underway = running || lock.reason === 'rest' // a break is shown in focus mode too
  const button = el('button', {
    class: 'btn small fact-action',
    type: 'button',
    'data-focus-opener': 'tile',
    text: underway ? 'Open focus mode' : 'Start focus',
    onclick: async () => {
      if (underway) return openFocusMode('tile', view)
      button.disabled = true
      // The default length, with no task attached: the same as Start focus on the Focus card.
      const next = await send('start-focus', { minutes: view.settings.focusMinutes })
      if (!next || next.error) return void (button.disabled = false)
      openFocusMode('tile', next)
      render({ ...next, forceRender: true })
    },
  })
  return el('div', { class: 'fact fact-focus' }, el('dt', { text: 'Focused today' }), el('dd', {}, value, note ? el('span', { text: note, title: note }) : null, button))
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
      ? svg('circle', { class: 'ring-done', cx: 110, cy: 110, r: radius, pathLength: 100, style: `--len:${(share * 100).toFixed(1)};stroke:${color}`, 'stroke-dasharray': `${(share * 100).toFixed(1)} 100`, transform: 'rotate(-90 110 110)' })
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
      ring(89 - i * 13, c.done / (c.open + c.done), courseColor(c.name, view), `${c.name}: ${c.done} of ${c.open + c.done} done`, {
        pressed: picked === c,
        dim: Boolean(picked) && picked !== c,
        onPick: choose(c.name),
      }),
    ),
  )
  const row = (name, label, note, color) =>
    el(
      'li',
      { 'data-key': name },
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
        shownTotal ? [el('strong', { 'data-tick': 'done', text: `${percent}%` }), el('span', { text: `${shownDone} of ${shownTotal} done` })] : el('span', { text: 'Nothing due' }),
      ),
    ),
    picked ? el('p', { class: 'progress-picked' }, el('span', { class: 'course-dot', style: `background:${courseColor(picked.name, view)}` }), el('strong', { text: picked.name }), el('span', { text: noteFor(picked) })) : null,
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
      { class: 'tabs', role: 'group', 'aria-label': 'Group by' },
      el('button', { type: 'button', 'aria-pressed': String(upcomingMode === 'days'), text: 'By day', onclick: () => { upcomingMode = 'days'; render({ ...view, forceRender: true }) } }),
      el('button', { type: 'button', 'aria-pressed': String(upcomingMode === 'course'), text: 'By class', onclick: () => { upcomingMode = 'course'; render({ ...view, forceRender: true }) } }),
    ),
  )

  if (upcomingMode === 'course') {
    const byCourse = new Map()
    const now = new Date()
    for (const item of view.items.filter((i) => !isDone(i, view.manualDone, now))) {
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
              const rendered = workList(list, { view, onToggle: toggle, onDelete: del, onEstimate: setEstimate, study: 'here' })
              return el(
                'section',
                { class: 'card day-card' },
                el(
                  'div',
                  { class: 'section-header' },
                  el('span', { class: 'course-chip' }, el('span', { class: 'course-dot', style: `background:${courseColor(name, view)}` }), el('strong', { text: name })),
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
          // Each card is already headed with its day, so the list's own group label is hidden.
          { class: 'upcoming-grid by-day' },
          view.weekly.map((bucket) => {
            const bucketItems = bucket.items.map((r) => r.item)
            const rendered = workList(bucketItems, { view, onToggle: toggle, onDelete: del, onEstimate: setEstimate, study: 'here', groups: ['Overdue', 'Today', 'Tomorrow', 'This week', 'Later', 'No due date'] })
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
      el('div', {}, el('h2', { text: 'Courses' }), el('p', { class: 'muted', text: 'Hide courses that aren’t real classes (like Homeroom). Hidden courses aren’t listed and never block sites.' })),
    ),
    view.courses?.length
      ? el(
          'div',
          { class: 'courses-grid' },
          view.courses.map((c) => {
            const gradeLabel = c.hideTotals ? 'Hidden by school' : gradeText(c.grade, c.score == null ? null : Number(c.score)) || 'No grade'
            return el(
              'section',
              { class: `card course-card${c.muted ? ' muted-course' : ''}`, 'data-key': c.id ?? c.name },
              el(
                'div',
                { class: 'course-head' },
                el(
                  'div',
                  {},
                  el('div', { class: 'course-name' }, el('span', { class: 'course-dot', style: `background:${courseColor(c.name, view)}` }), c.name),
                  c.courseCode ? el('div', { class: 'muted course-code', text: c.courseCode }) : null,
                ),
                el('span', { class: 'grade-badge', text: gradeLabel }),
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
                el('span', { class: 'muted course-foot-note', text: c.muted ? 'Hidden: not listed, never blocks sites' : 'Listed, can block sites' }),
                showSwitch(c, rerender),
              ),
            )
          }),
        )
      : el('div', { class: 'card' }, el('p', { class: 'empty', text: 'No courses yet. Press Refresh to load them from Canvas.' })),
  )
}

/**
 * The "Show in my list" switch on a course card. It can't be pressed twice while the change is being
 * saved, and if the save fails it goes back to where it was and says so beside it.
 */
function showSwitch(c, rerender) {
  const failed = el('span', { class: 'error switch-error', role: 'alert' })
  // On means listed. The setting underneath is still "muted", and the message still flips it.
  // The name never changes with the state, so focus finds this switch again after the redraw.
  const box = el('input', {
    type: 'checkbox',
    checked: !c.muted,
    'aria-label': `Show ${c.name} in my list`,
    onchange: async () => {
      const name = box.getAttribute('aria-label')
      const hadFocus = document.activeElement === box
      // A disabled box can't keep keyboard focus, so it is handed back once the answer is in.
      const refocus = (node) => hadFocus && [document.body, box].includes(document.activeElement) && node?.focus()
      failed.textContent = ''
      box.disabled = true
      label.classList.add('is-saving')
      const next = await send('toggle-mute-course', { course: c.name }).catch(() => null)
      if (next && !next.error) {
        await rerender(next)
        return refocus([...app.querySelectorAll('.course-card input[type="checkbox"]')].find((node) => node.getAttribute('aria-label') === name))
      }
      box.checked = !c.muted
      box.disabled = false
      label.classList.remove('is-saving')
      failed.textContent = 'Couldn’t save. Try again.'
      refocus(box)
    },
  })
  const label = el('label', { class: 'check' }, box, 'Show in my list')
  return el('span', { class: 'course-switch' }, failed, label)
}

// ---- settings ---------------------------------------------------------------

async function settingsView(view) {
  return el(
    'div',
    { class: 'settings-wrap' },
    // Two columns on a wide page, kept about the same height: blocking, focus and how it looks, then
    // reminders, study guides and the account (what removes something stays last).
    el('div', { class: 'settings-col' }, await sitesPanel(view), whenPanel(view), openingPanel(view), focusSessionsPanel(view), lookPanel(view)),
    el('div', { class: 'settings-col' }, remindersPanel(view), await studyPanel(view), canvasPanel(view)),
  )
}

/** One line for the top of the page: what has to be finished to unblock the sites first, then everything open. */
function summary(view) {
  const open = byUrgency(view.items, view.manualDone, new Date()).length
  const blocking = view.lock.blocking.length
  if (!open) return 'Nothing to do'
  if (view.demo || !view.settings.lockEnabled || !blocking) return `${open} to do`
  return `Finish ${blocking} to unblock your sites · ${open} to do in all`
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

async function save(view, patch) {
  const settings = { ...view.settings, ...patch, notify: { ...view.settings.notify, ...(patch.notify ?? {}) } }
  savedFlash = Date.now()
  render({ ...(await send('save-settings', { settings })), forceRender: true })
}

const savedNote = () => (savedFlash && Date.now() - savedFlash < 2500 ? el('span', { class: 'saved', role: 'status', text: 'Saved' }) : null)

function lookPanel(view) {
  const s = view.settings
  return el(
    'section',
    { class: 'card panel', 'aria-label': 'Look' },
    el('div', { class: 'panel-head' }, el('h2', { text: 'Look' })),
    el(
      'div',
      { class: 'field' },
      el('span', { id: 'palette-label', text: 'Colours' }),
      el(
        'div',
        { class: 'palettes', role: 'radiogroup', 'aria-labelledby': 'palette-label' },
        Object.entries(PALETTES).map(([id, { name, swatch }]) =>
          el(
            'button',
            {
              type: 'button',
              class: 'palette',
              role: 'radio',
              'aria-checked': String((s.palette ?? 'paper') === id),
              onclick: () => save(view, { palette: id }),
            },
            el('span', { class: 'palette-swatch', style: `background:${swatch[0]}` }, el('span', { style: `background:${swatch[1]}` })),
            name,
          ),
        ),
      ),
    ),
    el('label', { class: 'field' }, el('span', { text: 'Theme' }), select(s.theme ?? 'system', [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']], (v) => save(view, { theme: v }))),
  )
}

function focusSessionsPanel(view) {
  const s = view.settings
  return el(
    'section',
    { class: 'card panel', 'aria-label': 'Focus sessions' },
    el('div', { class: 'panel-head' }, el('h2', { text: 'Focus sessions' })),
    el(
      'div',
      { class: 'row' },
      el('label', { class: 'field' }, el('span', { text: 'Session length (minutes)' }), number(s.focusMinutes, 5, 180, (v) => save(view, { focusMinutes: v }))),
      el('label', { class: 'field' }, el('span', { text: 'Break after a session (minutes)' }), number(s.focusBreakMinutes, 1, 60, (v) => save(view, { focusBreakMinutes: v }))),
    ),
    el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: s.focusSound !== false, onchange: (e) => save(view, { focusSound: e.target.checked }) }), 'Chime when a session ends'),
  )
}

/** The list of sites, and Chrome's OK to block them. */
async function sitesPanel(view) {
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
    { class: 'card panel', 'aria-label': 'Blocked sites' },
    el('div', { class: 'panel-head' }, el('h2', { text: 'Blocked sites' }), savedNote()),
    el('p', { class: 'muted', text: 'Blocked during focus sessions, during blocked hours, and while work is due.' }),
    el('ul', { class: 'sites' }, s.sites.map((site) => el('li', { 'data-key': site }, site, el('button', { 'aria-label': `Stop blocking ${site}`, text: '×', onclick: () => save(view, { sites: s.sites.filter((x) => x !== site) }) })))),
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
  )
}

/** The two reasons sites get blocked: work that's due, and set hours whatever is due. */
function whenPanel(view) {
  const s = view.settings
  const sch = s.schedule
  const setHours = (patch) => save(view, { schedule: { ...sch, ...patch } })
  const flip = (day) => setHours({ days: sch.days.includes(day) ? sch.days.filter((d) => d !== day) : [...sch.days, day].sort() })
  return el(
    'section',
    { class: 'card panel', 'aria-label': 'When to block' },
    el('div', { class: 'panel-head' }, el('h2', { text: 'When to block' })),
    el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: s.lockEnabled, onchange: (e) => save(view, { lockEnabled: e.target.checked }) }), 'Block while work is due'),
    s.lockEnabled
      ? el(
          'div',
          { class: 'sub-settings' },
          el(
            'label',
            { class: 'field' },
            el('span', { text: 'Work counts when it’s due' }),
            select(s.window, [['today', 'Today'], ['24h', 'In the next 24 hours'], ['48h', 'In the next 48 hours']], (v) => save(view, { window: v })),
          ),
          el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: s.includeOverdue, onchange: (e) => save(view, { includeOverdue: e.target.checked }) }), 'Overdue homework counts'),
          el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: s.includeTests, onchange: (e) => save(view, { includeTests: e.target.checked }) }), 'Tests count until I tick “Studied today”'),
          el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: Boolean(s.hours), onchange: (e) => save(view, { hours: e.target.checked ? { start: '15:00', end: '22:00' } : null }) }), el('span', {}, 'Only between these times', s.hours ? null : el('span', { class: 'muted', text: ' (off: blocks at any time of day)' }))),
          s.hours
            ? [
                el(
                  'div',
                  { class: 'row' },
                  el('label', { class: 'field' }, el('span', { text: 'From' }), el('input', { type: 'time', value: s.hours.start, onchange: (e) => save(view, { hours: { ...s.hours, start: e.target.value } }) })),
                  el('label', { class: 'field' }, el('span', { text: 'Until' }), el('input', { type: 'time', value: s.hours.end, onchange: (e) => save(view, { hours: { ...s.hours, end: e.target.value } }) })),
                ),
                el('p', { class: 'muted', text: 'Outside them, due work doesn’t block.' }),
              ]
            : null,
        )
      : null,
    el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: sch.enabled, onchange: (e) => setHours({ enabled: e.target.checked }) }), 'Blocked hours: block at set times, even when nothing is due'),
    sch.enabled
      ? el(
          'div',
          { class: 'sub-settings' },
          el(
            'div',
            { class: 'row' },
            el('label', { class: 'field' }, el('span', { text: 'From' }), el('input', { type: 'time', value: sch.start, 'aria-label': 'Blocked hours start', onchange: (e) => e.target.value && setHours({ start: e.target.value }) })),
            el('label', { class: 'field' }, el('span', { text: 'Until' }), el('input', { type: 'time', value: sch.end, 'aria-label': 'Blocked hours end', onchange: (e) => e.target.value && setHours({ end: e.target.value }) })),
          ),
          el(
            'div',
            { class: 'days', role: 'group', 'aria-label': 'Days' },
            DAY_NAMES.map((name, day) => el('button', { type: 'button', class: 'day', 'aria-pressed': String(sch.days.includes(day)), 'aria-label': name, title: name, text: name.slice(0, 2), onclick: () => flip(day) })),
          ),
          sch.days.length ? null : el('p', { class: 'muted', text: 'Pick at least one day, or nothing is blocked.' }),
        )
      : null,
  )
}

/** What happens on the blocked page: a wait and then a pass, or blocked until the work is done. */
function openingPanel(view) {
  const s = view.settings
  const waits = s.blockStyle === 'pause' || s.schedule.enabled
  return el(
    'section',
    { class: 'card panel', 'aria-label': 'When I open a blocked site' },
    el('div', { class: 'panel-head' }, el('h2', { text: 'When I open a blocked site' })),
    el(
      'label',
      { class: 'field' },
      el('span', { text: 'While work is due' }),
      select(s.blockStyle, [['pause', 'Make me wait, then give me a pass'], ['block', 'Keep it blocked until my work is done']], (v) => save(view, { blockStyle: v })),
    ),
    s.schedule.enabled ? el('p', { class: 'muted', text: 'During blocked hours you always get the wait-then-pass screen.' }) : null,
    waits
      ? [
          el('label', { class: 'field' }, el('span', { text: 'First wait (seconds)' }), number(s.pauseSeconds, 5, 120, (v) => save(view, { pauseSeconds: v }))),
          el('p', { class: 'muted', text: 'Doubles each time you take a pass that day, up to 5 minutes. You pick 5 to 15 minutes on the blocked page.' }),
        ]
      : null,
    s.blockStyle === 'pause'
      ? null
      : el(
          'div',
          { class: 'row' },
          el('label', { class: 'field' }, el('span', { text: 'Pass length (minutes)' }), number(s.breakMinutes, 1, 60, (v) => save(view, { breakMinutes: v }))),
          el('label', { class: 'field' }, el('span', { text: 'Passes per day' }), number(s.breaksPerDay, 0, 20, (v) => save(view, { breaksPerDay: v }))),
        ),
    view.lock.reason === 'break' ? el('button', { class: 'btn', text: 'End my pass now', onclick: async () => render({ ...(await send('end-break')), forceRender: true }) }) : null,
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
    el('h2', { text: 'Reminders' }),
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
  )
}

// ---- study guides ----

const ANTHROPIC = ['https://api.anthropic.com/*']
const inExtension = Boolean(globalThis.chrome?.runtime?.id)
let standInAi = { hasKey: false, model: DEFAULT_MODEL } // outside the extension there is no storage to read
let aiNote = null // what the last press did
let aiNoteUntil = 0 // storage changes redraw the page more than once, so the note stays a few seconds, not one draw
const say = (text) => ((aiNoteUntil = Date.now() + 4000), text)
let showAiKey = false

/** Whether a key is stored, and the model picked. The key itself is never kept on the page. */
async function aiSettings() {
  if (!inExtension) return standInAi
  try {
    const { aiKey, aiModel } = await chrome.storage.local.get(['aiKey', 'aiModel'])
    return { hasKey: Boolean(aiKey), model: MODELS.some((m) => m.id === aiModel) ? aiModel : DEFAULT_MODEL }
  } catch {
    return { hasKey: false, model: DEFAULT_MODEL }
  }
}

/** "claude-opus-5-5" as people say it: "Claude Opus 5.5". */
function modelName(id) {
  const [maker, family, ...version] = id.split('-')
  const cap = (word) => word.charAt(0).toUpperCase() + word.slice(1)
  return `${cap(maker)} ${cap(family)} ${version.join('.')}`
}

async function studyPanel(view) {
  const ai = await aiSettings()
  const redraw = () => render({ forceRenderOnly: true })
  const input = el('input', {
    id: 'ai-key',
    type: showAiKey ? 'text' : 'password',
    autocomplete: 'off',
    spellcheck: 'false',
    placeholder: ai.hasKey ? 'Paste a new key to replace it' : 'Paste your key',
    'aria-describedby': 'ai-key-hint',
  })
  const error = el('p', { class: 'error', role: 'alert' })
  if (Date.now() > aiNoteUntil) aiNote = null
  const status = el('p', { class: 'muted', role: 'status', text: aiNote ?? (ai.hasKey ? 'Key saved on this device.' : '') })
  const toggle = el('button', {
    class: 'btn',
    type: 'button',
    'data-key': 'ai-key-show', // its word changes when pressed
    'aria-pressed': String(showAiKey),
    'aria-controls': 'ai-key',
    text: showAiKey ? 'Hide' : 'Show',
    onclick: () => {
      showAiKey = !showAiKey
      input.type = showAiKey ? 'text' : 'password'
      toggle.textContent = showAiKey ? 'Hide' : 'Show'
      toggle.setAttribute('aria-pressed', String(showAiKey))
    },
  })
  const store = async (payload, done) => {
    try {
      const result = await send('ai-settings', payload)
      if (result?.error) throw new Error('refused')
    } catch {
      // The stand-in has nowhere to keep it; in the extension this is a real failure.
      if (inExtension) return void (error.textContent = 'That didn’t work. Try again.')
    }
    done()
    redraw()
  }
  const saveKey = async () => {
    error.textContent = ''
    const aiKey = input.value.trim()
    if (!aiKey) return void (error.textContent = 'Paste your Anthropic key first.')
    // Chrome only asks from a click, so this comes before anything else that waits.
    let allowed = false
    try {
      allowed = await requestOrigins(ANTHROPIC)
    } catch {
      allowed = false
    }
    if (!allowed) return void (error.textContent = 'Chrome needs permission to reach Anthropic before guides can be made.')
    await store({ aiKey }, () => {
      showAiKey = false
      standInAi = { ...standInAi, hasKey: true }
      aiNote = say('Key saved on this device.')
    })
  }
  const removeKey = () =>
    store({ aiKey: '' }, () => {
      standInAi = { ...standInAi, hasKey: false }
      aiNote = say('Key removed from this device.')
    })
  const pickModel = (aiModel) =>
    store({ aiModel }, () => {
      standInAi = { ...standInAi, model: aiModel }
      aiNote = say('Model saved.')
    })

  return el(
    'section',
    { class: 'card panel', 'aria-label': 'Study guides' },
    el('div', { class: 'panel-head' }, el('h2', { text: 'Study guides' })),
    el('p', { class: 'muted', text: 'Homework Lock can write a study guide for a test with Claude, using your own Anthropic key.' }),
    view.demo ? el('p', { text: 'Sample study guides work without a key.' }) : null,
    el(
      'form',
      {
        class: 'key-form',
        onsubmit: (e) => {
          e.preventDefault()
          saveKey()
        },
      },
      el('div', { class: 'field' }, el('span', {}, el('label', { for: 'ai-key', text: 'Anthropic API key' })), el('div', { class: 'key-row' }, input, toggle)),
      el(
        'p',
        { class: 'muted', id: 'ai-key-hint' },
        'Get a key at ',
        el('a', { href: 'https://console.anthropic.com/', target: '_blank', rel: 'noreferrer', text: 'console.anthropic.com' }),
        '. Anthropic bills you for what you use, usually a few cents per guide. The key stays in this browser and is sent only to Anthropic.',
      ),
      el(
        'div',
        { class: 'key-row' },
        el('button', { class: 'btn', type: 'submit', text: 'Save' }),
        ai.hasKey ? el('button', { class: 'btn danger', type: 'button', text: 'Remove key', onclick: removeKey }) : null,
      ),
      error,
      status,
    ),
    el(
      'label',
      { class: 'field' },
      el('span', { text: 'Model' }),
      select(ai.model, MODELS.map((m) => [m.id, `${m.label} · ${modelName(m.id)}`]), pickModel),
    ),
    el('p', {}, el('a', { class: 'linklike', href: '../privacy/privacy.html#study-guides', target: '_blank', rel: 'noopener', text: 'What gets sent' })),
  )
}

function canvasPanel(view) {
  return el(
    'section',
    { class: 'card panel', 'aria-label': 'Canvas and sync' },
    el('h2', { text: 'Canvas & sync' }),
    // The sample account isn't a real one, so there is nothing to be "connected as" or to disconnect from.
    view.demo
      ? el('p', { text: 'You’re looking at sample data, not a real Canvas account.' })
      : el('p', {}, `Connected as ${view.canvas.name} at `, el('span', { class: 'mono', text: new URL(view.canvas.baseUrl).hostname }), '.'),
    // Safe things first; what removes something comes last, below a line.
    el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: view.settings.syncEnabled !== false, onchange: (e) => save(view, { syncEnabled: e.target.checked }) }), 'Sync settings and blocked sites across my Chrome profiles'),
    el('p', {}, privacyLink()),
    // Leaving the sample loses nothing real, so it is one click. Disconnecting is slow and can be cancelled.
    view.demo
      ? el('button', { class: 'btn', text: 'Leave sample data', onclick: leaveDemo })
      : slowButton('Disconnect', 5, async () => render({ ...(await send('disconnect')), forceRender: true })),
    el('hr', { class: 'panel-divider' }),
    eraseButton(),
    el('p', { class: 'muted', text: 'This removes your classes, tasks, ticks, grades, reminders, study guides, Anthropic key and settings from this browser. It can’t be undone.' }),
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
const wakeTicker = startTicker(() => render({ forceRenderOnly: true }), { playSoundOnFinish: () => latestSound })
render().then(() => {
  // A reload while focus mode was open comes straight back to it, without the entrance.
  if (initialHash !== 'focus') return
  if (latestView?.connected) openFocusMode('tile', latestView, { instant: true })
  else history.replaceState(null, '', '#')
})
