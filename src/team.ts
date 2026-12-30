/** How a bot plays bughouse: a piece can come from the other board at any moment, and captured ones go there. */
import { Chess, type Move, type PieceSymbol } from 'chess.js'
import { matingDrop } from './bot'
import { afterDrop, type Table } from './rules'

export type Board = Pick<Table, 'fen' | 'pockets'>
/** The best moves found in this many milliseconds, with the chance to win after each. Only among these, if given. */
export type Ask = (fen: string, pockets: readonly [string, string], ms: number, choices: number, only?: string[]) => Promise<{ move: string; chance: number }[]>

/** A piece that is attacked on the other board comes before the bot's next move about one time in ten. */
const COMES = 0.12
/** What it is worth when the partner can mate with a captured piece. */
const PARTNER_MATES = 0.25

const withTurn = (fen: string, color: 'w' | 'b') => fen.replace(/ [wb] (\S+) \S+/, ` ${color} $1 -`)
const captures = (fen: string, color: 'w' | 'b') => new Chess(withTurn(fen, color)).moves({ verbose: true }).filter((m) => m.captured)
const types = (moves: Move[]) => [...new Set(moves.map((m) => m.captured!))]

function after(fen: string, move: string): { fen: string; captured?: PieceSymbol } {
  if (move[1] === '@') return { fen: afterDrop(fen, move[0]!.toLowerCase() as PieceSymbol, move.slice(2) as 'a1')! }
  const chess = new Chess(fen)
  const { captured } = chess.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] })
  return { fen: chess.fen(), captured }
}

/** What a player asked their bot partner for. */
export interface Wish {
  need?: PieceSymbol
  trades?: 'trade' | 'keep'
}
/** How many pawns a bot gives up for a wish, about. */
const WISH = 0.8

/** The best move for the team, or null when there is none. The engine only knows its own board, so this looks at the other one. */
export async function teamMove(ask: Ask, mine: Board, other: Board, ms: number, { need, trades }: Wish = {}): Promise<string | null> {
  const [best] = await ask(mine.fen, mine.pockets, ms, 1)
  if (!best) return null
  const me = mine.fen.split(' ')[1] as 'w' | 'b'
  const them = me === 'w' ? 'b' : 'w'
  // The bot's partner has the other color, and so do the pieces the opponent gets.
  const coming = types(captures(other.fen, me))
  const takes = captures(mine.fen, me)
  const wanted = types(takes).filter((type) => matingDrop(withTurn(other.fen, them), other.pockets[them === 'w' ? 0 : 1] + type))
  const extra = (move: string) => {
    const { fen, captured } = after(mine.fen, move)
    const danger = coming.some((type) => matingDrop(fen, mine.pockets[them === 'w' ? 0 : 1] + type))
    return (captured && wanted.includes(captured) ? PARTNER_MATES : 0) - (danger ? COMES : 0)
  }
  const wished = (move: string) => {
    const take = takes.find((m) => m.lan === move)
    if (!take) return 0
    // A trade is a piece for a piece, and pawns don't count.
    const trade = trades && take.captured !== 'p' && take.piece !== 'p' && captures(take.after, them).some((m) => m.to === take.to)
    return (take.captured === need ? WISH : 0) + (trade ? (trades === 'trade' ? WISH : -WISH) : 0)
  }
  // Without a choice to make for the team, the engine's best move stands.
  if (!wanted.length && extra(best.move) === 0 && wished(best.move) >= 0 && !takes.some((m) => wished(m.lan) > wished(best.move))) return best.move
  const found = await ask(mine.fen, mine.pockets, ms, 8)
  // The first search looked deeper, so its move keeps its place unless another is better for the team.
  const top = found[0]?.chance ?? 0
  const choices = [{ move: best.move, chance: top }, ...found.filter((m) => m.move !== best.move)]
  // The needed piece may not be among the engine's favorites.
  const asked = takes.filter((m) => m.captured === need && !choices.some((c) => c.move === m.lan)).map((m) => m.lan)
  if (asked.length) choices.push(...await ask(mine.fen, mine.pockets, ms / 2, asked.length, asked))
  // Back to pawns, because a chance hardly changes when one side is far ahead, whatever is given away.
  const score = ({ move, chance }: (typeof choices)[number]) => {
    const total = Math.min(0.999, Math.max(0.001, chance + extra(move)))
    return 4 * Math.log10(total / (1 - total)) + wished(move)
  }
  return choices.map((m) => ({ move: m.move, score: score(m) })).reduce((a, b) => (b.score > a.score ? b : a)).move
}
