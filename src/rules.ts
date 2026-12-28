/** Bughouse rules and clocks. Shared by the app and the server in server/, so nothing here may touch the page. */
import { Chess, SQUARES, type Color, type Move, type PieceSymbol, type Square } from 'chess.js'

/** Each player's time for the whole game, with nothing added per move. */
export const TIME_MS = 3 * 60_000

/** 0 and 1 are White and Black on the first board, 2 and 3 on the second. */
export type Seat = 0 | 1 | 2 | 3
export const SEATS: readonly Seat[] = [0, 1, 2, 3]
export const boardOf = (seat: Seat) => (seat >> 1) as 0 | 1
export const sideOf = (seat: Seat) => (seat & 1) as 0 | 1
export const colorOf = (seat: Seat) => (sideOf(seat) ? 'b' : 'w')
export const opponentOf = (seat: Seat) => (seat ^ 1) as Seat
/** Partners sit side by side, so they have opposite colours. */
export const partnerOf = (seat: Seat) => (3 - seat) as Seat
export const sameTeam = (a: Seat, b: Seat) => a === b || a === partnerOf(b)

/** Bots that partner a player with this name are very strong. */
const STRONG_PARTNER = 'ace'
export const isStrongBot = (seats: ({ name: string; bot?: boolean } | null)[], seat: Seat) => {
  const partner = seats[partnerOf(seat)]
  return Boolean(seats[seat]?.bot && partner && !partner.bot && partner.name.trim().toLowerCase() === STRONG_PARTNER)
}

/** What the players of a match can choose. */
export interface Rules {
  /** A promoted pawn is swapped for a piece from the partner's opponent. */
  steal: boolean
  /** A dropped piece can give checkmate. */
  dropMate: boolean
}
export const DEFAULT_RULES: Readonly<Rules> = { steal: false, dropMate: true }

export interface Table {
  fen: string
  /** Where the promoted pieces are. Once captured they are pawns again. */
  promoted: string[]
  /** Pieces White and Black can drop, such as "pnn". */
  pockets: [string, string]
  /** The squares of the last move, such as "e2e4", or "f3f3" for a drop. A stolen piece follows it: "e7e8q@d1". */
  last: string | null
  /** Milliseconds White and Black had when the turn began. */
  left: [number, number]
  /** When the turn began. In the future until the game starts. */
  since: number
}

export interface Game {
  rules: Rules
  tables: [Table, Table]
  /** The player who lost it for their team, and how. */
  over: { loser: Seat; reason: 'checkmate' | 'time' | 'resigned' } | null
}

/** What partners can say to each other with one tap. */
export const SAYINGS = {
  p: 'Need a pawn', n: 'Need a knight', b: 'Need a bishop', r: 'Need a rook', q: 'Need a queen',
  wait: 'Wait', go: 'Go', trade: 'Trade', keep: 'Don’t trade',
} as const
export type Saying = keyof typeof SAYINGS

type ShownTable = Omit<Table, 'promoted' | 'since'>

/** What the server tells each player. */
/** What partners' phones tell each other to connect their voices. `ice` is how to reach each other, and comes from the server. */
export interface Voice { on?: boolean; offer?: string; answer?: string; ice?: { urls: string[]; username?: string; credential?: string }[] }

export interface View {
  /** `change` is what the last game did to a rating. Only matches the lobby put together have ratings. */
  seats: ({ name: string; ready: boolean; online: boolean; bot?: boolean; rating?: number; change?: number } | null)[]
  /** The lobby put this match together. */
  matched: boolean
  you: Seat | null
  /** For the next game. */
  rules: Rules
  /** `left` is counted down to the moment this was sent. */
  game: (Pick<Game, 'over' | 'rules'> & { tables: [ShownTable, ShownTable]; startsIn: number }) | null
  /** Something you or your partner just said. */
  said?: { from: Seat; what: Saying }
  /** Partners can use voice chat here. */
  canVoice: boolean
  /** Only your partner's phone sent this, to connect your voices. */
  voice?: Voice
  /** Your last message wasn't allowed. */
  refused?: boolean
}

/** Plays a move such as "e2e4" or "e7e8q". Returns null if it is illegal. */
export function playUci(chess: Chess, uci: string): Move | null {
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return null
  try {
    const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })
    // A promotion without a piece, or a piece without a promotion.
    if (move.lan === uci) return move
    chess.undo()
    return null
  } catch {
    return null
  }
}

export function newGame(startsAt: number, rules: Rules = DEFAULT_RULES): Game {
  const table = (): Table => ({ fen: new Chess().fen(), promoted: [], pockets: ['', ''], last: null, left: [TIME_MS, TIME_MS], since: startsAt })
  return { rules: { ...rules }, tables: [table(), table()], over: null }
}

export const turnOf = (fen: string) => (fen.split(' ')[1] === 'b' ? 1 : 0)

/** The position after dropping a piece for the side to move, or null when that isn't allowed. */
export function afterDrop(fen: string, type: PieceSymbol, square: Square, mateAllowed = true): string | null {
  const chess = new Chess(fen)
  if (type === 'k' || chess.get(square) || (type === 'p' && /[18]/.test(square))) return null
  const color = chess.turn()
  if (!chess.put({ type, color }, square) || chess.isCheck()) return null
  const [pieces, , castling, , , move] = chess.fen().split(' ')
  const after = [pieces, color === 'w' ? 'b' : 'w', castling, '-', 0, Number(move) + (color === 'b' ? 1 : 0)].join(' ')
  return !mateAllowed && isMate(after) ? null : after
}

