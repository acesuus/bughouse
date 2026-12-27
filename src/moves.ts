import type { Dests, Key } from '@lichess-org/chessground/types'
import { Chess, type Move } from 'chess.js'
import { h, openDialog } from './dom'

export const sideName = (color: 'w' | 'b') => (color === 'w' ? 'white' : 'black')

const PIECES = [['k', 'king'], ['q', 'queen'], ['r', 'rook'], ['b', 'bishop'], ['n', 'knight'], ['p', 'pawn']] as const

/** The position in words, for screen readers. For example "White: king g1, rooks a1 f1. Black: king g8." */
export function positionText(chess: Chess): string {
  const side = (color: 'w' | 'b') =>
    PIECES.flatMap(([type, name]) => {
      const squares = chess.findPiece({ type, color })
      return squares.length ? [`${name}${squares.length > 1 ? 's' : ''} ${squares.join(' ')}`] : []
    }).join(', ')
  return `White: ${side('w')}. Black: ${side('b')}.`
}

/** Where each piece can go, in the form the board wants. */
export function destsOf(chess: Chess): Dests {
  const dests: Dests = new Map()
  for (const m of chess.moves({ verbose: true })) dests.set(m.from, [...(dests.get(m.from) ?? []), m.to])
  return dests
}

/** The move made on the board, after asking what a pawn promotes to. Null when that is cancelled. */
export async function boardMove(fen: string, from: Key, to: Key): Promise<Move | null> {
  const chess = new Chess(fen)
  const options = chess.moves({ verbose: true }).filter((m) => m.from === from && m.to === to)
  if (options.length < 2) return options[0] ?? null
  const piece = await openDialog('sheet', 'Promote to', '', [
    ...(['queen', 'rook', 'bishop', 'knight'] as const).map((role) => {
      const art = document.createElement('piece')
      art.className = `${role} ${sideName(chess.turn())}`
      return h('button', { value: role === 'knight' ? 'n' : role[0], class: 'piece-choice' }, h('span', { class: 'cg-wrap', 'aria-hidden': 'true' }, art), `${role[0]!.toUpperCase()}${role.slice(1)}`)
    }),
    h('button', { value: '', class: 'text-button' }, 'Cancel'),
  ])
  return options.find((m) => m.promotion === piece) ?? null
}
