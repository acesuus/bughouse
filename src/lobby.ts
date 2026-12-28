/** What the phones and the server share for finding players and rating them. */

/** Someone `away` only sees their own profile. Someone `busy` sees who is online while they fill their own match. */
export const STATES = ['away', 'online', 'waiting', 'busy'] as const
export type LobbyState = (typeof STATES)[number]

export interface Profile {
  rating: number
  won: number
  lost: number
}

export interface Player {
  /** Lets others invite this player. It is not their secret. */
  id: string
  name: string
  rating: number
  waiting: boolean
}

/** What the server tells a phone outside a match. Each message has only what is new. */
export interface LobbyNews {
  you?: Profile
  players?: Player[]
  /** How many are waiting for a match, you included. */
  waiting?: number
  /** The room of the match that was found. */
  match?: string
  invite?: { id: string; name: string; room: string }
}

export const NEW_PROFILE: Readonly<Profile> = { rating: 1500, won: 0, lost: 0 }
export const LOWEST_RATING = 100
/** After this long bots take the empty seats of a match. */
export const BOTS_AFTER_MS = 20_000

/** Elo between the averages of the two teams. The winners gain this and the losers lose it. */
export function ratingChange(winners: number[], losers: number[]): number {
  const average = (ratings: number[]) => ratings.reduce((a, b) => a + b, 0) / ratings.length
  const expected = 1 / (1 + 10 ** ((average(losers) - average(winners)) / 400))
  return Math.max(1, Math.round(32 * (1 - expected)))
}

export const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (n) => (n % 36).toString(36)).join('')
