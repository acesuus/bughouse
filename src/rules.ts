/** Bughouse rules and clocks. Shared by the app and the server in server/, so nothing here may touch the page. */
import { Chess, SQUARES, type Move, type PieceSymbol, type Square } from 'chess.js'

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

export interface Table {
  fen: string
  /** Where the promoted pieces are. Once captured they are pawns again. */
  promoted: string[]
  /** Pieces White and Black can drop, such as "pnn". */
  pockets: [string, string]
  /** The squares of the last move, such as "e2e4", or "f3f3" for a drop. */
  last: string | null
  /** Milliseconds White and Black had when the turn began. */
  left: [number, number]
  /** When the turn began. In the future until the game starts. */
  since: number
}

export interface Game {
  tables: [Table, Table]
  /** The player who lost it for their team, and how. */
  over: { loser: Seat; reason: 'checkmate' | 'time' | 'resigned' } | null
}

type ShownTable = Omit<Table, 'promoted' | 'since'>

/** What the server tells each player. */
export interface View {
  seats: ({ name: string; ready: boolean; online: boolean } | null)[]
  you: Seat | null
  /** `left` is counted down to the moment this was sent. */
  game: (Pick<Game, 'over'> & { tables: [ShownTable, ShownTable]; startsIn: number }) | null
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

export function newGame(startsAt: number): Game {
  const table = (): Table => ({ fen: new Chess().fen(), promoted: [], pockets: ['', ''], last: null, left: [TIME_MS, TIME_MS], since: startsAt })
  return { tables: [table(), table()], over: null }
}

export const turnOf = (fen: string) => (fen.split(' ')[1] === 'b' ? 1 : 0)

/** The position after dropping a piece for the side to move, or null when that isn't allowed. */
export function afterDrop(fen: string, type: PieceSymbol, square: Square): string | null {
  const chess = new Chess(fen)
  if (type === 'k' || chess.get(square) || (type === 'p' && /[18]/.test(square))) return null
  const color = chess.turn()
  if (!chess.put({ type, color }, square) || chess.isCheck()) return null
  const [pieces, , castling, , , move] = chess.fen().split(' ')
  return [pieces, color === 'w' ? 'b' : 'w', castling, '-', 0, Number(move) + (color === 'b' ? 1 : 0)].join(' ')
}

export const dropSquares = (fen: string, type: PieceSymbol) => SQUARES.filter((square) => afterDrop(fen, type, square))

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

/** Plays "e2e4", "e7e8q" or a drop such as "N@f3". Returns false, with the position unchanged, if it isn't allowed. */
export function play(game: Game, seat: Seat, text: string, now: number): boolean {
  checkClocks(game, now)
  const board = boardOf(seat)
  const side = sideOf(seat)
  const table = game.tables[board]
  if (game.over || now < table.since || turnOf(table.fen) !== side) return false

  const drop = /^([PNBRQ])@([a-h][1-8])$/.exec(text)
  let fen: string
  if (drop) {
    const type = drop[1]!.toLowerCase() as PieceSymbol
    const square = drop[2] as Square
    const after = table.pockets[side].includes(type) && afterDrop(table.fen, type, square)
    if (!after) return false
    fen = after
    table.pockets[side] = table.pockets[side].replace(type, '')
    table.last = square + square
  } else {
    const chess = new Chess(table.fen)
    const move = playUci(chess, text)
    if (!move) return false
    if (move.captured) game.tables[board ? 0 : 1].pockets[side ? 0 : 1] += table.promoted.includes(move.to) ? 'p' : move.captured
    const promoted = Boolean(move.promotion) || table.promoted.includes(move.from)
    table.promoted = table.promoted.filter((s) => s !== move.from && s !== move.to)
    if (promoted) table.promoted.push(move.to)
    fen = chess.fen()
    table.last = move.from + move.to
  }
  table.left = timeLeft(table, now)
  table.fen = fen
  table.since = now
  if (isMate(fen)) finish(game, { loser: opponentOf(seat), reason: 'checkmate' }, now)
  return true
}
