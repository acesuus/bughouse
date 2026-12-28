/** The bughouse server: one small room per match, and a lobby for finding one. Rooms sleep between moves, so they cost next to nothing. */
import { DurableObject } from 'cloudflare:workers'
import { accept, read, SILENT_MS, type Env } from './shared'
import { statsPage } from './stats'
import { boardOf, checkClocks, DEFAULT_RULES, isStrongBot, newGame, nextDeadline, partnerOf, play, resign, SAYINGS, SEATS, timeLeft, type Game, type Rules, type Saying, type Seat, type Table, type View, type Voice } from '../src/rules'

export { Lobby } from './lobby'

interface State {
  /** `token` is the player's secret. It is never sent to anyone. A bot has none. */
  seats: ({ token: string; name: string; ready: boolean; bot?: boolean; rating?: number; change?: number } | null)[]
  game: Game | null
  /** For the next game. */
  rules: Rules
  /** The lobby put this match together. */
  matched: boolean
  /** Bots take the empty seats. */
  bots: boolean
  /** The four players the lobby put together. Games between these four count for their ratings. */
  rated: string[] | null
  /** The last game is in the ratings. */
  counted: boolean
  /** The end of the last game is in the daily numbers. */
  noted: boolean
  /** When something last happened here. */
  used: number
}

const empty = (): State => ({ seats: [null, null, null, null], game: null, rules: { ...DEFAULT_RULES }, matched: false, bots: false, rated: null, counted: false, noted: true, used: 0 })

const BOTS = ['Rook Bot', 'Knight Bot', 'Bishop Bot', 'Queen Bot']
const botFor = (seat: Seat) => ({ token: '', name: BOTS[seat]!, ready: true, bot: true })
const COUNTDOWN_MS = 5000
const FORGET_MS = 24 * 60 * 60_000
/** Four players, their second tabs and some people watching. */
const MAX_CONNECTIONS = 24
/** The relay's passwords work for two hours, and are handed out during the first. */
const RELAY_S = 2 * 60 * 60

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url)
    if (pathname === '/stats' && env.STATS_KEY) return stats(request, env)
    const code = /^\/room\/([a-z0-9]{10})$/.exec(pathname)?.[1]
    if (!code && pathname !== '/lobby') return new Response('Not found', { status: 404 })
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 })
    return code ? env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(request) : lobbyOf(env).fetch(request)
  },
} satisfies ExportedHandler<Env>

const lobbyOf = (env: Env) => env.LOBBY.get(env.LOBBY.idFromName('lobby'))

