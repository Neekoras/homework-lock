import { onChange, send } from '../lib/bridge.js'
import { el, workList } from '../lib/render.js'
import { cleanSite } from '../lib/lock.js'

const app = document.getElementById('app')
// Only ever a bare domain: this value came from the page address, so it is validated before use.
const site = cleanSite(new URLSearchParams(location.search).get('site')) ?? 'this site'
const siteUrl = site === 'this site' ? null : `https://${site}`

// The wait before a break starts. Long enough to notice you're doing it, short enough to use.
const WAIT_SECONDS = 20
let timer = null
let remaining = 0

async function render(view) {
  view ??= await send('get-state')
  app.replaceChildren()

  if (!view.lock.locked) {
    const onBreak = view.lock.reason === 'break'
    app.append(
      el('h1', { class: 'site', text: onBreak ? 'Break time.' : 'You’re clear.' }),
      el('p', {
        class: 'lede',
        text: onBreak
          ? `${Math.max(1, Math.ceil((view.lock.breakUntil - Date.now()) / 60_000))} minutes, then back to it.`
          : 'Nothing is blocking right now.',
      }),
      siteUrl ? el('a', { class: 'btn primary', href: siteUrl, text: `Go to ${site}` }) : null,
    )
    return
  }

  const n = view.lock.blocking.length
  const heading = el('h1', { class: 'site' })
  heading.append(el('em', { text: site }), ' can wait.')
  const list = workList(view.lock.blocking, { view, onToggle: async (item, done) => render(await send('mark-done', { id: item.id, done })) })

  app.append(
    heading,
    el('p', { class: 'lede', text: `${n} thing${n === 1 ? ' is' : 's are'} due first. Finish ${n === 1 ? 'it' : 'them'} and this page goes away on its own.` }),
    el('div', { class: 'card' }, list.node),
    el(
      'div',
      { class: 'actions' },
      view.canvas ? el('a', { class: 'btn primary', href: view.canvas.baseUrl, text: 'Open Canvas' }) : null,
      el('button', {
        class: 'btn',
        disabled: view.breaksLeft === 0 || remaining > 0,
        text: `Take a ${view.settings.breakMinutes}-minute break`,
        onclick: () => startCountdown(view),
      }),
    ),
    el('p', {
      class: 'break-note',
      text: view.breaksLeft === 0 ? 'No breaks left today.' : `${view.breaksLeft} break${view.breaksLeft === 1 ? '' : 's'} left today.`,
    }),
  )

  if (remaining > 0) {
    app.append(
      el(
        'div',
        { class: 'countdown', role: 'timer' },
        el('span', {}, 'Break starts in ', el('strong', { text: `${remaining}s` }), '. Still want it?'),
        el('button', { class: 'btn small', text: 'Never mind', onclick: () => stopCountdown(view) }),
      ),
    )
  }
}

function startCountdown(view) {
  remaining = WAIT_SECONDS
  render(view)
  timer = setInterval(async () => {
    remaining -= 1
    if (remaining > 0) return render(view)
    clearInterval(timer)
    const next = await send('take-break')
    if (!next.error && siteUrl) location.href = siteUrl
    else render(next)
  }, 1000)
}

function stopCountdown(view) {
  clearInterval(timer)
  remaining = 0
  render(view)
}

onChange(() => remaining === 0 && render())
render()
