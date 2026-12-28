/** Everyone who has the app open outside a game: the waiting line, who is online, invitations and ratings. */
import { DurableObject } from 'cloudflare:workers'
import { BOTS_AFTER_MS, LOWEST_RATING, NEW_PROFILE, newCode, ratingChange, STATES, type LobbyNews, type LobbyState, type Profile } from '../src/lobby'
import { sameTeam, SEATS, type Seat } from '../src/rules'
import { accept, read, SILENT_MS, type Env } from './shared'
import { Stats } from './stats'

/** Kept with each connection. `token` is the player's secret, and `id` is what others get. */
interface Guest {
  token: string
  id: string
  name: string
  rating: number
  state: LobbyState
  /** When they began to wait. */
  since: number
  /** When they last said hello. */
  at: number
}

// shortcut: one lobby sends the whole list to everyone in it, split it up when hundreds are online at once.
const MAX_CONNECTIONS = 1000

const guestOf = (ws: WebSocket) => ws.deserializeAttachment() as Guest | null

export class Lobby extends DurableObject<Env> {
  private stats: Stats

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS players (token TEXT PRIMARY KEY, rating INTEGER NOT NULL, won INTEGER NOT NULL, lost INTEGER NOT NULL)')
    this.stats = new Stats(ctx.storage.sql)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  override async fetch(): Promise<Response> {
    return accept(this.ctx, MAX_CONNECTIONS)
  }

  override async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    const message = read(ws, data)
    if (!message) return
    if (message.t === 'invite') return this.invite(ws, message)
    const { token } = message
    const state = STATES.find((s) => s === message.state)
    const name = typeof message.name === 'string' ? message.name.trim().slice(0, 20) : ''
    if (message.t !== 'hello' || typeof token !== 'string' || token.length < 16 || !state || (!name && state !== 'away')) return ws.close(1008, 'Bad message')
    const before = guestOf(ws)
    const you = this.profile(token)
    const now = Date.now()
    const id = before?.token === token ? before.id : newCode()
    ws.serializeAttachment({ token, id, name, rating: you.rating, state, since: before?.state === 'waiting' ? before.since : now, at: now } satisfies Guest)
    tell(ws, { you })
    try {
      this.stats.visit(token)
    } catch (error) {
      // Finding a match matters more than counting.
      console.error(error)
    }
    if (state === 'away' && (before?.state ?? 'away') === 'away') return
    await this.matchUp()
    this.broadcast()
  }

  override async webSocketClose(ws: WebSocket) {
    if ((guestOf(ws)?.state ?? 'away') !== 'away') this.broadcast(ws)
  }

  override async webSocketError(ws: WebSocket) {
    await this.webSocketClose(ws)
  }

  /** Someone has waited long enough. */
  override async alarm() {
    await this.matchUp()
    this.broadcast()
  }

  /** Counts a rated game. Called by its room, with the players in the order of their seats. */
  record(tokens: string[], loser: Seat): { token: string; rating: number; change: number }[] {
    const lost = (seat: Seat) => sameTeam(seat, loser)
    const ratings = tokens.map((token) => this.profile(token).rating)
    const of = (seats: Seat[]) => seats.map((s) => ratings[s]!)
    const points = ratingChange(of(SEATS.filter((s) => !lost(s))), of(SEATS.filter(lost)))
    return SEATS.map((seat) => {
      const token = tokens[seat]!
      const rating = Math.max(LOWEST_RATING, ratings[seat]! + (lost(seat) ? -points : points))
      this.ctx.storage.sql.exec(
        'INSERT INTO players VALUES (?, ?, ?, ?) ON CONFLICT (token) DO UPDATE SET rating = excluded.rating, won = won + excluded.won, lost = lost + excluded.lost',
        token, rating, lost(seat) ? 0 : 1, lost(seat) ? 1 : 0)
      return { token, rating, change: rating - ratings[seat]! }
    })
  }

  /** A game began, with these real players. Called by its room. */
  async started(tokens: string[]) {
    this.stats.start(tokens)
  }

  /** A game was played to its end. Called by its room. */
  async finished() {
    this.stats.finish()
  }

  async days() {
    return this.stats.days()
  }

  private profile(token: string): Profile {
    const [row] = this.ctx.storage.sql.exec<Profile & Record<string, SqlStorageValue>>('SELECT rating, won, lost FROM players WHERE token = ?', token)
    return row ?? NEW_PROFILE
  }

  /** Everyone whose phone still answers, once each even with several tabs open. */
  private guests(states: LobbyState[], except?: WebSocket): { ws: WebSocket; guest: Guest }[] {
    const found = new Map<string, { ws: WebSocket; guest: Guest }>()
    for (const ws of this.ctx.getWebSockets()) {
      const guest = guestOf(ws)
      if (ws === except || ws.readyState !== WebSocket.OPEN || !guest || !states.includes(guest.state) || found.has(guest.token)) continue
      const heard = Math.max(guest.at, this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0)
      if (Date.now() - heard < SILENT_MS) found.set(guest.token, { ws, guest })
    }
    return [...found.values()]
  }

  /** Puts the four who have waited longest in a match. Fewer than four play with bots once the first has waited long enough. */
  private async matchUp() {
    const line = this.guests(['waiting']).sort((a, b) => a.guest.since - b.guest.since)
    while (line.length >= 4) await this.seat(line.splice(0, 4))
    if (!line.length) return
    const at = line[0]!.guest.since + BOTS_AFTER_MS
    if (at <= Date.now()) await this.seat(line)
    else await this.ctx.storage.setAlarm(at)
  }

  /** Gives up to four players random seats in a new room. */
  private async seat(people: { ws: WebSocket; guest: Guest }[]) {
    const seats = SEATS.map((i) => people[i]?.guest ?? null)
    for (let i = 3; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[seats[i], seats[j]] = [seats[j]!, seats[i]!]
    }
    // Before the room is ready, so nobody is matched twice.
    for (const { ws, guest } of people) ws.serializeAttachment({ ...guest, state: 'busy' })
    const room = newCode()
    try {
      await this.env.ROOMS.get(this.env.ROOMS.idFromName(room)).reserve(seats.map((s) => s && { token: s.token, name: s.name, rating: s.rating }))
      for (const { ws } of people) tell(ws, { match: room })
    } catch (error) {
      console.error(error)
      for (const { ws, guest } of people) ws.serializeAttachment(guest)
    }
  }

  private invite(ws: WebSocket, { to, room }: Record<string, unknown>) {
    const from = guestOf(ws)
    if (!from?.name || typeof room !== 'string' || !/^[a-z0-9]{10}$/.test(room)) return
    const guest = this.guests(['online', 'waiting']).find((g) => g.guest.id === to)
    if (guest) tell(guest.ws, { invite: { id: from.id, name: from.name, room } })
  }

  private broadcast(except?: WebSocket) {
    const listed = this.guests(['online', 'waiting'], except).map((g) => g.guest)
    const waiting = listed.filter((g) => g.state === 'waiting').length
    for (const ws of this.ctx.getWebSockets()) {
      const guest = guestOf(ws)
      if (ws === except || !guest || guest.state === 'away') continue
      const players = listed.filter((g) => g.token !== guest.token).map(({ id, name, rating, state }) => ({ id, name, rating, waiting: state === 'waiting' }))
      tell(ws, { players, waiting })
    }
  }
}

function tell(ws: WebSocket, news: LobbyNews) {
  try {
    ws.send(JSON.stringify(news))
  } catch {
    // It is closing. Its own close event tells the others.
  }
}
