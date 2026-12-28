// Plays bughouse against a running server with four players, to check rooms, moves, rejoining and rematches.
// Start `npm start` first. Add "timeout" to also wait three minutes for a clock to run out.
import assert from 'node:assert/strict'

const server = process.env.SERVER ?? 'ws://localhost:8787'
const newCode = () => Array.from({ length: 10 }, () => Math.floor(Math.random() * 36).toString(36)).join('')

async function join(code, token) {
  const ws = new WebSocket(`${server}/room/${code}`)
  const player = { ws, view: null, waiting: new Set(), send: (m) => ws.send(JSON.stringify(m)) }
  player.until = (test, ms = 8000) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out: ${test}\n${JSON.stringify(player.view)}`)), ms)
    const check = () => player.view && test(player.view) && (clearTimeout(timer), player.waiting.delete(check), resolve(player.view))
    player.waiting.add(check)
    check()
  })
  ws.addEventListener('message', (e) => {
    if (e.data === 'pong') return
    assert(!e.data.includes('token'), 'Secrets stay on the server')
    player.view = JSON.parse(e.data)
    for (const check of [...player.waiting]) check()
  })
  await new Promise((ok, fail) => (ws.addEventListener('open', ok), ws.addEventListener('error', fail)))
  player.send({ t: 'hello', token })
  return player
}

async function table() {
  const code = newCode()
  const token = (i) => `player-${i}-${code}-secret`
  const players = await Promise.all([0, 1, 2, 3].map((i) => join(code, token(i))))
  assert.deepEqual((await players[0].until((v) => v.rules)).rules, { steal: false, dropMate: true })
  players[0].send({ t: 'rule', rule: 'steal', on: true })
  players.forEach((p, i) => p.send({ t: 'sit', seat: i, name: `Player ${i}` }))
  await Promise.all(players.map((p, i) => p.until((v) => v.you === i && v.game)))
  return { code, token, players }
}
const begun = (p) => p.until((v) => v.game && !v.game.over).then((v) => new Promise((r) => setTimeout(r, v.game.startsIn + 50)))

async function match() {
  const { code, token, players } = await table()
  players[0].send({ t: 'move', move: 'e2e4' })
  await players[0].until((v) => v.refused) // Not before the countdown ends
  await begun(players[0])
  const move = async (i, text) => {
    const fen = players[i].view.game.tables[i >> 1].fen
    players[i].send({ t: 'move', move: text })
    await Promise.all(players.map((p) => p.until((v) => v.game.tables[i >> 1].fen !== fen)))
  }
  await move(0, 'e2e4')
  players[0].send({ t: 'move', move: 'd2d4' })
  await players[0].until((v) => v.refused) // Not their turn
  await move(1, 'd7d5')
  await move(0, 'e4d5')
  assert.deepEqual(players[3].view.game.tables[1].pockets, ['', 'p'])
  await move(2, 'g1f3')

  // What a player says only reaches their partner, and only known messages do.
  const heard = players.map(() => [])
  players.forEach((p, i) => p.ws.addEventListener('message', (e) => e.data !== 'pong' && JSON.parse(e.data).said && heard[i].push(JSON.parse(e.data).said)))
  players[0].send({ t: 'say', what: 'constructor' })
  players[0].send({ t: 'say', what: 'n' })
  players[0].send({ t: 'say', what: 'q' }) // Too soon after the last one
  await players[3].until((v) => v.said)
  await new Promise((r) => setTimeout(r, 200))
  assert.deepEqual(heard, [[{ from: 0, what: 'n' }], [], [], [{ from: 0, what: 'n' }]])

  // What connects two voices only reaches the partner. Other long messages are refused.
  const voices = players.map(() => [])
  players.forEach((p, i) => p.ws.addEventListener('message', (e) => e.data !== 'pong' && JSON.parse(e.data).voice && voices[i].push(JSON.parse(e.data).voice)))
  assert(players[0].view.canVoice, 'Start the server with `npm start`')
  players[0].send({ t: 'voice', offer: 'x'.repeat(5000), ice: 'mine' })
  await players[3].until((v) => v.voice)
  await new Promise((r) => setTimeout(r, 200))
  assert.deepEqual(voices, [[], [], [], [{ offer: 'x'.repeat(5000), ice: [] }]])
  const long = await join(code, 'someone-with-long-words')
  const closed = new Promise((r) => long.ws.addEventListener('close', r))
  long.send({ t: 'say', what: 'x'.repeat(5000) })
  await closed

  // A phone that loses its connection gets its seat and pocket back.
  players[3].ws.close()
  await players[2].until((v) => !v.seats[3].online)
  const watcher = await join(code, 'someone-only-watching')
  await watcher.until((v) => v.you === null && v.game)
  watcher.send({ t: 'move', move: 'P@e4' })
  await watcher.until((v) => v.refused)
  players[3] = await join(code, token(3))
  await players[3].until((v) => v.you === 3)
  await move(3, 'P@e4')
  // Board 1 goes on until White promotes by taking the queen on the other board.
  for (const [i, text] of [[1, 'c7c6'], [0, 'd5c6'], [1, 'a7a6'], [0, 'c6b7'], [1, 'a6a5']]) await move(i, text)
  players[0].send({ t: 'move', move: 'b7a8q' })
  await players[0].until((v) => v.refused)
  await move(0, 'b7a8q@d1')
  assert.deepEqual(players[2].view.game.tables[1].pockets, ['p', 'ppr'])
  assert(players[2].view.game.tables[1].fen.includes('RNB1KB1R'))
  players[1].send({ t: 'resign' })
  await Promise.all(players.map((p) => p.until((v) => v.game.over?.loser === 1 && v.game.over.reason === 'resigned')))
  assert(!players[0].view.matched && players[0].view.seats.every((s) => s.change === undefined))

  watcher.send({ t: 'sit', seat: 0, name: 'Thief' })
  await watcher.until((v) => v.refused) // The seat is taken
  watcher.send({ t: 'rule', rule: 'steal', on: false })
  await Promise.all(players.map((p) => p.until((v) => !v.rules.steal && v.game.rules.steal)))
  players.forEach((p) => p.send({ t: 'ready' }))
  await Promise.all(players.map((p) => p.until((v) => v.game && !v.game.over && v.game.startsIn > 0)))
  assert.deepEqual(players[0].view.game.rules, { steal: false, dropMate: true })
  watcher.send({ t: 'rule', rule: 'steal', on: true })
  await watcher.until((v) => v.refused) // Not during a game
  assert.equal((await (await fetch(`${server.replace('ws', 'http')}/room/bad`)).status), 404)
  watcher.ws.close()
  players.forEach((p) => p.ws.close())
  console.log('Match, rejoin and rematch: OK')
}

async function timeout() {
  const { players } = await table()
  await begun(players[0])
  players[0].send({ t: 'move', move: 'e2e4' })
  const pings = setInterval(() => players.forEach((p) => p.ws.send('ping')), 5000)
  await Promise.all(players.map((p) => p.until((v) => v.game.over?.reason === 'time' && v.game.over.loser === 2, 190_000)))
  clearInterval(pings)
  players.forEach((p) => p.ws.close())
  console.log('Time running out: OK')
}

async function lobby() {
  const about = newCode()
  const visit = async (i, state) => {
    const ws = new WebSocket(`${server}/lobby`)
    const visitor = { ws, news: {}, tell: (state) => ws.send(JSON.stringify({ t: 'hello', token: `lobby-${i}-${about}-secret`, name: `Visitor ${i}`, state })) }
    ws.addEventListener('message', (e) => {
      if (e.data === 'pong') return
      assert(!e.data.includes('secret'), 'Secrets stay on the server')
      Object.assign(visitor.news, JSON.parse(e.data))
    })
    visitor.until = async (test, ms = 8000) => {
      for (let n = 0; n < ms / 50; n++) {
        if (test(visitor.news)) return visitor.news
        await new Promise((r) => setTimeout(r, 50))
      }
      throw new Error(`Timed out: ${test}\n${JSON.stringify(visitor.news)}`)
    }
    await new Promise((ok, fail) => (ws.addEventListener('open', ok), ws.addEventListener('error', fail)))
    visitor.tell(state)
    // Like a phone. Someone silent isn't given a match.
    const beat = setInterval(() => ws.send('ping'), 4000)
    ws.addEventListener('close', () => clearInterval(beat))
    return visitor
  }
  const quiet = await visit(9, 'away')
  assert.deepEqual((await quiet.until((n) => n.you)).you, { rating: 1500, won: 0, lost: 0 })
  const visitors = await Promise.all([0, 1, 2, 3].map((i) => visit(i, 'online')))
  const named = (n, i) => n.players?.find((p) => p.name === `Visitor ${i}`)
  await Promise.all(visitors.map((v, i) => v.until((n) => named(n, (i + 1) % 4) && !named(n, i) && !named(n, 9))))
  assert.equal(quiet.news.players, undefined)

  const room = newCode()
  visitors[0].ws.send(JSON.stringify({ t: 'invite', to: named(visitors[0].news, 1).id, room }))
  assert.deepEqual({ ...(await visitors[1].until((n) => n.invite)).invite, id: '' }, { id: '', name: 'Visitor 0', room })

  // The fourth one to wait completes the match, and a rated game follows.
  for (const v of visitors.slice(0, 3)) v.tell('waiting')
  await visitors[0].until((n) => n.waiting === 3)
  assert(!visitors[0].news.match)
  visitors[3].tell('waiting')
  const codes = await Promise.all(visitors.map((v) => v.until((n) => n.match).then((n) => n.match)))
  assert.equal(new Set(codes).size, 1)
  const players = await Promise.all(visitors.map((_, i) => join(codes[0], `lobby-${i}-${about}-secret`)))
  await Promise.all(players.map((p) => p.until((v) => v.matched && v.game && v.you !== null && v.seats.every((s) => s.rating === 1500))))
  await begun(players[0])
  players[0].send({ t: 'resign' })
  const { seats, you } = await players[0].until((v) => v.seats[v.you].change)
  assert.deepEqual(seats.map((s) => s.change), [0, 1, 2, 3].map((s) => (s === you || s === 3 - you ? -16 : 16)))
  visitors[0].tell('online')
  assert.deepEqual((await visitors[0].until((n) => n.you.lost)).you, { rating: 1484, won: 0, lost: 1 })

  // A second game counts too, and friends in a room of their own never do.
  players.forEach((p) => p.send({ t: 'ready' }))
  await begun(players[0])
  players[0].send({ t: 'resign' })
  await players[0].until((v) => v.seats[v.you].rating < 1484)
  ;[quiet, ...visitors, ...players].forEach((v) => v.ws.close())

  // Someone alone plays with bots after 20 seconds, and nothing counts.
  const alone = await visit(4, 'waiting')
  await alone.until((n) => n.waiting === 1)
  const { match: withBots } = await alone.until((n) => n.match, 25_000)
  const player = await join(withBots, `lobby-4-${about}-secret`)
  await begun(player)
  const mine = player.view.you
  assert.deepEqual(player.view.seats.map((s) => Boolean(s.bot)), [0, 1, 2, 3].map((s) => s !== mine))
  await playForBots(player)
  player.send({ t: 'resign' })
  await player.until((v) => v.game.over)
  await new Promise((r) => setTimeout(r, 300))
  assert(player.view.seats.every((s) => s.change === undefined))
  ;[alone, player].forEach((v) => v.ws.close())
  console.log('Finding a match, invitations, ratings and bots: OK')
}

/** A phone answers for a bot whose turn it is. Nobody else can, and a player can't move for a person. */
async function playForBots(player) {
  const { seats, game, you } = player.view
  const bot = [0, 2].find((s) => seats[s].bot)
  const { fen } = game.tables[bot >> 1]
  const from = { t: 'bot', seat: bot, fen, move: 'e2e4' }
  player.send({ ...from, seat: you })
  player.send({ ...from, fen: 'old' })
  player.send(from)
  await player.until((v) => v.game.tables[bot >> 1].fen !== fen)
  assert.equal(player.view.game.tables[bot >> 1].last, 'e2e4')
}

/** The owner's page counts these games. Needs the key that `npm start` uses. */
async function stats() {
  const page = (key) => fetch(`${server.replace('ws', 'http')}/stats`, key && { headers: { Authorization: `Basic ${btoa(`owner:${key}`)}` } })
  assert.equal((await page()).status, 401)
  assert.equal((await page('wrong')).status, 401)
  const now = async () => Object.fromEntries([...(await (await page('local')).text()).matchAll(/data-stat="(\w+)">(\d+)/g)].map(([, name, n]) => [name, Number(n)]))
  const before = await now()
  const since = async () => Object.fromEntries(Object.entries(await now()).map(([name, n]) => [name, n - before[name]]))
  const settled = () => new Promise((r) => setTimeout(r, 300))
  const { players } = await table()
  await settled()
  assert.deepEqual(await since(), { visitors: 4, started: 1, finished: 0, together: 1, returned: 0 })
  await begun(players[0])
  players[0].send({ t: 'resign' })
  await players[0].until((v) => v.game.over)
  players[0].send({ t: 'rule', rule: 'steal', on: false }) // The end is counted once, whatever comes after it
  players.forEach((p) => p.send({ t: 'ready' }))
  await players[0].until((v) => !v.game.over)
  await settled()
  assert.deepEqual(await since(), { visitors: 4, started: 2, finished: 1, together: 2, returned: 0 })
  players.forEach((p) => p.ws.close())
  console.log('Daily numbers: OK')
}

async function practice() {
  const code = newCode()
  const player = await join(code, `practice-${code}-secret`)
  player.send({ t: 'sit', seat: 1, name: 'Player' })
  player.send({ t: 'bots' })
  await begun(player)
  await playForBots(player)
  player.send({ t: 'resign' })
  await player.until((v) => v.game.over)
  player.send({ t: 'ready' })
  await begun(player)
  player.send({ t: 'resign' })
  await player.until((v) => v.game.over)
  // Bots don't play on alone, and make room for people.
  player.send({ t: 'leave' })
  await player.until((v) => v.you === null)
  assert(player.view.game.over)
  player.send({ t: 'sit', seat: 2, name: 'Player' })
  await player.until((v) => v.you === 2)
  assert(player.view.game.over && !player.view.seats[1])
  player.send({ t: 'seatBot', seat: 1, on: true })
  await player.until((v) => v.you === 2 && !v.game.over && v.seats[1].bot)
  player.ws.close()
  console.log('Practice with bots: OK')
}

/** Two friends, with bots as a partner or as opponents. */
async function mixed() {
  const code = newCode()
  const [a, b] = await Promise.all([0, 1].map((i) => join(code, `mixed-${i}-${code}-secret`)))
  const bots = (v) => v.seats.map((s) => Boolean(s?.bot))
  b.send({ t: 'seatBot', seat: 1, on: true })
  await b.until((v) => v.refused) // Not before sitting down
  a.send({ t: 'sit', seat: 0, name: 'A' })
  a.send({ t: 'seatBot', seat: 3, on: true })
  await a.until((v) => v.seats[3]?.bot)
  a.send({ t: 'seatBot', seat: 3, on: false })
  await a.until((v) => !v.seats[3])
  b.send({ t: 'sit', seat: 3, name: 'B' })
  await a.until((v) => v.seats[3]?.name === 'B')
  a.send({ t: 'seatBot', seat: 3, on: true })
  await a.until((v) => v.refused) // Not in a person's place
  a.send({ t: 'seatBot', seat: 1, on: true })
  await a.until((v) => v.seats[1]?.bot)
  assert.equal(a.view.game, null)
  a.send({ t: 'seatBot', seat: 2, on: true })
  await begun(a)
  assert.deepEqual(bots(a.view), [false, true, true, false])
  a.send({ t: 'move', move: 'e2e4' })
  await b.until((v) => v.game.tables[0].last === 'e2e4')
  a.send({ t: 'resign' })
  await a.until((v) => v.game.over)
  assert(a.view.seats.every((s) => s.change === undefined))

  // In a practice room, the bots wait for a friend who is still choosing a seat.
  a.send({ t: 'seatBot', seat: 2, on: false })
  b.send({ t: 'leave' })
  await a.until((v) => !v.seats[2] && !v.seats[3])
  a.send({ t: 'ready' })
  a.send({ t: 'bots' })
  await a.until((v) => v.seats[0].ready)
  assert(a.view.game.over && !a.view.seats[2])
  b.send({ t: 'sit', seat: 3, name: 'B' })
  await a.until((v) => !v.game.over)
  assert.deepEqual(bots(a.view), [false, true, true, false])

  // Whoever stands up and sits elsewhere finds the old seat free, and not taken by a bot.
  a.send({ t: 'resign' })
  await a.until((v) => v.game.over)
  b.send({ t: 'ready' })
  a.send({ t: 'leave' })
  a.send({ t: 'sit', seat: 2, name: 'A' })
  await a.until((v) => v.you === 2)
  assert(a.view.game.over && !a.view.seats[0])
  a.send({ t: 'seatBot', seat: 0, on: true })
  await a.until((v) => !v.game.over)
  ;[a, b].forEach((p) => p.ws.close())
  console.log('Friends with bots: OK')
}

// Alone, so no other game is counted meanwhile.
if (server.includes('localhost')) await stats()
// Not on the real site, where it would take the place of people waiting.
await Promise.all([match(), practice(), mixed(), server.includes('localhost') && lobby(), process.argv[2] === 'timeout' && timeout()])
