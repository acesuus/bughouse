import { Chess } from 'chess.js'
import { expect, test } from 'vitest'
import { botMove } from '../src/bot'
import { newGame, play, SEATS, sideOf, boardOf, turnOf } from '../src/rules'

test('a bot mates when it can, by a move or a drop', () => {
  expect(botMove('6rk/6pp/8/8/8/8/8/4K3 w - - 0 1', 'pn', '')).toBe('N@f7')
  expect(botMove('7k/8/5KQ1/8/8/8/8/8 w - - 0 1', '', '')).toBe('g6g7')
})

test('a bot takes what is free and saves what is attacked', () => {
  expect(botMove('4k3/8/8/3q4/8/8/8/3RK3 w - - 0 1', '', '')).toBe('d1d5')
  expect(botMove('6k1/8/8/8/3p4/4Q3/8/4K3 w - - 0 1', '', '')).toMatch(/^e3/)
})

test('a bot in a check it can’t escape waits for a piece, and blocks once it has one', () => {
  const backRank = '4r1k1/8/8/8/8/8/3P1P2/3RKR2 w - - 0 1'
  expect(botMove(backRank, '', '')).toBe(null)
  expect(botMove(backRank, 'n', '')).toMatch(/^N@e[2-7]$/)
})

const random = (fen: string) => {
  const moves = new Chess(fen).moves({ verbose: true })
  return moves[Math.floor(Math.random() * moves.length)]?.lan ?? null
}

test('bots only make legal moves, and beat random ones', () => {
  let won = 0
  for (let n = 0; n < 6; n++) {
    const game = newGame(0)
    for (let turn = 0; turn < 300 && !game.over; turn++) {
      for (const seat of SEATS) {
        const table = game.tables[boardOf(seat)]
        if (game.over || turnOf(table.fen) !== sideOf(seat)) continue
        const bot = seat === 0 || seat === 3
        const move = bot ? botMove(table.fen, table.pockets[sideOf(seat)], table.pockets[sideOf(seat) ? 0 : 1]) : random(table.fen)
        if (move) expect(play(game, seat, move, 1)).toBe(true)
      }
    }
    if (game.over && (game.over.loser === 1 || game.over.loser === 2)) won++
  }
  expect(won).toBeGreaterThanOrEqual(5)
})
