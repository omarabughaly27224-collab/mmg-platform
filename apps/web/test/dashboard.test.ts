import { expect, test } from 'vitest'
import { total } from '../src/dashboard.tsx'
test('a dashboard total adds what is known and counts what is not', () => {
  const rows = [{ v: 100 }, { v: null }, { v: 0 }, { v: undefined }, { v: 50.5 }]
  expect(total(rows, r => r.v)).toEqual({ sum: 150.5, missing: 2, count: 3 })
})
