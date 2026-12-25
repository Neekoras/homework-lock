// Focus mode: a calm full-screen scene over the dashboard. The sun (or the moon, at night) crosses
// the sky as the session runs and reaches the horizon when time is up.
//
// The dashboard throws its DOM away on every change, so this view lives outside #app: it is built
// once and kept, which is why a redraw never restarts the entrance or moves the clouds back.

import { keepFocus } from '../lib/focus.js'
import { progressPercent } from '../lib/lock.js'
import { el, focusLengthPicker, slowButton, timeLeft } from '../lib/render.js'

// ---- the sums (no DOM; tested in tests/focus-mode.test.js) ---------------------

/** Which sky to draw for a local time: 'day', 'dusk' (also used for dawn) or 'night'. */
export function skyState(date) {
  const hour = date.getHours() + date.getMinutes() / 60
  if (hour >= 7.5 && hour < 17.5) return 'day'
  if ((hour >= 5.5 && hour < 7.5) || (hour >= 17.5 && hour < 20)) return 'dusk'
  return 'night'
}

// How far across the sky the sun is at its highest. Before this it climbs a little; after it, it sinks.
const APEX = 0.3

/**
 * Where the sun or moon sits for a session that is `percent` done.
 * `across` runs 0 (where it starts) to 1 (where it sets); `height` runs 1 (top of its arc) to 0 (on the horizon).
 */
export function sunPosition(percent) {
  const across = Math.max(0, Math.min(1, (Number(percent) || 0) / 100))
  const fromApex = (across - APEX) / (1 - APEX)
  return { across, height: 1 - fromApex * fromApex }
}

/** How far through the scene is, 0 to 100: the running session's progress, 100 on the break after it, 0 with nothing running. */
export function sceneProgress(lock, nowMs, fallbackMs) {
  if (lock?.reason === 'focus') return progressPercent(lock.focusUntil, lock.focusTotalMs || fallbackMs, nowMs)
  return lock?.reason === 'rest' ? 100 : 0
}

const FIVE_MINUTES = 5 * 60_000

/** 'five' on the tick where the time left drops to five minutes; null on every other tick. */
export function milestone(leftBeforeMs, leftNowMs) {
  if (leftBeforeMs == null) return null
  return leftBeforeMs > FIVE_MINUTES && leftNowMs <= FIVE_MINUTES && leftNowMs > 0 ? 'five' : null
}

/** What the view is showing: a running session, the break after one, or nothing yet. */
export function sceneState(lock) {
  return lock?.reason === 'focus' ? 'focus' : lock?.reason === 'rest' ? 'rest' : 'idle'
}

// ---- the drawing ----------------------------------------------------------------

const SVG = 'http://www.w3.org/2000/svg'
function shape(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG, tag)
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
  node.append(...children.flat())
  return node
}

// Ridge lines from the farthest hill to the nearest, in a 1600 by 400 box that stretches to the page width.
const HILLS = [
  'M0,170 C200,110 380,90 560,140 S900,210 1100,150 S1450,70 1600,120 V400 H0 Z',
  'M0,230 C180,190 330,250 520,235 S860,150 1040,200 S1400,280 1600,215 V400 H0 Z',
  'M0,285 C220,330 400,240 620,270 S980,330 1180,275 S1480,240 1600,280 V400 H0 Z',
  'M0,330 C260,290 460,350 700,335 S1100,290 1300,330 S1520,360 1600,340 V400 H0 Z',
  'M0,385 C300,350 520,372 800,380 S1300,350 1600,378 V400 H0 Z',
]

// A sparse night sky: [x, y, size] in a 1600 by 900 box. Fixed, so the stars are in the same place every night.
const STARS = [
  [70, 96, 2], [188, 214, 1.4], [262, 58, 1.6], [356, 310, 1.3], [430, 150, 2.2], [522, 40, 1.3], [596, 252, 1.6],
  [668, 112, 1.4], [742, 356, 1.2], [806, 64, 2], [884, 206, 1.4], [948, 318, 1.7], [1012, 104, 1.3], [1090, 30, 1.6],
  [1146, 244, 2.1], [1230, 150, 1.3], [1296, 344, 1.4], [1352, 72, 1.8], [1424, 228, 1.3], [1488, 124, 2], [1546, 300, 1.4],
  [128, 372, 1.5], [1578, 44, 1.3], [320, 420, 1.2], [1010, 430, 1.3], [1400, 410, 1.5],
]

