import '@lichess-org/chessground/assets/chessground.base.css'
import '@lichess-org/chessground/assets/chessground.cburnett.css'
import './style.css'
import { Chessground } from '@lichess-org/chessground'
import type { Api } from '@lichess-org/chessground/api'
import type { Key, Role } from '@lichess-org/chessground/types'
import { Chess, type PieceSymbol, type Square } from 'chess.js'
import { afterDrop, boardOf, colorOf, dropSquares, opponentOf, partnerOf, sameTeam, sideOf, TIME_MS, turnOf, type Seat, type View } from './rules'
import { platform } from './platform'
import { joinRoom, loadName, newCode, saveName } from './room'
import { confirmDanger, h, toast } from './dom'
import { icon } from './icons'
import { miniBoard } from './miniboard'
import { askMove, boardMove, destsOf, legalMove, positionText, sideName } from './moves'

const POCKET = [['p', 'pawn'], ['n', 'knight'], ['b', 'bishop'], ['r', 'rook'], ['q', 'queen']] as const
const LOW_MS = 20_000

const art = (role: string, seat: Seat) => {
  const piece = document.createElement('piece')
  piece.className = `${role} ${sideName(colorOf(seat))}`
  return h('span', { class: 'cg-wrap', 'aria-hidden': 'true' }, piece)
}

const clockText = (ms: number) => {
  const tenths = Math.ceil(ms / 100)
  const minutes = Math.floor(tenths / 600)
  const seconds = (tenths % 600) / 10
  return ms < LOW_MS ? `${minutes}:${seconds.toFixed(1).padStart(4, '0')}` : `${Math.floor(Math.ceil(ms / 1000) / 60)}:${String(Math.ceil(ms / 1000) % 60).padStart(2, '0')}`
}

