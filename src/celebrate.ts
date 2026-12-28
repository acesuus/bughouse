/** How a game ends on the boards themselves: the beaten king falls, and the winners' pieces jump for joy. */
import { h } from './dom'

const ROLES = ['pawn', 'knight', 'bishop', 'rook', 'queen', 'king', 'pawn', 'knight']
const between = (low: number, high: number) => low + Math.random() * (high - low)
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** Tips a king over on its own square, and leaves it lying there. */
export function topple(king: HTMLElement | null) {
  if (!king) return
  // Added to the transform that puts it on its square, which changes when the phone is turned.
  king.animate([0, -8, 90, 83, 90].map((turn, i) => ({ transform: `rotate(${turn}deg)`, offset: [0, 0.25, 0.78, 0.88, 1][i], easing: i === 1 ? 'ease-in' : 'ease-out' })), { duration: still() ? 0 : 750, fill: 'forwards', composite: 'add' })
}

/** Sends a wave through the pieces, from left to right. */
export function wave(pieces: Iterable<HTMLElement>) {
  if (still()) return
  for (const piece of pieces) {
    const { left, width } = piece.getBoundingClientRect()
    const file = Math.round((left - piece.parentElement!.getBoundingClientRect().left) / width)
    piece.animate([{ translate: '0 0' }, { translate: '0 -38%', easing: 'ease-in' }, { translate: '0 0' }], { duration: 420, delay: file * 70, iterations: 2, easing: 'ease-out' })
  }
}

/** Pieces fall behind the result, the small ones slower as if further away. Gives a function that stops it early. */
export function shower(): () => void {
  if (still()) return () => {}
  const sky = h('div', { class: 'sky', 'aria-hidden': 'true' })
  for (let i = 0; i < 34; i++) {
    const near = i / 34
    const size = 18 + near * 38
    const piece = Object.assign(document.createElement('piece'), { className: `${ROLES[i % ROLES.length]} ${i % 2 ? 'white' : 'black'}` })
    const thing = h('span', { class: 'cg-wrap' }, piece)
    Object.assign(thing.style, { left: `${((i * 37) % 100) - 3}%`, width: `${size}px`, height: `${size}px` })
    sky.append(thing)
    const spin = between(-200, 200)
    thing.animate([
      { transform: `translate(0, -70px) rotate(${-spin / 2}deg)` },
      { transform: `translate(${between(-40, 40)}px, 105vh) rotate(${spin}deg)` },
    ], { duration: 3300 - near * 1300, delay: between(0, 1100), easing: 'cubic-bezier(0.4, 0, 0.8, 0.8)', fill: 'both' })
  }
  document.body.append(sky)
  const timer = setTimeout(() => sky.remove(), 4500)
  return () => {
    clearTimeout(timer)
    sky.remove()
  }
}