const hidden = { 'aria-hidden': 'true', focusable: 'false' }

function hills() {
  return shape('svg', { class: 'fm-hills', viewBox: '0 0 1600 400', preserveAspectRatio: 'none', ...hidden }, HILLS.map((d, i) => shape('path', { class: `fm-hill fm-hill-${i + 1}`, style: `--i:${i}`, d })))
}

function stars() {
  return shape('svg', { class: 'fm-stars', viewBox: '0 0 1600 900', preserveAspectRatio: 'xMidYMin slice', ...hidden }, STARS.map(([cx, cy, r]) => shape('circle', { cx, cy, r })))
}

/** The sun and the moon share one disc; the moon's marks only show at night. */
function skyBody() {
  return shape(
    'svg',
    { class: 'fm-body', viewBox: '0 0 100 100', ...hidden },
    shape('circle', { class: 'fm-disc', cx: 50, cy: 50, r: 48 }),
    shape('g', { class: 'fm-moon-marks' }, shape('circle', { cx: 36, cy: 38, r: 9 }), shape('circle', { cx: 63, cy: 61, r: 12 }), shape('circle', { cx: 66, cy: 30, r: 5 })),
  )
}

function cloud(n) {
  return shape(
    'svg',
    { class: `fm-cloud fm-cloud-${n}`, viewBox: '0 0 200 60', ...hidden },
    shape('rect', { x: 10, y: 34, width: 180, height: 24, rx: 12 }),
    shape('circle', { cx: 62, cy: 32, r: 22 }),
    shape('circle', { cx: 106, cy: 27, r: 25 }),
    shape('circle', { cx: 146, cy: 36, r: 16 }),
  )
}

// ---- the view -------------------------------------------------------------------

const EASE_OUT_OF_VIEW = 'cubic-bezier(0.7, 0, 0.84, 0)'
const minutesWords = (n) => `${n} minute${n === 1 ? '' : 's'}`

/**
 * Sets up focus mode for a page. Nothing is built until it is first opened.
 * @param {object} options
 * @param {Function} options.send      talk to the background worker
 * @param {Function} options.rerender  redraw the page with a new view (which calls `update` back)
 * @param {Function} options.refresh   fetch the state again and redraw
 * @param {Function} options.onClose   called once the view has closed
 */
