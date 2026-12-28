import type { Lobby } from './lobby'
import type { Room } from './index'

export interface Env {
  ROOMS: DurableObjectNamespace<Room>
  LOBBY: DurableObjectNamespace<Lobby>
  /** Secrets for Cloudflare's relay, which carries voices. Without them there is no voice chat. */
  TURN_KEY_ID?: string
  TURN_KEY_API_TOKEN?: string
  /** Only for `npm start`: connects voices without the relay, which shows partners each other's address. */
  VOICE_DIRECT?: string
  /** Secret that opens /stats. Without it there is no such page. */
  STATS_KEY?: string
}

/** Phones send a ping every 4 seconds. One that stopped is asleep or gone. */
export const SILENT_MS = 15_000

/** Opens a connection that lets the object sleep while nobody says anything. */
export function accept(ctx: DurableObjectState, most: number): Response {
  if (ctx.getWebSockets().length >= most) return new Response('Full', { status: 429 })
  const { 0: client, 1: server } = new WebSocketPair()
  ctx.acceptWebSocket(server)
  return new Response(null, { status: 101, webSocket: client })
}

const MAX_LENGTH = 200
/** Descriptions of a voice connection are long. */
const MAX_VOICE_LENGTH = 10_000

/** What a phone sent, or null after closing the connection because it makes no sense. */
export function read(ws: WebSocket, data: string | ArrayBuffer): Record<string, unknown> | null {
  try {
    if (typeof data === 'string' && data.length <= MAX_VOICE_LENGTH) {
      const message = Object(JSON.parse(data))
      if (data.length <= MAX_LENGTH || message.t === 'voice') return message
    }
  } catch {
    // Closed below.
  }
  ws.close(1008, 'Bad message')
  return null
}
