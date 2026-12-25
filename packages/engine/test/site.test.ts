import type { SiteInput } from '@mmg/schema'
import { describe, expect, test } from 'vitest'
import { analyseSite, buildableLand, type Point } from '../site.ts'

const L: Point[] = [[0, 0], [30, 0], [30, 15], [15, 15], [15, 30], [0, 30]]
const site = (points: Point[], setbacks: number[] | number = 0, rules: Partial<SiteInput['rules']> = {}, more: Partial<SiteInput> = {}): SiteInput => ({
  points, sides: points.map((_, i) => ({ street: i === 0, streetWidth: i === 0 ? 12 : null, setback: typeof setbacks === 'number' ? setbacks : setbacks[i] })),
  statedArea: null, north: 0, usage: 'residential',
  rules: { coverage: null, far: null, maxFloors: null, maxHeight: null, groundHeight: 4, floorHeight: 3, areaPerParking: null, source: 'test', notes: '', ...rules }, ...more,
})
const rect = (w: number, d: number): Point[] => [[0, 0], [w, 0], [w, d], [0, d]]
const codes = (i: SiteInput) => analyseSite(i).issues.map(x => x.code)
const ringArea = (q: Point[]) => q.reduce((s, [x, y], i) => { const [a, b] = q[(i + 1) % q.length]; return s + x * b - a * y }, 0) / 2
const polygon = (n: number, r: number): Point[] => Array.from({ length: n }, (_, i) => [r * Math.cos(2 * Math.PI * i / n), r * Math.sin(2 * Math.PI * i / n)])

describe('area after setbacks, against hand calculations', () => {
  const cases: [string, Point[], number[] | number, number, number][] = [
    ['rectangle 20 x 30, front 4', rect(20, 30), [4, 0, 0, 0], 600, 20 * 26],
    ['rectangle, different on every side', rect(20, 30), [4, 2, 3, 1], 600, 17 * 23],
    ['square 25, 3 all round', rect(25, 25), 3, 625, 19 * 19],
    ['L shape, 3 all round', L, 3, 675, 24 * 9 + 9 * 24 - 81],
    ['L shape, front 4, others 2', L, [4, 2, 2, 2, 2, 2], 675, 26 * 9 + 11 * 15],
    ['L shape, one setback at the inner corner', L, [0, 0, 3, 0, 0, 0], 675, 675 - 45],
    ['right triangle, front 2', [[0, 0], [20, 0], [0, 20]], [2, 0, 0], 200, 162],
    ['trapezium, front 3', [[0, 0], [30, 0], [20, 20], [0, 20]], [3, 0, 0, 0], 500, (28.5 + 20) / 2 * 17],
    // an inset of a regular polygon keeps its shape: area scales with the square of the inner radius
    ['pentagon, five streets, 2 all round', polygon(5, 20), 2, 951.0565, 951.0565 * ((20 * Math.cos(Math.PI / 5) - 2) / (20 * Math.cos(Math.PI / 5))) ** 2],
    ['hexagon, 3 all round', polygon(6, 20), 3, 1039.2305, 1039.2305 * ((20 * Math.cos(Math.PI / 6) - 3) / (20 * Math.cos(Math.PI / 6))) ** 2],
  ]
  test.each(cases)('%s', (_, points, setbacks, area, expected) => {
    const variants: Point[][] = [points]
    for (const deg of [17, 90, 203]) { const [c, s] = [Math.cos(deg * Math.PI / 180), Math.sin(deg * Math.PI / 180)]; variants.push(points.map(([x, y]) => [x * c - y * s + 140, x * s + y * c - 65])) }
    for (const v of variants) {
      const r = analyseSite(site(v, setbacks))
      expect(Math.abs(r.area - area)).toBeLessThan(0.01)
      expect(Math.abs(r.buildableArea - expected)).toBeLessThan(0.01)
    }
    // drawn the other way round: side i becomes side n - 2 - i
    const n = points.length, back = [...points].reverse(), d = Array.from({ length: n }, (_, i) => typeof setbacks === 'number' ? setbacks : setbacks[(2 * n - 2 - i) % n])
    expect(Math.abs(analyseSite(site(back, d)).buildableArea - expected)).toBeLessThan(0.01)
  })
})

test('a very sharp corner pointing into the plot does not cut the land beyond the setback', () => {
  // 40 x 40 with a narrow notch, 2 m all round. By hand: 36 x 36, less the notch widened by 2 m and rounded at its tip (94.57)
  const p: Point[] = [[0, 0], [40, 0], [40, 40], [21, 40], [20, 20], [19, 40], [0, 40]]
  for (const q of [p, [...p].reverse()]) {
    const r = analyseSite(site(q, 2))
    expect(r.buildable.length).toBe(1)
    expect(Math.abs(r.buildableArea - (1296 - 94.57))).toBeLessThan(0.05)
    expect(r.issues.map(x => x.code)).toContain('sharp_corner')
  }
})

test('random plots: no buildable point is too close to the boundary, and none far from it is lost', () => {
  let seed = 7, points = 0
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647
  const inside = (q: Point[], x: number, y: number) => q.reduce((c, [ax, ay], i) => { const [bx, by] = q[(i + 1) % q.length]; return (ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax ? !c : c }, false)
  const away = (q: Point[], x: number, y: number) => Math.min(...q.map(([ax, ay], i) => { const [bx, by] = q[(i + 1) % q.length], t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2))); return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)) }))
  for (let k = 0; k < 400; k++) {
    const n = 3 + Math.floor(rnd() * 8), d = 0.5 + rnd() * 3
    const p = Array.from({ length: n }, (_, i): Point => { const a = 2 * Math.PI * (i + rnd() * .7) / n, r = k % 2 ? 9 + rnd() * 22 : i % 2 ? 5 + rnd() * 4 : 26 + rnd() * 5; return [r * Math.cos(a), r * Math.sin(a)] })
    if (!analyseSite(site(p)).valid) continue
    const land = buildableLand(p, p.map(() => d))
    for (let s = 0; s < 120; s++) {
      const x = -31 + rnd() * 62, y = -31 + rnd() * 62, near = inside(p, x, y) ? away(p, x, y) : -1, ok = land.reduce((c, q) => inside(q, x, y) !== c, false)
      if (ok) expect(near).toBeGreaterThan(d - 0.001)
      if (near > 2 * d + 0.001) expect(ok).toBe(true)
      points++
    }
  }
  expect(points).toBeGreaterThan(10000)
})

