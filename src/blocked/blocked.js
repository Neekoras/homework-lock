import { onChange, send } from '../lib/bridge.js'
import { cleanSite } from '../lib/lock.js'
import { el, rankedList, slowButton, startTicker, timeLeft, workList } from '../lib/render.js'

const app = document.getElementById('app')
// Only ever a bare domain: this value came from the page address, so it is validated before use.
const site = cleanSite(new URLSearchParams(location.search).get('site')) ?? 'this site'
const siteUrl = site === 'this site' ? null : `https://${site}`

// The wait before a break starts. Long enough to notice you're doing it, short enough to use.
const WAIT_SECONDS = 20

async function render(view) {
  view ??= await send('get-state')
  app.replaceChildren()
  const toggle = async (item, done) => render(await send('mark-done', { id: item.id, done }))
  const heading = el('h1', { class: 'site' })
  heading.append(el('em', { text: site }), ' can wait.')

  if (view.lock.reason === 'focus') {
    // Focus time: blocked whatever is due. Show the clock and what to work on.
    const next = rankedList(view.items, { view, onToggle: toggle, limit: 4 })
    app.append(
      heading,
      el('p', { class: 'lede' }, 'Focus time. ', el('strong', { class: 'mono', 'data-until': view.lock.focusUntil, text: timeLeft(view.lock.focusUntil) }), ' left, then you get a break.'),
      next.shown ? el('div', { class: 'card' }, el('h2', { class: 'section-title', text: 'Work on this' }), next.node) : null,
      el(
        'div',
        { class: 'actions' },
        view.canvas ? el('a', { class: 'btn primary', href: view.canvas.baseUrl, text: 'Open Canvas' }) : null,
        slowButton('End focus early', 10, async () => render(await send('end-focus'))),
      ),
    )
    return
  }

  if (!view.lock.locked) {
    const resting = view.lock.reason === 'break' || view.lock.reason === 'rest'
    const until = view.lock.restUntil ?? view.lock.breakUntil
    app.append(
      el('h1', { class: 'site', text: resting ? 'Break time.' : 'You’re clear.' }),
      resting
        ? el('p', { class: 'lede' }, el('strong', { class: 'mono', 'data-until': until, text: timeLeft(until) }), ' left, then back to it.')
        : el('p', { class: 'lede', text: 'Nothing is blocking right now.' }),
      siteUrl ? el('a', { class: 'btn primary', href: siteUrl, text: `Go to ${site}` }) : null,
    )
    return
  }

  const n = view.lock.blocking.length
  const list = workList(view.lock.blocking, { view, onToggle: toggle })
  app.append(
    heading,
    el('p', { class: 'lede', text: `${n} thing${n === 1 ? ' is' : 's are'} due first. Finish ${n === 1 ? 'it' : 'them'} and this page goes away on its own.` }),
    el('div', { class: 'card' }, list.node),
    el(
      'div',
      { class: 'actions' },
      view.canvas ? el('a', { class: 'btn primary', href: view.canvas.baseUrl, text: 'Open Canvas' }) : null,
      view.breaksLeft > 0
        ? slowButton(`Take a ${view.settings.breakMinutes}-minute break`, WAIT_SECONDS, async () => {
            const next = await send('take-break')
            if (!next.error && siteUrl) location.href = siteUrl
            else render(next)
          })
        : null,
    ),
    el('p', {
      class: 'break-note',
      text: view.breaksLeft === 0 ? 'No breaks left today.' : `${view.breaksLeft} break${view.breaksLeft === 1 ? '' : 's'} left today.`,
    }),
  )
}

// Don't redraw while a countdown is running, or it would reset.
const busy = () => Boolean(document.querySelector('.slow strong'))
onChange(() => busy() || render())
startTicker(() => render())
render()
