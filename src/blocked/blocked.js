import { onChange, openDashboard, send } from '../lib/bridge.js'
import { cleanSite, returnUrl } from '../lib/lock.js'
import { pickQuote } from './quotes.js'
import { applyTheme, el, minutesLabel, rankedList, slowButton, startTicker, timeLeft, workList } from '../lib/render.js'

const app = document.getElementById('app')
let firstDraw = true // the entrance plays once, when the page opens
// Only ever a bare domain: this value came from the page address, so it is validated before use.
const site = cleanSite(new URLSearchParams(location.search).get('site')) ?? 'this site'
// The exact page that was being opened (a video, a post), carried after the "#" and checked before use.
const siteUrl = site === 'this site' ? null : (returnUrl(location.hash.slice(1), site) ?? `https://${site}`)

// The wait before a break starts. Long enough to notice you're doing it, short enough to use.
const WAIT_SECONDS = 20
// After the pause, the site opens for between this many minutes and this many.
const PASS_MIN = 5
const PASS_MAX = 15

// Pause style: the wait starts when this page opens and isn't restarted by redraws.
let pauseEndsAt = null
let pauseTotal = 1
let passMinutes = null
let latestSound = true
const quote = pickQuote()
const pauseLeft = () => Math.max(0, Math.ceil((pauseEndsAt - Date.now()) / 1000))

function topMeta(label) {
  return el(
    'div',
    { class: 'blocked-top' },
    el('span', { class: 'site-badge', text: label }),
    el('button', { class: 'btn ghost small', onclick: () => openDashboard(), text: 'Open Dashboard' }),
  )
}