export const dropSquares = (fen: string, type: PieceSymbol, mateAllowed = true) => SQUARES.filter((square) => afterDrop(fen, type, square, mateAllowed))

/** The position after a piece of this colour is stolen, or null when that isn't allowed. It may not open a line to either king. */
export function afterSteal(fen: string, color: Color, square: Square): string | null {
  const chess = new Chess(fen)
  const piece = chess.get(square)
  if (piece?.color !== color || piece.type === 'p' || piece.type === 'k') return null
  const attackers = () => (['w', 'b'] as const).flatMap((c) => chess.attackers(chess.findPiece({ type: 'k', color: c })[0]!, c === 'w' ? 'b' : 'w'))
  const before = attackers()
  chess.remove(square)
  return attackers().every((s) => before.includes(s)) ? chess.fen() : null
}

export const stealSquares = (fen: string, color: Color) => SQUARES.filter((square) => afterSteal(fen, color, square))

/** It is only mate when no piece could be dropped in between, because the partner may still send one. */
export const isMate = (fen: string) => new Chess(fen).isCheckmate() && !dropSquares(fen, 'q').length

const deadline = (t: Table) => t.since + t.left[turnOf(t.fen)]
/** When the first clock runs out if nobody moves. */
export const nextDeadline = (game: Game) => Math.min(...game.tables.map(deadline))

/** Ends the game if a clock has run out. */
export function checkClocks(game: Game, now: number) {
  if (game.over || now < nextDeadline(game)) return
  const board = deadline(game.tables[0]) <= deadline(game.tables[1]) ? 0 : 1
  const table = game.tables[board]
  const side = turnOf(table.fen)
  table.left[side] = 0
  game.over = { loser: (board * 2 + side) as Seat, reason: 'time' }
}

/** Stops the clocks where they are. */
function finish(game: Game, over: NonNullable<Game['over']>, now: number) {
  for (const t of game.tables) t.left = timeLeft(t, now)
  game.over = over
}

export function timeLeft(t: Table, now: number): [number, number] {
  const left: [number, number] = [...t.left]
  left[turnOf(t.fen)] = Math.max(0, left[turnOf(t.fen)] - Math.max(0, now - t.since))
  return left
}

export function resign(game: Game, seat: Seat, now: number) {
  checkClocks(game, now)
  if (!game.over) finish(game, { loser: seat, reason: 'resigned' }, now)
}

/** Plays "e2e4", "e7e8q", "e7e8q@d1" to promote to the queen on d1 of the other board, or a drop such as "N@f3". Returns false, with the position unchanged, if it isn't allowed. */
export function play(game: Game, seat: Seat, text: string, now: number): boolean {
  checkClocks(game, now)
  const board = boardOf(seat)
  const side = sideOf(seat)
  const table = game.tables[board]
  const other = game.tables[board ? 0 : 1]
  if (game.over || now < table.since || turnOf(table.fen) !== side) return false

  const drop = /^([PNBRQ])@([a-h][1-8])$/.exec(text)
  let fen: string
  if (drop) {
    const type = drop[1]!.toLowerCase() as PieceSymbol
    const square = drop[2] as Square
    const after = table.pockets[side].includes(type) && afterDrop(table.fen, type, square, game.rules.dropMate)
    if (!after) return false
    fen = after
    table.pockets[side] = table.pockets[side].replace(type, '')
    table.last = square + square
  } else {
    const chess = new Chess(table.fen)
    const [, uci = '', stolen] = /^(\w+)(?:@([a-h][1-8]))?$/.exec(text) as [string, string, Square?] | null ?? []
    const move = playUci(chess, uci)
    if (!move) return false
    let promoted = Boolean(move.promotion) || table.promoted.includes(move.from)
    if (stolen) {
      const after = game.rules.steal && move.promotion && new Chess(other.fen).get(stolen)?.type === move.promotion && afterSteal(other.fen, move.color, stolen)
      if (!after) return false
      other.fen = after
      // The other player gets the pawn. A real queen stays a queen when captured.
      other.pockets[side] += 'p'
      promoted = other.promoted.includes(stolen)
      other.promoted = other.promoted.filter((s) => s !== stolen)
      // An ordinary promotion is only for when nothing can be stolen.
    } else if (game.rules.steal && move.promotion && stealSquares(other.fen, move.color).length) return false
    if (move.captured) other.pockets[side ? 0 : 1] += table.promoted.includes(move.to) ? 'p' : move.captured
    table.promoted = table.promoted.filter((s) => s !== move.from && s !== move.to)
    if (promoted) table.promoted.push(move.to)
    fen = chess.fen()
    table.last = stolen ? text : move.from + move.to
  }
  table.left = timeLeft(table, now)
  table.fen = fen
  table.since = now
  if (isMate(fen)) finish(game, { loser: opponentOf(seat), reason: 'checkmate' }, now)
  // Stealing the piece that could have stopped a check is mate as well.
  else if (isMate(other.fen)) finish(game, { loser: ((board ? 0 : 2) + turnOf(other.fen)) as Seat, reason: 'checkmate' }, now)
  return true
}
