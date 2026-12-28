import '@lichess-org/chessground/assets/chessground.base.css'
import './pieces.css'
import './style.css'
import { Chessground } from '@lichess-org/chessground'
import type { Api } from '@lichess-org/chessground/api'
import type { Key, Role } from '@lichess-org/chessground/types'
import { Chess, type PieceSymbol, type Square } from 'chess.js'
import { afterDrop, boardOf, colorOf, dropSquares, opponentOf, partnerOf, sameTeam, sideOf, stealSquares, TIME_MS, turnOf, type Rules, type Seat, type View } from './rules'
import { clearMatch, joinRoom, loadMatch, loadName, newCode, saveMatch, saveName } from './room'
import { confirmDanger, h, openDialog, toast } from './dom'
import { icon } from './icons'
import { miniBoard, place } from './miniboard'
import { boardMove, destsOf, positionText, promotionChoices, sideName } from './moves'

const POCKET = [['p', 'pawn'], ['n', 'knight'], ['b', 'bishop'], ['r', 'rook'], ['q', 'queen']] as const
const LOW_MS = 20_000

/** The choice of rules is hidden for now, so every match has the default ones. */
const SHOW_RULES: boolean = false

const roleOf = (type: string) => POCKET.find((p) => p[0] === type)![1]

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

/** A player's initial, like a contact without a photo. */
const initial = (name = '') => ([...name][0] ?? '').toUpperCase()

/** Bughouse in one move: a knight captured on the left board mates on the right one. */
function demo(): HTMLElement {
  const capture = miniBoard(new Chess('rnbqkb1r/pppp1ppp/4pB2/8/3P4/8/PPP1PPPP/RN1QKBNR b KQkq - 0 3'), 'g5f6', 'w')
  const mate = miniBoard(new Chess('r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5nP1/PPPPNP1P/RNBQKB1R w KQkq - 0 4'), 'f3f3', 'b', 'w')
  // Pieces are drawn from the eighth rank down, so the knight on f3 is the last black one.
  ;[...mate.querySelectorAll('.knight.black')].at(-1)!.classList.add('passed')
  return h('div', { class: 'boards demo' }, capture, mate)
}

