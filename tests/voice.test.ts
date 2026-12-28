import { afterEach, expect, test, vi } from 'vitest'
import { makeVoice } from '../src/voice'
import type { Voice } from '../src/rules'

afterEach(() => (vi.useRealTimers(), vi.unstubAllGlobals()))

/** A connection that finds its first route after a while, and never finishes looking. */
const slow = (firstRouteMs: number) => class extends EventTarget {
  connectionState = 'new'
  iceGatheringState = 'gathering'
  signalingState = 'stable'
  localDescription = { type: 'offer', sdp: 'v=0' }
  addTrack() {}
  close() {}
  async setLocalDescription() {
    setTimeout(() => {
      this.localDescription.sdp += '\r\na=candidate:1'
      this.dispatchEvent(Object.assign(new Event('icecandidate'), { candidate: { candidate: 'candidate:1' } }))
    }, firstRouteMs)
  }
}

test.each([[300, 2000], [5000, 5000]])('with a first route after %i ms, the offer leaves after %i ms and has it', async (firstRouteMs, leavesMs) => {
  vi.useFakeTimers()
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('Audio', class {})
  vi.stubGlobal('RTCPeerConnection', slow(firstRouteMs))
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } })
  const sent: Voice[] = []
  const voice = makeVoice({ send: (v) => sent.push(v), calls: () => true, change() {}, problem() {} })
  await voice.start()
  void voice.hear({ on: true, ice: [{ urls: ['turn:relay'] }] })
  const offer = () => sent.find((v) => v.offer)?.offer
  await vi.advanceTimersByTimeAsync(leavesMs - 100)
  expect(offer()).toBeUndefined()
  await vi.advanceTimersByTimeAsync(200)
  expect(offer()).toContain('a=candidate')
  voice.stop()
})
