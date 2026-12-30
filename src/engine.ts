/** Fairy-Stockfish, a very strong engine that knows dropped pieces. It searches in a worker, so the page stays smooth. */
import scriptUrl from 'fairy-stockfish-nnue.wasm/stockfish.js?url&no-inline'
import wasmUrl from 'fairy-stockfish-nnue.wasm/stockfish.wasm?url&no-inline'
import workerUrl from 'fairy-stockfish-nnue.wasm/stockfish.worker.js?url&no-inline'
import type { Seat } from './rules'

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
let last: Promise<unknown> = Promise.resolve()
let answer = (_line: string) => {}

async function load(): Promise<Engine> {
  if (!crossOriginIsolated) throw new Error('No shared memory for the engine')
  await new Promise((ok, fail) => document.head.append(Object.assign(document.createElement('script'), { src: scriptUrl, onload: ok, onerror: fail })))
  const loaded = await Stockfish!({ wasmMemory: engineMemory(), locateFile: (file: string) => (file.endsWith('.wasm') ? wasmUrl : workerUrl) })
  loaded.addMessageListener((line) => line.startsWith('bestmove') && answer(line))
  prepare(loaded)
  return loaded
}

/** Fetches the engine ahead of the game. A failed try stays failed until the page reloads. */
export const wakeEngine = () => (engine ??= load())

/** How well the engine plays, from 0 to 20. Only the bot that partners ACE plays its best. */
export const LEVEL = { ordinary: 10, strong: 20 }

/** Starts a search of this many milliseconds. */
export function search(engine: Pick<Engine, 'postMessage'>, fen: string, pockets: readonly [string, string], ms: number, level: number) {
  engine.postMessage(`setoption name Skill Level value ${level}`)
  engine.postMessage(`position fen ${withPockets(fen, pockets)}`)
  engine.postMessage(`go movetime ${ms}`)
}

/** Each seat's newest question, and the seat the engine is thinking for. */
const newest = new Map<Seat, object>()
let thinkingFor: Seat | undefined

/** The best move found in this many milliseconds. Bots take turns with the engine. Asking again for a seat drops its last question. */
export function engineMove(seat: Seat, fen: string, pockets: readonly [string, string], ms: number, level: number): Promise<string | null> {
  const question = {}
  newest.set(seat, question)
  if (thinkingFor === seat) void engine?.then((e) => e.postMessage('stop'), () => {})
  const next = last.then(async () => {
    const e = await wakeEngine()
    if (newest.get(seat) !== question) return null
    thinkingFor = seat
    const line = await new Promise<string>((resolve) => {
      answer = resolve
      search(e, fen, pockets, ms, level)
    })
    thinkingFor = undefined
    return moveFrom(line)
  })
  last = next.catch(() => {})
  return next
}
