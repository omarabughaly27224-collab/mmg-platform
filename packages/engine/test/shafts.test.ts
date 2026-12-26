import { type BuildingInput, buildingInput, type SiteInput } from '@mmg/schema'
import { describe, expect, test } from 'vitest'
import { areaOf, buildModel, defaultBuilding, floorPlans, type Point, readDxf, shaftArea, shaftSize, suggestShafts, toDxf, toIfc } from '../index.ts'

const site = (points: Point[]): SiteInput => ({ points, sides: points.map((_, i) => ({ street: !i, streetWidth: i ? null : 12, setback: 0 })), statedArea: null, north: 0, usage: 'residential', rules: { coverage: null, far: null, maxFloors: null, maxHeight: null, groundHeight: 4, floorHeight: 3, areaPerParking: null, source: '', notes: '' } })
const R = site([[0, 0], [30, 0], [30, 20], [0, 20]]), base = (o: Partial<BuildingInput> = {}): BuildingInput => ({ ...defaultBuilding(R), floors: 6, units: 4, ...o })
const shapes: Point[][] = [[[0, 0], [30, 0], [30, 20], [0, 20]], [[0, 0], [36, 0], [36, 18], [18, 18], [18, 36], [0, 36]], [[0, 0], [34, 0], [26, 22], [4, 20]], [[0, 0], [28, -4], [36, 16], [18, 30], [-4, 18]]]
const shafts = (m: ReturnType<typeof buildModel>, level = 1) => m.floors.find(f => f.level === level)!.spaces.filter(s => s.kind === 'shaft')
const one = { along: 0.2, across: 0.8, width: 2.5, depth: 4 }

describe('air shafts', () => {
  test('30 x 20 by hand: a 10 m² shaft leaves the sellable and built area of all six floors', () => {
    const a = buildModel(R, base({ basements: 1 })).areas, m = buildModel(R, base({ basements: 1, shafts: [one] })), b = m.areas
    expect(shafts(m).map(s => s.area)).toEqual([expect.closeTo(10, 2)]); expect(a.nsa - b.nsa).toBeCloseTo(60, 1); expect(a.gfa - b.gfa).toBeCloseTo(60, 1); expect(a.bua - b.bua).toBeCloseTo(60, 1)
    expect(b.basement).toBeCloseTo(600, 1); expect(b.footprint).toBeCloseTo(a.footprint, 5); expect(b.coverage).toBeCloseTo(a.coverage, 5); expect(shafts(m, -1)).toEqual([]); expect(m.issues.filter(i => i.code.startsWith('shaft'))).toEqual([])
  })
  test('sizes follow the height: 7.5 m² to 10 m, then 2.5 m² for each 10 m more', () => {
    expect([9, 10, 10.1, 20, 30, 36, 40].map(shaftArea)).toEqual([7.5, 7.5, 10, 10, 12.5, 15, 15])
    for (const h of [9, 19, 36, 100]) { const s = shaftSize(h); expect(s.width * s.depth).toBeGreaterThanOrEqual(shaftArea(h) - 1e-9); expect(Math.min(s.width, s.depth)).toBeGreaterThanOrEqual(2.5) }
    expect(buildModel(R, base({ shafts: [{ ...one, depth: 3 }] })).issues).toContainEqual({ level: 'check', code: 'shaft_small', values: { shaft: 1, area: expect.closeTo(7.5, 2), need: 10, side: 2.5 } })
    expect(buildModel(R, base({ shafts: [{ ...one, width: 2, depth: 6 }] })).issues.map(i => i.code)).toContain('shaft_small')
  })
  test('a shaft on the corridor slides beside it, and one on the core is cut and reported', () => {
    const m = buildModel(R, base({ shafts: [{ ...one, across: 0.52 }] })), g = m.floors[1].grid!, v = shafts(m)[0].shape[0].map(p => p[1]); expect(shafts(m)[0].area).toBeCloseTo(10, 2); expect(Math.min(...v)).toBeCloseTo(g.high, 2)
    const c = buildModel(R, base({ coreAt: { along: 0.5, up: true }, shafts: [{ along: 0.6, across: 0.65, width: 4, depth: 4 }] })); expect(shafts(c)[0].area).toBeLessThan(15); expect(c.issues.map(i => i.code)).toContain('shaft_cut')
  })
  test('suggested ones fit whole on every shape, every m² is used once, and floors stay in line', () => {
    for (const p of shapes) for (const units of [2, 4, 6]) {
      const s = site(p), plain = base({ units, basements: 1, groups: [{ from: 5, to: 5, cover: 75, units: 2 }] }), list = suggestShafts(s, plain), b = { ...plain, shafts: list }, m = buildModel(s, b), name = `${JSON.stringify(p[1])} ${units}`
      expect(buildingInput.safeParse(b).success, name).toBe(true); if (units > 2) expect(list.length, name).toBeGreaterThan(0)
      expect(m.issues.filter(i => i.level === 'conflict' || i.code.startsWith('shaft') || i.code === 'unit_no_access' || i.code === 'unit_split'), name).toEqual([])
      for (const f of m.floors) { expect(Math.abs(f.spaces.reduce((t, x) => t + areaOf(x.shape), 0) - areaOf(f.outline)), name).toBeLessThan(0.2); expect(areaOf(f.slab)).toBeCloseTo(f.area, 2) }
      expect(shafts(m, 4).map(x => x.shape)).toEqual(shafts(m, 1).map(x => x.shape))
    }
  })
  test('rooms still fill the unit and can be reached; fewer kitchens and bathrooms are without air', () => {
    let before = 0, after = 0
    for (const p of shapes) for (const units of [2, 4, 6]) {
      const s = site(p), plain = base({ units }), b = { ...plain, shafts: suggestShafts(s, plain) }, count = (x: BuildingInput) => [...floorPlans(buildModel(s, x).floors[1], x, 'residential').values()].flatMap(u => u.rooms).filter(r => ['kitchen', 'bath'].includes(r.kind) && !r.air && !r.window).length, f = buildModel(s, b).floors[1]
      before += count(plain); after += count(b)
      for (const [n, u] of floorPlans(f, b, 'residential')) { const unit = f.spaces.find(x => x.kind === 'unit' && x.number === n)!, name = `${JSON.stringify(p[1])} ${units} ${n}`; expect(Math.abs(u.rooms.reduce((t, r) => t + r.area, 0) - unit.area), name).toBeLessThan(0.8); expect(u.rooms.every(r => r.door), name).toBe(true); for (const k of ['kitchen', 'bath', 'living']) expect(u.rooms.some(r => r.kind === k), `${name} ${k}`).toBe(true) }
    }
    expect(after).toBeLessThan(before / 2)
  })
  test('DXF has a shaft layer and IFC floors have a hole', () => {
    const b = base({ shafts: [one] }), m = buildModel(R, b), plain = toIfc(buildModel(R, base()), 'P', 'D'), voids = (s: string) => s.split('PROFILEDEFWITHVOIDS').length - 1
    expect(readDxf(toDxf(m, R.points as Point[], b), 1).outlines.filter(o => o.layer === 'MMG-SHAFT').map(o => Math.round(o.area))).toEqual([10, 10, 10, 10, 10, 10]); expect(voids(toIfc(m, 'P', 'D')) - voids(plain)).toBeGreaterThanOrEqual(6)
  })
})
