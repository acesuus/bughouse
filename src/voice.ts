/** Voice chat between two partners. Both have to turn it on, and either one ends it for both. */
import type { Voice } from './rules'

/** How often a player who waits says so again. That gets through a reload or a lost connection. */
const AGAIN_MS = 3000
const GIVE_UP_MS = 10_000

/** `asked` is when only the partner has turned it on, `waiting` when only you have, or while connecting. */
export type VoiceState = 'off' | 'asked' | 'waiting' | 'on'
type Problem = 'blocked' | 'no-mic' | 'unavailable'

export const canTalk = () => Boolean(navigator.mediaDevices && window.RTCPeerConnection)

/** `calls` is true for the one of the two who starts the connection. */
export function makeVoice(on: { send(voice: Voice): void; calls(): boolean; change(state: VoiceState): void; problem(why: Problem): void }) {
  let mic: MediaStream | null = null
  let link: RTCPeerConnection | null = null
  /** When the link last changed. */
  let since = 0
  let again = 0
  let asking = 0
  /** From your tap until voice ends, also while the browser asks for the microphone. */
  let wanted = false
  /** Goes up when voice is turned on or off, to notice that while the browser asks for the microphone. */
  let turn = 0
  let told: VoiceState = 'off'
  const speaker = new Audio()
  speaker.autoplay = true

  const linked = () => link?.connectionState === 'connected'
  function tell() {
    const state = linked() ? 'on' : wanted ? 'waiting' : asking ? 'asked' : 'off'
    if (state !== told) on.change(told = state)
  }

  function unlink() {
    link?.close()
    link = null
    speaker.srcObject = null
  }

  function forget() {
    clearTimeout(asking)
    asking = 0
  }

  async function start() {
    const mine = ++turn
    wanted = true
    tell()
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
    } catch (error) {
      if (mine !== turn) return
      stop()
      return on.problem((error as Error).name === 'NotAllowedError' ? 'blocked' : 'no-mic')
    }
    if (mine !== turn) return stream.getTracks().forEach((t) => t.stop())
    mic = stream
    // The phone took the microphone away, for a call for example.
    stream.getTracks().forEach((t) => (t.onended = () => mic === stream && stop()))
    on.send({ on: true })
    again = window.setInterval(() => {
      if (linked()) return
      if (link && Date.now() - since > GIVE_UP_MS) unlink()
      if (!link) on.send({ on: true })
    }, AGAIN_MS)
  }

  /** Lets go of the microphone and the partner. */
  function stop(say = true) {
    turn++
    wanted = false
    clearInterval(again)
    if (mic && say) on.send({ on: false })
    mic?.getTracks().forEach((t) => t.stop())
    mic = null
    unlink()
    forget()
    tell()
  }

  function open(ice: RTCIceServer[]): RTCPeerConnection {
    unlink()
    // Through the relay only, so partners never learn each other's address.
    const made = link = new RTCPeerConnection({ iceServers: ice, iceTransportPolicy: ice.length ? 'relay' : 'all' })
    since = Date.now()
    for (const track of mic!.getTracks()) made.addTrack(track, mic!)
    made.ontrack = ({ track }) => {
      speaker.srcObject = new MediaStream([track])
      void speaker.play().catch(() => {})
    }
    made.onconnectionstatechange = () => {
      if (made !== link) return
      since = Date.now()
      if (made.connectionState === 'failed') unlink()
      if (linked()) forget()
      tell()
    }
    return made
  }

  /** Sends this side of the connection in one message, once the ways to reach it are known. */
  async function describe(made: RTCPeerConnection) {
    await made.setLocalDescription()
    if (made.iceGatheringState !== 'complete') await new Promise<void>((done) => {
      made.addEventListener('icegatheringstatechange', () => made.iceGatheringState === 'complete' && done())
      // On a slow connection the first way can take longer. Without any, the partner could never connect.
      const found = new Promise<void>((yes) => made.addEventListener('icecandidate', (e) => e.candidate?.candidate && yes()))
      setTimeout(() => found.then(done), 2000)
    })
    if (made !== link) return
    const { type, sdp } = made.localDescription!
    on.send(type === 'offer' ? { offer: sdp } : { answer: sdp })
  }

  /** Something the partner's phone sent. */
  async function hear({ on: wants, offer, answer, ice }: Voice) {
    if (wants === false) return stop(false)
    if (!mic) {
      if (!wants) return
      forget()
      asking = window.setTimeout(() => (forget(), tell()), AGAIN_MS * 2)
      return tell()
    }
    try {
      if (answer) {
        if (link?.signalingState === 'have-local-offer') await link.setRemoteDescription({ type: 'answer', sdp: answer })
        return
      }
      // Still connecting, or their message crossed ours.
      if (wants && link && (!linked() || Date.now() - since < 2000)) return
      if (wants && !on.calls()) {
        unlink()
        tell()
        return on.send({ on: true })
      }
      if (!ice) {
        stop()
        return on.problem('unavailable')
      }
      const made = open(ice)
      if (offer) await made.setRemoteDescription({ type: 'offer', sdp: offer })
      await describe(made)
      tell()
    } catch (error) {
      // Tried again soon, because nobody is linked.
      console.error(error)
      unlink()
      tell()
    }
  }

  return { start, stop, hear, isOn: () => wanted }
}
