import { onChange, openDashboard, send } from '../lib/bridge.js'
import { el, firstName, focusControl, minutesLabel, rankedList, startTicker, strip, workList } from '../lib/render.js'

const app = document.getElementById('app')

function ago(ms) {
  const minutes = Math.round((Date.now() - ms) / 60_000)
  return minutes < 1 ? 'just now' : minutes < 60 ? `${minutes} min ago` : `${Math.round(minutes / 60)} h ago`
}

async function render(view) {
  view ??= await send('get-state')
  app.replaceChildren()

  if (!view.connected) {
    app.append(
      el(
        'div',
        { class: 'welcome' },
        el('h1', { text: 'See what’s due, and get it done first' }),
        el('p', { class: 'muted', text: 'Connect your school’s Canvas to list your assignments and tests here, get reminders, and block distracting sites while you work.' }),
        el('button', { class: 'btn primary', onclick: openDashboard, text: 'Connect Canvas' }),
      ),
    )
    return
  }

  const toggle = async (item, done) => render(await send('mark-done', { id: item.id, done }))
  const homework = rankedList(view.items.filter((i) => !i.isTest), { view, onToggle: toggle, limit: 5 })
  const tests = workList(view.items.filter((i) => i.isTest && i.status !== 'done'), { view, onToggle: toggle, limit: 3, groups: ['Today', 'Tomorrow', 'This week', 'Later'] })
  const more = (list) =>
    list.total > list.shown ? el('div', { class: 'more' }, el('button', { class: 'linklike', onclick: openDashboard, text: `See all ${list.total}` })) : null

  app.append(
    el('header', {}, el('h1', { text: `Hello, ${firstName(view.canvas)}` }), el('button', { class: 'btn small', onclick: openDashboard, text: 'Dashboard' })),
    strip(view),
    focusControl(view, { send, rerender: render, compact: true }),
    el(
      'div',
      { class: 'scroll' },
      view.plan.rows.length ? el('p', { class: 'plan-line' }, 'Tonight: ', el('strong', { text: `about ${minutesLabel(view.plan.minutes)}` }), ` · ${view.plan.sessions} focus session${view.plan.sessions === 1 ? '' : 's'}`) : null,
      el('h2', { class: 'section-title', text: 'Homework, most important first' }),
      homework.shown ? homework.node : el('p', { class: 'empty', text: 'Nothing left to do. Nice.' }),
      more(homework),
      el('h2', { class: 'section-title', text: 'Tests and quizzes' }),
      tests.shown ? tests.node : el('p', { class: 'empty', text: 'None coming up.' }),
      more(tests),
    ),
    el(
      'footer',
      {},
      view.lastError
        ? el('span', { class: 'error', text: view.lastError.message })
        : el('span', { class: 'muted', text: view.fetchedAt ? `Updated ${ago(view.fetchedAt)}` : 'Not updated yet' }),
      el('button', { class: 'linklike', text: 'Refresh', onclick: async (e) => { e.target.textContent = 'Refreshing…'; render(await send('refresh')) } }),
    ),
  )
}

// Don't redraw while a countdown ("End early in 8s") is running, or it would reset.
const busy = () => Boolean(document.querySelector('.slow strong'))
onChange(() => busy() || render())
startTicker(() => render())
render()
