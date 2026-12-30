import { Chess, SQUARES, type Color, type PieceSymbol, type Square } from 'chess.js'
import { afterDrop, isMate } from './rules'

const VALUES: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 4, q: 7, k: 50 }
const TYPES = ['q', 'r', 'b', 'n', 'p'] as const

const fileOf = (s: Square) => s.charCodeAt(0)
const rankOf = (s: Square) => s.charCodeAt(1)
const distance = (a: Square, b: Square) => Math.max(Math.abs(fileOf(a) - fileOf(b)), Math.abs(rankOf(a) - rankOf(b)))
const kingOf = (chess: Chess, color: Color) => chess.findPiece({ type: 'k', color })[0]!
const enemyOf = (color: Color): Color => (color === 'w' ? 'b' : 'w')

/** What the other side wins by taking the piece on this square, roughly. */
function loss(chess: Chess, square: Square, type: PieceSymbol, color: Color): number {
  const attackers = chess.attackers(square, enemyOf(color))
  if (!attackers.length) return 0
  if (!chess.attackers(square, color).length) return VALUES[type]
  return Math.max(0, VALUES[type] - Math.min(...attackers.map((s) => VALUES[chess.get(s)!.type])))
}

/** How good a position is for the side that just moved. */
function judge(chess: Chess, color: Color): number {
  const enemy = enemyOf(color)
  const kings = { w: kingOf(chess, 'w'), b: kingOf(chess, 'b') }
  let worst = 0
  let threat = 0
  for (const piece of chess.board().flat()) {
    if (!piece || piece.type === 'k') continue
    const lost = loss(chess, piece.square, piece.type, piece.color)
    if (piece.color === color) worst = Math.max(worst, lost)
    else threat = Math.max(threat, lost)
  }
  let score = threat * 0.15 - worst + (chess.isCheck() ? 0.3 : 0)
  // Dropped pieces make open kings lose quickly.
  for (const square of SQUARES) {
    if (distance(square, kings[enemy]) === 1 && chess.isAttacked(square, color)) score += 0.12
    if (distance(square, kings[color]) === 1 && chess.isAttacked(square, enemy)) score -= 0.15
  }
  return score
}

/** Drops that give mate. Only a check that can't be blocked mates, so from beside the king or by a knight. */
export function matingDrop(fen: string, pocket: string): string | null {
  const king = kingOf(new Chess(fen), fen.split(' ')[1] === 'w' ? 'b' : 'w')
  for (const type of TYPES) {
    if (!pocket.includes(type)) continue
    for (const square of SQUARES) {
      const [files, ranks] = [Math.abs(fileOf(square) - fileOf(king)), Math.abs(rankOf(square) - rankOf(king))]
      if (type === 'n' ? files * ranks !== 2 : Math.max(files, ranks) !== 1) continue
      const after = afterDrop(fen, type, square)
      if (after && isMate(after)) return `${type.toUpperCase()}@${square}`
    }
  }
  return null
}

function canMate(fen: string, pocket: string): boolean {
  if (matingDrop(fen, pocket)) return true
  const chess = new Chess(fen)
  // A plus or a hash in the notation is a check.
  return chess.moves().some((san) => {
    if (!/[+#]$/.test(san)) return false
    chess.move(san)
    const mate = isMate(chess.fen())
    chess.undo()
    return mate
  })
}

/** A sensible move for the side to move: it mates, takes, keeps its pieces safe and drops them near the kings. Null when it has to wait for a piece. */
export function botMove(fen: string, pocket: string, theirPocket: string): string | null {
  const mate = matingDrop(fen, pocket)
  if (mate) return mate
  const chess = new Chess(fen)
  const color = chess.turn()
  const kings = [kingOf(chess, 'w'), kingOf(chess, 'b')]
  const found: { move: string; fen: string; score: number }[] = []
  const add = (move: string, after: string, bonus: number) => found.push({ move, fen: after, score: judge(new Chess(after), color) + bonus + Math.random() * 0.2 })
  const middle = (square: Square) => 0.05 * (3.5 - Math.max(Math.abs(fileOf(square) - 100.5), Math.abs(rankOf(square) - 52.5)))

  for (const m of chess.moves({ verbose: true })) {
    if (/[+#]$/.test(m.san) && isMate(m.after)) return m.lan
    const gain = (m.captured ? VALUES[m.captured] : 0) + (m.promotion ? VALUES[m.promotion] - 1 : 0)
    // Castling is worth it, and walking with the king is not.
    const king = m.isKingsideCastle() || m.isQueensideCastle() ? 0.6 : m.piece === 'k' ? -0.5 : 0
    add(m.lan, m.after, gain + king + middle(m.to) - middle(m.from))
  }
  for (const type of TYPES) {
    if (!pocket.includes(type)) continue
    for (const square of SQUARES) {
      if (chess.get(square) || (!chess.isCheck() && !kings.some((k) => distance(k, square) <= 2))) continue
      const after = afterDrop(fen, type, square)
      if (after) add(`${type.toUpperCase()}@${square}`, after, 0.1)
    }
  }
  found.sort((a, b) => b.score - a.score)
  return (found.slice(0, 6).find((m) => !canMate(m.fen, theirPocket)) ?? found[0])?.move ?? null
}
