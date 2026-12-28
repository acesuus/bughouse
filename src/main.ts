import '@lichess-org/chessground/assets/chessground.base.css'
import './pieces.css'
import './style.css'
import { Chessground } from '@lichess-org/chessground'
import type { Api } from '@lichess-org/chessground/api'
import type { Key, Role } from '@lichess-org/chessground/types'
import { Chess, type PieceSymbol, type Square } from 'chess.js'
import { afterDrop, boardOf, colorOf, dropSquares, opponentOf, partnerOf, sameTeam, SEATS, sideOf, stealSquares, TIME_MS, turnOf, type Rules, type Seat, type View } from './rules'
import { botMove } from './bot'
import { BOTS_AFTER_MS, newCode, type LobbyNews, type LobbyState } from './lobby'
import { clearMatch, joinLobby, joinRoom, loadMatch, loadName, saveMatch, saveName } from './room'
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

/** What stands for a player next to their name. */
const faceOf = (player?: View['seats'][number]) => (player?.bot ? icon('robot') : initial(player?.name))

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
  const teams = h('div', { class: 'teams' })
  const profile = h('button', { type: 'button', class: 'profile cell', onclick: () => void editProfile() })
  const home = h('div', { class: 'home' },
    h('button', { type: 'button', class: 'button', onclick: () => void findMatch() }, 'Find a Match'),
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'button tonal', onclick: () => void findPlayers() }, icon('search'), 'Find Players'),
      h('button', { type: 'button', class: 'button tonal', onclick: () => enter(newCode()) }, icon('share'), 'Invite Friends')),
    h('button', { type: 'button', class: 'button tonal practice', onclick: () => void practice() }, icon('robot'), 'Practice with Bots'))
  const found = h('div', { class: 'found', 'aria-hidden': 'true' }, ...[0, 1, 2, 3].map(() => h('span', { class: 'face' }, icon('user'))))
  const line = h('p', { class: 'detail', role: 'status' })
  const search = h('div', { class: 'search cell' }, found, h('h2', {}, 'Finding a Match'), line,
    h('button', { type: 'button', class: 'button tonal', onclick: () => { waiting = false; render() } }, 'Cancel'))
  const invite = h('button', { type: 'button', class: 'button', onclick: () => void share() }, icon('share'), 'Send Link')
  const players = h('button', { type: 'button', class: 'button tonal', onclick: () => void findPlayers() }, icon('search'), 'Find Players')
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
  const table = h('div', {}, teams, h('div', { class: 'actions' }, invite, players), ruleList, exit)
  const intro = demo()
  const features = h('ul', { class: 'features' },
    feature('users', 'Two against two', 'You and your partner each play on your own board.'),
    feature('captures', 'Captures change hands', 'Take a piece and your partner can drop it on their board.'),
    feature('timer', '3 minutes each', 'Your team loses if either of you runs out of time.'))
  const guide = document.querySelector<HTMLElement>('#guide')!
  const credit = h('footer', { class: 'detail credit' }, h('p', {}, 'Developer: acesuus'))
  const lobby = h('section', { class: 'lobby' }, h('h1', { class: 'large-title' }, 'Bughouse Chess'), intro, profile, home, search, features, guide, notice, table, credit)

  async function sit(seat: Seat) {
    const name = await myName()
    if (name && room) send({ t: 'sit', seat, name })
  }

  // ---------- Your profile, and finding players ----------

  let lobbyRoom: ReturnType<typeof joinLobby> | null = null
  let news: LobbyNews = {}
  /** Others can see you once you look for them. */
  let listed = false
  let waiting = false
  /** What the lobby was last told, to tell it only what changed. */
  let told = ''
  const about = () => {
    const state: LobbyState = !listed ? 'away' : room ? 'busy' : waiting ? 'waiting' : 'online'
    return { name: loadName(), state }
  }

  const myName = async () => loadName() || editProfile()

  /** Asks for a name. Gives an empty one when that is cancelled. */
  async function editProfile(): Promise<string> {
    const input = h('input', { id: 'player-name', type: 'text', required: true, pattern: '.*\\S.*', title: 'Enter a name', maxlength: 20, value: loadName(), autocomplete: 'nickname', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'done' })
    const answer = await openDialog('sheet', 'Your Profile', 'Other players see your name and rating.', [
      h('div', { class: 'field cell' }, h('label', { for: 'player-name' }, 'Name'), input),
      h('button', { value: 'save', class: 'button' }, 'Save'),
      h('button', { value: '', class: 'button plain', formnovalidate: true }, 'Cancel'),
    ])
    if (!answer) return ''
    const name = input.value.trim()
    saveName(name)
    render()
    return name
  }

  async function findMatch() {
    if (!(await myName()) || room) return
    listed = waiting = true
    render()
  }

  async function practice() {
    if (await myName() && !room) enter(newCode(), Math.floor(Math.random() * 4) as Seat, true)
  }

  const invited = new Set<string>()
  let updatePlayers: (() => void) | null = null

  async function findPlayers() {
    if (!(await myName())) return
    listed = true
    const input = h('input', { id: 'player-search', type: 'search', maxlength: 20, autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'search' })
    const list = h('ul', { class: 'players' })
    const empty = h('p', { class: 'detail', role: 'status' })
    input.addEventListener('input', () => updatePlayers?.())
    // Enter would press the first button. This only puts the keyboard away.
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return
      event.preventDefault()
      input.blur()
    })
    updatePlayers = () => {
      const text = input.value.trim()
      const all = news.players
      const shown = (all ?? []).filter((p) => p.name.toLowerCase().includes(text.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name))
      const focused = (document.activeElement as HTMLElement | null)?.dataset.player
      list.replaceChildren(...shown.map((p) => h('li', {},
        h('span', { class: 'face', 'aria-hidden': 'true' }, initial(p.name)),
        h('span', { class: 'opponent' }, p.name),
        h('span', { class: 'detail' }, `Rating ${p.rating}${p.waiting ? ', finding a match' : ''}`),
        h('button', { type: 'button', class: 'pill', 'data-player': p.id, 'aria-label': `Invite ${p.name}`, disabled: invited.has(p.id), onclick: () => ask(p.id) }, invited.has(p.id) ? 'Invited' : 'Invite'))))
      if (focused) list.querySelector<HTMLElement>(`[data-player='${focused}']`)?.focus()
      empty.textContent = !all ? 'Connecting…' : shown.length ? '' : text ? `Nobody called “${text}” is online.` : 'Nobody else is looking for players right now. Send friends a link instead.'
    }
    render()
    updatePlayers()
    await openDialog('sheet', 'Players Online', '', [
      h('p', { class: 'detail', tabindex: '-1', autofocus: true }, 'Others here can see you and invite you too.'),
      h('div', { class: 'field cell' }, h('label', { for: 'player-search' }, 'Search'), input),
      h('div', { class: 'results' }, list, empty),
      h('button', { value: '', class: 'button tonal' }, 'Done'),
    ])
    updatePlayers = null
  }

  /** Invites a player to your match, starting one if needed. */
  function ask(id: string) {
    if (!room) enter(newCode(), 0)
    if (lobbyRoom?.send({ t: 'invite', to: id, room: code })) invited.add(id)
    updatePlayers?.()
  }

  const closeDialogs = () => document.querySelectorAll('dialog').forEach((dialog) => dialog.close(''))

  /** Players whose invitation was turned down can't keep asking. */
  const refused = new Set<string>()
  let asking = false
  async function onInvite({ id, name, room: to }: NonNullable<LobbyNews['invite']>) {
    if (asking || room || refused.has(id)) return
    closeDialogs()
    asking = true
    const answer = await openDialog('alert', `${name} Invited You`, 'Join this bughouse match?', [
      h('button', { value: '', class: 'text-button' }, 'Not Now'),
      h('button', { value: 'yes', class: 'text-button' }, 'Join'),
    ])
    asking = false
    if (room) return
    if (answer) enter(to)
    else refused.add(id)
  }

  function onNews(next: LobbyNews | null) {
    news = next ? { ...news, ...next } : { you: news.you }
    // Also just after pressing Cancel, because the other three are already in the room.
    if (next?.match && !room) {
      closeDialogs()
      return enter(next.match)
    }
    if (next?.invite) void onInvite(next.invite)
    updatePlayers?.()
    if (!lobby.hidden) drawLobby()
  }

  /** Stays in the lobby except during a game. */
  function visitLobby() {
    if (!match.hidden) {
      lobbyRoom?.leave()
      lobbyRoom = null
      return
    }
    const now = JSON.stringify(about())
    if (!lobbyRoom) lobbyRoom = joinLobby(about, onNews)
    else if (now !== told) lobbyRoom.update()
    told = now
  }

  function drawProfile() {
    const name = loadName()
    const { you } = news
    const played = you && you.won + you.lost
    profile.replaceChildren(
      h('span', { class: 'face', 'aria-hidden': 'true' }, name ? initial(name) : icon('user')),
      h('span', { class: 'opponent' }, name || 'Set Up Your Profile'),
      h('span', { class: 'detail' }, !name ? 'Choose the name others see' : played ? `${you.won} won, ${you.lost} lost` : 'No rated games yet'),
      ...(name && you ? [h('span', { class: 'rating' }, h('span', { class: 'sr-only' }, 'Rating '), String(you.rating))] : []))
  }

  function drawLobby() {
    intro.hidden = features.hidden = guide.hidden = profile.hidden = Boolean(room)
    home.hidden = Boolean(room) || waiting
    search.hidden = Boolean(room) || !waiting
    if (!room) drawProfile()
    if (waiting) {
      const here = Math.min(4, news.waiting ?? 0)
      ;[...found.children].forEach((face, i) => face.classList.toggle('here', i < here))
      const text = here ? `${here} of 4 players here. Bots take the empty seats after ${BOTS_AFTER_MS / 1000} seconds.` : 'Connecting…'
      if (line.textContent !== text) line.textContent = text
    }
    table.hidden = !room
    notice.hidden = !room
    notice.textContent = !connected ? 'Connecting…' : view?.you == null ? 'Choose a seat.' : 'Invite friends or add bots. The game starts when every seat is taken.'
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
      const free = !player || !player.online || player.bot
      // Once you sit, the other seats are for bots. To move, you stand up first.
      const seated = you !== null
      const place = `${sideOf(seat) ? 'Black' : 'White'}, board ${boardOf(seat) + 1}`
      return h('button', { type: 'button', class: `place${mine ? ' mine' : ''}${player ? '' : ' free'}`, 'data-seat': seat, disabled: !connected || (!free && !mine), onclick: () => (mine ? send({ t: 'leave' }) : seated ? send({ t: 'seatBot', seat, on: !player?.bot }) : void sit(seat)) },
        h('span', { class: 'face', 'aria-hidden': 'true' }, player ? faceOf(player) : icon(seated ? 'robot' : 'plus')),
        h('span', { class: 'opponent' }, player ? player.name : seated ? 'Add Bot' : 'Sit here', h('span', { class: 'sr-only' }, `, ${place}, `)),
        h('span', { class: 'detail' }, mine ? 'Stand up'
          : !player ? (seated ? (sameTeam(seat, you) ? 'Your partner' : 'Opponent') : sideOf(seat) ? 'Black' : 'White')
          : player.bot ? (seated ? 'Tap to remove' : 'Tap to replace')
          : player.online ? 'Ready' : seated ? 'Away, use a bot' : 'Away'))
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
      toast('Link copied. Send it to your friends.')
    } catch (error) {
      if ((error as Error).name !== 'AbortError') prompt('Copy this link and send it to your friends:', url)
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
  const change = h('button', { type: 'button', class: 'button tonal', onclick: () => {
    if (!view!.matched) return send({ t: 'leave' })
    leaveRoom()
    void findMatch()
  } })
  const after = h('div', { class: 'actions' }, again, change)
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
      s.name.replaceChildren(nameOf(who), ...(player?.rating ? [h('span', { class: 'detail' }, ` ${player.rating}`)] : []), ...(player && !player.online ? [h('span', { class: 'detail' }, ' (offline)')] : []))
      s.root.classList.toggle('ours', sameTeam(who, me))
      s.face && s.face.replaceChildren(faceOf(player))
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
    change.textContent = view!.matched ? 'New Match' : 'Change Seats'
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
  let stolen = { text: '', until: 0 }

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
      stolen = { text, until: Date.now() + 8000 }
    }
    return Date.now() < stolen.until ? stolen.text : undefined
  }

  function describe(): [headline: string, reason?: string] {
    const { over } = view!.game!
    if (over) {
      const won = !sameTeam(over.loser, seat())
      const who = over.loser === view!.you ? 'You' : nameOf(over.loser)
      const how = over.reason === 'resigned' ? `${who} resigned.` : over.reason === 'time' ? `${who} ran out of time.` : `${who} ${who === 'You' ? 'were' : 'was'} checkmated.`
      if (view!.you === null) return ['Game over', how]
      const { rating, change } = view!.seats[seat()] ?? {}
      return [won ? 'You won' : 'You lost', change === undefined ? how : `${how} Your rating is ${rating} (${change < 0 ? '−' : '+'}${Math.abs(change)}).`]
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

  // ---------- Bots ----------

  /** The position each bot is thinking about on this phone. */
  const thoughts = SEATS.map(() => ({ about: '', timer: 0 }))

  /** Every player's phone thinks for the bots, so they go on when someone leaves. The server takes the first answer. */
  function runBots() {
    for (const s of SEATS) {
      const table = view?.game?.tables[boardOf(s)]
      const thinks = running() && view!.you !== null && view!.seats[s]?.bot && turnOf(table!.fen) === sideOf(s)
      const about = thinks ? `${table!.fen} ${table!.pockets[sideOf(s)]}` : ''
      const thought = thoughts[s]!
      if (about === thought.about) continue
      clearTimeout(thought.timer)
      thought.about = about
      if (!thinks) continue
      const hurry = table!.left[sideOf(s)] < LOW_MS
      thought.timer = window.setTimeout(() => {
        const { fen, pockets } = table!
        const move = botMove(fen, pockets[sideOf(s)], pockets[sideOf(opponentOf(s))])
        if (move) room?.send({ t: 'bot', seat: s, fen, move })
      }, Math.max(0, startsIn()) + (hurry ? 300 + Math.random() * 400 : 1200 + Math.random() * 3000))
    }
  }

  // ---------- Both ----------

  let awake: WakeLockSentinel | null = null
  /** A phone would go dark while its player waits for a move. */
  async function keepAwake() {
    const needed = (running() || waiting) && !document.hidden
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
      closeDialogs()
      if (inGame) match.querySelector('h1')!.focus({ preventScroll: true })
    }
    visitLobby()
    if (inGame) drawGame()
    else drawLobby()
    runBots()
    void keepAwake()
  }

  /** Your room. */
  let code = ''

  /** Joins a room, and takes a seat there with bots in the others if wanted. */
  function enter(to: string, seat?: Seat, bots = false) {
    code = to
    waiting = false
    invited.clear()
    history.replaceState(null, '', `?room=${code}`)
    saveMatch(code)
    room = joinRoom(code, (next) => {
      connected = Boolean(next)
      if (next) {
        // After a lost connection a move may not have arrived.
        if (next.refused || !view) drawn = ''
        view = next
        at = performance.now()
        if (seat !== undefined) {
          send({ t: 'sit', seat, name: loadName() })
          if (bots) send({ t: 'bots' })
        }
        seat = undefined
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
  const link = new URLSearchParams(location.search).get('room') ?? (matchMedia('(display-mode: standalone)').matches ? loadMatch() : null)
  if (link && /^[a-z0-9]{10}$/.test(link)) enter(link)
  else render()
  return [lobby, match]
}

document.querySelector('#app')!.replaceChildren(...bughouse(), h('div', { id: 'toast', role: 'status' }))

// Lets the app open without a connection. Left out of `npm run dev`, where it would hide edits.
if (import.meta.env.PROD) void navigator.serviceWorker?.register('/sw.js').catch(() => {})