async function render(view) {
  view ??= await send('get-state')
  applyTheme(view.settings)
  latestSound = view.settings?.focusSound !== false
  app.classList.toggle('enter-soft', firstDraw)
  firstDraw = false
  app.replaceChildren()
  const toggle = async (item, done) => render(await send('mark-done', { id: item.id, done }))
  const setEstimate = async (item, minutes) => render(await send('set-estimate', { id: item.id, minutes }))
  const heading = el('h1', { class: 'site' })
  heading.append(el('em', { text: site }), ' can wait.')

  if (view.lock.reason === 'focus') {
    // Focus time: blocked whatever is due. Show the clock and what to work on.
    const next = rankedList(view.items, { view, onToggle: toggle, limit: 4 })
    app.append(
      ...[
        topMeta(view.lock.focusTask ? `Focus · ${view.lock.focusTask}` : 'Focus session'),
        heading,
        el('p', { class: 'lede' }, 'Focus time. ', el('strong', { class: 'focus-clock', 'data-until': view.lock.focusUntil, text: timeLeft(view.lock.focusUntil) }), ' left, then you get a break.'),
        next.shown ? el('div', { class: 'card' }, el('h2', { class: 'section-title', text: 'Work on this' }), next.node) : null,
        el(
          'div',
          { class: 'actions' },
          view.canvas ? el('a', { class: 'btn primary', href: view.canvas.baseUrl, text: 'Open Canvas' }) : null,
          slowButton('End focus early', 10, async () => render(await send('end-focus'))),
        ),
      ].filter(Boolean),
    )
    return
  }

  if (!view.lock.locked) {
    const resting = ['break', 'rest', 'pass'].includes(view.lock.reason)
    const until = view.lock.restUntil ?? view.lock.breakUntil ?? view.lock.passUntil
    app.append(
      topMeta(site),
      el('h1', { class: 'site', text: view.lock.reason === 'pass' ? 'Go ahead.' : resting ? 'Break time.' : 'You’re clear.' }),
      resting
        ? el('p', { class: 'lede' }, el('strong', { class: 'mono', 'data-until': until, text: timeLeft(until) }), ' left, then back to it.')
        : el('p', { class: 'lede', text: 'Nothing is blocking right now.' }),
      el(
        'div',
        { class: 'actions' },
        siteUrl ? el('a', { class: 'btn primary', href: siteUrl, text: `Go to ${site}` }) : null,
        el('button', { class: 'btn', onclick: () => openDashboard(), text: 'Dashboard' }),
      ),
    )
    return
  }

  const n = view.lock.blocking.length
  const list = workList(view.lock.blocking, { view, onToggle: toggle, onEstimate: setEstimate })

  const scheduled = view.lock.reason === 'schedule'
  if (view.settings.blockStyle === 'pause' || scheduled) {
    // A pause, not a wall: wait a few seconds looking at what's due, then choose.
    if (pauseEndsAt === null) {
      pauseTotal = view.pauseWait * 1000
      pauseEndsAt = Date.now() + pauseTotal
    }
    passMinutes ??= Math.max(PASS_MIN, Math.min(PASS_MAX, view.settings.passMinutes))
    const minutesOut = el('output', { class: 'pass-minutes', for: 'pass-length', text: `for ${passMinutes} min` })
    const until = scheduled ? new Date(view.lock.scheduleUntil).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null
    const due = `${n} thing${n === 1 ? ' is' : 's are'} due${view.plan.minutes ? `, about ${minutesLabel(view.plan.minutes)} of work` : ''}.`
    const opened = view.passesToday
    const go = el('button', {
      class: 'btn',
      id: 'continue',
      onclick: async () => {
        const next = await send('take-pass', { minutes: passMinutes })
        if (next.lock?.reason === 'pass' && siteUrl) location.href = siteUrl
        else render(next)
      },
    })
    app.append(
      topMeta(site),
      heading,
      el('p', { class: 'lede', text: scheduled ? `Focus hours until ${until}.${n ? ` ${due}` : ''}` : `Take a breath. ${due}` }),
      n ? el('div', { class: 'card' }, list.node) : '', // append() would print a null
      el('figure', { class: 'quote' }, el('blockquote', { text: quote.text }), quote.by ? el('figcaption', { text: quote.by }) : null),
      el(
        'div',
        { class: 'actions' },
        view.canvas ? el('a', { class: 'btn primary', href: view.canvas.baseUrl, text: 'Back to work' }) : null,
        el('button', {
          class: 'btn',
          text: `Start ${view.settings.focusMinutes}m focus`,
          onclick: async () => render(await send('start-focus', { minutes: view.settings.focusMinutes })),
        }),
        el(
          'span',
          { class: 'pass-pair' },
          go,
          el('input', {
            type: 'range',
            id: 'pass-length',
            class: 'pass-length',
            min: PASS_MIN,
            max: PASS_MAX,
            step: 1,
            value: passMinutes,
            'aria-label': 'How long to be let in, in minutes',
            oninput: (e) => {
              passMinutes = Number(e.target.value)
              minutesOut.textContent = `for ${passMinutes} min`
            },
          }),
          minutesOut,
        ),
      ),
      el('p', {
        class: 'break-note',
        text: `${opened ? `You’ve gone through to a blocked site ${opened} time${opened === 1 ? '' : 's'} today.` : 'You haven’t gone through to a blocked site today.'} The wait doubles each time.`,
      }),
    )
    paintPause(view)
    return
  }

  app.append(
    topMeta(site),
    heading,
    el('p', { class: 'lede', text: `${n} thing${n === 1 ? ' is' : 's are'} due first. Finish ${n === 1 ? 'it' : 'them'} and this page goes away on its own.` }),
    el('div', { class: 'card' }, list.node),
    el(
      'div',
      { class: 'actions' },
      view.canvas ? el('a', { class: 'btn primary', href: view.canvas.baseUrl, text: 'Open Canvas' }) : null,
      el('button', {
        class: 'btn',
        text: `Start ${view.settings.focusMinutes}m focus`,
        onclick: async () => render(await send('start-focus', { minutes: view.settings.focusMinutes })),
      }),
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

/** The "continue" button counts down, then unlocks. */
let lastView = null
function paintPause(view = lastView) {
  lastView = view
  const go = document.getElementById('continue')
  if (!go || !view) return
  const left = pauseLeft()
  go.disabled = left > 0
  go.style.setProperty('--waited', String(Math.min(1, 1 - (pauseEndsAt - Date.now()) / pauseTotal)))
  go.textContent = left > 0 ? `Continue to ${site} in ${left}s` : `Continue to ${site}`
}
setInterval(paintPause, 250)

// Don't redraw while a countdown ("End early in 8s") is running, or it would reset; nor under a slider being dragged.
const busy = () => Boolean(document.querySelector('.slow strong')) || document.activeElement?.id === 'pass-length'
onChange(() => busy() || render())
startTicker(() => render(), { playSoundOnFinish: () => latestSound })
render()
// Work handed in a moment ago should count straight away, so ask Canvas again when this page opens.
send('refresh-if-stale').then((view) => busy() || render(view))
