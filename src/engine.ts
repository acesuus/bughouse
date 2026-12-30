/** Fairy-Stockfish, a very strong engine that knows dropped pieces. It searches in a worker, so the page stays smooth. */
import scriptUrl from 'fairy-stockfish-nnue.wasm/stockfish.js?url&no-inline'
import wasmUrl from 'fairy-stockfish-nnue.wasm/stockfish.wasm?url&no-inline'
import workerUrl from 'fairy-stockfish-nnue.wasm/stockfish.worker.js?url&no-inline'
import type { Seat } from './rules'
import { teamMove, type Ask, type Board, type Wish } from './team'

interface Engine {
  FS: { writeFile(path: string, text: string): void }
  postMessage(command: string): void
  addMessageListener(listener: (line: string) => void): void
}
declare global {
  var Stockfish: ((options: object) => Promise<Engine>) | undefined
}

/** The position with the pieces both players can drop, as the engine reads it. */
export const withPockets = (fen: string, [white, black]: readonly [string, string]) => fen.replace(' ', `[${white.toUpperCase()}${black}] `)

/** The engine's answer as a move the server knows, or null when it has none. */
export function moveFrom(line: string): string | null {
  const move = line.split(' ')[1]
  return move && move !== '(none)' ? move : null
}

/** Its own bughouse gives pieces away, hoping for ones the partner may send. Here it only counts on what it holds. */
export function prepare(engine: Engine) {
  engine.FS.writeFile('/variants.ini', '[bug:crazyhouse]\ncapturesToHand = false\n')
  for (const [name, value] of [['VariantPath', '/variants.ini'], ['UCI_Variant', 'bug'], ['Threads', 1], ['Hash', 16], ['Use NNUE', false]]) {
    engine.postMessage(`setoption name ${name} value ${value}`)
  }
}

/** At most 256 MB. Its own limit of 2 GB is more than iPhones allow. */
export const engineMemory = () => new WebAssembly.Memory({ initial: 2048, maximum: 4096, shared: true })

let engine: Promise<Engine> | undefined
export let engineReady = false
let last: Promise<unknown> = Promise.resolve()
const lines = { heard: (_line: string) => {} }

async function load(): Promise<Engine> {
  if (!crossOriginIsolated) throw new Error('No shared memory for the engine')
  await new Promise((ok, fail) => document.head.append(Object.assign(document.createElement('script'), { src: scriptUrl, onload: ok, onerror: fail })))
  const loaded = await Stockfish!({ wasmMemory: engineMemory(), locateFile: (file: string) => (file.endsWith('.wasm') ? wasmUrl : workerUrl) })
  loaded.addMessageListener((line) => lines.heard(line))
  prepare(loaded)
  engineReady = true
  return loaded
}

/** Fetches the engine ahead of the game. A failed try stays failed until the page reloads. */
export const wakeEngine = () => (engine ??= load())

/** Asks the engine for its best moves and the chance to win after each. */
export const asker = (engine: Pick<Engine, 'postMessage'>, lines: { heard: (line: string) => void }): Ask => (fen, pockets, ms, choices, only) =>
  new Promise((resolve) => {
    // By their place in the list. A deeper round of the search takes the place of the last one.
    const found: { move: string; chance: number }[] = []
    lines.heard = (line) => {
      if (line.startsWith('bestmove')) {
        const move = moveFrom(line)
        return resolve(choices > 1 || !move ? found.filter((m, i) => m && found.findIndex((o) => o?.move === m.move) === i) : [{ move, chance: found[0]?.chance ?? 0.5 }])
      }
      const [, place, kind, score, move] = / multipv (\d+) score (cp|mate) (-?\d+) .*?pv (\S+)/.exec(line) ?? []
      if (!move || / (lower|upper)bound /.test(line)) return
      const value = Number(score)
      found[Number(place) - 1] = { move, chance: kind === 'mate' ? (value > 0 ? 1 : 0) : 1 / (1 + 10 ** (-value / 400)) }
    }
    engine.postMessage(`setoption name MultiPV value ${choices}`)
    engine.postMessage(`position fen ${withPockets(fen, pockets)}`)
    engine.postMessage(`go movetime ${ms}${only ? ` searchmoves ${only.join(' ')}` : ''}`)
  })

/** Each seat's newest question, and the seat the engine is thinking for. */
const newest = new Map<Seat, object>()
let thinkingFor: Seat | undefined

/** The best move for the team found in this many milliseconds. Bots take turns with the engine. Asking again for a seat drops its last question. */
export function engineMove(seat: Seat, mine: Board, other: Board, ms: number, wish?: Wish): Promise<string | null> {
  const question = {}
  newest.set(seat, question)
  if (thinkingFor === seat) void engine?.then((e) => e.postMessage('stop'), () => {})
  const next = last.then(async () => {
    const ask = asker(await wakeEngine(), lines)
    thinkingFor = seat
    try {
      return await teamMove((...asked) => (newest.get(seat) === question ? ask(...asked) : Promise.resolve([])), mine, other, ms, wish)
    } finally {
      thinkingFor = undefined
    }
  })
  last = next.catch(() => {})
  return next
}
