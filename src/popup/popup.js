import { onChange, openDashboard, send } from '../lib/bridge.js'
import { el, firstName, strip, workList } from '../lib/render.js'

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
        el('p', { class: 'muted', text: 'Connect your school’s Canvas to list your assignments and tests here, get reminders, and block distracting sites until today’s work is finished.' }),
        el('button', { class: 'btn primary', onclick: openDashboard, text: 'Connect Canvas' }),
      ),
    )
    return
  }

  const toggle = async (item, done) => render(await send('mark-done', { id: item.id, done }))
  const soon = ['Overdue', 'Today', 'Tomorrow', 'This week']
  const tests = workList(view.items.filter((i) => i.isTest), { view, onToggle: toggle, limit: 4, groups: soon })
  const work = workList(view.items.filter((i) => !i.isTest), { view, onToggle: toggle, limit: 7, groups: soon })

  const more = (list) =>
    list.total > list.shown ? el('div', { class: 'more' }, el('button', { class: 'linklike', onclick: openDashboard, text: `See all ${list.total}` })) : null

  app.append(
    el('header', {}, el('h1', { text: `Hello, ${firstName(view.canvas)}` }), el('button', { class: 'btn small', onclick: openDashboard, text: 'Dashboard' })),
    strip(view),
    el(
      'div',
      { class: 'scroll' },
      el('h2', { class: 'section-title', text: 'Tests and quizzes' }),
      tests.shown ? tests.node : el('p', { class: 'empty', text: 'None this week.' }),
      more(tests),
      el('h2', { class: 'section-title', text: 'Assignments' }),
      work.shown ? work.node : el('p', { class: 'empty', text: 'Nothing due this week.' }),
      more(work),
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

onChange(() => render())
render()
