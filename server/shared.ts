import type { Lobby } from './lobby'
import type { Room } from './index'

export interface Env {
  ROOMS: DurableObjectNamespace<Room>
  LOBBY: DurableObjectNamespace<Lobby>
}

/** Opens a connection that lets the object sleep while nobody says anything. */
export function accept(ctx: DurableObjectState, most: number): Response {
  if (ctx.getWebSockets().length >= most) return new Response('Full', { status: 429 })
  const { 0: client, 1: server } = new WebSocketPair()
  ctx.acceptWebSocket(server)
  return new Response(null, { status: 101, webSocket: client })
}

/** What a phone sent, or null after closing the connection because it makes no sense. */
export function read(ws: WebSocket, data: string | ArrayBuffer): Record<string, unknown> | null {
  try {
    if (typeof data === 'string' && data.length <= 200) return Object(JSON.parse(data))
  } catch {
    // Closed below.
  }
  ws.close(1008, 'Bad message')
  return null
}