export function createFocusMode({ send, rerender, refresh, onClose }) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)')
  const root = document.documentElement
  let view = null
  let dialog = null
  let orbit = null
  let content = null
  let status = null
  let isOpen = false
  let closing = false
  let shownKey = null // what the words and buttons were last built from
  let leftBefore = null // ms left at the last tick, to catch the five-minute mark
  let endSeen = null // the countdown whose end has already asked for a redraw
  let scrollBefore = 0

  const go = async (type, payload) => rerender(await send(type, payload))
  const sessionMs = () => (view.settings.focusMinutes || 25) * 60_000
  const say = (text) => void (status.textContent = text)

  function build() {
    orbit = el('div', { class: 'fm-orbit' }, skyBody())
    content = el('div', { class: 'fm-content' })
    status = el('p', { class: 'fm-status', role: 'status' })
    dialog = el(
      'dialog',
      { class: 'focus-mode', 'aria-label': 'Focus mode', tabindex: '-1' },
      el('div', { class: 'fm-sky', 'aria-hidden': 'true' }, stars(), orbit, cloud(1), cloud(2), cloud(3), hills()),
      el('div', { class: 'fm-ground' }, content, status),
    )
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault() // Esc: leave with the short exit instead of vanishing
      close()
    })
    dialog.addEventListener('close', () => isOpen && finish()) // the browser closed it by itself (a second Esc)
    document.body.append(dialog)
  }

  const backButton = () => el('button', { class: 'btn', type: 'button', text: 'Back to dashboard', onclick: close })
  const timer = (label, until, text) => el('div', { class: 'fm-timer', role: 'timer', 'aria-live': 'off', 'aria-label': label, 'data-focus-left': until, text })

  /** A session is running: the time left, what it's for, and the slow way out. */
  function running(lock) {
    const end = slowButton('End early', 10, () => go('end-focus', { deadline: lock.focusUntil }))
    // Pressing it swaps the button for a countdown; keep the keyboard on what took its place ("Never mind").
    end.addEventListener('click', () => end.contains(document.activeElement) || end.querySelector('button')?.focus())
    return [
      timer('Time left', lock.focusUntil, timeLeft(lock.focusUntil)),
      el('h2', { class: 'fm-task', text: lock.focusTask || 'Focus session' }),
      el('p', { class: 'fm-note' }),
      el('div', { class: 'fm-actions' }, end, backButton()),
    ]
  }

  const doneLine = (lock) => `Session done. Take ${Math.max(1, Math.round((lock.restUntil - Date.now()) / 60_000))} min.`

  /** The session is over and the break is on. */
  function resting(lock) {
    return [
      timer('Break time left', lock.restUntil, timeLeft(lock.restUntil)),
      el('h2', { class: 'fm-task', text: doneLine(lock) }),
      el('div', { class: 'fm-actions' }, el('button', { class: 'btn', type: 'button', text: 'Skip break', onclick: () => go('end-focus', { restUntil: lock.restUntil }) }), backButton()),
    ]
  }

  /** Nothing running: the scene at rest and one way to start. */
  function idle() {
    const pick = focusLengthPicker(view)
    const figure = timer('Session length', null, `${pick.value}:00`)
    pick.addEventListener('change', () => void (figure.textContent = `${pick.value}:00`))
    const start = el('button', {
      class: 'btn primary',
      type: 'button',
      text: 'Start focus',
      onclick: () => {
        start.disabled = true
        go('start-focus', { minutes: Number(pick.value) })
      },
    })
    return [
      figure,
      el('h2', { class: 'fm-task', text: 'Focus session' }),
      el('p', { class: 'fm-note', text: `A ${view.settings.focusBreakMinutes} min break follows the timer.` }),
      el('div', { class: 'fm-actions' }, el('div', { class: 'fm-start' }, pick, start), backButton()),
    ]
  }

  /** Rebuild the words and buttons, but only when what they say has changed. The scene itself is never rebuilt. */
  function draw() {
    const lock = view.lock
    const state = sceneState(lock)
    const key = [state, lock.focusUntil, lock.restUntil, lock.focusTask, view.settings.focusMinutes, view.settings.focusBreakMinutes].join('|')
    if (key !== shownKey) {
      shownKey = key
      dialog.dataset.state = state
      const parts = state === 'focus' ? running(lock) : state === 'rest' ? resting(lock) : idle()
      const wasInside = content.contains(document.activeElement)
      keepFocus(content, () => content.replaceChildren(...parts))
      // The button that had focus is gone ("End early" once the session is over): stay inside the view.
      if (isOpen && wasInside && !content.contains(document.activeElement)) dialog.focus()
    }
    // Permission changes shouldn't reset the timer or the End early countdown.
    if (state === 'focus') {
      const note = content.querySelector('.fm-note')
      if (view.demo) note.textContent = 'Preview only. No sites are blocked.'
      else if (!view.settings.sites.length) note.textContent = 'No sites are blocked. Add sites in Settings.'
      else if (view.partialSites?.length) note.textContent = 'Blocking only where Chrome allows access. Finish setup on the dashboard.'
      else if (!view.allowedCount) note.textContent = 'No sites are blocked. Choose Allow blocking on the dashboard.'
      else if (view.missingSites.length) note.textContent = `${view.allowedCount} of ${view.settings.sites.length} sites blocked. Allow the rest on the dashboard.`
      else note.textContent = 'Sites are blocked until the timer ends.'
    }
    place()
  }

  /** Put the sun or moon where the clock says. `snap` skips the glide, for the first paint and after time away. */
  function place({ snap = false } = {}) {
    const { across, height } = sunPosition(sceneProgress(view.lock, Date.now(), sessionMs()))
    if (snap) orbit.classList.add('fm-snap')
    orbit.style.setProperty('--across', across.toFixed(4))
    orbit.style.setProperty('--height', height.toFixed(4))
    if (!snap) return
    void orbit.offsetWidth // take the new place in before gliding is switched back on
    orbit.classList.remove('fm-snap')
  }

  // `data-force-sky` is set by the stand-in worker (dev/fake-chrome.js) to look at one sky at any hour.
  const lookUp = () => void (dialog.dataset.sky = root.dataset.forceSky || skyState(new Date()))

  /** Say the two changes worth hearing: a session started, a session finished. */
  function announce(was) {
    const lock = view.lock
    if (was === lock.reason) return
    if (lock.reason === 'focus') say(`Focus session started. ${minutesWords(Math.round((lock.focusTotalMs || sessionMs()) / 60_000))}.`)
    else if (was === 'focus' && lock.reason === 'rest') say(doneLine(lock))
  }

  /** Once a second: every countdown this module owns, the sun, and the five-minute mark. Never a redraw. */
  function tick() {
    const now = Date.now()
    for (const node of document.querySelectorAll('[data-focus-left]')) node.textContent = timeLeft(Number(node.dataset.focusLeft))
    if (!isOpen || !view) return
    lookUp()
    place()
    const lock = view.lock
    const until = lock.focusUntil ?? lock.restUntil
    const left = until ? until - now : null
    if (lock.reason === 'focus' && milestone(leftBefore, left) === 'five') say('5 minutes left.')
    leftBefore = lock.reason === 'focus' ? left : null
    if (left != null && left <= 0 && endSeen !== until) {
      endSeen = until
      setTimeout(refresh, 700) // let the background worker switch state first
    }
  }

  function update(next) {
    const was = view?.lock.reason
    view = next
    if (!dialog) return
    draw()
    if (isOpen) announce(was)
  }

  /**
   * Show the view. `next` is a newer state to show straight away (a session that was just started).
   * `instant` skips the entrance, for a page that was reloaded while focus mode was open.
   */
  function open(next = null, { instant = false } = {}) {
    if (isOpen || !(next ?? view)) return
    const was = view?.lock.reason
    if (next) view = next
    if (!dialog) build()
    isOpen = true
    leftBefore = null
    say('')
    lookUp()
    draw()
    scrollBefore = scrollY
    root.classList.add('focus-open') // the page underneath stops scrolling
    dialog.showModal()
    place({ snap: true })
    dialog.focus()
    if (!instant && !calm.matches) {
      dialog.classList.add('opening')
      setTimeout(() => dialog.classList.remove('opening'), 400)
    }
    if (next) setTimeout(() => isOpen && announce(was), 150) // after the view itself has been read out
  }

  async function close() {
    if (!isOpen || closing) return
    closing = true
    // A countdown to end early doesn't carry on behind a closed view: leaving is "Never mind".
    dialog.querySelector('.slow .btn.small')?.click()
    if (!calm.matches) await dialog.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: EASE_OUT_OF_VIEW }).finished.catch(() => {})
    finish()
  }

  function finish() {
    if (!isOpen) return
    isOpen = false
    closing = false
    dialog.classList.remove('opening')
    if (dialog.open) dialog.close()
    root.classList.remove('focus-open')
    scrollTo({ top: scrollBefore, behavior: 'instant' })
    onClose()
  }

  setInterval(tick, 1000)
  // A tab in the background ticks late or not at all, so catch up the moment it is looked at again.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !isOpen) return
    tick()
    place({ snap: true })
  })

  return { open, close, update, isOpen: () => isOpen }
}
