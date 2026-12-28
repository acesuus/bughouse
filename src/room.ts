import type { Rules, Seat, View } from './rules'

type Message = { t: 'sit'; seat: Seat; name: string } | { t: 'leave' | 'ready' | 'resign' } | { t: 'move'; move: string } | { t: 'rule'; rule: keyof Rules; on: boolean }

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

export const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (n) => (n % 36).toString(36)).join('')

/** Proves to the server that a seat is yours, also after a reload. */
function token(): string {
  const saved = localStorage.getItem(TOKEN)
  if (saved) return saved
  const made = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('')
  localStorage.setItem(TOKEN, made)
  return made
}

/** Joins a room and stays in it. `onView` gets null while the connection is down. */
export function joinRoom(code: string, onView: (view: View | null) => void) {
  let ws: WebSocket
  let heard = 0
  let left = false
  let retry = 0

  function connect() {
    clearTimeout(retry)
    heard = Date.now()
    const socket = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/room/${code}`)
    ws = socket
    socket.onopen = () => socket.send(JSON.stringify({ t: 'hello', token: token() }))
    socket.onmessage = (event) => {
      if (socket !== ws) return
      heard = Date.now()
      if (event.data !== 'pong') onView(JSON.parse(event.data as string) as View)
    }
    socket.onclose = () => socket === ws && lost()
  }
  function lost() {
    if (left) return
    ws.onclose = null
    ws.close()
    onView(null)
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
    send(message: Message): boolean {
      if (ws.readyState !== WebSocket.OPEN) return false
      ws.send(JSON.stringify(message))
      return true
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
