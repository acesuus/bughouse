/** How a bot plays bughouse: a piece can come from the other board at any moment, and captured ones go there. */
import { Chess, type PieceSymbol } from 'chess.js'
import { matingDrop } from './bot'
import { afterDrop, type Table } from './rules'

export type Board = Pick<Table, 'fen' | 'pockets'>
/** The best moves found in this many milliseconds, with the chance to win after each. */
export type Ask = (fen: string, pockets: readonly [string, string], ms: number, choices: number) => Promise<{ move: string; chance: number }[]>

/** A piece that is attacked on the other board comes before the bot's next move about one time in ten. */
const COMES = 0.12
/** What it is worth when the partner can mate with a captured piece. */
const PARTNER_MATES = 0.25

const withTurn = (fen: string, color: 'w' | 'b') => fen.replace(/ [wb] (\S+) \S+/, ` ${color} $1 -`)
/** The pieces this color can take. */
const takes = (fen: string, color: 'w' | 'b') => new Set(new Chess(withTurn(fen, color)).moves({ verbose: true }).flatMap((m) => m.captured ?? []))

function after(fen: string, move: string): { fen: string; captured?: PieceSymbol } {
  if (move[1] === '@') return { fen: afterDrop(fen, move[0]!.toLowerCase() as PieceSymbol, move.slice(2) as 'a1')! }
  const chess = new Chess(fen)
  const { captured } = chess.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] })
  return { fen: chess.fen(), captured }
}

/** The best move for the team, or null when there is none. The engine only knows its own board, so this looks at the other one. */
export async function teamMove(ask: Ask, mine: Board, other: Board, ms: number): Promise<string | null> {
  const [best] = await ask(mine.fen, mine.pockets, ms, 1)
  if (!best) return null
  const me = mine.fen.split(' ')[1] as 'w' | 'b'
  const them = me === 'w' ? 'b' : 'w'
  // The bot's partner has the other color, and so do the pieces the opponent gets.
  const coming = [...takes(other.fen, me)]
  const wanted = [...takes(mine.fen, me)].filter((type) => matingDrop(withTurn(other.fen, them), other.pockets[them === 'w' ? 0 : 1] + type))
  const extra = (move: string) => {
    const { fen, captured } = after(mine.fen, move)
    const danger = coming.some((type) => matingDrop(fen, mine.pockets[them === 'w' ? 0 : 1] + type))
    return (captured && wanted.includes(captured) ? PARTNER_MATES : 0) - (danger ? COMES : 0)
  }
  if (!wanted.length && extra(best.move) === 0) return best.move
  const found = await ask(mine.fen, mine.pockets, ms, 8)
  // The first search looked deeper, so its move keeps its place unless another is better for the team.
  const top = found[0]?.chance ?? 0
  const choices = [{ move: best.move, chance: top }, ...found.filter((m) => m.move !== best.move)]
  return choices.map(({ move, chance }) => ({ move, total: chance + extra(move) })).reduce((a, b) => (b.total > a.total ? b : a)).move
}
