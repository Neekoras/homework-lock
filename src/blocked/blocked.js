import { hasOrigins, onChange, openDashboard, send } from '../lib/bridge.js'
import { siteOrigins } from '../lib/store.js'
import { cleanSite, ranked, returnUrl, PASS_MIN_MINUTES as PASS_MIN, PASS_MAX_MINUTES as PASS_MAX } from '../lib/lock.js'
import { pickQuote } from './quotes.js'
import { applyTheme, el, focusItem, minutesLabel, rankedList, slowButton, startTicker, studyAction, timeLeft, workList } from '../lib/render.js'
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

// With no site in the address there is nothing to name, so the badge is left out.
const siteBadge = site === 'this site' ? null : site

/**
 * The row across the top: a badge saying which site (or which focus session) this is, and the way to
 * the dashboard. Either can be left out; with neither there is no row.
 */
function topMeta(label, { dashboard = true } = {}) {
  if (!label && !dashboard) return ''
  return el(
    'div',
    { class: 'blocked-top' },
    label ? el('span', { class: 'site-badge', text: label }) : null,
    dashboard ? el('button', { class: 'btn ghost small', onclick: () => openDashboard(), text: 'Open dashboard' }) : null,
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

/**
 * What makes the wall go away: finishing homework, and for a test (which can't be finished early) ticking it as studied.
 * When a blocking test has today's study session ready, the sentence points at the session: finishing it ticks the test.
 */
function wayOut(blocking, study) {
  const n = blocking.length
  const tests = blocking.filter((item) => item.isTest).length
  const ending = 'and this page goes away on its own.'
  const session = blocking.some((item) => studyAction(item, study)?.kind === 'session')
  const tick = `tick ${tests === 1 ? 'the test' : 'each test'} when you’ve studied today`
  if (!tests) return `Finish ${n === 1 ? 'it' : 'them'} ${ending}`
  if (tests === n) return session ? `Finish today’s study session, or ${tick}, ${ending}` : `Tick ${n === 1 ? 'the test' : 'each test'} when you’ve studied today, ${ending}`
  if (session) return `Finish the homework, then today’s study session or ${tick}, ${ending}`
  return `Finish the homework, tick the ${tests === 1 ? 'test' : 'tests'} when you’ve studied today, ${ending}`
}

/**
 * The main button: straight to the most urgent thing that's blocking, on its own Canvas page.
 * Only ever the link Canvas gave for that item. With none, Canvas's front page; with no Canvas, nothing.
 * When that item is a test, its study session (or making its guide) is the better way to clear it, so the
 * button goes there instead, in this tab. Still one button: the other blocking tests have their row links.
 */
function startLink(view) {
  const candidates = view.lock.blocking?.length ? view.lock.blocking : view.items
  const top = ranked(candidates, view.manualDone, new Date()).find((item) => studyAction(item, view.study) || /^https?:\/\//.test(item.url ?? ''))
  const study = top ? studyAction(top, view.study) : null
  if (study) return el('a', { class: 'btn primary', href: study.href, title: top.title, 'aria-label': `${study.label} for ${top.title}`, text: study.label })
  if (/^https?:\/\//.test(top?.url ?? '')) return el('a', { class: 'btn primary start-link', href: top.url, title: top.title }, 'Start: ', el('span', { class: 'start-title', text: top.title }))
  return view.canvas ? el('a', { class: 'btn primary', href: view.canvas.baseUrl, text: 'Open Canvas' }) : null
}

/**
 * The main button during a focus session. A session with a task opens that task, never another one,
 * and only by the link already on it; a task with no link (a personal one) gets no button at all.
 * A session with no task keeps the usual "Start" button.
 */
function focusLink(view) {
  if (!view.lock.focusTask) return startLink(view)
  const item = focusItem(view)
  if (!/^https?:\/\//.test(item?.url ?? '')) return null
  return el('a', { class: 'btn primary start-link', href: item.url, title: item.title }, 'Open: ', el('span', { class: 'start-title', text: item.title }))
}

/** Draw the page, then see to the clocks: a redraw may have added a countdown, or ended the wait. */
async function render(view) {
  await draw(view)
  wakeTicker()
  watchPause()
}

async function draw(view) {
  view ??= await send('get-state')
  // A wall may outlive the permission or list entry that put it here.
  let released = false
  if (siteUrl && view.lock.locked && !view.demo) {
    const host = new URL(siteUrl).hostname
    const listed = view.settings.sites.some((s) => host === s || host.endsWith(`.${s}`))
    released = !listed || !(await hasOrigins(siteOrigins([host])))
    if (released) view = { ...view, lock: { ...view.lock, locked: false, reason: 'released' } }
  }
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
  heading.append(el('em', { text: siteBadge ?? 'This site' }), ' can wait.')

  if (view.lock.reason === 'focus') {
    // Focus time: blocked whatever is due. Show the clock and what to work on.
    const next = rankedList(view.items, { view, onToggle: toggle, limit: 4 })
    app.append(
      ...[
        topMeta(view.lock.focusTask ? `Focusing on ${view.lock.focusTask}` : 'Focus session'),
        heading,
        canvasNotice(view) || null,
        el('p', { class: 'lede' }, 'Focus time. ', el('strong', { class: 'focus-clock', 'data-until': view.lock.focusUntil, text: timeLeft(view.lock.focusUntil) }), ' left, then you get a break.'),
        // A named region, so that when a ticked row goes, keyboard focus has somewhere to stay (see focus.js).
        next.shown ? el('section', { class: 'card', 'aria-label': 'Work on this' }, el('h2', { class: 'section-title', text: 'Work on this' }), next.node) : null,
        el(
          'div',
          { class: 'actions' },
          focusLink(view),
          slowButton('End focus early', 10, async () => render(await send('end-focus', { deadline: view.lock.focusUntil }))),
        ),
      ].filter(Boolean),
    )
    return
  }

  if (!view.lock.locked) {
    const resting = ['break', 'rest', 'pass'].includes(view.lock.reason)
    const until = view.lock.restUntil ?? view.lock.breakUntil ?? view.lock.passUntil
    app.append(
      // The button below already opens the dashboard, so the one in the top corner is left out here.
      topMeta(siteBadge, { dashboard: false }),
      el('h1', { class: 'site', text: ['pass', 'break'].includes(view.lock.reason) ? 'Go ahead.' : resting ? 'Break time.' : 'You’re clear.' }),
      resting
        ? el('p', { class: 'lede' }, el('strong', { class: 'mono', 'data-until': until, text: timeLeft(until) }), ' left, then back to it.')
        : el('p', { class: 'lede', text: released ? `${site} is no longer blocked. Other sites may still be blocked.` : 'Nothing is blocking right now.' }),
      el(
        'div',
        { class: 'actions' },
        siteUrl ? el('a', { class: 'btn primary', href: siteUrl, text: `Go to ${site}` }) : null,
        el('button', { class: siteUrl ? 'btn' : 'btn primary', onclick: () => openDashboard(), text: 'Dashboard' }),
      ),
    )
    return
  }

  const n = view.lock.blocking.length
  const list = workList(view.lock.blocking, { view, onToggle: toggle, onEstimate: setEstimate, study: 'here' })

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
    // Two columns from 900px: what to do on the left (the sentence, the buttons, the wait), what's due on the right.
    const work = n ? el('div', { class: 'b-work' }, el('section', { class: 'card', 'aria-label': 'Due first' }, list.node), tickNote()) : null
    app.append(
      topMeta(siteBadge),
      el(
        'div',
        { class: `b-cols${work ? '' : ' single'}` },
        el(
          'div',
          { class: 'b-text' },
      heading,
      el('p', { class: 'lede', text: scheduled ? `Blocked hours until ${until}.${n ? ` ${due}` : ''}` : `Take a breath. ${due}` }),
      canvasNotice(view) || null,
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
      refused ? el('p', { class: 'break-note', id: 'refused', role: 'status', text: 'Not yet. The wait starts again.' }) : null,
      el('p', {
        class: 'break-note',
        text: `${opened ? `You’ve taken ${opened} pass${opened === 1 ? '' : 'es'} today.` : 'No passes taken today.'} The wait doubles each time.`,
      }),
      // Last, under the buttons: something to read while the wait runs, not something between the work and the way to start it.
      el('figure', { class: 'quote' }, el('blockquote', { text: quote.text }), quote.by ? el('figcaption', { text: quote.by }) : null),
        ),
        work,
      ),
    )
    paintPause(view)
    return
  }

  app.append(
    topMeta(siteBadge),
    el(
      'div',
      { class: 'b-cols' },
      el(
        'div',
        { class: 'b-text' },
    heading,
    el('p', { class: 'lede', text: `${n} thing${n === 1 ? ' is' : 's are'} due first. ${wayOut(view.lock.blocking, view.study)}` }),
    canvasNotice(view) || null,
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
      ),
      el('div', { class: 'b-work' }, el('section', { class: 'card', 'aria-label': 'Due first' }, list.node), tickNote()),
    ),
  )
}

/** The "continue" button counts down, then unlocks. Returns whether there is anything still to count. */
let lastView = null
function paintPause(view = lastView) {
  lastView = view
  const go = document.getElementById('continue')
  if (!go || !view || pauseEndsAt === null) return false
  const left = pauseLeft()
  if (left === 0 && refused) {
    // The new wait is over, so the note about the refused click has done its job.
    refused = false
    document.getElementById('refused')?.remove()
  }
  go.disabled = left > 0
  go.style.setProperty('--waited', String(Math.min(1, 1 - (pauseEndsAt - Date.now()) / pauseTotal)))
  go.textContent = left > 0 ? `Continue to ${site} in ${left}s` : `Continue to ${site}`
  return left > 0
}

// The wait is painted four times a second, but only while it is running and the tab is in view.
// Once the button has unlocked, or on any screen without one, there is nothing to paint and the clock stops.
let pauseClock = null
function watchPause() {
  const counting = !document.hidden && paintPause()
  if (counting) pauseClock ??= setInterval(watchPause, 250)
  else {
    clearInterval(pauseClock)
    pauseClock = null
  }
}
// Hidden: stop. Back in view: paint where the wait has got to straight away, and carry on if it isn't over.
document.addEventListener('visibilitychange', watchPause)

// Don't redraw while a countdown ("End early in 8s") is running, or it would reset; nor under a slider being dragged.
const busy = () => Boolean(document.querySelector('.slow strong')) || document.activeElement?.id === 'pass-length'
onChange((_, area) => {
  if (!busy() || area === 'permissions-removed') render()
})
const wakeTicker = startTicker(() => render(), { playSoundOnFinish: () => latestSound })
render()
// Work handed in a moment ago should count straight away, so ask Canvas again when this page opens.
send('refresh-if-stale').then((view) => busy() || render(view))
