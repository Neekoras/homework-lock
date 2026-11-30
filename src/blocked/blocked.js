import { onChange, openDashboard, send } from '../lib/bridge.js'
import { cleanSite, ranked, returnUrl, PASS_MIN_MINUTES as PASS_MIN, PASS_MAX_MINUTES as PASS_MAX } from '../lib/lock.js'
import { pickQuote } from './quotes.js'
import { applyTheme, el, minutesLabel, rankedList, slowButton, startTicker, timeLeft, workList } from '../lib/render.js'
import { holdFocus } from '../lib/focus.js'

const app = document.getElementById('app')
let firstDraw = true // the entrance plays once, when the page opens
// Only ever a bare domain: this value came from the page address, so it is validated before use.
const site = cleanSite(new URLSearchParams(location.search).get('site')) ?? 'this site'
// The exact page that was being opened (a video, a post), carried after the "#" and checked before use.
const siteUrl = site === 'this site' ? null : (returnUrl(location.hash.slice(1), site) ?? `https://${site}`)

// The wait before a break starts. Long enough to notice you're doing it, short enough to use.
const WAIT_SECONDS = 20

// Pause style: the wait starts when this page opens and isn't restarted by redraws.
let pauseEndsAt = null
let pauseTotal = 1
let passMinutes = null
let refused = false // the last click on Continue was turned down; say so until the new wait is over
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

/** Canvas couldn't be read last time, so the list may be missing something: say so, with a way to ask again. */
function canvasNotice(view) {
  if (!view.lastError) return ''
  return el(
    'p',
    { class: 'canvas-notice', role: 'status' },
    'Couldn’t reach Canvas, so this list may be out of date. ',
    el('button', { class: 'btn ghost small', text: 'Try again', onclick: async () => render(await send('refresh')) }),
  )
}

/** The tick box is the way out for work Canvas can't see handed in. Said in the open, not only in a hover title. */
const tickNote = () => el('p', { class: 'list-note', text: 'Finished on paper, or can’t hand it in? Tick it and it stops blocking.' })

/** What makes the wall go away: finishing homework, and for a test (which can't be finished early) ticking it as studied. */
function wayOut(blocking) {
  const n = blocking.length
  const tests = blocking.filter((item) => item.isTest).length
  const ending = 'and this page goes away on its own.'
  if (!tests) return `Finish ${n === 1 ? 'it' : 'them'} ${ending}`
  if (tests === n) return `Tick ${n === 1 ? 'it' : 'each'} as “I studied today” ${ending}`
  return `Finish the homework, tick the ${tests === 1 ? 'test' : 'tests'} as “I studied today”, ${ending}`
}

/**
 * The main button: straight to the most urgent thing that's blocking, on its own Canvas page.
 * Only ever the link Canvas gave for that item. With none, Canvas's front page; with no Canvas, nothing.
 */
