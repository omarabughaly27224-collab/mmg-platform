import type { BuildingInput, SiteInput } from '@mmg/schema'
import { describe, expect, test } from 'vitest'
import { areaOf, buildModel, defaultBuilding, type Point } from '../index.ts'

const site = (points: Point[], setback = 0, rules: Partial<SiteInput['rules']> = {}): SiteInput => ({
  points, sides: points.map((_, i) => ({ street: i === 0, streetWidth: i ? null : 12, setback })), statedArea: null, north: 0, usage: 'residential',
  rules: { coverage: null, far: null, maxFloors: null, maxHeight: null, groundHeight: 4, floorHeight: 3, areaPerParking: null, source: 'test', notes: '', ...rules },
})
const rect = (w: number, d: number): Point[] => [[0, 0], [w, 0], [w, d], [0, d]]
const base = (o: Partial<BuildingInput> = {}): BuildingInput => ({ ...defaultBuilding(site(rect(30, 20))), floors: 5, units: 4, ...o })
const codes = (s: SiteInput, b: BuildingInput) => buildModel(s, b).issues.map(i => i.code)
const L: Point[] = [[0, 0], [30, 0], [30, 15], [15, 15], [15, 30], [0, 30]]

describe('areas against hand calculations', () => {
  test('30 x 20, five floors, two basements', () => {
    const { areas: a, valid } = buildModel(site(rect(30, 20), 0, { areaPerParking: 100 }), base({ basements: 2 }))
    expect(valid).toBe(true)
    // per floor: 600 - corridor 30 x 1.8 = 54 - core 25 = 521 sellable. Parking: (600 - 25) / 30 = 19 per basement
    expect(a).toMatchObject({ units: 20, shops: 0, parking: 38, parkingNeeded: 30, height: 16 })
    for (const [got, want] of [[a.footprint, 600], [a.coverage, 100], [a.gfa, 3000], [a.basement, 1200], [a.bua, 4200], [a.nsa, 2605], [a.efficiency, 2605 / 3000], [a.far, 5]]) expect(Math.abs(got - want)).toBeLessThan(0.05)
  })
  test('shops and services on the ground floor', () => {
    const shops = buildModel(site(rect(30, 20)), base({ groundUse: 'shops', shops: 3 })).areas, services = buildModel(site(rect(30, 20)), base({ groundUse: 'services' })).areas
    expect([shops.units, shops.shops]).toEqual([16, 3])
    expect(shops.nsa).toBeCloseTo(2605, 1)
    expect(services.nsa).toBeCloseTo(521 * 4, 1)
  })
  test('the footprint follows the smaller limit and the chosen share', () => {
    const s = site(rect(30, 20), 2, { coverage: 50 })
    expect(buildModel(s, base()).areas.footprint).toBeCloseTo(300, 1)
    expect(buildModel(s, base({ cover: 50 })).areas.footprint).toBeCloseTo(150, 1)
    expect(buildModel(site(rect(30, 20), 2), base()).areas.footprint).toBeCloseTo(26 * 16, 1)
  })
  test('basement under the whole plot', () => expect(buildModel(site(rect(30, 20), 3), base({ basements: 1, basementExtent: 'plot' })).areas.basement).toBeCloseTo(600, 2))
})

describe('every floor adds up', () => {
  const shapes: [string, Point[]][] = [['rectangle', rect(30, 20)], ['deep', rect(16, 34)], ['L', L], ['trapezium', [[0, 0], [34, 0], [26, 22], [4, 20]]], ['pentagon', [[0, 0], [28, -4], [36, 16], [18, 30], [-4, 18]]]]
  test.each(shapes)('%s: spaces fill the floor exactly, with no overlap', (_, p) => {
    for (const units of [1, 2, 3, 5, 8]) for (const groundUse of ['units', 'shops', 'services'] as const) {
      const m = buildModel(site(p, 1), base({ units, groundUse, basements: 1 }))
      expect(m.valid).toBe(true)
      for (const f of m.floors) {
        expect(Math.abs(f.spaces.reduce((t, s) => t + s.area, 0) - f.area), `floor ${f.level}`).toBeLessThan(0.1)
        for (const s of f.spaces) expect(Math.abs(areaOf(s.shape) - s.area)).toBeLessThan(0.02)
      }
      expect(m.floors.find(f => f.level === 1)!.spaces.filter(s => s.kind === 'unit').length).toBe(units)
    }
  })
  test('units on the same side of the corridor are equal', () => {
    const u = buildModel(site(rect(30, 20)), base({ units: 6 })).floors[1].spaces.filter(s => s.kind === 'unit').map(s => s.area)
    expect(Math.max(...u.slice(0, 3)) - Math.min(...u.slice(0, 3))).toBeLessThan(0.02)
    expect(Math.max(...u.slice(3)) - Math.min(...u.slice(3))).toBeLessThan(0.02)
  })
})