/** Two against two on two boards, over the internet. Made for a phone: your board fills it, with your partner's above. */
function bughouse(): HTMLElement[] {
  let room: ReturnType<typeof joinRoom> | null = null
  let view: View | null = null
  let connected = false
  /** When `view` came in, to count the clocks down from there. */
  let at = 0

  // ---------- Before a game ----------

  const notice = h('p', { class: 'lead', role: 'status' })
  const input = h('input', { id: 'player-name', type: 'text', maxlength: 20, value: loadName(), autocomplete: 'nickname', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'done', 'aria-describedby': 'player-error' })
  const nameError = h('p', { id: 'player-error', class: 'field-error', role: 'alert' })
  input.addEventListener('input', () => setNameError(''))
  function setNameError(text: string) {
    nameError.textContent = text
    input.setAttribute('aria-invalid', String(Boolean(text)))
  }
  const teams = h('div', { class: 'stack teams' })
  const start = h('button', { type: 'button', class: 'button', onclick: () => enter(newCode()) }, 'Start a match')
  const invite = h('button', { type: 'button', class: 'button', onclick: () => void share() }, 'Invite friends')
  const exit = h('button', { type: 'button', class: 'button plain', onclick: leaveRoom }, 'Leave match')
  const table = h('div', {}, invite, h('div', { class: 'field' }, h('label', { for: 'player-name' }, 'Your name'), input), nameError, teams, exit)
  // The GPL requires offering players the source.
  const source = h('p', { class: 'detail source' }, h('a', { href: 'https://github.com/acesuus/bughouse', target: '_blank', rel: 'noopener' }, 'Source code'), ' (free software, GPL)')
  const lobby = h('section', {}, h('h1', { class: 'large-title' }, 'Bughouse'), notice, start, table, source)

  function sit(seat: Seat) {
    const name = input.value.trim()
    if (!name) {
      setNameError('Enter your name first.')
      return input.focus()
    }
    saveName(name)
    send({ t: 'sit', seat, name })
  }

  function drawLobby() {
    start.hidden = Boolean(room)
    table.hidden = !room
    notice.textContent = !room
      ? 'Two against two, 3 minutes each. The pieces you capture go to your partner, who can drop them on their board.'
      : !connected ? 'Connecting…' : view?.you == null ? 'Choose a seat.' : 'The game starts when all four are here.'
    if (!view) return teams.replaceChildren()
    const { seats, you } = view
    // Rebuilding takes the focus away from the seat that was just chosen.
    const focused = (document.activeElement as HTMLElement | null)?.dataset.seat
    const seatRow = (seat: Seat) => {
      const player = seats[seat]
      const mine = seat === you
      const free = !player || !player.online
      const place = `${sideOf(seat) ? 'Black' : 'White'}, board ${boardOf(seat) + 1}`
      return h('button', { type: 'button', class: 'row', 'data-seat': seat, disabled: !connected || (!free && !mine), onclick: () => (mine ? send({ t: 'leave' }) : sit(seat)) },
        h('span', { class: 'turn' }, art('king', seat)),
        h('span', { class: 'row-text' }, h('span', { class: 'opponent' }, player ? player.name : 'Free seat'), h('span', { class: 'detail' }, place)),
        h('span', { class: 'detail' }, mine ? 'Stand up' : !player ? 'Sit here' : player.online ? 'Ready' : 'Away'))
    }
    const team = (name: string, a: Seat, b: Seat) => h('section', { class: 'group' }, h('h2', {}, name), h('div', { class: 'rows' }, seatRow(a), seatRow(b)))
    teams.replaceChildren(team('Team 1', 0, 3), team('Team 2', 2, 1))
    if (focused) teams.querySelector<HTMLElement>(`[data-seat='${focused}']`)?.focus()
  }

  async function share() {
    const url = location.href
    try {
      if (navigator.share) return await navigator.share({ title: 'Bughouse', text: 'Play bughouse with me', url })
      await navigator.clipboard.writeText(url)
      toast('Link copied. Send it to three friends.')
    } catch (error) {
      if ((error as Error).name !== 'AbortError') prompt('Copy this link and send it to three friends:', url)
    }
  }

  // ---------- The game ----------

  let ground: Api | null = null
  /** The position on the board, so news from the other board doesn't disturb a move being made. */
  let drawn = ''
  let held: PieceSymbol | null = null
  let pressedAt = -Infinity

  const strip = () => {
    const name = h('span', { class: 'opponent' })
    const pocket = h('span', { class: 'pocket-row' })
    const clock = h('span', { class: 'time' })
    return { root: h('div', { class: 'seat' }, name, pocket, clock), name, pocket, clock }
  }
  const strips = { them: strip(), me: strip(), partner: strip(), rival: strip() }
  const partnerBoard = h('div', { class: 'partner-board' })
  const status = h('p', { class: 'headline', role: 'status' })
  const board = h('div', { class: 'board' })
  const position = h('p', { class: 'sr-only' })
  const pocket = POCKET.map(([type, role]) => {
    const count = h('b', { 'aria-hidden': 'true' })
    const button = h('button', { type: 'button', class: 'pocket-piece' })
    const press = (event: Event) => {
      if (button.getAttribute('aria-disabled') === 'true') return
      pressedAt = event.timeStamp
      hold(held === type ? null : type)
      const seat = view!.you!
      if (myTurn()) ground!.dragNewPiece({ role, color: sideName(colorOf(seat)) }, event as MouseEvent)
    }
    button.addEventListener('touchstart', press, { passive: true })
    button.addEventListener('mousedown', press)
    // From a keyboard or screen reader. After a press the piece is already held.
    button.addEventListener('click', (event) => {
      if (event.timeStamp - pressedAt > 1000 && button.getAttribute('aria-disabled') !== 'true') hold(held === type ? null : type)
    })
    return { type, role, button, count }
  })
  const pocketBar = h('div', { class: 'pocket', role: 'group', 'aria-label': 'Pieces you can drop' }, ...pocket.map((p) => p.button))
  const tools = h('div', { class: 'tools' },
    h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Type a move', onclick: () => void type() }, icon('keyboard')),
    h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Resign', onclick: () => void giveUp() }, icon('flag')))
  const again = h('button', { type: 'button', class: 'button', onclick: () => send({ t: 'ready' }) })
  const after = h('div', { class: 'actions' }, again, h('button', { type: 'button', class: 'button tonal', onclick: () => send({ t: 'leave' }) }, 'Change seats'))
  const match = h('div', { class: 'match', hidden: true },
    h('h1', { class: 'sr-only', tabindex: '-1' }, 'Bughouse game'),
    h('div', { class: 'partner', role: 'group', 'aria-label': 'The other board' }, partnerBoard, h('div', { class: 'beside' }, strips.rival.root, status, strips.partner.root)),
    strips.them.root, board, position, strips.me.root,
    h('div', { class: 'hand' }, pocketBar, tools), after)

  const seat = () => view!.you ?? 0
  const mine = () => view!.game!.tables[boardOf(seat())]
  const running = () => Boolean(connected && view?.game && !view.game.over)
  const elapsed = () => performance.now() - at
  const startsIn = () => (view?.game?.startsIn ?? 0) - elapsed()
  const myTurn = () => running() && view!.you !== null && startsIn() <= 0 && turnOf(mine().fen) === sideOf(seat())

  function send(message: Parameters<NonNullable<typeof room>['send']>[0]): boolean {
    if (room?.send(message)) return true
    toast('No connection. Trying again…')
    return false
  }

  function submit(move: string) {
    hold(null)
    if (!send({ t: 'move', move })) redraw()
  }

  function redraw() {
    drawn = ''
    drawGame()
  }

  /** Picks up a piece from the pocket and shows where it can go. */
  function hold(type: PieceSymbol | null) {
    held = type
    ground?.cancelMove()
    showHeld()
  }

  function showHeld() {
    for (const p of pocket) p.button.setAttribute('aria-pressed', String(p.type === held))
    const squares = held && myTurn() ? dropSquares(mine().fen, held) : []
    ground?.set({ highlight: { custom: new Map(squares.map((s) => [s as Key, 'move-dest'])) } })
  }

  function drop(type: PieceSymbol, square: Square) {
    if (!myTurn() || !afterDrop(mine().fen, type, square)) return redraw()
    const role = POCKET.find((p) => p[0] === type)![1]
    ground!.newPiece({ role, color: sideName(colorOf(seat())) }, square)
    submit(`${type.toUpperCase()}@${square}`)
  }

  function onSelect(key: Key) {
    const type = held
    if (!type) return
    // Once the board is done with this tap.
    if (myTurn() && afterDrop(mine().fen, type, key as Square)) queueMicrotask(() => drop(type, key as Square))
    else hold(null)
  }

  async function onBoardMove(from: Key, to: Key) {
    const { fen } = mine()
    const move = await boardMove(fen, from, to)
    if (!view?.game || mine().fen !== fen) return
    if (move && running()) submit(move.lan)
    else redraw()
  }

  async function type() {
    if (!myTurn()) return toast('It isn’t your turn.')
    const { fen } = mine()
    const move = await askMove('For example Nf3 or g1f3. To drop a piece, N@f3.', (text) => {
      const dropped = /^([pnbrq]?)@([a-h][1-8])$/i.exec(text)
      if (!dropped) return legalMove(fen, text)?.lan ?? null
      const piece = (dropped[1] || 'p').toLowerCase() as PieceSymbol
      const square = dropped[2]!.toLowerCase() as Square
      return mine().pockets[sideOf(seat())].includes(piece) && afterDrop(fen, piece, square) ? `${piece.toUpperCase()}@${square}` : null
    })
    if (move && myTurn() && mine().fen === fen) submit(move)
  }

  async function giveUp() {
    if (await confirmDanger('Resign?', 'Your team loses on both boards.', 'Resign', 'Cancel') && running()) send({ t: 'resign' })
  }

  const nameOf = (s: Seat) => view!.seats[s]?.name ?? 'Free seat'

  function drawGame() {
    const { game, you, seats } = view!
    const me = seat()
    const partner = partnerOf(me)
    const table = mine()
    const other = game!.tables[boardOf(partner)]
    const side = sideOf(me)

    const fill = (s: ReturnType<typeof strip>, who: Seat) => {
      const player = seats[who]
      s.name.replaceChildren(nameOf(who), ...(player && !player.online ? [h('span', { class: 'detail' }, ' (offline)')] : []))
      s.root.classList.toggle('ours', sameTeam(who, me))
      const pieces = game!.tables[boardOf(who)].pockets[sideOf(who)]
      s.pocket.replaceChildren(...(who === you ? [] : POCKET.flatMap(([type, role]) => {
        const n = pieces.split(type).length - 1
        return n ? [h('span', {}, art(role, who), n > 1 && String(n), h('span', { class: 'sr-only' }, `${n} ${role} to drop`))] : []
      })))
    }
    fill(strips.me, me)
    fill(strips.them, opponentOf(me))
    fill(strips.partner, partner)
    fill(strips.rival, opponentOf(partner))

    const theirs = new Chess(other.fen)
    partnerBoard.replaceChildren(miniBoard(theirs, other.last ?? undefined, colorOf(partner), game!.over && boardOf(game!.over.loser) === boardOf(partner) ? colorOf(game!.over.loser) : null))
    pocketBar.parentElement!.hidden = you === null || Boolean(game!.over)
    for (const p of pocket) {
      const n = table.pockets[side].split(p.type).length - 1
      p.button.setAttribute('aria-disabled', String(!n))
      p.button.setAttribute('aria-label', `Drop a ${p.role}, ${n} left`)
      p.count.textContent = n ? String(n) : ''
      if (p.button.dataset.color !== colorOf(me)) {
        p.button.dataset.color = colorOf(me)
        p.button.replaceChildren(art(p.role, me), p.count)
      }
      if (!n && held === p.type) hold(null)
    }

    after.hidden = !game!.over
    if (game!.over) {
      const ready = seats.filter((s) => s?.ready).length
      const waiting = Boolean(seats[me]?.ready)
      again.disabled = waiting
      again.textContent = waiting ? `Waiting, ${ready} of 4 ready` : 'Play again'
    }
    tick()

    const key = `${table.fen} ${myTurn()} ${running()}`
    if (key === drawn) return
    drawn = key
    const chess = new Chess(table.fen)
    const turn = sideName(chess.turn())
    const playing = you !== null && running()
    const config = {
      fen: table.fen,
      orientation: sideName(colorOf(me)),
      turnColor: turn,
      check: chess.isCheck(),
      lastMove: table.last ? [table.last.slice(0, 2) as Key, table.last.slice(2, 4) as Key] : undefined,
      animation: { enabled: !matchMedia('(prefers-reduced-motion: reduce)').matches, duration: 120 },
      movable: { free: false, color: playing ? sideName(colorOf(me)) : undefined, dests: myTurn() ? destsOf(chess) : new Map(), rookCastle: false, events: { after: onBoardMove, afterNewPiece: (role: Role, square: Key) => drop(POCKET.find((p) => p[1] === role)![0], square as Square) } },
      premovable: { enabled: playing },
      draggable: { showGhost: true },
      drawable: { enabled: false },
      events: { select: onSelect },
    } as const
    if (!ground) ground = Chessground(board, config)
    else ground.set(config)
    ground.state.dom.bounds.clear()
    position.textContent = positionText(chess)
    showHeld()
    if (myTurn()) ground.playPremove()
    else if (!playing) ground.cancelPremove()
  }

  function describe(): string {
    const { over } = view!.game!
    if (over) {
      const won = !sameTeam(over.loser, seat())
      const who = over.loser === view!.you ? 'You' : nameOf(over.loser)
      const how = over.reason === 'resigned' ? `${who} resigned.` : over.reason === 'time' ? `${who} ran out of time.` : `${who} ${who === 'You' ? 'were' : 'was'} checkmated.`
      return `${view!.you === null ? '' : won ? 'You won. ' : 'You lost. '}${how}`
    }
    if (!connected) return 'Reconnecting…'
    if (startsIn() > 0) return `Starts in ${Math.ceil(startsIn() / 1000)}`
    return view!.you === null ? 'Watching' : myTurn() ? 'Your move' : 'Their move'
  }

  let starting = false
  /** Runs ten times a second during a game, so it only touches the clocks and the status. */
  function tick() {
    if (!view?.game || match.hidden) return
    const { game } = view
    // The pieces can move once the countdown ends.
    const early = startsIn() > 0
    if (starting && !early) {
      starting = false
      return drawGame()
    }
    starting = early
    const show = (s: ReturnType<typeof strip>, who: Seat) => {
      const t = game.tables[boardOf(who)]
      const active = !game.over && !early && turnOf(t.fen) === sideOf(who)
      const ms = Math.max(0, t.left[sideOf(who)] - (active ? Math.max(0, elapsed() - game.startsIn) : 0))
      const text = clockText(Math.min(ms, TIME_MS))
      if (s.clock.textContent !== text) s.clock.textContent = text
      s.clock.classList.toggle('active', active)
      s.clock.classList.toggle('low', ms < LOW_MS)
    }
    const me = seat()
    show(strips.me, me)
    show(strips.them, opponentOf(me))
    show(strips.partner, partnerOf(me))
    show(strips.rival, opponentOf(partnerOf(me)))
    const text = describe()
    if (status.textContent !== text) status.textContent = text
  }

  // ---------- Both ----------

  let awake: WakeLockSentinel | null = null
  /** A phone would go dark while its player waits for a move. */
  async function keepAwake() {
    const needed = running() && !document.hidden
    if (needed && (!awake || awake.released)) awake = await navigator.wakeLock?.request('screen').catch(() => null) ?? null
    else if (!needed) void awake?.release()
  }

  function render() {
    const inGame = Boolean(view?.game && (!view.game.over || view.you !== null))
    if (inGame === match.hidden) {
      match.hidden = !inGame
      lobby.hidden = inGame
      drawn = ''
      scrollTo(0, 0)
      if (inGame) match.querySelector('h1')!.focus({ preventScroll: true })
    }
    if (inGame) drawGame()
    else drawLobby()
    void keepAwake()
  }

  function enter(code: string) {
    history.replaceState(null, '', `?room=${code}`)
    room = joinRoom(code, (next) => {
      connected = Boolean(next)
      if (next) {
        // After a lost connection a move may not have arrived.
        if (next.refused || !view) drawn = ''
        view = next
        at = performance.now()
      } else drawn = ''
      render()
    })
    render()
  }

  function leaveRoom() {
    if (view?.you != null) room?.send({ t: 'leave' })
    room?.leave()
    room = view = null
    connected = false
    history.replaceState(null, '', location.pathname)
    render()
  }

  setInterval(() => running() && tick(), 100)
  document.addEventListener('visibilitychange', () => void keepAwake())
  const code = new URLSearchParams(location.search).get('room')
  if (code && /^[a-z0-9]{10}$/.test(code)) enter(code)
  else render()
  return [lobby, match]
}

document.documentElement.dataset.platform = platform
document.querySelector('#app')!.replaceChildren(...bughouse(), h('div', { id: 'toast', role: 'status' }))
