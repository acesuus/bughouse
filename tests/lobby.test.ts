import { expect, test } from 'vitest'
import { newCode, ratingChange } from '../src/lobby'

test('beating a stronger team is worth more', () => {
  expect(ratingChange([1200, 1200], [1200, 1200])).toBe(16)
  expect(ratingChange([1000, 1200], [1500, 1500])).toBe(29)
  expect(ratingChange([1500, 1500], [1000, 1200])).toBe(3)
  expect(ratingChange([2800, 2800], [100, 100])).toBe(1)
})

test('room codes fit the address the server accepts', () => {
  expect(newCode()).toMatch(/^[a-z0-9]{10}$/)
})
