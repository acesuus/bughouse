/** Short sounds and, where the phone allows it, vibration. Made here, so there are no files to load. */
const QUIET = 'bughouse-quiet'
export const isQuiet = () => localStorage.getItem(QUIET) === '1'
export const setQuiet = (quiet: boolean) => (quiet ? localStorage.setItem(QUIET, '1') : localStorage.removeItem(QUIET))

/** Notes as [pitch in Hz, start in seconds], and how the phone vibrates in milliseconds. */
const CUES = {
  moved: { notes: [[300, 0]], buzz: [] },
  yourMove: { notes: [[440, 0]], buzz: [25] },
  piece: { notes: [[660, 0], [880, 0.07]], buzz: [15, 40, 15] },
  message: { notes: [[784, 0], [1047, 0.1], [784, 0.2]], buzz: [40, 60, 40] },
  count: { notes: [[523, 0]], buzz: [] },
  start: { notes: [[523, 0], [784, 0.12]], buzz: [60] },
  low: { notes: [[988, 0], [988, 0.16], [988, 0.32]], buzz: [80, 60, 80] },
  won: { notes: [[523, 0], [659, 0.12], [784, 0.24], [1047, 0.36], [1319, 0.5], [1568, 0.5]], buzz: [60, 50, 60, 50, 160] },
  lost: { notes: [[392, 0], [330, 0.16], [262, 0.32]], buzz: [120] },
} as const

let context: AudioContext | undefined

let talking = false

/** An iPhone needs to know before the microphone is used, or it keeps it silent. */
export function setTalking(on: boolean) {
  talking = on
  setSession()
}

function setSession() {
  // Leaves the player's music on, and follows the silent switch.
  const session = (navigator as { audioSession?: { type: string } }).audioSession
  if (session) session.type = talking ? 'play-and-record' : 'ambient'
}

/** Browsers only allow sound after a touch, and iPhones stop it again when the app was away. */
export function allowSound() {
  if (isQuiet()) return
  setSession()
  context ??= new AudioContext()
  if (context.state !== 'running') void context.resume().catch(() => {})
}

export function cue(name: keyof typeof CUES) {
  if (isQuiet() || document.hidden) return
  const { notes, buzz } = CUES[name]
  if (buzz.length) navigator.vibrate?.([...buzz])
  if (context?.state !== 'running') return
  for (const [pitch, start] of notes) {
    const at = context.currentTime + start
    const tone = new OscillatorNode(context, { type: 'triangle', frequency: pitch })
    const volume = new GainNode(context, { gain: 0 })
    volume.gain.setValueAtTime(0, at)
    volume.gain.linearRampToValueAtTime(0.22, at + 0.005)
    volume.gain.exponentialRampToValueAtTime(0.001, at + 0.14)
    tone.connect(volume).connect(context.destination)
    tone.start(at)
    tone.stop(at + 0.15)
  }
}
