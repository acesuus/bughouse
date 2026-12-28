import type { LobbyNews, LobbyState } from './lobby'
import type { Rules, Saying, Seat, View, Voice } from './rules'

type Message = { t: 'sit'; seat: Seat; name: string } | { t: 'leave' | 'ready' | 'resign' | 'bots' } | { t: 'seatBot'; seat: Seat; on: boolean } | { t: 'bot'; seat: Seat; fen: string; move: string } | { t: 'move'; move: string } | { t: 'say'; what: Saying } | ({ t: 'voice' } & Voice) | { t: 'rule'; rule: keyof Rules; on: boolean }

const TOKEN = 'bughouse-token'
const NAME = 'bughouse-name'
const MATCH = 'bughouse-match'
export const loadName = () => localStorage.getItem(NAME) ?? ''
export const saveName = (name: string) => localStorage.setItem(NAME, name)

/** The match you are in, so the installed app can go back to it. It has no address bar to keep the link. */
export const saveMatch = (code: string) => localStorage.setItem(MATCH, `${code} ${Date.now()}`)
export const clearMatch = () => localStorage.removeItem(MATCH)
export function loadMatch(): string | null {
  const [code, at] = (localStorage.getItem(MATCH) ?? '').split(' ')
  return code && Date.now() - Number(at) < 60 * 60_000 ? code : null
}

/** Proves to the server that a seat and a rating are yours, also after a reload. */
function token(): string {
  const saved = localStorage.getItem(TOKEN)
  if (saved) return saved
  const made = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('')
  localStorage.setItem(TOKEN, made)
  return made
}

/** Joins a room and stays in it. `onView` gets null while the connection is down. */
export const joinRoom = (code: string, onView: (view: View | null) => void) => stay<View, Message>(`/room/${code}`, () => ({}), onView)

/** Stays in the lobby. `about` says who you are and what you are doing there. */
export const joinLobby = (about: () => { name: string; state: LobbyState }, onNews: (news: LobbyNews | null) => void) =>
  stay<LobbyNews, { t: 'invite'; to: string; room: string }>('/lobby', about, onNews)

function stay<News, Sent>(path: string, about: () => object, onNews: (news: News | null) => void) {
  let ws: WebSocket
  let heard = 0
  let left = false
  let retry = 0

  const hello = () => ws.send(JSON.stringify({ t: 'hello', token: token(), ...about() }))

  function connect() {
    clearTimeout(retry)
    heard = Date.now()
    const socket = new WebSocket(`${location.origin.replace(/^http/, 'ws')}${path}`)
    ws = socket
    socket.onopen = hello
    socket.onmessage = (event) => {
      if (socket !== ws) return
      heard = Date.now()
      if (event.data !== 'pong') onNews(JSON.parse(event.data as string) as News)
    }
    socket.onclose = () => socket === ws && lost()
  }
  function lost() {
    if (left) return
    ws.onclose = null
    ws.close()
    onNews(null)
    clearTimeout(retry)
    retry = window.setTimeout(connect, 1000)
  }
  /** A phone that changes networks may never hear that its connection is gone, so it asks. */
  const beat = setInterval(() => {
    if (ws.readyState === WebSocket.OPEN) ws.send('ping')
    if (ws.readyState <= WebSocket.OPEN && Date.now() - heard > 9000) lost()
  }, 4000)
  const back = () => !document.hidden && ws.readyState === WebSocket.OPEN && ws.send('ping')
  document.addEventListener('visibilitychange', back)
  connect()

  return {
    /** False when there is no connection. */
    send(message: Sent): boolean {
      if (ws.readyState !== WebSocket.OPEN) return false
      ws.send(JSON.stringify(message))
      return true
    },
    /** Says hello again, after a change in who you are or what you are doing. */
    update() {
      if (ws.readyState === WebSocket.OPEN) hello()
    },
    leave() {
      left = true
      clearInterval(beat)
      clearTimeout(retry)
      document.removeEventListener('visibilitychange', back)
      ws.close()
    },
  }
}
