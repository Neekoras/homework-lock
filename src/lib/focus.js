// Keeping your place across a redraw. Every page here throws its DOM away and builds a new one
// on each change, which drops keyboard focus on <body> and forgets how far lists were scrolled.
// These helpers note where you were just before the swap and put you back just after it.

const TEXTY = ['INPUT', 'SELECT', 'TEXTAREA']

const squash = (text) => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)

/** Which row an element belongs to: its own `data-key`, or the nearest one above it. '' when there is none. */
function keyOf(node) {
  return node.getAttribute('data-key') ?? node.closest?.('[data-key]')?.getAttribute('data-key') ?? ''
}

// Buttons that throw something away. Landing on the wrong one of these costs a second Enter and a lost task.
const RISKY = /^(delete|remove|disconnect|clear)\b/i
const risky = (what) => RISKY.test(what.label) || RISKY.test(what.text)

/** The parts of an element that should survive a redraw, enough to find its replacement. */
export function describe(node) {
  const tag = node.tagName.toUpperCase()
  return {
    tag,
    type: node.getAttribute('type') ?? '',
    id: node.id ?? '',
    label: node.getAttribute('aria-label') ?? '',
    name: node.getAttribute('name') ?? '',
    role: node.getAttribute('role') ?? '',
    // What a field holds is not part of who it is, so only other elements are told apart by their words.
    text: TEXTY.includes(tag) ? '' : squash(node.textContent),
    // Two rows can read exactly alike (two tasks called "Read"); the key is what tells them apart.
    key: keyOf(node),
  }
}

const KEYS = ['tag', 'type', 'id', 'label', 'name', 'role', 'text', 'key']

export function same(a, b) {
  return KEYS.every((key) => a[key] === b[key])
}

/** `node`'s description, plus which one it is among the lookalikes in `peers` (in page order) and how many there were. */
export function locate(node, peers) {
  const what = describe(node)
  const twins = peers.filter((peer) => same(describe(peer), what))
  return { ...what, index: Math.max(0, twins.indexOf(node)), count: twins.length, kin: kinOf(what, peers).length }
}

// What stays the same about a keyed control when only its words change.
const STEADY = ['tag', 'type', 'id', 'name', 'role', 'key']

/** Every element in `peers` that shares `what`'s key, tag and type, whatever it says. */
function kinOf(what, peers) {
  return peers.filter((peer) => {
    const other = describe(peer)
    return STEADY.every((key) => other[key] === what[key])
  })
}

/**
 * The element in `peers` that `where` describes, or null. Never a near miss: wrong focus is worse than none.
 *
 * An element that had a key is only ever matched to one with the same key, so when its row has gone
 * the answer is null, not the next row's lookalike. Without a key, lookalikes are told apart by their
 * place in the page, which is a guess once a row has been removed; that guess is never made for a
 * button that deletes something.
 *
 * A keyed control whose words changed in the redraw (a "Show" that now says "Hide") is still the same
 * control: it is found by its key, tag and type, as long as there was one such control before and
 * there is one now, and neither the old nor the new one deletes anything.
 */
export function match(where, peers) {
  const twins = peers.filter((peer) => same(describe(peer), where))
  const found = twins[where.index] ?? null
  if (where.key) return found ?? reworded(where, peers)
  if (!found) return null
  if (risky(where) && (where.count > 1 || twins.length > 1)) return null
  return found
}

/** The one control with `where`'s key, tag and type, whatever it says now. Null when there were, or are, none or several. */
function reworded(where, peers) {
  if (risky(where) || where.kin !== 1) return null
  const kin = kinOf(where, peers)
  return kin.length === 1 && !risky(describe(kin[0])) ? kin[0] : null
}

const peersOf = (root, tag) => [...root.getElementsByTagName(tag)]

/** Which text is selected in a field, where the browser lets us ask. */
function caretOf(node) {
  try {
    if (typeof node.selectionStart !== 'number') return null
    return [node.selectionStart, node.selectionEnd, node.selectionDirection]
  } catch {
    return null
  }
}