describe('one input change updates everything that depends on it', () => {
  const s = site(rect(30, 20), 2), a = buildModel(s, base())
  test('floors', () => { const b = buildModel(s, base({ floors: 7 })); expect(b.areas.gfa / a.areas.gfa).toBeCloseTo(7 / 5, 6); expect(b.areas.height - a.areas.height).toBeCloseTo(6); expect(b.floors.length).toBe(7); expect(Math.max(...b.openings.map(o => o.level))).toBe(6) })
  test('setback and plot side', () => { expect(buildModel(site(rect(30, 20), 3), base()).areas.footprint).toBeCloseTo(24 * 14, 1); expect(buildModel(site(rect(40, 20), 2), base()).areas.nsa).toBeGreaterThan(a.areas.nsa) })
  test('hand-drawn footprint', () => { const b = buildModel(s, base({ outline: [[3, 3], [23, 3], [23, 17], [3, 17]] })); expect(b.areas.footprint).toBeCloseTo(280, 3); expect(b.sides).toEqual([20, 14, 20, 14]); expect(b.issues).toEqual([]) })
  test('openings stay inside their wall and floor', () => {
    for (const m of [a, buildModel(site(L, 1), base({ groundUse: 'shops', floorHeight: 2.6, windowHeight: 6, windowWidth: 6 }))]) for (const o of m.openings) {
      const f = m.floors.find(x => x.level === o.level)!
      expect(o.from).toBeGreaterThan(0); expect(o.from + o.width).toBeLessThan(m.sides[o.side]); expect(o.bottom).toBeGreaterThan(f.bottom); expect(o.bottom + o.height).toBeLessThan(f.bottom + f.height)
    }
    expect(a.openings.filter(o => o.kind === 'door').length).toBe(1)
  })
})

test('two blocks joined by a thin neck are flagged, a normal L is not', () => {
  const s = site(rect(40, 40)), neck = (w: number): [number, number][] => [[0, 0], [15, 0], [15, 8], [25, 8], [25, 0], [40, 0], [40, 20], [25, 20], [25, 8 + w], [15, 8 + w], [15, 20], [0, 20]]
  expect(codes(s, base({ outline: neck(3) }))).toContain('thin_neck'); expect(codes(s, base({ outline: neck(7) }))).not.toContain('thin_neck')
  expect(codes(site(L), base())).not.toContain('thin_neck')
})

test('every broken limit is named', () => {
  const p = rect(30, 20)
  expect(codes(site(p, 0, { coverage: 60, maxFloors: 4, maxHeight: 15, far: 2, areaPerParking: 100 }), base({ outline: rect(30, 20) as [number, number][] })).sort()).toEqual(['over_coverage', 'over_far', 'over_floors', 'over_height', 'short_parking'])
  expect(codes(site(p, 2), base({ outline: rect(30, 20) as [number, number][] }))).toContain('outside_land')
  expect(codes(site(p, 11), base())).toEqual(['no_land'])
  expect(codes(site(p), base({ outline: [[0, 0], [9, 9], [9, 0], [0, 9]] }))).toEqual(['self_crossing'])
  expect(codes(site(rect(6, 6)), base({ coreWidth: 8 }))).toContain('core_does_not_fit')
  expect(codes(site(p), base({ units: 24 }))).toContain('unit_narrow')
})