/** The page is only for whoever knows the key. The browser asks for it, and any user name will do. */
async function mayRead(request: Request, key: string): Promise<boolean> {
  const [, given] = /^Basic ([A-Za-z0-9+/=]+)$/.exec(request.headers.get('Authorization') ?? '') ?? []
  if (!given) return false
  try {
    const login = new TextDecoder().decode(Uint8Array.from(atob(given), (c) => c.charCodeAt(0)))
    const hash = (text: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
    const [a, b] = await Promise.all([hash(login.slice(login.indexOf(':') + 1)), hash(key)])
    return crypto.subtle.timingSafeEqual(a, b)
  } catch {
    return false
  }
}

/** The owner's private page with the daily numbers. */
async function stats(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url)
  // The key never travels in the open.
  if (url.protocol === 'http:' && url.hostname !== 'localhost') return Response.redirect(`https://${url.host}/stats`, 301)
  if (!(await mayRead(request, env.STATS_KEY!))) return new Response('This page is private.', { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="Bughouse Stats", charset="UTF-8"' } })
  return new Response(statsPage(await lobbyOf(env).days()), {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'" },
  })
}

export class Room extends DurableObject<Env> {
  private state = empty()
  /** When each player last said something, so nobody can flood their partner. */
  private spoke = [0, 0, 0, 0]
  private relay: { ice: Promise<Voice['ice']>; until: number } | null = null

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
    return accept(this.ctx, MAX_CONNECTIONS)
  }

  /** Keeps the seats for players the lobby put together. Bots get the others, and then the games don't count. */
  async reserve(players: ({ token: string; name: string; rating: number } | null)[]) {
    const bots = players.includes(null)
    this.state = { ...empty(), seats: players.map((p) => p && { ...p, ready: true }), matched: true, bots, rated: bots ? null : players.map((p) => p!.token) }
    await this.save()
  }

  override async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    const message = read(ws, data)
    if (!message) return
    if (message.t === 'hello') {
      if (typeof message.token !== 'string' || message.token.length < 16) return ws.close(1008, 'Bad message')
      ws.serializeAttachment(message.token)
      if (this.start()) await this.save()
      return this.broadcast()
    }
    const token = tokenOf(ws)
    if (!token) return ws.close(1008, 'Say hello first')
    if (message.t === 'say') return this.say(token, message.what)
    if (message.t === 'voice') return this.voice(token, message)
    if (message.t === 'bot' && !this.moveBot(token, message)) return
    if (message.t !== 'bot' && !this.handle(token, message)) return this.send(ws, true)
    this.noteEnd()
    this.start()
    await this.save()
    this.broadcast()
    await this.count()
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
        this.noteEnd()
        await this.save()
        this.broadcast()
        return this.count()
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

  /** Plays a bot's move. The phones of the players think for the bots, and the first to answer is heard. */
  private moveBot(token: string, { seat, fen, move }: Record<string, unknown>): boolean {
    const { seats, game } = this.state
    const bot = SEATS.find((s) => s === seat)
    if (!this.playing() || this.seatOf(token) === null || bot === undefined || !seats[bot]?.bot || game!.tables[boardOf(bot)].fen !== fen) return false
    // A strong bot only listens to its partner, or a weaker answer from another phone would come first.
    const partner = seats[partnerOf(bot)]
    if (isStrongBot(seats, bot) && partner!.token !== token && this.online(partner!.token)) return false
    return play(game!, bot, String(move), Date.now()) || Boolean(game!.over)
  }

  /** Passes on what a player says, to their partner only. Nothing is kept. */
  private say(token: string, what: unknown) {
    const from = this.seatOf(token)
    if (from === null || !this.playing() || typeof what !== 'string' || !Object.hasOwn(SAYINGS, what) || Date.now() - this.spoke[from]! < 500) return
    this.spoke[from] = Date.now()
    const team = [token, this.state.seats[partnerOf(from)]!.token]
    for (const ws of this.ctx.getWebSockets()) if (team.includes(tokenOf(ws) ?? '')) this.send(ws, false, undefined, { said: { from, what: what as Saying } })
  }

  /** Voice is for friends who came with a link or an invitation, not for players the lobby put together. */
  private canVoice() {
    return !this.state.matched && Boolean(this.env.VOICE_DIRECT || (this.env.TURN_KEY_ID && this.env.TURN_KEY_API_TOKEN))
  }

  /** Passes on what two partners need to connect their voices. The voices themselves never come here. */
  private async voice(token: string, { on, offer, answer }: Record<string, unknown>) {
    const partner = () => {
      const seat = this.seatOf(token)
      return seat !== null && this.canVoice() ? this.state.seats[partnerOf(seat)]?.token : undefined
    }
    if (!partner()) return
    const voice: Voice = typeof on === 'boolean' ? { on } : typeof offer === 'string' ? { offer } : typeof answer === 'string' ? { answer } : {}
    if (voice.on || voice.offer) voice.ice = await this.ice()
    const to = partner()
    if (to) for (const ws of this.ctx.getWebSockets()) if (tokenOf(ws) === to) this.send(ws, false, undefined, { voice })
  }

  /** How two phones reach each other: through Cloudflare's relay. Nothing when that fails. */
  private ice(): Promise<Voice['ice']> {
    const { TURN_KEY_ID, TURN_KEY_API_TOKEN } = this.env
    if (!TURN_KEY_ID) return Promise.resolve([])
    if (this.relay && Date.now() < this.relay.until) return this.relay.ice
    const ask = async () => {
      const response = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${TURN_KEY_ID}/credentials/generate-ice-servers`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${TURN_KEY_API_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl: RELAY_S }),
        signal: AbortSignal.timeout(5000),
      })
      if (!response.ok) throw new Error(`The voice relay answered ${response.status}`)
      const { iceServers } = await response.json<{ iceServers: NonNullable<Voice['ice']> }>()
      return iceServers
    }
    const ice = ask().catch((error) => {
      console.error(error)
      // Asked again soon, but not for every message.
      if (this.relay) this.relay.until = Date.now() + 5000
      return undefined
    })
    this.relay = { ice, until: Date.now() + (RELAY_S * 1000) / 2 }
    return ice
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
      if (this.state.matched || (rule !== 'steal' && rule !== 'dropMate') || typeof on !== 'boolean') return false
      this.state.rules[rule] = on
      return true
    }
    if (message.t === 'sit') {
      const to = SEATS.find((s) => s === message.seat)
      const name = typeof message.name === 'string' ? message.name.trim().slice(0, 20) : ''
      if (to === undefined || !name) return false
      // Someone who left without giving up the seat doesn't hold up the others.
      const taken = seats[to]
      if (taken && !taken.bot && taken.token !== token && this.online(taken.token)) return false
      const before = seat === null ? null : seats[seat]
      if (seat !== null) seats[seat] = null
      seats[to] = { ...before, token, name, ready: true }
      return true
    }
    if (seat === null) return false
    if (message.t === 'leave') {
      seats[seat] = null
      // Among friends, whoever stands up wants to choose the seats again.
      if (!this.state.matched) this.state.bots = false
    }
    else if (message.t === 'ready') seats[seat]!.ready = true
    else if (message.t === 'bots') this.state.bots = true
    else if (message.t === 'seatBot') {
      const to = SEATS.find((s) => s === message.seat)
      const taken = to !== undefined && seats[to]
      if (to === undefined || this.state.matched || (taken && !taken.bot && this.online(taken.token))) return false
      seats[to] = message.on ? botFor(to) : null
      // Someone wants this seat for a person.
      if (!message.on) this.state.bots = false
    } else return false
    return true
  }

  /** Begins a game once all four are here and ready. */
  private start(): boolean {
    const { seats, bots } = this.state
    if (this.playing()) return false
    // Not while someone here is still choosing a seat. Nor once everyone has stood up, or the bots would play each other.
    const choosing = this.ctx.getWebSockets().some((ws) => tokenOf(ws) && this.seatOf(tokenOf(ws)) === null)
    if (bots && !choosing && seats.some((s) => s && !s.bot)) for (const s of SEATS) seats[s] ??= botFor(s)
    if (!seats.every((s) => s?.ready && (s.bot || this.online(s.token)))) return false
    this.state.game = newGame(Date.now() + COUNTDOWN_MS, this.state.rules)
    this.state.counted = this.state.noted = false
    this.note((lobby) => lobby.started(seats.filter((s) => !s!.bot).map((s) => s!.token)))
    for (const s of seats) {
      s!.ready = Boolean(s!.bot)
      delete s!.change
    }
    return true
  }

  /** Adds the end of a game to the daily numbers, unless everyone had left and only the clock ended it. */
  private noteEnd() {
    const { game, noted } = this.state
    if (!game?.over || noted) return
    this.state.noted = true
    const heard = (ws: WebSocket) => this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0
    if (game.over.reason !== 'time' || this.ctx.getWebSockets().some((ws) => this.seatOf(tokenOf(ws)) !== null && Date.now() - heard(ws) < SILENT_MS)) this.note((lobby) => lobby.finished())
  }

  /** A game never waits for the daily numbers, or fails because of them. */
  private note(tell: (lobby: ReturnType<typeof lobbyOf>) => Promise<void>) {
    this.ctx.waitUntil(tell(lobbyOf(this.env)).catch((error) => console.error(error)))
  }

  /** Puts a finished game in the ratings, when all four are the players the lobby chose. */
  private async count() {
    const { seats, game, rated, counted } = this.state
    if (!game?.over || counted || !rated?.every((token) => seats.some((s) => s?.token === token))) return
    this.state.counted = true
    try {
      for (const { token, rating, change } of await lobbyOf(this.env).record(seats.map((s) => s!.token), game.over.loser)) {
        const player = seats.find((s) => s?.token === token)
        if (player) Object.assign(player, { rating, change })
      }
    } catch (error) {
      // Tried again when a player does something here.
      this.state.counted = false
      console.error(error)
    }
    await this.save()
    this.broadcast()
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

  private send(ws: WebSocket, refused = false, except?: WebSocket, news?: Pick<View, 'said' | 'voice'>) {
    const { seats, game, rules } = this.state
    const now = Date.now()
    const shown = (t: Table) => ({ fen: t.fen, pockets: t.pockets, last: t.last, left: game?.over ? t.left : timeLeft(t, now) })
    const view: View = {
      seats: seats.map((s) => s && { name: s.name, ready: s.ready, online: s.bot || this.online(s.token, except), bot: s.bot, rating: s.rating, change: s.change }),
      you: this.seatOf(tokenOf(ws)),
      rules,
      matched: this.state.matched,
      game: game && {
        tables: [shown(game.tables[0]), shown(game.tables[1])],
        startsIn: Math.max(0, game.tables[0].since - now, game.tables[1].since - now),
        over: game.over,
        rules: game.rules,
      },
      canVoice: this.canVoice(),
      ...news,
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
