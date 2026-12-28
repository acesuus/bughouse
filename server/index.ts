/** The bughouse server: one small room per match. Rooms sleep between moves, so they cost next to nothing. */
import { DurableObject } from 'cloudflare:workers'
import { checkClocks, DEFAULT_RULES, newGame, nextDeadline, play, resign, SEATS, timeLeft, type Game, type Rules, type Seat, type Table, type View } from '../src/rules'

interface Env {
  ROOMS: DurableObjectNamespace<Room>
}

interface State {
  /** `token` is the player's secret. It is never sent to anyone. */
  seats: ({ token: string; name: string; ready: boolean } | null)[]
  game: Game | null
  /** For the next game. */
  rules: Rules
  /** When something last happened here. */
  used: number
}

const empty = (): State => ({ seats: [null, null, null, null], game: null, rules: { ...DEFAULT_RULES }, used: 0 })

const COUNTDOWN_MS = 5000
const FORGET_MS = 24 * 60 * 60_000
/** Four players, their second tabs and some people watching. */
const MAX_CONNECTIONS = 24

export default {
  fetch(request, env) {
    const code = /^\/room\/([a-z0-9]{10})$/.exec(new URL(request.url).pathname)?.[1]
    if (!code) return new Response('Not found', { status: 404 })
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 })
    return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(request)
  },
} satisfies ExportedHandler<Env>

export class Room extends DurableObject<Env> {
  private state = empty()

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    void ctx.blockConcurrencyWhile(async () => {
      // Rooms from before there was a choice have no rules yet.
      this.state = { ...this.state, ...(await ctx.storage.get<State>('state')) }
      if (this.state.game) this.state.game.rules ??= { steal: false, dropMate: true }
    })
    // Answered without waking the room.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  override async fetch(): Promise<Response> {
    if (this.ctx.getWebSockets().length >= MAX_CONNECTIONS) return new Response('Room is full', { status: 429 })
    const { 0: client, 1: server } = new WebSocketPair()
    this.ctx.acceptWebSocket(server)
    return new Response(null, { status: 101, webSocket: client })
  }

  override async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    if (typeof data !== 'string' || data.length > 200) return ws.close(1008, 'Bad message')
    let message: Record<string, unknown>
    try {
      message = Object(JSON.parse(data))
    } catch {
      return ws.close(1008, 'Bad message')
    }
    if (message.t === 'hello') {
      if (typeof message.token !== 'string' || message.token.length < 16) return ws.close(1008, 'Bad message')
      ws.serializeAttachment(message.token)
      if (this.start()) await this.save()
      return this.broadcast()
    }
    const token = tokenOf(ws)
    if (!token) return ws.close(1008, 'Say hello first')
    if (!this.handle(token, message)) return this.send(ws, true)
    this.start()
    await this.save()
    this.broadcast()
  }

  override async webSocketClose(ws: WebSocket) {
    this.broadcast(ws)
  }

  override async webSocketError(ws: WebSocket) {
    this.broadcast(ws)
  }

  /** Wakes up when a clock runs out, and a day after the last game to clear the room. */
  override async alarm() {
    const now = Date.now()
    if (this.playing()) {
      checkClocks(this.state.game!, now)
      if (!this.playing()) {
        await this.save()
        return this.broadcast()
      }
    } else if (now - this.state.used >= FORGET_MS) {
      this.state = empty()
      await this.ctx.storage.deleteAll()
      return this.broadcast()
    }
    await this.wakeInTime()
  }

  private playing() {
    return Boolean(this.state.game && !this.state.game.over)
  }

  private seatOf(token: string | null): Seat | null {
    return SEATS.find((s) => token && this.state.seats[s]?.token === token) ?? null
  }

  private online(token: string, except?: WebSocket) {
    return this.ctx.getWebSockets().some((ws) => ws !== except && ws.readyState === WebSocket.OPEN && tokenOf(ws) === token)
  }

  /** Does what a player asks. False when it isn't allowed. */
  private handle(token: string, message: Record<string, unknown>): boolean {
    const { seats, game } = this.state
    const seat = this.seatOf(token)
    if (this.playing()) {
      if (seat === null) return false
      if (message.t === 'move') return play(game!, seat, String(message.move), Date.now()) || Boolean(game!.over)
      if (message.t === 'resign') resign(game!, seat, Date.now())
      return message.t === 'resign'
    }
    if (message.t === 'rule') {
      const { rule, on } = message
      if ((rule !== 'steal' && rule !== 'dropMate') || typeof on !== 'boolean') return false
      this.state.rules[rule] = on
      return true
    }
    if (message.t === 'sit') {
      const to = SEATS.find((s) => s === message.seat)
      const name = typeof message.name === 'string' ? message.name.trim().slice(0, 20) : ''
      if (to === undefined || !name) return false
      // Someone who left without giving up the seat doesn't hold up the others.
      const taken = seats[to]
      if (taken && taken.token !== token && this.online(taken.token)) return false
      if (seat !== null) seats[seat] = null
      seats[to] = { token, name, ready: true }
      return true
    }
    if (seat === null) return false
    if (message.t === 'leave') seats[seat] = null
    else if (message.t === 'ready') seats[seat]!.ready = true
    else return false
    return true
  }

  /** Begins a game once all four are here and ready. */
  private start(): boolean {
    const { seats } = this.state
    if (this.playing() || !seats.every((s) => s?.ready && this.online(s.token))) return false
    this.state.game = newGame(Date.now() + COUNTDOWN_MS, this.state.rules)
    for (const s of seats) s!.ready = false
    return true
  }

  private async save() {
    this.state.used = Date.now()
    await this.ctx.storage.put('state', this.state)
    await this.wakeInTime()
  }

  /** An alarm that comes too early sets the next one, so it is only moved forward. That saves a write on most moves. */
  private async wakeInTime() {
    const at = this.playing() ? nextDeadline(this.state.game!) : this.state.used + FORGET_MS
    if (((await this.ctx.storage.getAlarm()) ?? Infinity) > at) await this.ctx.storage.setAlarm(at)
  }

  private broadcast(except?: WebSocket) {
    for (const ws of this.ctx.getWebSockets()) if (ws !== except && tokenOf(ws)) this.send(ws, false, except)
  }

  private send(ws: WebSocket, refused = false, except?: WebSocket) {
    const { seats, game, rules } = this.state
    const now = Date.now()
    const shown = (t: Table) => ({ fen: t.fen, pockets: t.pockets, last: t.last, left: game?.over ? t.left : timeLeft(t, now) })
    const view: View = {
      seats: seats.map((s) => s && { name: s.name, ready: s.ready, online: this.online(s.token, except) }),
      you: this.seatOf(tokenOf(ws)),
      rules,
      game: game && {
        tables: [shown(game.tables[0]), shown(game.tables[1])],
        startsIn: Math.max(0, game.tables[0].since - now, game.tables[1].since - now),
        over: game.over,
        rules: game.rules,
      },
      refused,
    }
    try {
      ws.send(JSON.stringify(view))
    } catch {
      // It is closing. Its own close event tells the others.
    }
  }
}

const tokenOf = (ws: WebSocket) => ws.deserializeAttachment() as string | null
