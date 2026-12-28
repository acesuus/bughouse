import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, test, vi } from 'vitest'
import { Stats, statsPage } from '../server/stats'

const open = () => {
  const db = new DatabaseSync(':memory:')
  return new Stats({ exec: (text: string, ...values: string[]) => db.prepare(text).all(...values) } as never)
}
afterEach(() => vi.useRealTimers())

test('counts each browser once a day, and players who come back on a later day', () => {
  vi.useFakeTimers({ now: new Date('2026-12-28T10:00:00Z') })
  const stats = open()
  for (const token of ['ana', 'ana', 'ben', 'cleo']) stats.visit(token)
  stats.start(['ana', 'ben'])
  stats.start(['ana'])
  stats.finish()
  expect(stats.days()).toEqual([{ day: '2026-12-28', visitors: 3, started: 2, finished: 1, together: 1, returned: 0 }])

  vi.setSystemTime(new Date('2026-12-30T10:00:00Z'))
  stats.visit('ben') // Looked, but didn't play
  stats.start(['ana', 'cleo']) // Only Ana had played before
  stats.start(['ana', 'cleo'])
  expect(stats.days()[0]).toEqual({ day: '2026-12-30', visitors: 3, started: 2, finished: 0, together: 2, returned: 1 })
  expect(stats.days()).toHaveLength(2)
})

test('the page shows today apart from earlier days', () => {
  vi.useFakeTimers({ now: new Date('2026-12-30T10:00:00Z') })
  const page = statsPage([{ day: '2026-12-28', visitors: 41, started: 9, finished: 7, together: 4, returned: 2 }])
  expect(page).toContain('data-stat="visitors">0<')
  expect(page).toContain('Dec 28</th><td>41</td><td>9</td><td>7</td><td>4</td><td>2</td>')
})
