import { emptyFinance, type SiteInput } from '@mmg/schema'
import { describe, expect, test } from 'vitest'
import { type Areas, differ, feasibility, generate, type Point, strengths } from '../index.ts'

const site = (points: Point[], usage: SiteInput['usage'] = 'residential', rules: Partial<SiteInput['rules']> = {}): SiteInput => ({
  points, sides: points.map((_, i) => ({ street: i === 0, streetWidth: i ? null : 12, setback: i ? 2 : 3 })), statedArea: null, north: 0, usage,
  rules: { coverage: 65, far: null, maxFloors: 5, maxHeight: 18, groundHeight: 4, floorHeight: 3, areaPerParking: 150, source: 'test', notes: '', ...rules },
})
const plots: [string, Point[]][] = [
  ['rectangle', [[0, 0], [25, 0], [25, 32], [0, 32]]], ['wide', [[0, 0], [45, 0], [45, 24], [0, 24]]], ['L', [[0, 0], [36, 0], [36, 20], [20, 20], [20, 38], [0, 38]]],
  ['trapezium', [[0, 0], [38, 0], [30, 28], [3, 26]]], ['pentagon', [[0, 0], [30, -4], [40, 18], [20, 34], [-4, 20]]],
]
describe('generator', () => {
  for (const [name, p] of plots) test(`${name}: four distinct designs inside every limit`, () => {
    for (const usage of ['residential', 'mixed'] as const) {
      const g = generate(site(p, usage))
      expect(g.map(x => x.strategy)).toEqual(['max', 'premium', 'usage', 'court'])
      for (const x of g) expect(x.model.issues.filter(i => i.level !== 'check'), `${x.strategy} ${usage}`).toEqual([])
      g.forEach((a, i) => g.slice(i + 1).forEach(b => expect(differ(a.model, b.model)).toBe(true)))
      for (const x of g) expect(x.model.issues.map(i => i.code), x.strategy).not.toContain('thin_neck')
      const nsa = g.map(x => x.model.areas.nsa)
      expect(nsa[0]).toBeGreaterThan(Math.max(...nsa) * 0.99) // the first strategy is about sellable area
    }
  })
  test('same plot, same answer; no land, no designs', () => {
    const s = site(plots[0][1])
    expect(generate(s).map(x => x.building)).toEqual(generate(s).map(x => x.building))
    expect(generate({ ...s, sides: s.sides.map(x => ({ ...x, setback: 20 })) })).toEqual([])
  })
  test('strengths name the best and the worst', () => {
    const m = generate(site(plots[0][1])).map(x => x.model), s = strengths(m)
    expect(s[0].best).toContain('nsa'); expect(s.flatMap(x => x.best).filter(k => k === 'unitSize').length).toBeGreaterThan(0)
  })
})

describe('feasibility by hand', () => {
  const areas: Areas = { footprint: 600, coverage: 100, gfa: 3000, basement: 1000, bua: 4000, nsa: 2500, efficiency: 0.83, far: 5, height: 16, units: 20, shops: 2, parking: 30, parkingNeeded: null }
  const input = (v: object) => ({ ...emptyFinance(), values: { ...emptyFinance().values, ...v } })
  const all = { land: 20e6, buildAbove: 10000, buildBelow: 12000, finishing: 2000, contingency: 5, design: 4, marketing: 3, other: 1e6, priceUnit: 40000, priceShop: 90000, priceSpace: 300000 }
  test('every line and total', () => {
    const r = feasibility(areas, { units: 2300, shops: 200 }, input(all))
    // works 30 + 12 + 5 = 47 M. Reserve 2.35 M, design 1.88 M. Revenue 92 + 18 + 9 = 119 M. Marketing 3.57 M
    expect(r.construction).toBeCloseTo(49.35e6, 2); expect(r.revenue).toBeCloseTo(119e6, 2); expect(r.cost).toBeCloseTo(20e6 + 49.35e6 + 1.88e6 + 3.57e6 + 1e6, 2)
    expect(r.profit).toBeCloseTo(43.2e6, 2); expect(r.margin).toBeCloseTo(43.2 / 119 * 100, 6); expect(r.costPerBuilt).toBeCloseTo(12337.5, 4); expect(r.missing).toEqual([])
    expect(r.lines.reduce((t, l) => t + (l.key.startsWith('price') ? l.amount! : -l.amount!), 0)).toBeCloseTo(r.profit!, 2)
  })
  test('a missing price gives no profit instead of a wrong one, and zero is not missing', () => {
    const r = feasibility(areas, { units: 2300, shops: 200 }, input({ ...all, priceShop: null, other: 0 }))
    expect(r).toMatchObject({ revenue: null, profit: null, margin: null, missing: ['priceShop'] }); expect(r.construction).toBeCloseTo(49.35e6, 2)
    expect(feasibility({ ...areas, shops: 0 }, { units: 2300, shops: 0 }, input({ ...all, priceShop: null })).missing).toEqual([])
  })
})
