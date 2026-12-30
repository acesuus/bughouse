import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { Chess } from 'chess.js'
import { beforeAll, expect, test } from 'vitest'
import { matingDrop } from '../src/bot'
import { asker, engineMemory, prepare } from '../src/engine'
import { afterDrop } from '../src/rules'
import { teamMove, type Ask } from '../src/team'

let ask: Ask
beforeAll(async () => {
  const require = createRequire(import.meta.url)
  const engine = await require('fairy-stockfish-nnue.wasm/stockfish.js')({ wasmBinary: readFileSync(require.resolve('fairy-stockfish-nnue.wasm/stockfish.wasm')), wasmMemory: engineMemory() })
  const lines = { heard: (_: string) => {} }
  engine.addMessageListener((line: string) => lines.heard(line))
  prepare(engine)
  ask = asker(engine, lines)
})

const after = (fen: string, move: string) => {
  if (move[1] === '@') return afterDrop(fen, move[0]!.toLowerCase() as 'n', move.slice(2) as 'a1')!
  const chess = new Chess(fen)
  chess.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] })
  return chess.fen()
}
const start = new Chess().fen()

test('a bot stops a mate that needs only one more piece', async () => {
  // A knight on f2 would mate the king in the corner, and White can win a pawn instead.
  const fen = 'r5k1/5ppp/8/p7/8/8/6PP/R5RK w - - 0 1'
  expect(matingDrop(fen.replace(' w ', ' b '), 'n')).toBe('N@f2')
  // The partner's knight on e4 is about to be taken.
  const other = '4k3/8/8/3p4/4n3/3P4/8/4K3 w - - 0 1'
  const move = await teamMove(ask, { fen, pockets: ['', ''] }, { fen: other, pockets: ['', ''] }, 600)
  expect(matingDrop(after(fen, move!), 'n'), move!).toBe(null)
})

test('a bot takes the piece that lets its partner mate', async () => {
  // The bishop or the knight can be taken. The partner, Black, mates with a knight on f2.
  const fen = '4k3/8/8/2b1n3/3P4/8/8/4K3 w - - 0 1'
  const other = '6k1/5ppp/8/8/8/8/6PP/6RK b - - 0 1'
  expect(await teamMove(ask, { fen, pockets: ['', ''] }, { fen: other, pockets: ['', ''] }, 600)).toBe('d4e5')
})

test('a bot with one legal move plays it, and with none waits', async () => {
  const other = { fen: start, pockets: ['', ''] as [string, string] }
  expect(await teamMove(ask, { fen: '4r1k1/8/8/8/8/8/3P1P2/3RKR2 w - - 0 1', pockets: ['', ''] }, other, 200)).toBe(null)
  expect(await teamMove(ask, { fen: '7k/8/8/8/8/8/1r6/K7 w - - 0 1', pockets: ['', ''] }, other, 200)).toBe('a1b2')
})

test('a bot takes the piece its partner needs', async () => {
  const board = { fen: '4k3/8/8/2b1n3/3P4/8/8/4K3 w - - 0 1', pockets: ['', ''] as [string, string] }
  const other = { fen: start, pockets: ['', ''] as [string, string] }
  expect(await teamMove(ask, board, other, 300, { need: 'b' })).toBe('d4c5')
  expect(await teamMove(ask, board, other, 300, { need: 'n' })).toBe('d4e5')
})

test('a bot trades or keeps its queen when its partner says so', async () => {
  const board = { fen: '3qk3/ppp2ppp/8/8/8/8/PPP2PPP/3QK3 w - - 0 1', pockets: ['', ''] as [string, string] }
  const other = { fen: start, pockets: ['', ''] as [string, string] }
  expect(await teamMove(ask, board, other, 300, { trades: 'trade' })).toBe('d1d8')
  const kept = after(board.fen, (await teamMove(ask, board, other, 300, { trades: 'keep' }))!)
  expect(new Chess(kept).moves({ verbose: true }).filter((m) => m.captured === 'q')).toEqual([])
})