/** Every scrolled box inside `root`, by its first class name and which of those it is. */
function scrolledBoxes(root) {
  const boxes = []
  for (const node of root.querySelectorAll('[class]')) {
    if (!node.scrollTop && !node.scrollLeft) continue
    const selector = `${node.localName}.${CSS.escape(node.classList[0])}`
    boxes.push({ selector, index: [...root.querySelectorAll(selector)].indexOf(node), top: node.scrollTop, left: node.scrollLeft })
  }
  return boxes
}

/** The lists and regions around `node`, nearest first, each as a selector and which of those it is. */
function surroundings(root, node) {
  const row = node.closest('[data-key]') ?? node
  const places = []
  for (let box = row.parentElement; box && box !== root && root.contains(box); box = box.parentElement) {
    const label = box.getAttribute('aria-label')
    if (!['UL', 'OL', 'SECTION', 'DIALOG'].includes(box.tagName) && !label) continue
    const selector = `${box.localName}${box.classList[0] ? `.${CSS.escape(box.classList[0])}` : ''}${label ? `[aria-label="${CSS.escape(label)}"]` : ''}`
    places.push({ selector, index: [...root.querySelectorAll(selector)].indexOf(box) })
  }
  return places
}

/** The nearest of those places that still exists, made able to take focus. It is a container, never a control. */
function nearestPlace(root, places) {
  for (const place of places) {
    const box = root.querySelectorAll(place.selector)[place.index]
    if (!box) continue
    if (!box.hasAttribute('tabindex')) box.setAttribute('tabindex', '-1')
    return box
  }
  return null
}

/**
 * Call just before `root` is rebuilt; call what it returns once the new DOM is in place
 * (and after any dialog has been opened). It puts back the page's scroll position, the
 * scroll of any list inside `root`, and keyboard focus with its caret.
 *
 * Focus only moves when it was inside `root` before, the same element exists again, and
 * nothing else has taken focus since. When the focused control is gone (its row was ticked off, or
 * another button took its place), focus goes to the nearest list or named region it was in that is
 * still there, never to another row or control. A dialog that opened in between keeps focus unless
 * the element being returned to is inside that dialog.
 */
export function holdFocus(root) {
  const active = document.activeElement
  const held = active && active !== root && root.contains(active) ? active : null
  const where = held && locate(held, peersOf(root, held.tagName))
  // Noted for every control, keyed or not: a button that is replaced by another one ("Start focus"
  // becomes "End early") leaves focus on the card it sat in.
  const places = held ? surroundings(root, held) : []
  // A list that focus was parked on (below) has to be made focusable again in the new page.
  const parked = held?.getAttribute('tabindex') === '-1'
  const caret = held && caretOf(held)
  const page = { x: scrollX, y: scrollY }
  const boxes = scrolledBoxes(root)

  return () => {
    for (const box of boxes) {
      const node = root.querySelectorAll(box.selector)[box.index]
      if (!node) continue
      node.scrollTop = box.top
      node.scrollLeft = box.left
    }
    if (scrollX !== page.x || scrollY !== page.y) scrollTo({ left: page.x, top: page.y, behavior: 'instant' })

    if (!where) return
    const target = match(where, peersOf(root, where.tag)) ?? nearestPlace(root, places)
    if (!target || target === document.activeElement) return
    if (parked && !target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1')
    const now = document.activeElement
    const modal = document.querySelector('dialog[open]')
    if (modal ? !modal.contains(target) : now && now !== document.body && now !== held && now.isConnected) return
    target.focus({ preventScroll: true })
    if (caret && document.activeElement === target) {
      try {
        target.setSelectionRange(...caret)
      } catch {
        // Some field types (number, date) have no caret to put back.
      }
    }
  }
}

/** The same, around a swap that happens in one go: `keepFocus(app, () => app.replaceChildren(page))`. */
export function keepFocus(root, swap) {
  const restore = holdFocus(root)
  const result = swap()
  if (result && typeof result.then === 'function') return result.then((value) => (restore(), value))
  restore()
  return result
}
