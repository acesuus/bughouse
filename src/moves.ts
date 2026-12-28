import type { Dests, Key } from '@lichess-org/chessground/types'
import { Chess, type Color } from 'chess.js'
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

export const promotionChoices = (color: Color) =>
  (['queen', 'rook', 'bishop', 'knight'] as const).map((role) => {
    const art = document.createElement('piece')
    art.className = `${role} ${sideName(color)}`
    return h('button', { value: role === 'knight' ? 'n' : role[0], class: 'piece-choice' }, h('span', { class: 'cg-wrap', 'aria-hidden': 'true' }, art), `${role[0]!.toUpperCase()}${role.slice(1)}`)
  })

/** The move made on the board, such as "e2e4", after asking what a pawn promotes to. `steal` asks which piece to take for it instead. Null when that is cancelled. */
export async function boardMove(fen: string, from: Key, to: Key, steal: (() => Promise<string>) | null): Promise<string | null> {
  const chess = new Chess(fen)
  const options = chess.moves({ verbose: true }).filter((m) => m.from === from && m.to === to)
  if (options.length < 2) return options[0]?.lan ?? null
  const piece = steal ? await steal() : await openDialog('sheet', 'Promote to', '', [...promotionChoices(chess.turn()), h('button', { value: '', class: 'text-button' }, 'Cancel')])
  return piece ? from + to + piece : null
}
