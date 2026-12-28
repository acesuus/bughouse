import type { Chess, Color } from 'chess.js'
import { h } from './dom'

const NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' } as const

/** Puts an element on a square of a board drawn from the player's side. */
export function place<T extends HTMLElement>(el: T, square: string, color: Color): T {
  const file = square.charCodeAt(0) - 97
  const rank = Number(square[1]) - 1
  el.style.left = `${(color === 'w' ? file : 7 - file) * 12.5}%`
  el.style.top = `${(color === 'w' ? 7 - rank : rank) * 12.5}%`
  return el
}

/** A small picture of a position, seen from the player's side, with the `last` move marked. The `loser`'s king is tipped over. */
export function miniBoard(chess: Chess, last: string | undefined, color: Color, loser?: Color | null): HTMLElement {
  const marks = last ? [last.slice(0, 2), last.slice(2, 4)].map((s) => place(h('span', { class: 'mark-square' }), s, color)) : []
  const pieces = chess.board().flat().flatMap((p) => {
    if (!p) return []
    const el = document.createElement('piece')
    el.className = `${NAMES[p.type]} ${p.color === 'w' ? 'white' : 'black'}${p.type === 'k' && p.color === loser ? ' fallen' : ''}`
    return place(el, p.square, color)
  })
  return h('span', { class: 'mini-board cg-wrap', 'aria-hidden': 'true' }, ...marks, ...pieces)
}
