import { hasOrigins, onChange, requestOrigins, send } from '../lib/bridge.js'
import { cleanSite } from '../lib/lock.js'
import { el, firstName, strip, workList } from '../lib/render.js'
import { canvasOrigin, siteOrigins } from '../lib/store.js'
import { normalizeBaseUrl } from '../lib/canvas.js'

const app = document.getElementById('app')
let savedFlash = null

async function render(view) {
  view ??= await send('get-state')
  // Don't redraw under someone typing in a settings field.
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
    el('h1', { text: 'Connect your Canvas' }),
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

async function dashboard(view) {
  const toggle = async (item, done) => render({ ...(await send('mark-done', { id: item.id, done })), forceRender: true })
  const tests = workList(view.items.filter((i) => i.isTest), { view, onToggle: toggle })
  const work = workList(view.items.filter((i) => !i.isTest), { view, onToggle: toggle })
  const refresh = el('button', { class: 'btn', text: 'Refresh', onclick: async () => { refresh.textContent = 'Refreshing…'; render({ ...(await send('refresh')), forceRender: true }) } })

  return el(
    'div',
    {},
    el(
      'div',
      { class: 'top' },
      el('div', {}, el('h1', { text: `Hello, ${firstName(view.canvas)}` }), el('p', { class: 'muted', text: summary(view) })),
      refresh,
    ),
    view.lastError ? el('p', { class: 'notice', role: 'alert', text: view.lastError.message }) : null,
    el(
      'div',
      { class: 'layout' },
      el(
        'div',
        { class: 'stack' },
        el('section', { class: 'card', 'aria-label': 'Tests and quizzes' }, strip(view), el('h2', { class: 'section-title', text: 'Tests and quizzes' }), tests.shown ? tests.node : el('p', { class: 'empty', text: 'No tests or quizzes in the next four weeks.' })),
        el('section', { class: 'card', 'aria-label': 'Assignments' }, el('h2', { class: 'section-title', text: 'Assignments' }), work.shown ? work.node : el('p', { class: 'empty', text: 'No assignments due in the next four weeks.' })),
      ),
      el('div', { class: 'stack' }, await blockingPanel(view), remindersPanel(view), canvasPanel(view)),
    ),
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

  return el(
    'section',
    { class: 'card panel', 'aria-label': 'Blocking' },
    el('div', { class: 'section-row', style: 'display:flex;justify-content:space-between;align-items:baseline' }, el('h2', { text: 'Blocking' }), savedNote()),
    el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: s.lockEnabled, onchange: (e) => save(view, { lockEnabled: e.target.checked }) }), 'Block sites until my work is done'),
    !granted && s.lockEnabled
      ? el(
          'div',
          { class: 'notice' },
          'Chrome hasn’t been told it can block these sites yet, so nothing is blocked.',
          el('button', { class: 'btn small primary', text: 'Allow blocking', onclick: async () => { await requestOrigins(siteOrigins(s.sites)); save(view, {}) } }),
        )
      : null,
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
    el('div', { class: 'field' }, el('span', { text: 'Blocked sites' }),
      el('ul', { class: 'sites' }, s.sites.map((site) => el('li', {}, site, el('button', { 'aria-label': `Stop blocking ${site}`, text: '×', onclick: () => save(view, { sites: s.sites.filter((x) => x !== site) }) })))),
    ),
    el('form', { class: 'add-site', onsubmit: add }, input, el('button', { class: 'btn', type: 'submit', text: 'Add' })),
    addError,
    el(
      'div',
      { class: 'row' },
      el('label', { class: 'field' }, el('span', { text: 'Break length (minutes)' }), number(s.breakMinutes, 1, 60, (v) => save(view, { breakMinutes: v }))),
      el('label', { class: 'field' }, el('span', { text: 'Breaks per day' }), number(s.breaksPerDay, 0, 20, (v) => save(view, { breaksPerDay: v }))),
    ),
    view.lock.reason === 'break' ? el('button', { class: 'btn', text: 'End my break now', onclick: async () => render({ ...(await send('end-break')), forceRender: true }) }) : null,
  )
}

function remindersPanel(view) {
  const n = view.settings.notify
  const has = (h) => n.hoursBefore.includes(h)
  const flip = (h) => save(view, { notify: { hoursBefore: has(h) ? n.hoursBefore.filter((x) => x !== h) : [...n.hoursBefore, h] } })
  return el(
    'section',
    { class: 'card panel', 'aria-label': 'Reminders' },
    el('h2', { text: 'Reminders' }),
    el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: n.enabled, onchange: (e) => save(view, { notify: { enabled: e.target.checked } }) }), 'Send me notifications'),
    el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: has(24), disabled: !n.enabled, onchange: () => flip(24) }), 'A day before something is due'),
    el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: has(2), disabled: !n.enabled, onchange: () => flip(2) }), 'Two hours before'),
    el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: Boolean(n.dailyAt), disabled: !n.enabled, onchange: (e) => save(view, { notify: { dailyAt: e.target.checked ? '16:00' : null } }) }), 'A daily summary of what’s due'),
    n.dailyAt ? el('label', { class: 'field' }, el('span', { text: 'Summary time' }), el('input', { type: 'time', value: n.dailyAt, disabled: !n.enabled, onchange: (e) => save(view, { notify: { dailyAt: e.target.value } }) })) : null,
    el('button', { class: 'btn', text: 'Send a test notification', onclick: () => send('test-notification') }),
    el('p', { class: 'muted', text: 'If nothing appears, check that notifications are allowed for Chrome in your computer’s settings.' }),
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
  const node = el('select', { onchange: (e) => onPick(e.target.value) }, options.map(([v, label]) => el('option', { value: v, selected: v === value, text: label })))
  return node
}

function number(value, min, max, onPick) {
  return el('input', { type: 'number', min, max, value, onchange: (e) => onPick(Math.max(min, Math.min(max, Number(e.target.value) || min))) })
}

onChange(() => render())
render()
