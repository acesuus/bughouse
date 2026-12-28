import { expect, test } from 'vitest'
import { afterDrop, afterSteal, checkClocks, isMate, newGame, partnerOf, play, resign, sameTeam, TIME_MS, type Seat } from '../src/rules'

const started = () => newGame(0, { steal: true, dropMate: true })
function moves(game: ReturnType<typeof newGame>, seat: Seat, ...list: string[]) {
  list.forEach((m, i) => expect(play(game, (seat ^ (i % 2)) as Seat, m, 1), m).toBe(true))
}

test('partners have opposite colours on different boards', () => {
  expect([0, 1, 2, 3].map((s) => partnerOf(s as Seat))).toEqual([3, 2, 1, 0])
  expect(sameTeam(0, 3)).toBe(true)
  expect(sameTeam(0, 1)).toBe(false)
})

test('a captured piece goes to the partner, who can drop it', () => {
  const game = started()
  moves(game, 0, 'e2e4', 'd7d5', 'e4d5')
  expect(game.tables[1].pockets).toEqual(['', 'p'])
  expect(game.tables[0].pockets).toEqual(['', ''])
  expect(play(game, 3, 'P@e5', 1)).toBe(false) // White moves first
  moves(game, 2, 'g1f3', 'P@e4')
  expect(game.tables[1].pockets).toEqual(['', ''])
  expect(game.tables[1].last).toBe('e4e4')
  expect(play(game, 2, 'N@e5', 1)).toBe(false) // Nothing in the pocket
})

test('a pawn captured in passing goes to the partner', () => {
  const game = started()
  moves(game, 0, 'e2e4', 'a7a6', 'e4e5', 'd7d5', 'e5d6')
  expect(game.tables[1].pockets).toEqual(['', 'p'])
})

test('a captured promoted piece is a pawn again, also after it moved', () => {
  const game = newGame(0)
  game.tables[0].fen = '3rk3/P7/8/8/8/8/8/4K3 w - - 0 1'
  moves(game, 0, 'a7a8q', 'e8e7', 'a8b8', 'd8b8')
  expect(game.tables[1].pockets).toEqual(['p', ''])
  expect(game.tables[0].promoted).toEqual([])
})

test('drops need an empty square, a legal rank for pawns, and must answer a check', () => {
  const start = started().tables[0].fen
  expect(afterDrop(start, 'n', 'e2')).toBeNull()
  expect(afterDrop('4k3/8/8/8/8/8/8/4K3 w - - 0 1', 'p', 'a8')).toBeNull()
  const check = '4r1k1/8/8/8/8/8/8/4K3 w - - 0 1'
  expect(afterDrop(check, 'n', 'a4')).toBeNull()
  expect(afterDrop(check, 'n', 'e4')).toBe('4r1k1/8/8/8/4N3/8/8/4K3 b - - 0 1')
})

test('it is only mate when no drop could block', () => {
  expect(isMate('4r1k1/8/8/8/8/8/3P1P2/3RKR2 w - - 0 1')).toBe(false)
  // Back rank mate from a distance can be blocked, so the player may wait for a piece.
  expect(isMate('6k1/8/8/8/8/8/5PPP/r5K1 w - - 0 1')).toBe(false)
  const game = started()
  moves(game, 0, 'e2e4', 'e7e5', 'd1h5', 'b8c6', 'f1c4', 'g8f6', 'h5f7')
  expect(game.over).toEqual({ loser: 1, reason: 'checkmate' })
  expect(play(game, 2, 'e2e4', 2)).toBe(false)
})

test('clocks run on both boards from the start, and the first to run out loses', () => {
  const game = newGame(1000)
  expect(play(game, 0, 'e2e4', 999)).toBe(false)
  expect(play(game, 0, 'e2e4', 11_000)).toBe(true)
  expect(game.tables[0].left).toEqual([TIME_MS - 10_000, TIME_MS])
  checkClocks(game, 1000 + TIME_MS - 1)
  expect(game.over).toBeNull()
  expect(play(game, 1, 'e7e5', 1000 + TIME_MS)).toBe(false)
  expect(game.over).toEqual({ loser: 2, reason: 'time' })
})

test('resigning ends both boards', () => {
  const game = started()
  resign(game, 3, 5000)
  expect(game.over).toEqual({ loser: 3, reason: 'resigned' })
  expect(game.tables[1].left).toEqual([TIME_MS - 5000, TIME_MS])
})

test('promoting takes a piece from the partner’s opponent, who gets the pawn', () => {
  const game = started()
  game.tables[0].fen = '3rk3/P7/8/8/8/8/8/4K3 w - - 0 1'
  const { fen } = game.tables[1]
  expect(play(game, 0, 'a7a8q', 1)).toBe(false) // Something can be stolen
  expect(play(game, 0, 'a7a8q@d8', 1)).toBe(false) // The partner's own queen
  expect(play(game, 0, 'a7a8q@a1', 1)).toBe(false) // A rook by now
  expect(play(game, 0, 'e1e2@d1', 1)).toBe(false) // Not a promotion
  expect(game.tables[1].fen).toBe(fen)
  moves(game, 0, 'a7a8r@a1', 'e8e7', 'a8b8', 'd8b8')
  // White lost the rook and the right to castle with it. A stolen piece stays what it is when captured.
  expect(game.tables[1].fen).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/1NBQKBNR w Kkq - 0 1')
  expect(game.tables[1].pockets).toEqual(['pr', ''])
})

test('a piece that shields a king can’t be stolen, and then the pawn promotes as usual', () => {
  const pinned = '4r1k1/8/8/8/8/8/4Q3/4K3 b - - 0 1'
  expect(afterSteal(pinned, 'w', 'e2')).toBeNull()
  expect(afterSteal('4k3/8/8/8/8/4N3/4R3/4K3 b - - 0 1', 'w', 'e3')).toBeNull() // Checks the other king
  expect(afterSteal('4k3/8/8/8/8/8/4R3/4K3 b - - 0 1', 'w', 'e2')).toBe('4k3/8/8/8/8/8/8/4K3 b - - 0 1') // Lifts a check
  const game = started()
  game.tables[0].fen = '3rk3/P7/8/8/8/8/8/4K3 w - - 0 1'
  game.tables[1].fen = pinned
  moves(game, 0, 'a7a8q')
  expect(game.tables[0].promoted).toEqual(['a8'])
})

test('stealing the only defender mates on the other board', () => {
  const game = started()
  game.tables[0].fen = '3rk3/P7/8/8/8/8/8/4K3 w - - 0 1'
  // Only the bishop can take the queen beside the king.
  game.tables[1].fen = '6k1/8/8/8/8/5B1p/6q1/6K1 w - - 0 1'
  moves(game, 0, 'a7a8b@f3')
  expect(game.over).toEqual({ loser: 2, reason: 'checkmate' })
})

test('without direct mate, a drop can check but not mate', () => {
  const smothered = '6rk/6pp/8/8/8/8/8/4K3 w - - 0 1'
  for (const dropMate of [true, false]) {
    const game = newGame(0, { steal: true, dropMate })
    game.tables[0].fen = smothered
    game.tables[0].pockets[0] = 'n'
    expect(play(game, 0, 'N@f7', 1)).toBe(dropMate)
    expect(game.over).toEqual(dropMate ? { loser: 1, reason: 'checkmate' } : null)
  }
  expect(afterDrop('7k/8/8/8/8/8/8/4K3 w - - 0 1', 'n', 'f7', false)).not.toBeNull()
})