const feature = (name: Parameters<typeof icon>[0], title: string, text: string) =>
  h('li', {}, icon(name), h('div', {}, h('h2', {}, title), h('p', { class: 'detail' }, text)))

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
  const teams = h('div', { class: 'teams' })
  const start = h('button', { type: 'button', class: 'button', onclick: () => enter(newCode()) }, 'Start a Match')
  const invite = h('button', { type: 'button', class: 'button', onclick: () => void share() }, icon('share'), 'Invite Friends')
  const exit = h('button', { type: 'button', class: 'button plain', onclick: leaveRoom }, 'Leave Match')
  const rule = (name: keyof Rules, title: string, text: string) => {
    const box = h('input', { id: `rule-${name}`, type: 'checkbox', role: 'switch', 'aria-describedby': `about-${name}`, onchange: () => {
      if (!send({ t: 'rule', rule: name, on: box.checked })) drawLobby()
    } })
    return { name, box, row: h('label', { class: 'rule', for: box.id }, h('span', {}, title, h('span', { id: `about-${name}`, class: 'detail' }, text)), box) }
  }
  const rules = [
    rule('steal', 'Stealing', 'Promote a pawn by taking a piece from your partner’s opponent. They get the pawn.'),
    rule('dropMate', 'Direct mate', 'A dropped piece can give checkmate.'),
  ]
  const ruleList = h('section', { class: 'rules' }, h('h2', { class: 'detail' }, 'Rules'), h('div', { class: 'cell' }, ...rules.map((r) => r.row)))
  const table = h('div', {}, h('div', { class: 'field cell' }, h('label', { for: 'player-name' }, 'Name'), input), nameError, teams, invite, ruleList, exit)
  const intro = h('div', {}, demo(), h('ul', { class: 'features' },
    feature('users', 'Two against two', 'You and your partner each play on your own board.'),
    feature('captures', 'Captures change hands', 'Take a piece and your partner can drop it on their board.'),
    feature('timer', '3 minutes each', 'Your team loses if either of you runs out of time.')))
  const credit = h('footer', { class: 'detail credit' }, h('p', {}, 'Developer: acesuus'))
  const lobby = h('section', { class: 'lobby' }, h('h1', { class: 'large-title' }, 'Bughouse'), intro, notice, start, table, credit)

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
    start.hidden = intro.hidden = Boolean(room)
    table.hidden = !room
    notice.hidden = !room
    notice.textContent = !connected ? 'Connecting…' : view?.you == null ? 'Choose a seat.' : 'The game starts when all four are here.'
    ruleList.hidden = !view || !SHOW_RULES
    if (!view) return teams.replaceChildren()
    for (const { name, box } of rules) {
      box.checked = view.rules[name]
      box.disabled = !connected
    }
    const { seats, you } = view
    // Rebuilding takes the focus away from the seat that was just chosen.
    const focused = (document.activeElement as HTMLElement | null)?.dataset.seat
    const seatRow = (seat: Seat) => {
      const player = seats[seat]
      const mine = seat === you
      const free = !player || !player.online
      const place = `${sideOf(seat) ? 'Black' : 'White'}, board ${boardOf(seat) + 1}`
      return h('button', { type: 'button', class: `place${mine ? ' mine' : ''}${player ? '' : ' free'}`, 'data-seat': seat, disabled: !connected || (!free && !mine), onclick: () => (mine ? send({ t: 'leave' }) : sit(seat)) },
        h('span', { class: 'face', 'aria-hidden': 'true' }, player ? initial(player.name) : icon('plus')),
        h('span', { class: 'opponent' }, player ? player.name : 'Sit here', h('span', { class: 'sr-only' }, `, ${place}, `)),
        h('span', { class: 'detail' }, mine ? 'Stand up' : !player ? (sideOf(seat) ? 'Black' : 'White') : player.online ? 'Ready' : 'Away'))
    }
    // Laid out like the real table: partners sit side by side, each at one end of a board.
    const team = (name: string, a: Seat, b: Seat) => h('section', {}, h('h2', { class: 'detail' }, name), h('div', { class: 'cell pair' }, seatRow(a), seatRow(b)))
    teams.replaceChildren(team('Team 1', 1, 2), h('div', { class: 'boards' }, miniBoard(new Chess(), undefined, 'w'), miniBoard(new Chess(), undefined, 'b')), team('Team 2', 0, 3))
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

  const strip = (avatar = false) => {
    const face = avatar && h('span', { class: 'face', 'aria-hidden': 'true' })
    const name = h('span', { class: 'opponent' })
    const pocket = h('span', { class: 'pocket-row' })
    const clock = h('span', { class: 'time' })
    return { root: h('div', { class: 'seat' }, face, name, pocket, clock), face, name, pocket, clock }
  }
  const strips = { them: strip(true), me: strip(true), partner: strip(), rival: strip() }
  const partnerBoard = h('div', { class: 'partner-board' })
  const headline = h('b')
  const reason = h('span', { class: 'detail' })
  const status = h('p', { class: 'headline', role: 'status' }, headline, ' ', reason)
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
  const resign = h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Resign', onclick: () => void giveUp() }, icon('flag'))
  const again = h('button', { type: 'button', class: 'button', onclick: () => send({ t: 'ready' }) })
  const after = h('div', { class: 'actions' }, again, h('button', { type: 'button', class: 'button tonal', onclick: () => send({ t: 'leave' }) }, 'Change Seats'))
  const match = h('div', { class: 'match', hidden: true },
    h('h1', { class: 'sr-only', tabindex: '-1' }, 'Bughouse game'),
    h('div', { class: 'partner cell', role: 'group', 'aria-label': 'The other board' }, partnerBoard, h('div', { class: 'beside' }, strips.rival.root, status, strips.partner.root)),
    strips.them.root, board, position, strips.me.root,
    h('div', { class: 'hand' }, pocketBar, resign), after)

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
    const squares = held && myTurn() ? dropSquares(mine().fen, held, view!.game!.rules.dropMate) : []
    ground?.set({ highlight: { custom: new Map(squares.map((s) => [s as Key, 'move-dest'])) } })
  }

  function canDrop(type: PieceSymbol, square: Square): boolean {
    if (!myTurn() || !afterDrop(mine().fen, type, square)) return false
    if (afterDrop(mine().fen, type, square, view!.game!.rules.dropMate)) return true
    toast('That drop is checkmate, and direct mate is off.')
    return false
  }

  function drop(type: PieceSymbol, square: Square) {
    if (!canDrop(type, square)) return redraw()
    ground!.newPiece({ role: roleOf(type), color: sideName(colorOf(seat())) }, square)
    submit(`${type.toUpperCase()}@${square}`)
  }

  function onSelect(key: Key) {
    const type = held
    if (!type) return
    // Once the board is done with this tap.
    if (canDrop(type, key as Square)) queueMicrotask(() => drop(type, key as Square))
    else hold(null)
  }

  async function onBoardMove(from: Key, to: Key) {
    const move = await boardMove(mine().fen, from, to, view!.game!.rules.steal ? steal : null)
    if (!view?.game) return
    if (move && myTurn()) submit(move)
    else redraw()
  }

  /** Keeps the choice of pieces to steal up to date, because the other board plays on meanwhile. */
  let updateChoice: (() => void) | null = null

  /** Asks which piece of the partner's opponent replaces a pawn. Gives "q@d1", or "q" when nothing can be stolen. */
  async function steal(): Promise<string> {
    const choice = h('div', { class: 'choice' })
    let shown = ''
    updateChoice = () => {
      const { game } = view!
      if (game!.over) return choice.closest('dialog')?.close('')
      const partner = partnerOf(seat())
      const rival = opponentOf(partner)
      const { fen, last } = game!.tables[boardOf(rival)]
      if (fen === shown) return
      shown = fen
      const chess = new Chess(fen)
      const squares = stealSquares(fen, colorOf(rival))
      const focused = (document.activeElement as HTMLButtonElement | null)?.value
      choice.replaceChildren(...(squares.length
        ? [h('p', {}, `Take a piece from ${nameOf(rival)}, who gets your pawn. Faded pieces can’t be taken.`),
          h('div', { class: 'steal-board' }, miniBoard(chess, last ?? undefined, colorOf(partner)), ...squares.map((square) => {
            const { type } = chess.get(square)!
            return place(h('button', { value: `${type}@${square}`, class: 'takeable', 'aria-label': `Take the ${roleOf(type)} on ${square}` }, art(roleOf(type), rival)), square, colorOf(partner))
          }))]
        : [h('p', {}, `${nameOf(rival)} has nothing you can take, so choose any piece.`), ...promotionChoices(colorOf(rival))]))
      if (focused) choice.querySelector<HTMLElement>(`[value='${focused}']`)?.focus()
    }
    updateChoice()
    const answer = await openDialog('sheet', 'Promote Your Pawn', '', [choice, h('button', { value: '', class: 'text-button' }, 'Cancel')])
    updateChoice = null
    return answer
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
      if (s.face) s.face.textContent = initial(player?.name)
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
      // A piece has just arrived from the partner.
      if (n > Number(p.count.textContent) && !matchMedia('(prefers-reduced-motion: reduce)').matches) p.button.animate([{ transform: 'translateY(-14px) scale(1.2)' }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)' })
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
      again.textContent = waiting ? `Waiting, ${ready} of 4 ready` : 'Play Again'
    }
    tick()
    updateChoice?.()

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

  const seen: (string | null)[] = [null, null]
  let news = { text: '', until: 0 }

  /** Says for a while whose piece was stolen, as it vanishes from a board without a move there. */
  function theft(): string | undefined {
    const tables = view!.game!.tables
    for (const board of [0, 1] as const) {
      const { fen, last } = tables[board]
      if (last === seen[board]) continue
      seen[board] = last
      if (!last?.includes('@')) continue
      const piece = roleOf(last[4]!)
      const thief = (board * 2 + 1 - turnOf(fen)) as Seat
      const text = view!.you === null ? `A ${piece} was stolen`
        : thief === seat() ? `You stole a ${piece}`
        : thief === partnerOf(seat()) ? `Your partner stole a ${piece}`
        : `${thief === opponentOf(seat()) ? 'Your partner’s' : 'Your'} ${piece} was stolen`
      news = { text, until: Date.now() + 8000 }
    }
    return Date.now() < news.until ? news.text : undefined
  }

  function describe(): [headline: string, reason?: string] {
    const { over } = view!.game!
    if (over) {
      const won = !sameTeam(over.loser, seat())
      const who = over.loser === view!.you ? 'You' : nameOf(over.loser)
      const how = over.reason === 'resigned' ? `${who} resigned.` : over.reason === 'time' ? `${who} ran out of time.` : `${who} ${who === 'You' ? 'were' : 'was'} checkmated.`
      return view!.you === null ? ['Game over', how] : [won ? 'You won' : 'You lost', how]
    }
    if (!connected) return ['Reconnecting…']
    const { steal, dropMate } = view!.game!.rules
    if (startsIn() > 0) return [`Starts in ${Math.ceil(startsIn() / 1000)}`, SHOW_RULES ? `Stealing ${steal ? 'on' : 'off'}, direct mate ${dropMate ? 'on' : 'off'}` : undefined]
    return [view!.you === null ? 'Watching' : myTurn() ? 'Your move' : 'Their move', theft()]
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
    const [text, why = ''] = describe()
    if (headline.textContent !== text) headline.textContent = text
    if (reason.textContent !== why) reason.textContent = why
    status.classList.toggle('lit', myTurn() || text === 'You won')
    status.classList.toggle('over', Boolean(game.over))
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
    saveMatch(code)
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
    clearMatch()
    render()
  }

  setInterval(() => running() && tick(), 100)
  document.addEventListener('visibilitychange', () => void keepAwake())
  const code = new URLSearchParams(location.search).get('room') ?? (matchMedia('(display-mode: standalone)').matches ? loadMatch() : null)
  if (code && /^[a-z0-9]{10}$/.test(code)) enter(code)
  else render()
  return [lobby, match]
}

document.querySelector('#app')!.replaceChildren(...bughouse(), h('div', { id: 'toast', role: 'status' }))

// Lets the app open without a connection. Left out of `npm run dev`, where it would hide edits.
if (import.meta.env.PROD) void navigator.serviceWorker?.register('/sw.js').catch(() => {})
