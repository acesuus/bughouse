import type { Dests, Key } from '@lichess-org/chessground/types'
import { Chess, type Move } from 'chess.js'
import { playUci } from './rules'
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

export function legalMove(fen: string, text: string): Move | null {
  const move = playUci(new Chess(fen), text.toLowerCase())
  if (move) return move
  try {
    return new Chess(fen).move(text)
  } catch {
    return null
  }
}

/** A way to move without the board, for keyboards and screen readers. Asks until `read` makes sense of the answer. Null when cancelled. */
export async function askMove<T>(hint: string, read: (text: string) => T | null): Promise<T | null> {
  const input = h('input', { id: 'typed-move', type: 'text', autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'go', autofocus: true, 'aria-describedby': 'typed-error' })
  const error = h('p', { id: 'typed-error', class: 'field-error', role: 'alert' })
  input.addEventListener('input', () => (error.textContent = ''))
  const answer = openDialog('alert', 'Type a move', hint, [
    h('button', { type: 'button', class: 'text-button', onclick: (e: Event) => (e.target as Element).closest('dialog')!.close('') }, 'Cancel'),
    h('button', { value: 'play', class: 'text-button strong' }, 'Play move'),
  ], [h('div', { class: 'field' }, h('label', { for: 'typed-move' }, 'Move'), input), error])
  input.form!.addEventListener('submit', (event) => {
    if (read(input.value.trim())) return
    event.preventDefault()
    error.textContent = input.value.trim() ? `“${input.value.trim()}” isn’t a legal move here.` : 'Enter a move first.'
    input.focus()
  })
  return (await answer) === 'play' ? read(input.value.trim()) : null
}