describe('limits', () => {
  const P = rect(20, 30) // 600 m²
  test('coverage or setbacks limit the footprint, whichever is smaller', () => {
    expect(analyseSite(site(P, 3, { coverage: 50 }))).toMatchObject({ footprint: 300, footprintLimit: 'coverage' })
    expect(analyseSite(site(P, 3, { coverage: 80 }))).toMatchObject({ footprint: 336, footprintLimit: 'setbacks' })
  })
  test('floors from the height limit: 4 m ground floor and 3 m above', () => {
    expect(analyseSite(site(P, 0, { maxHeight: 16 }))).toMatchObject({ floors: 5, floorsLimit: 'height' })
    expect(analyseSite(site(P, 0, { maxHeight: 15.99 })).floors).toBe(4)
    expect(analyseSite(site(P, 0, { maxHeight: 3 })).floors).toBe(0)
    expect(analyseSite(site(P, 0, { maxHeight: 40, maxFloors: 5 }))).toMatchObject({ floors: 5, floorsLimit: 'floors' })
  })
  test('floor area ratio takes over when it is the smaller limit', () => {
    expect(analyseSite(site(P, 0, { coverage: 50, maxFloors: 5 }))).toMatchObject({ grossArea: 1500, grossLimit: 'coverage' })
    expect(analyseSite(site(P, 0, { coverage: 50, maxFloors: 5, far: 2 }))).toMatchObject({ grossArea: 1200, grossLimit: 'far' })
  })
  test('parking is rounded up, and unknown stays unknown', () => {
    expect(analyseSite(site(P, 0, { coverage: 50, maxFloors: 5, areaPerParking: 100 })).parking).toBe(15)
    expect(analyseSite(site(P, 0, { coverage: 50, maxFloors: 5, areaPerParking: 99 })).parking).toBe(16)
    expect(analyseSite(site(P))).toMatchObject({ floors: null, grossArea: null, parking: null })
  })
})

describe('messages', () => {
  test('a wrong boundary gives one exact reason and no numbers', () => {
    const bad: [string, Point[]][] = [
      ['too_few_points', [[0, 0], [5, 5]]], ['side_too_short', [[0, 0], [0.01, 0], [9, 9]]], ['self_crossing', [[0, 0], [10, 10], [10, 0], [0, 10]]],
      ['self_crossing', [[0, 0], [20, 0], [20, 10], [10, 0], [0, 10]]], ['folds_back', [[0, 0], [20, 0], [10, 0], [10, 10]]],
    ]
    for (const [code, p] of bad) { const r = analyseSite(site(p, 1)); expect(r.issues.map(x => x.code)).toEqual([code]); expect(r).toMatchObject({ valid: false, area: 0, grossArea: null }) }
    expect(codes({ ...site(rect(9, 9)), sides: [] })).toEqual(['sides_mismatch'])
  })
  test('conflicts and missing data are named', () => {
    const full = { coverage: 60, maxFloors: 5, far: 3 }
    expect(codes(site(rect(20, 30), 1, full))).toEqual([])
    expect(codes(site(rect(20, 30), 1, full, { statedArea: 620 }))).toEqual(['area_mismatch'])
    expect(codes(site(rect(20, 30), 1, full, { statedArea: 602 }))).toEqual([])
    expect(codes(site(rect(10, 30), 6, full))).toEqual(['setbacks_use_all'])
    expect(codes(site(rect(20, 30), 1, { ...full, maxHeight: 10 }))).toEqual(['floors_do_not_fit'])
    expect(codes(site(rect(20, 30), 1, { source: '' })).sort()).toEqual(['coverage', 'floors_or_height', 'rules_source'])
    const none = site(rect(20, 30), 1, full); none.sides[0] = { street: true, streetWidth: null, setback: 1 }
    expect(codes(none)).toEqual(['street_width']); none.sides[0].street = false
    expect(codes(none)).toEqual(['no_street'])
  })
  test('setbacks that cut the land in two are reported', () => {
    const waist: Point[] = [[0, 0], [30, 0], [30, 10], [17, 10], [17, 20], [30, 20], [30, 30], [0, 30], [0, 20], [13, 20], [13, 10], [0, 10]]
    const r = analyseSite(site(waist, 2.5, { coverage: 60, maxFloors: 5 }))
    expect(r.issues.map(x => x.code)).toEqual(['split_land'])
    expect(r.buildable.length).toBe(2)
    expect(r.buildableArea).toBeCloseTo(r.buildable.reduce((s, q) => s + ringArea(q), 0), 6)
  })
  test('shape and street count', () => {
    expect([rect(9, 9), rect(9, 12), L, [[0, 0], [9, 0], [0, 9]] as Point[], polygon(5, 9)].map(p => analyseSite(site(p)).shape)).toEqual(['square', 'rectangle', 'right_angled', 'triangle', 'irregular'])
    const five = site(polygon(5, 20)); five.sides.forEach(s => { s.street = true; s.streetWidth = 10 })
    expect(analyseSite(five).streetSides).toBe(5)
  })
})
