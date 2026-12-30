import '@lichess-org/chessground/assets/chessground.base.css'
import './pieces.css'
import './style.css'
import { Chessground } from '@lichess-org/chessground'
import type { Api } from '@lichess-org/chessground/api'
import type { Key, Role } from '@lichess-org/chessground/types'
import { Chess, type PieceSymbol, type Square } from 'chess.js'
import { afterDrop, boardOf, colorOf, dropSquares, isStrongBot, opponentOf, partnerOf, sameTeam, SAYINGS, SEATS, sideOf, stealSquares, TIME_MS, turnOf, type Rules, type Saying, type Seat, type View } from './rules'
import { botMove } from './bot'
import type { Wish } from './team'
import { engineMove, engineReady, wakeEngine } from './engine'
import { BOTS_AFTER_MS, newCode, type LobbyNews, type LobbyState } from './lobby'
import { clearMatch, joinLobby, joinRoom, loadMatch, loadName, saveMatch, saveName } from './room'
import { shower, topple, wave } from './celebrate'
import { confirmDanger, h, openDialog, toast } from './dom'
import { icon } from './icons'
import { miniBoard, place } from './miniboard'
import { allowSound, cue, isQuiet, setQuiet, setTalking } from './sound'
import { canTalk, makeVoice, type VoiceState } from './voice'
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
  /** Friends can already talk while the seats fill up. */
  const talkFirst = h('button', { type: 'button', class: 'button tonal voice', hidden: true, onclick: () => toggleVoice() })
  /** After a game, once the seats are as you want them. */
  const playOn = h('button', { type: 'button', class: 'button play-on', hidden: true, onclick: () => send({ t: 'ready' }) }, 'Play Again')
  const table = h('div', {}, teams, playOn, h('div', { class: 'actions' }, invite, players), talkFirst, ruleList, exit)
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
    const sound = h('input', { id: 'sound', type: 'checkbox', role: 'switch', checked: !isQuiet(), onchange: () => {
      setQuiet(!sound.checked)
      allowSound()
      cue('piece')
    } })
    const answer = await openDialog('sheet', 'Your Profile', 'Other players see your name and rating.', [
      h('div', { class: 'field cell' }, h('label', { for: 'player-name' }, 'Name'), input),
      h('label', { class: 'rule field cell', for: 'sound' }, h('span', {}, 'Sound and vibration'), sound),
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

  /** Nobody sits there, or someone who isn't here. */
  const isMissing = (player: View['seats'][number]) => !player?.online

  function seatNotice(): string {
    if (!view) return 'Choose a seat.'
    const { seats, you } = view
    if (you === null) return seats.every((s) => s && !s.bot && s.online) ? 'Every seat is taken. You can watch the next game.' : 'Choose a seat.'
    if (seats.some(isMissing)) return 'Invite friends or add bots. The game starts when every seat is taken.'
    if (!seats[you]!.ready) return 'Change any seat, then tap Play Again.'
    return `Waiting for ${seats.filter((s) => !s!.ready).map((s) => s!.name).join(' and ')} to tap Play Again.`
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
    notice.textContent = !connected ? 'Connecting…' : voiceState === 'asked' ? `${partnerName()} wants to talk with you.` : seatNotice()
    ruleList.hidden = !view || !SHOW_RULES
    const again = Boolean(view?.game && view.you !== null && !view.seats[view.you]!.ready)
    playOn.hidden = !again
    playOn.disabled = !connected
    invite.classList.toggle('tonal', again)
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
          : player.online ? (player.ready ? 'Ready' : 'Not ready yet') : seated ? 'Away, use a bot' : 'Away'))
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
  const partnerBoard = h('button', { type: 'button', class: 'partner-board', 'aria-label': 'Show the other board large', onclick: () => large.showModal() })
  const headline = h('b')
  const reason = h('span', { class: 'detail' })
  const status = h('p', { class: 'headline', role: 'status' }, headline, ' ', reason)
  const squares = h('div')
  const count = h('b')
  const youPlay = h('span')
  /** Counts down over your board, before the first move. */
  const ready = h('div', { class: 'ready', 'aria-hidden': 'true', hidden: true }, count, youPlay)
  const resultKing = h('div', { class: 'result-king', 'aria-hidden': 'true' })
  const resultTitle = h('h2')
  const resultText = h('p')
  const resultTeams = h('ul')
  /** How it ended, over your board. The line beside the other board says the same to screen readers. */
  const result = h('div', { class: 'result', hidden: true },
    h('div', { class: 'result-top' }, resultTitle, resultText, resultKing), resultTeams,
    h('button', { type: 'button', class: 'result-close', onclick: () => { ended = false; drawGame() } }, 'View Board'))
  const board = h('div', { class: 'board' }, squares, ready, result)
  const position = h('p', { class: 'sr-only' })
  const pocket = POCKET.map(([type, role]) => {
    const count = h('b', { 'aria-hidden': 'true' })
    const button = h('button', { type: 'button', class: 'pocket-piece' })
    const press = (event: Event) => {
      if (button.getAttribute('aria-disabled') === 'true') return
      pressedAt = event.timeStamp
      hold(held === type ? null : type)
      const seat = view!.you!
      if (running()) ground!.dragNewPiece({ role, color: sideName(colorOf(seat)) }, event as MouseEvent)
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
  const say = (what: Saying, ...label: (Node | string)[]) =>
    h('button', { type: 'button', class: 'saying', 'aria-label': SAYINGS[what], onclick: () => send({ t: 'say', what }) }, ...label)
  /** iPhones have it since iOS 17. */
  const canPopOver = 'popover' in HTMLElement.prototype
  const wanted = h('div', { class: 'wanted' })
  const words = h('div', { class: 'words' })
  /** Opens above the pocket. A tap anywhere closes it, and still counts there. */
  const phrases = h('div', { class: 'phrases', popover: 'auto', role: 'group', 'aria-label': 'Tell your partner', onclick: () => phrases.hidePopover() },
    h('p', { class: 'detail' }, 'Ask your partner for'), wanted,
    words)
  const talk = h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Tell your partner', 'aria-haspopup': 'true', onclick: () => {
    if (chatWasOpen) return
    wanted.replaceChildren(...POCKET.map(([type, role]) => say(type, art(role, seat()))))
    // Bots don't wait on purpose.
    const bot = view!.seats[partnerOf(seat())]?.bot
    words.replaceChildren(...(['wait', 'go', 'trade', 'keep'] as const).filter((what) => !bot || what === 'trade' || what === 'keep').map((what) => say(what, SAYINGS[what])))
    phrases.style.setProperty('--above', `${innerHeight - hand.getBoundingClientRect().top + 6}px`)
    phrases.showPopover()
  } }, icon('chat'))
  /** A second tap on its button closes it too, instead of opening it again. */
  let chatWasOpen = false
  document.addEventListener('pointerdown', (event) => {
    chatWasOpen = canPopOver && phrases.matches(':popover-open')
    if (chatWasOpen && !phrases.contains(event.target as Node)) phrases.hidePopover()
  }, true)
  // A key press has no pointer before it.
  document.addEventListener('keydown', () => (chatWasOpen = false), true)
  const resign = h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Resign', onclick: () => void giveUp() }, icon('flag'))
  const again = h('button', { type: 'button', class: 'button', onclick: () => send({ t: 'ready' }) })
  const change = h('button', { type: 'button', class: 'button tonal', onclick: () => {
    if (view!.you === null) return leaveRoom()
    if (!view!.matched) {
      atTable = true
      return render()
    }
    leaveRoom()
    void findMatch()
  } })
  const hand = h('div', { class: 'hand' }, pocketBar, h('div', { class: 'tools' }, talk, resign))
  const toggleVoice = () => (voice.isOn() ? voice.stop() : void voice.start())
  const micButton = h('button', { type: 'button', class: 'icon-button mic', hidden: true, onclick: toggleVoice })
  strips.me.clock.before(micButton)
  const after = h('div', { class: 'actions' }, again, change)
  /** The other board on the whole screen, live. A tap anywhere goes back. */
  const bigStrips = { partner: strip(true), rival: strip(true), me: strip(true) }
  const bigBoard = h('div', { class: 'big-board' })
  const bigStatus = h('b')
  const large = h('dialog', { class: 'large', 'aria-label': 'The other board', onclick: () => large.close() },
    bigStrips.rival.root, bigBoard, bigStrips.partner.root,
    h('div', { class: 'mine cell' }, bigStatus, bigStrips.me.root, h('button', { type: 'button', class: 'button' }, 'Back to My Board')))
  const match = h('div', { class: 'match', hidden: true },
    h('h1', { class: 'sr-only', tabindex: '-1' }, 'Bughouse game'),
    h('div', { class: 'partner cell', role: 'group', 'aria-label': 'The other board' }, partnerBoard, h('div', { class: 'beside' }, strips.rival.root, status, strips.partner.root)),
    strips.them.root, board, position, strips.me.root,
    hand, phrases, large, after)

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
    if (!myTurn()) return void queueMicrotask(() => plan(type, key))
    // Once the board is done with this tap.
    if (canDrop(type, key as Square)) queueMicrotask(() => drop(type, key as Square))
    else hold(null)
  }

  /** Drops the piece as soon as it is your turn, if that is still allowed then. */
  function plan(type: PieceSymbol, key: Key) {
    if (!running() || view!.you === null) return
    // Tapping your own piece means you want to move that one.
    if (ground!.state.pieces.get(key)?.color === sideName(colorOf(seat())) || (type === 'p' && /[18]/.test(key))) return hold(null)
    ground!.cancelMove()
    ground!.state.predroppable.current = { role: roleOf(type), key }
    ground!.state.dom.redraw()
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
    fill(bigStrips.me, me)
    fill(bigStrips.partner, partner)
    fill(bigStrips.rival, opponentOf(partner))

    const theirs = new Chess(other.fen)
    const fallen = game!.over && boardOf(game!.over.loser) === boardOf(partner) ? colorOf(game!.over.loser) : null
    for (const place of [partnerBoard, bigBoard]) place.replaceChildren(miniBoard(theirs, other.last ?? undefined, colorOf(partner), fallen))
    hand.hidden = you === null || Boolean(game!.over)
    talk.hidden = !canPopOver || Boolean(seats[partner]?.bot && !engineReady)
    if (hand.hidden && canPopOver) phrases.hidePopover()
    if (game!.over) large.close()
    listen()
    drawResult()
    for (const p of pocket) {
      const n = table.pockets[side].split(p.type).length - 1
      if (n > Number(p.count.textContent) && wish.need === p.type) wish = { ...wish, need: undefined }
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

    // Those who only watch can leave at any time.
    after.hidden = !game!.over && you !== null
    again.hidden = you === null
    change.textContent = you === null ? 'Leave Match' : view!.matched ? 'New Match' : 'Change Seats'
    if (game!.over) {
      const ready = seats.filter((s) => s?.ready).length
      const waiting = Boolean(seats[me]?.ready)
      again.disabled = waiting
      again.textContent = !waiting ? 'Play Again' : seats.some(isMissing) ? 'A player left' : `${ready} of 4 ready`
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
      predroppable: { enabled: playing },
      draggable: { showGhost: true },
      // Otherwise a tap on an empty square waits for a click, which iPhones leave out after a quick tap elsewhere.
      blockTouchScroll: true,
      drawable: { enabled: false },
      events: { select: onSelect },
    } as const
    if (!ground) ground = Chessground(squares, config)
    else ground.set(config)
    ground.state.dom.bounds.clear()
    position.textContent = positionText(chess)
    showHeld()
    if (myTurn()) {
      ground.playPremove()
      ground.playPredrop(({ role, key }) => Boolean(afterDrop(table.fen, POCKET.find((p) => p[1] === role)![0], key as Square, game!.rules.dropMate)))
    } else if (!playing) {
      ground.cancelPremove()
      ground.cancelPredrop()
    }
  }

  /** What the last sounds were about, or null before the first view of a game, which makes none. */
  let heard: { fen: string; pieces: number; over: boolean; low: boolean } | null = null

  /** Plays a sound for what changed for you. The other board only matters when it sends you a piece. */
  function listen() {
    const { game, you } = view!
    const { fen, pockets, left } = mine()
    const before = heard
    const over = Boolean(game!.over)
    heard = { fen, pieces: pockets[sideOf(seat())].length, over, low: before?.low ?? left[sideOf(seat())] < LOW_MS }
    if (!before || you === null) return
    if (over) {
      if (!before.over) finish(!sameTeam(game!.over!.loser, you))
    } else if (before.over) heard.low = false
    else if (heard.pieces > before.pieces) cue('piece')
    else if (fen !== before.fen) cue(turnOf(fen) === sideOf(you) ? 'yourMove' : 'moved')
  }

  // ---------- The end ----------

  /** The result covers the board. */
  let ended = false
  let ending = 0
  let calm = () => {}
  /** Who played the game that ended. Someone may leave, or a bot take a seat, while you look at the result. */
  let played: { names: string[]; us: number; them: number } | null = null

  const SCORE = 'bughouse-score'
  /** Games won by you and by them, while the same four play in this room. Kept through a reload. */
  function score(): { four: string; us: number; them: number } {
    const four = JSON.stringify([code, view!.you, view!.seats.map((s) => s?.name)])
    const kept = JSON.parse(sessionStorage.getItem(SCORE) ?? 'null')
    return kept?.four === four ? kept : { four, us: 0, them: 0 }
  }

  /** The beaten king falls first, and then comes the result. */
  function finish(won: boolean) {
    cue(won ? 'won' : 'lost')
    const now = score()
    now[won ? 'us' : 'them']++
    sessionStorage.setItem(SCORE, JSON.stringify(now))
    played = { names: SEATS.map(nameOf), us: now.us, them: now.them }
    const { loser } = view!.game!.over!
    const mineColor = sideName(colorOf(seat()))
    // Once the board has drawn the last move.
    ending = window.setTimeout(() => {
      if (boardOf(loser) === boardOf(seat())) topple(squares.querySelector(`piece.king.${sideName(colorOf(loser))}`))
      ending = window.setTimeout(() => {
        ended = true
        drawGame()
        if (!won) return
        calm = shower()
        wave(squares.querySelectorAll<HTMLElement>(`cg-board piece.${mineColor}`))
        wave(partnerBoard.querySelectorAll<HTMLElement>(`piece.${sideName(colorOf(partnerOf(seat())))}`))
      }, 850)
    }, 200)
  }

  function clearResult() {
    clearTimeout(ending)
    ending = 0
    calm()
    ended = false
    played = null
  }

  function drawResult() {
    const { over } = view!.game!
    if (!over && (ended || ending || played)) clearResult()
    const was = result.hidden
    result.hidden = !ended
    if (!ended) return match.classList.remove('lost')
    const me = seat()
    const won = !sameTeam(over!.loser, me)
    match.classList.toggle('lost', !won)
    result.classList.toggle('won', won)
    // Drawn once, or its fall would start again.
    if (was) resultKing.replaceChildren(art('king', me))
    resultTitle.textContent = won ? 'You won' : 'You lost'
    resultText.textContent = howEnded()
    const { names, us, them } = played!
    const { rating, change } = view!.seats[me] ?? {}
    const team = (names: string, wins: number, about?: string) =>
      h('li', {}, h('span', { class: 'opponent' }, names), about && h('span', { class: 'detail' }, about), h('b', {}, String(wins), h('span', { class: 'sr-only' }, ' won')))
    const mineRow = team(`You and ${names[partnerOf(me)]}`, us, change === undefined ? undefined : `Your rating ${rating} (${change < 0 ? '−' : '+'}${Math.abs(change)})`)
    const theirRow = team(`${names[opponentOf(me)]} and ${names[partnerOf(opponentOf(me))]}`, them)
    resultTeams.replaceChildren(mineRow, theirRow)
  }

  function howEnded(): string {
    const { loser, reason } = view!.game!.over!
    const who = loser === view!.you ? 'You' : played?.names[loser] ?? nameOf(loser)
    return reason === 'resigned' ? `${who} resigned.` : reason === 'time' ? `${who} ran out of time.` : `${who} ${who === 'You' ? 'were' : 'was'} checkmated.`
  }

  /** News from or about your partner, shown for a while. */
  let said = { text: '', why: '', until: 0 }
  const note = (text: string, why: string) => {
    said = { text, why, until: Date.now() + 5000 }
    tick()
  }

  // ---------- Voice chat ----------

  /** You and your partner. When one of you changes, voice ends. */
  let pair = ''
  let voiceState: VoiceState = 'off'
  const partnerName = () => nameOf(partnerOf(seat()))
  const voice = makeVoice({
    send: (message) => room?.send({ t: 'voice', ...message }),
    calls: () => seat() < partnerOf(seat()),
    change(state) {
      const before = voiceState
      voiceState = state
      setTalking(voice.isOn())
      drawMic()
      if (match.hidden) drawLobby()
      if (!view || !pair) return
      if (state === 'asked') {
        cue('message')
        note(`${partnerName()} wants to talk`, 'Tap the microphone')
      } else if (state === 'on') note(`Talking with ${partnerName()}`, 'Tap the microphone to stop')
      else if (state === 'waiting') note(before === 'on' ? 'Reconnecting voice…' : before === 'asked' ? 'Connecting voice…' : `Waiting for ${partnerName()}`, before === 'off' ? 'To turn on voice too' : '')
      else if (before !== 'asked') note('Voice chat is off', '')
    },
    problem(why) {
      toast(why === 'blocked' ? 'Allow the microphone for this site in your browser’s settings to talk.' : why === 'no-mic' ? 'No microphone was found.' : 'Voice chat isn’t working right now. Try again later.')
    },
  })

  function drawMic() {
    micButton.hidden = talkFirst.hidden = !pair
    micButton.className = `icon-button mic ${voiceState}`
    micButton.replaceChildren(icon(voiceState === 'off' || voiceState === 'asked' ? 'micOff' : 'mic'))
    micButton.setAttribute('aria-pressed', String(voice.isOn()))
    if (!pair) return
    micButton.setAttribute('aria-label', `Voice chat with ${partnerName()}`)
    talkFirst.classList.toggle('tonal', voiceState !== 'asked')
    talkFirst.replaceChildren(icon(voiceState === 'off' ? 'mic' : voiceState === 'asked' ? 'mic' : 'micOff'), { off: `Talk with ${partnerName()}`, asked: `Answer ${partnerName()}`, waiting: `Calling ${partnerName()}… Cancel`, on: `Stop Talking with ${partnerName()}` }[voiceState])
  }

  /** Ends voice when you or your partner left the seat. */
  function checkPair() {
    const partner = view && view.you !== null ? view.seats[partnerOf(view.you)] : null
    const now = view?.canVoice && canTalk() && partner && !partner.bot ? `${view.you} ${partner.name}` : ''
    if (now === pair) return
    voice.stop()
    pair = now
    drawMic()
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
      const how = howEnded()
      if (view!.you === null) return ['Game over', how]
      const { rating, change } = view!.seats[seat()] ?? {}
      return [won ? 'You won' : 'You lost', change === undefined ? how : `${how} Your rating is ${rating} (${change < 0 ? '−' : '+'}${Math.abs(change)}).`]
    }
    if (!connected) return ['Reconnecting…']
    const { steal, dropMate } = view!.game!.rules
    if (startsIn() > 0) return ['Get ready', SHOW_RULES ? `Stealing ${steal ? 'on' : 'off'}, direct mate ${dropMate ? 'on' : 'off'}` : undefined]
    if (Date.now() < said.until) return [said.text, said.why]
    return [view!.you === null ? 'Watching' : myTurn() ? 'Your move' : 'Their move', theft()]
  }

  let starting = false
  /** Runs ten times a second during a game, so it only touches the clocks and the status. */
  function tick() {
    if (!view?.game || match.hidden) return
    const { game } = view
    // The pieces can move once the countdown ends.
    const early = startsIn() > 0
    ready.hidden = !early || !running()
    const seconds = String(Math.ceil(startsIn() / 1000))
    if (!ready.hidden && count.textContent !== seconds) {
      count.textContent = seconds
      youPlay.textContent = view.you === null ? '' : `You play ${sideOf(view.you) ? 'Black' : 'White'}`
      if (Number(seconds) <= 3) cue('count')
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) count.animate([{ transform: 'scale(1.5)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 280, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)' })
    }
    if (starting && !early) {
      starting = false
      cue('start')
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
    if (heard && !heard.low && view.you !== null && running() && turnOf(mine().fen) === sideOf(me) && mine().left[sideOf(me)] - (early ? 0 : elapsed() - game.startsIn) < LOW_MS) {
      heard.low = true
      cue('low')
    }
    show(strips.me, me)
    show(strips.them, opponentOf(me))
    show(strips.partner, partnerOf(me))
    show(strips.rival, opponentOf(partnerOf(me)))
    show(bigStrips.me, me)
    show(bigStrips.partner, partnerOf(me))
    show(bigStrips.rival, opponentOf(partnerOf(me)))
    const [text, why = ''] = describe()
    if (headline.textContent !== text) bigStatus.textContent = headline.textContent = text
    if (reason.textContent !== why) reason.textContent = why
    status.classList.toggle('lit', myTurn() || text === 'You won')
    status.classList.toggle('said', !game.over && Date.now() < said.until)
    status.classList.toggle('over', Boolean(game.over))
  }

  // ---------- Bots ----------

  /** What you asked your bot partner for. A piece counts until it comes, and a word about trades for a while, because following it for a whole game loses. */
  let wish: Wish = {}
  let tradesUntil = 0
  const TRADES_MS = 30_000

  /** The position each bot is thinking about on this phone. */
  const thoughts = SEATS.map(() => ({ about: '', fen: '', moveAt: 0, timer: 0 }))

  /** Bots play a simple move when the engine isn't here after this long, as on a slow connection, or when it hangs. */
  const PATIENCE_MS = 4000
  const STUCK_MS = 10_000

  /** Every player's phone thinks for the bots, so they go on when someone leaves. The server takes the first answer. */
  function runBots() {
    if (!running()) wish = {}
    else if (wish.trades && Date.now() > tradesUntil) wish = { ...wish, trades: undefined }
    for (const s of SEATS) {
      const table = view?.game?.tables[boardOf(s)]
      const strong = Boolean(view && view.you === partnerOf(s) && isStrongBot(view.seats, s))
      if (view?.you != null && view.seats[s]?.bot) wakeEngine().catch(() => {})
      const thinks = running() && view!.you !== null && view!.seats[s]?.bot && turnOf(table!.fen) === sideOf(s)
      // A piece that comes in changes what is best, for either player.
      const asked = view && view.you === partnerOf(s) ? wish : {}
      const about = thinks ? `${table!.fen} ${table!.pockets} ${asked.need} ${asked.trades}` : ''
      const thought = thoughts[s]!
      if (about === thought.about) continue
      clearTimeout(thought.timer)
      thought.about = about
      if (!thinks) {
        thought.fen = ''
        continue
      }
      const hurry = table!.left[sideOf(s)] < LOW_MS
      const wait = Math.max(0, startsIn())
      // Bots think while they pause, so a longer look costs them no time.
      if (thought.fen !== table!.fen) {
        thought.fen = table!.fen
        thought.moveAt = Date.now() + wait + (strong ? 0 : hurry ? 300 + Math.random() * 400 : 1200 + Math.random() * 3000)
      }
      const pause = (ms: number) => new Promise<null>((resolve) => setTimeout(resolve, ms, null))
      thought.timer = window.setTimeout(async () => {
        const { tables } = view!.game!
        const { fen, pockets } = tables[boardOf(s)]
        const best = await Promise.race([
          engineMove(s, tables[boardOf(s)], tables[boardOf(partnerOf(s))], strong ? (hurry ? 200 : 2000) : hurry ? 150 : 1500, asked).catch(() => null),
          pause(engineReady ? STUCK_MS : PATIENCE_MS),
        ])
        await pause(thought.moveAt - Date.now())
        if (thought.about !== about) return
        const move = best ?? botMove(fen, pockets[sideOf(s)], pockets[sideOf(opponentOf(s))])
        if (move) room?.send({ t: 'bot', seat: s, fen, move })
      }, wait)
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

  /** Back at the seats after a game, until the next one starts. */
  let atTable = false

  function render() {
    const inGame = Boolean(view?.game && (!view.game.over || !atTable))
    if (inGame === match.hidden) {
      match.hidden = !inGame
      lobby.hidden = inGame
      drawn = ''
      scrollTo(0, 0)
      closeDialogs()
      if (inGame) match.querySelector('h1')!.focus({ preventScroll: true })
      else clearResult()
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
        const me = next.you === null ? null : next.seats[next.you]!
        // Ready for the next game, but someone has to be found for it first. Or you come back to find it so.
        const looking = me?.ready && !next.matched && (!view || next.seats.some(isMissing))
        atTable = Boolean(next.game?.over && (atTable || !me || looking))
        view = next
        at = performance.now()
        if (next.said) {
          said = { text: `“${SAYINGS[next.said.what]}”`, why: next.said.from === next.you ? 'You said' : `${nameOf(next.said.from)} said`, until: Date.now() + 5000 }
          const { from, what } = next.said
          if (from !== next.you) cue('message')
          else if (what === 'trade' || what === 'keep') {
            wish = { ...wish, trades: what }
            tradesUntil = Date.now() + TRADES_MS
          }
          else if (what !== 'wait' && what !== 'go') wish = { ...wish, need: what }
        } else if (!next.game || next.game.over) said.until = 0
        if (seat !== undefined) {
          send({ t: 'sit', seat, name: loadName() })
          if (bots) send({ t: 'bots' })
        }
        seat = undefined
      } else drawn = ''
      checkPair()
      render()
      if (next?.voice && pair) void voice.hear(next.voice)
    })
    render()
  }

  function leaveRoom() {
    voice.stop()
    clearResult()
    if (view?.you != null) room?.send({ t: 'leave' })
    room?.leave()
    room = view = heard = null
    connected = atTable = false
    checkPair()
    history.replaceState(null, '', location.pathname)
    clearMatch()
    render()
  }

  document.addEventListener('pointerdown', allowSound)
  document.addEventListener('click', allowSound)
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
