// The Notification Center: a bell with a count, and the panel that drops out of it listing the reminders
// Homework Lock has sent. The dashboard's top bar and the toolbar pop-up both use it.
//
// createInbox() keeps whether the panel is open; `button(view)` draws the bell (and the panel when open)
// for the page's next redraw. The page passes in how to redraw:
//   rerender(next)  draw again with a new state from the background
//   redraw()        draw again with what it has (used when the panel closes)
//   onSettings()    the gear: go to the notification settings
//   onSeeList()     a summary card's "See list": show the to-do list
// and `newTab: true` (the pop-up) opens a study session in a new tab rather than in place.
import { el } from './render.js'
import { flip, positions } from './motion.js'

const EXIT = 'cubic-bezier(0.7, 0, 0.84, 0)' // leaving: slow out of rest, then gone
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const SVG = 'http://www.w3.org/2000/svg'

function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG, tag)
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
  node.append(...children.flat())
  return node
}
const icon = (...shapes) =>
  svg('svg', { viewBox: '0 0 24 24', width: 18, height: 18, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, shapes)
export const ICONS = {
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

export function createInbox({ root, send, rerender, redraw, onSettings, onSeeList, newTab = false }) {
  let open = false
  let opening = false // the panel grows out of the bell once, not on every redraw

  async function close() {
    if (!open) return
    open = false
    const panel = root.querySelector('.inbox')
    const wasInside = Boolean(panel?.parentElement?.contains(document.activeElement))
    if (panel && !calm.matches) await panel.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(-4px) scale(0.98)' }], { duration: 120, easing: EXIT, fill: 'forwards' }).finished
    await redraw()
    // The panel is gone; if focus went with it, hand it to the new bell rather than the top of the page.
    if (wasInside && document.activeElement === document.body) root.querySelector('.inbox-bell')?.focus()
  }
  document.addEventListener('pointerdown', (e) => {
    if (open && !e.target.closest?.('.inbox-wrap')) close()
  })
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !open || document.querySelector('dialog[open]')) return
    close()
  })

  /** The pop-up opens the session in a tab of its own, as it opens the dashboard; the dashboard opens it in place. */
  function startSession(e, url) {
    open = false
    if (!newTab || !globalThis.chrome?.tabs?.create) return
    e.preventDefault()
    chrome.tabs.create({ url })
  }

  function button(view) {
    const notices = view.inbox ?? []
    const bell = el(
      'button',
      {
        class: 'btn inbox-bell',
        type: 'button',
        'aria-label': notices.length ? `Notifications, ${notices.length} waiting` : 'Notifications',
        'aria-expanded': String(open),
        'aria-haspopup': 'dialog',
        onclick: () => {
          if (open) return void close()
          open = true
          opening = true
          Promise.resolve(rerender(view)).then(() => root.querySelector('.inbox')?.focus())
        },
      },
      ICONS.bell(),
      notices.length ? el('span', { class: 'inbox-dot', text: String(notices.length) }) : null,
    )
    if (!open) return el('div', { class: 'inbox-wrap' }, bell)

    // A card fades and slides out to the right. Only transform and opacity move, so nothing is laid out again.
    const leave = (card, delay = 0) => {
      if (calm.matches) return Promise.resolve()
      return card.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(28px)' }], { duration: 150, delay, easing: EXIT, fill: 'forwards' }).finished
    }
    // Then it is taken out, and the cards that are left glide from where they were to where they are now.
    const CARDS = '.notice-card[data-key]'
    const leaveThen = async (card, change) => {
      await leave(card)
      const before = positions(root, CARDS)
      await rerender(await change())
      flip(root, CARDS, before)
    }
    const goTo = (fn) => () => {
      open = false
      fn()
    }

    const card = (notice) => {
      const node = el(
        'li',
        { class: `notice-card${notice.late ? ' is-late' : ''}`, 'data-key': notice.id },
        el('span', { class: 'notice-icon' }, (notice.kind === 'summary' ? ICONS.summary : notice.isTest ? ICONS.test : ICONS.work)()),
        el('div', { class: 'notice-text' }, el('strong', { text: notice.title, title: notice.title }), el('span', { text: notice.detail, title: notice.detail })),
        notice.studyUrl
          ? el('a', { class: 'notice-action', href: notice.studyUrl, ...(newTab ? { target: '_blank' } : {}), text: 'Start session', onclick: (e) => startSession(e, notice.studyUrl) })
          : notice.url
          ? el('a', { class: 'notice-action', href: notice.url, target: '_blank', rel: 'noreferrer', text: 'Open in Canvas' })
          : notice.canTick
            ? el('button', { class: 'notice-action', type: 'button', text: 'Mark done', onclick: () => leaveThen(node, () => send('mark-done', { id: notice.itemId, done: true })) })
            : el('button', { class: 'notice-action', type: 'button', text: 'See list', onclick: goTo(onSeeList) }),
        el(
          'button',
          { class: 'notice-dismiss', type: 'button', 'aria-label': `Dismiss: ${notice.title}`, onclick: () => leaveThen(node, () => send('dismiss-notice', { id: notice.id })) },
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
      { class: `inbox${opening ? ' opening' : ''}`, role: 'dialog', 'aria-label': 'Notification Center', tabindex: '-1' },
      el(
        'div',
        { class: 'inbox-head' },
        el('h2', { text: 'Notification Center' }),
        el('span', { class: 'inbox-count', text: String(notices.length), 'aria-hidden': 'true' }),
        el('button', { class: 'inbox-tool', type: 'button', 'aria-label': 'Notification settings', title: 'Notification settings', onclick: goTo(onSettings) }, ICONS.gear()),
        el('button', { class: 'inbox-tool', type: 'button', 'aria-label': 'Close notifications', title: 'Close', onclick: close }, ICONS.close()),
      ),
      notices.length ? list : el('p', { class: 'inbox-empty' }, el('strong', { text: 'You’re all caught up' }), 'Reminders about your work will show up here.'),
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
    opening = false
    return el('div', { class: 'inbox-wrap' }, bell, panel)
  }

  return { button, close, isOpen: () => open }
}
