import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { expect, test } from 'vitest'
import { botMove } from '../src/bot'
import { engineMemory, moveFrom, prepare, withPockets } from '../src/engine'
import { boardOf, isStrongBot, newGame, play, SEATS, sideOf, turnOf } from '../src/rules'

test('only a bot that partners ACE is strong', () => {
  const bot = { name: 'Queen Bot', bot: true }
  const seats = [{ name: ' Ace ' }, bot, { name: 'Ana' }, bot]
  expect(SEATS.filter((s) => isStrongBot(seats, s))).toEqual([3])
  expect(isStrongBot([{ name: 'ACE', bot: true }, null, null, bot], 3)).toBe(false)
})

test('the strong bot beats an ordinary one, even when no partner sends it pieces', async () => {
  const require = createRequire(import.meta.url)
  const engine = await require('fairy-stockfish-nnue.wasm/stockfish.js')({ wasmBinary: readFileSync(require.resolve('fairy-stockfish-nnue.wasm/stockfish.wasm')), wasmMemory: engineMemory() })
  const results: string[] = []
  let answer = (_: string) => {}
  engine.addMessageListener((line: string) => line.startsWith('bestmove') && answer(line))
  prepare(engine)
  for (let n = 0; n < 8; n++) {
    const game = newGame(0)
    // In the first four games nobody moves on the other board.
    const seats = n < 4 ? ([2, 3] as const) : SEATS
    const strong = n % 2 ? 2 : 3
    // Someone who has to wait for a piece runs out of time.
    let waits = 0
    for (let turn = 0; turn < 300 && !game.over && waits < 5; turn++) {
      for (const seat of seats) {
        const table = game.tables[boardOf(seat)]
        const side = sideOf(seat)
        if (game.over || turnOf(table.fen) !== side) continue
        let move: string | null = null
        if (seat === strong) {
          const line = await new Promise<string>((resolve) => {
            answer = resolve
            engine.postMessage(`position fen ${withPockets(table.fen, table.pockets)}`)
            engine.postMessage('go movetime 50')
          })
          move = moveFrom(line)
        }
        move ??= botMove(table.fen, table.pockets[side], table.pockets[side ? 0 : 1])
        if (seat === (strong ^ 1)) waits = move ? 0 : waits + 1
        if (move) expect(play(game, seat, move, 1), `${move} in ${table.fen} ${table.pockets}`).toBe(true)
      }
    }
    const loser = game.over?.loser ?? (waits ? strong ^ 1 : null)
    results.push(`${seats.length} players: ${loser === (strong ^ 1) || loser === 3 - (strong ^ 1) ? 'won' : 'not won'}, ${game.over?.reason ?? `opponent waits ${waits}`}`)
  }
  expect(results.filter((r) => r.includes(': won')).length, results.join('; ')).toBeGreaterThanOrEqual(7)
}, 60_000)
