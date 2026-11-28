// A small burst of confetti from a point on the page. No library: a few dots moved with
// transform and opacity only, then removed. Does nothing when Reduce motion is on.

const COLORS = ['var(--u0)', 'var(--u1)', 'var(--u2)', 'var(--u3)', 'var(--u4)', 'var(--accent)']

/**
 * @param {number} x viewport x of the burst
 * @param {number} y viewport y of the burst
 * @param {{ count?: number, spread?: number }} options
 */
export function confetti(x, y, { count = 14, spread = 70 } = {}) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const layer = document.createElement('div')
  layer.setAttribute('aria-hidden', 'true')
  layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;overflow:hidden;z-index:50'
  let longest = 0
  for (let i = 0; i < count; i++) {
    const piece = document.createElement('span')
    const size = 5 + Math.random() * 4
    const round = Math.random() < 0.4
    piece.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:${size}px;height:${round ? size : size * 0.55}px;margin:${-size / 2}px;border-radius:${round ? '50%' : '1.5px'};background:${COLORS[i % COLORS.length]}`
    // Thrown up and outwards, then it falls: fast out, slow at the top, gone on the way down.
    const angle = -Math.PI * (0.08 + Math.random() * 0.84)
    const reach = spread * (0.45 + Math.random() * 0.75)
    const dx = Math.cos(angle) * reach
    const dy = Math.sin(angle) * reach
    const fall = 30 + Math.random() * 50
    const turn = (Math.random() - 0.5) * 540
    const duration = 620 + Math.random() * 260
    longest = Math.max(longest, duration)
    piece.animate(
      [
        { transform: 'translate(0, 0) scale(0.3) rotate(0deg)', opacity: 1, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' },
        { transform: `translate(${dx}px, ${dy}px) scale(1) rotate(${turn * 0.6}deg)`, opacity: 1, offset: 0.45, easing: 'cubic-bezier(0.7, 0, 0.84, 0)' },
        { transform: `translate(${dx * 1.15}px, ${dy + fall}px) scale(0.85) rotate(${turn}deg)`, opacity: 0 },
      ],
      { duration, fill: 'forwards' },
    )
    layer.append(piece)
  }
  document.body.append(layer)
  setTimeout(() => layer.remove(), longest + 50)
}
