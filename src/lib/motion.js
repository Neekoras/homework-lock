// Motion that has to survive a redraw. Every page here rebuilds its DOM on each change, so a
// CSS transition never sees the old value. These helpers remember it between redraws:
//   data-tick="key"    a number that counts to its new value
//   data-slide="key"   an element that glides from where it sat last time
//   data-appear="key"  an element that eases in the first time it shows up
// plus the pill behind the selected tab, and `positions` / `flip` for rows that close up a gap.
// All of it is skipped under "reduce motion".

const calm = matchMedia('(prefers-reduced-motion: reduce)')
const OUT = 'cubic-bezier(0.16, 1, 0.3, 1)'
const MOVE = 'cubic-bezier(0.65, 0, 0.35, 1)'

const numbers = new Map() // key -> last number shown
let boxes = new Map() // key -> { left, width } at the last redraw
let present = new Set() // data-appear keys in the last redraw

/** Call once after each redraw. `enter` is true when the page's own entrance is playing. */
export function settle(root, { enter = false } = {}) {
  pill(root)
  tick(root)
  slide(root)
  appear(root, enter)
}

function tick(root) {
  for (const node of root.querySelectorAll('[data-tick]')) {
    const final = node.textContent
    const match = final.match(/^(-?\d+(?:\.(\d+))?)(.*)$/)
    if (!match) continue
    const to = Number(match[1])
    const from = numbers.get(node.dataset.tick) ?? 0
    numbers.set(node.dataset.tick, to)
    if (calm.matches || from === to) continue
    const places = match[2]?.length ?? 0
    const first = !from
    const duration = first ? 600 : 320
    const start = performance.now()
    node.setAttribute('aria-label', final) // read the real value, not the frames
    const frame = (now) => {
      if (!node.isConnected) return
      const t = Math.min(1, (now - start) / duration)
      if (t === 1) return void (node.textContent = final)
      const eased = 1 - (1 - t) ** 3
      node.textContent = `${(from + (to - from) * eased).toFixed(places)}${match[3]}`
      requestAnimationFrame(frame)
    }
    node.textContent = `${from.toFixed(places)}${match[3]}`
    requestAnimationFrame(frame)
  }
}

function slide(root) {
  const next = new Map()
  for (const node of root.querySelectorAll('[data-slide]')) {
    const rect = node.getBoundingClientRect()
    const now = { left: rect.left, width: rect.width }
    next.set(node.dataset.slide, now)
    const was = boxes.get(node.dataset.slide)
    if (!was || calm.matches || !now.width) continue
    if (Math.abs(was.left - now.left) < 0.5 && Math.abs(was.width - now.width) < 0.5) continue
    // `translate` and `scale` are their own properties, so any transform in the stylesheet is kept.
    node.animate(
      [
        { translate: `${was.left - now.left}px 0`, scale: `${was.width / now.width} 1`, transformOrigin: 'left center' },
        { translate: '0 0', scale: '1 1', transformOrigin: 'left center' },
      ],
      { duration: 260, easing: MOVE },
    )
  }
  boxes = next
}

function appear(root, enter) {
  const next = new Set()
  for (const node of root.querySelectorAll('[data-appear]')) {
    next.add(node.dataset.appear)
    if (enter || calm.matches || present.has(node.dataset.appear)) continue
    node.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: OUT })
  }
  present = next
}

const keyOf = (node) => node.dataset.key ?? node.className
const topOf = (node) => node.getBoundingClientRect().top + scrollY

/** Where each of these is on the page now, by its data-key. Take it before a redraw that removes something. */
export function positions(root, selector) {
  const at = new Map()
  for (const node of root.querySelectorAll(selector)) at.set(keyOf(node), topOf(node))
  return at
}

/**
 * After the redraw: whatever moved up or down glides from where it was to where it is (first, last,
 * invert, play), with `transform` alone. Under "reduce motion" it is simply where it now belongs.
 */
export function flip(root, selector, before) {
  if (calm.matches) return
  for (const node of root.querySelectorAll(selector)) {
    const was = before.get(keyOf(node))
    if (was === undefined) continue
    const moved = was - topOf(node)
    if (Math.abs(moved) < 0.5) continue
    node.animate([{ transform: `translateY(${moved}px)` }, { transform: 'none' }], { duration: 200, easing: OUT })
  }
}

// The one that's on: a selected tab, or the pressed button of a two-way switch.
const ON = '[aria-selected="true"], [aria-pressed="true"]'

/** A pill sits behind the selected tab, so `slide` can carry it from the last tab to this one. */
function pill(root) {
  for (const tabs of root.querySelectorAll('.tabs')) {
    const selected = tabs.querySelector(ON)
    if (!selected) continue
    const mark = document.createElement('span')
    mark.className = 'tab-pill'
    // Each bar's pill has its own name, so one bar's pill never glides in from another bar's.
    mark.dataset.slide = `tab-pill:${tabs.getAttribute('aria-label') ?? ''}`
    mark.setAttribute('aria-hidden', 'true')
    tabs.prepend(mark)
    tabs.classList.add('has-pill')
    place(tabs)
  }
}

function place(tabs) {
  const selected = tabs.querySelector(ON)
  const mark = tabs.querySelector('.tab-pill')
  if (!selected || !mark) return
  Object.assign(mark.style, { left: `${selected.offsetLeft}px`, top: `${selected.offsetTop}px`, width: `${selected.offsetWidth}px`, height: `${selected.offsetHeight}px` })
}

addEventListener('resize', () => {
  for (const tabs of document.querySelectorAll('.tabs.has-pill')) place(tabs)
  boxes = new Map() // positions moved with the window, so there's nothing to glide from
})