function startLink(view) {
  const top = ranked(view.lock.blocking ?? [], view.manualDone, new Date())[0]
  if (/^https?:\/\//.test(top?.url ?? '')) return el('a', { class: 'btn primary start-link', href: top.url, title: top.title }, 'Start: ', el('span', { class: 'start-title', text: top.title }))
  return view.canvas ? el('a', { class: 'btn primary', href: view.canvas.baseUrl, text: 'Open Canvas' }) : null
}

async function render(view) {
  view ??= await send('get-state')
  applyTheme(view.settings)
  latestSound = view.settings?.focusSound !== false
  app.classList.toggle('enter-soft', firstDraw)
  firstDraw = false
  queueMicrotask(holdFocus(app)) // once the page is rebuilt below, put focus and scrolling back
  app.replaceChildren()
  const toggle = async (item, done) => render(await send('mark-done', { id: item.id, done }))
  const setEstimate = async (item, minutes) => render(await send('set-estimate', { id: item.id, minutes }))
  // Any other screen (a pass, a break, focus, the wall) ends this page's wait: coming back to the pause
  // starts a new one and tells the background, rather than showing an old countdown that already finished.
  const scheduled = view.lock.reason === 'schedule'
  const pausing = view.lock.locked && view.lock.reason !== 'focus' && (view.settings.blockStyle === 'pause' || scheduled)
  if (!pausing) {
    pauseEndsAt = null
    refused = false
  }
  const heading = el('h1', { class: 'site' })
  heading.append(el('em', { text: site }), ' can wait.')

  if (view.lock.reason === 'focus') {
    // Focus time: blocked whatever is due. Show the clock and what to work on.
    const next = rankedList(view.items, { view, onToggle: toggle, limit: 4 })
    app.append(
      ...[
        topMeta(view.lock.focusTask ? `Focus · ${view.lock.focusTask}` : 'Focus session'),
        heading,
        canvasNotice(view) || null,
        el('p', { class: 'lede' }, 'Focus time. ', el('strong', { class: 'focus-clock', 'data-until': view.lock.focusUntil, text: timeLeft(view.lock.focusUntil) }), ' left, then you get a break.'),
        next.shown ? el('div', { class: 'card' }, el('h2', { class: 'section-title', text: 'Work on this' }), next.node) : null,
        el(
          'div',
          { class: 'actions' },
          startLink(view),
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
      el('h1', { class: 'site', text: ['pass', 'break'].includes(view.lock.reason) ? 'Go ahead.' : resting ? 'Break time.' : 'You’re clear.' }),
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

  if (pausing) {
    // A pause, not a wall: wait a few seconds looking at what's due, then choose.
    if (pauseEndsAt === null) {
      pauseTotal = view.pauseWait * 1000
      const started = (pauseEndsAt = Date.now() + pauseTotal)
      // Tell the background the wait has begun: it checks the time itself before letting anyone through.
      // The countdown restarts from its answer, so this page never finishes before the background agrees.
      send('begin-wait').then(() => {
        if (pauseEndsAt === started) pauseEndsAt = Date.now() + pauseTotal // unless this wait was dropped meanwhile
      })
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
        if (next.lock?.reason === 'pass' && siteUrl) return void (location.href = siteUrl)
        if (next.error) {
          // Refused: the wait wasn't over (or had gone stale) by the background's clock, so it starts again.
          pauseEndsAt = null
          refused = true
        }
        render(next)
      },
    })
    app.append(
      topMeta(site),
      heading,
      el('p', { class: 'lede', text: scheduled ? `Blocked hours until ${until}.${n ? ` ${due}` : ''}` : `Take a breath. ${due}` }),
      canvasNotice(view),
      n ? el('div', { class: 'card' }, list.node) : '', // append() would print a null
      n ? tickNote() : '',
      el('figure', { class: 'quote' }, el('blockquote', { text: quote.text }), quote.by ? el('figcaption', { text: quote.by }) : null),
      el(
        'div',
        { class: 'actions' },
        startLink(view) ?? '',
        el('button', {
          class: 'btn',
          text: `Start ${view.settings.focusMinutes} min focus`,
          onclick: async () => render(await send('start-focus', { minutes: view.settings.focusMinutes })),
        }),
        el(
          'span',
          { class: 'pass-pair' },
          go,
          // Words for sighted readers; the slider carries its own fuller name for screen readers.
          el('span', { class: 'pass-label', 'aria-hidden': 'true', text: 'Pass length' }),
          el('input', {
            type: 'range',
            id: 'pass-length',
            class: 'pass-length',
            min: PASS_MIN,
            max: PASS_MAX,
            step: 1,
            value: passMinutes,
            'aria-label': 'Pass length in minutes',
            oninput: (e) => {
              passMinutes = Number(e.target.value)
              minutesOut.textContent = `for ${passMinutes} min`
            },
          }),
          minutesOut,
        ),
      ),
      refused ? el('p', { class: 'break-note', id: 'refused', role: 'status', text: 'Not yet. The wait starts again.' }) : '',
      el('p', {
        class: 'break-note',
        text: `${opened ? `You’ve taken ${opened} pass${opened === 1 ? '' : 'es'} today.` : 'No passes taken today.'} The wait doubles each time.`,
      }),
    )
    paintPause(view)
    return
  }

  app.append(
    topMeta(site),
    heading,
    el('p', { class: 'lede', text: `${n} thing${n === 1 ? ' is' : 's are'} due first. ${wayOut(view.lock.blocking)}` }),
    canvasNotice(view),
    el('div', { class: 'card' }, list.node),
    tickNote(),
    el(
      'div',
      { class: 'actions' },
      startLink(view) ?? '',
      el('button', {
        class: 'btn',
        text: `Start ${view.settings.focusMinutes} min focus`,
        onclick: async () => render(await send('start-focus', { minutes: view.settings.focusMinutes })),
      }),
      view.breaksLeft > 0
        ? slowButton(`Take a ${view.settings.breakMinutes}-minute pass`, WAIT_SECONDS, async () => {
            const next = await send('take-break')
            if (!next.error && siteUrl) location.href = siteUrl
            else render(next)
          })
        : null,
    ),
    el('p', {
      class: 'break-note',
      // A focus session that runs its full length is followed by its own break, whatever is left here.
      text: view.breaksLeft === 0 ? `No passes left today. Passes reset at midnight. Finishing a focus session still gets you a ${view.settings.focusBreakMinutes} min break.` : `${view.breaksLeft} pass${view.breaksLeft === 1 ? '' : 'es'} left today.`,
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
  if (left === 0 && refused) {
    // The new wait is over, so the note about the refused click has done its job.
    refused = false
    document.getElementById('refused')?.remove()
  }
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
