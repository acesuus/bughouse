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

await Promise.all([match(), process.argv[2] === 'timeout' && timeout()])
