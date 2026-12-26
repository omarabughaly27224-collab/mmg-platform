import { type BuildingInput, buildingInput, type SiteInput, STYLES } from '@mmg/schema'
import { describe, expect, test } from 'vitest'
import { areaOf, buildModel, defaultBuilding, facade, type Point, readDxf, toDxf, toIfc } from '../index.ts'

const site = (points: Point[]): SiteInput => ({ points, sides: points.map((_, i) => ({ street: !i, streetWidth: i ? null : 12, setback: 0 })), statedArea: null, north: 0, usage: 'residential', rules: { coverage: null, far: null, maxFloors: null, maxHeight: null, groundHeight: 4, floorHeight: 3, areaPerParking: null, source: '', notes: '' } })
const R = site([[0, 0], [30, 0], [30, 20], [0, 20]]), base = (o: Partial<BuildingInput> = {}): BuildingInput => ({ ...defaultBuilding(R), floors: 6, units: 4, ...o })
const units = (m: ReturnType<typeof buildModel>, level: number) => m.floors.find(f => f.level === level)!.spaces.filter(s => s.kind === 'unit').sort((a, b) => a.number - b.number)
const shapes: Point[][] = [[[0, 0], [30, 0], [30, 20], [0, 20]], [[0, 0], [36, 0], [36, 18], [18, 18], [18, 36], [0, 36]], [[0, 0], [34, 0], [26, 22], [4, 20]], [[0, 0], [28, -4], [36, 16], [18, 30], [-4, 18]]]

describe('units of different sizes on one floor', () => {
  test('30 x 20 by hand: 521 m² free, asked for exactly that', () => {
    // corridor 54 and core 25 leave 273 on one side and 248 on the other
    const mix = [200, 148, 100, 73], m = buildModel(R, base({ mix }))
    expect(units(m, 1).map(u => Math.round(u.area))).toEqual(mix); expect(m.issues).toEqual([]); expect(m.areas.units).toBe(24)
  })
  test('equal sizes give the same floor as a plain number of units', () => expect(units(buildModel(R, base({ mix: [130, 130, 130, 130] })), 1).map(u => u.area).sort()).toEqual(units(buildModel(R, base()), 1).map(u => u.area).sort()))
  test('every m² is used on every shape, and bigger requests get bigger units', () => {
    for (const p of shapes) for (const mix of [[100], [90, 180], [70, 120, 200], [60, 60, 90, 150, 240]]) {
      const m = buildModel(site(p), base({ mix })), f = m.floors.find(x => x.level === 1)!
      expect(Math.abs(f.spaces.reduce((t, s) => t + s.area, 0) - f.area)).toBeLessThan(0.1); expect(units(m, 1).length).toBe(mix.length); expect(units(m, 1).map(u => u.number)).toEqual(mix.map((_, i) => i + 1))
    }
  })
  test('says when the sizes cannot be met', () => {
    expect(buildModel(R, base({ mix: [300, 300, 300] })).issues.find(i => i.code === 'mix_total')).toMatchObject({ values: { asked: 900 } })
    expect(buildModel(R, base({ mix: [421, 50, 50] })).issues.some(i => i.code === 'mix_unit')).toBe(true)
  })
})

describe('floors that differ', () => {
  const groups = [{ from: 4, to: 4, cover: 100, units: 2 }, { from: 5, to: 5, cover: 50, units: 1 }]
  test('areas by hand: ground to fourth 600, top floor 300', () => {
    const m = buildModel(R, base({ groups })), a = m.areas
    expect(m.floors.map(f => Math.round(f.area))).toEqual([600, 600, 600, 600, 600, 300]); expect(a.gfa).toBeCloseTo(3300, 0); expect(a.footprint).toBeCloseTo(600, 1); expect(a.far).toBeCloseTo(5.5, 2); expect(a.height).toBe(19)
    expect([1, 3, 4, 5].map(l => units(m, l).length)).toEqual([4, 4, 2, 1]); expect(a.units).toBe(4 * 4 + 2 + 1); expect(m.blocks.map(b => [b.from, b.to, b.bottom, b.top])).toEqual([[0, 4, 0, 16], [5, 5, 16, 19]])
  })
  test('the core stays in line on every floor, and small floors stay inside the ones below', () => {
    for (const p of shapes) {
      const m = buildModel(site(p), base({ basements: 1, groups: [{ from: 3, to: 4, cover: 75, units: 2 }, { from: 5, to: 5, cover: 55, units: 1, mix: [150] }] })), core = m.floors.map(f => JSON.stringify(f.spaces.find(s => s.kind === 'core')?.shape.map(q => q.map(o => o.map(v => Math.round(v * 100))).sort())))
      expect(m.issues.filter(i => i.level === 'conflict')).toEqual([]); expect(new Set(core).size).toBe(1)
      for (const f of m.floors) expect(Math.abs(f.spaces.reduce((t, s) => t + areaOf(s.shape), 0) - f.area)).toBeLessThan(0.1)
      expect(m.floors.at(-1)!.area / m.areas.footprint).toBeCloseTo(0.55, 2)
      const box = (q: Point[]) => [Math.min(...q.map(o => o[0])), Math.max(...q.map(o => o[0])), Math.min(...q.map(o => o[1])), Math.max(...q.map(o => o[1]))], [a, b] = [box(m.footprint), box(m.blocks.at(-1)!.outline)]
      expect(b[0] >= a[0] - 0.01 && b[1] <= a[1] + 0.01 && b[2] >= a[2] - 0.01 && b[3] <= a[3] + 0.01).toBe(true)
    }
  })
  test('warnings: a floor wider than the one below, and a floor too small for the core', () => {
    expect(buildModel(R, base({ groups: [{ from: 2, to: 2, cover: 60, units: 2 }] })).issues).toContainEqual({ level: 'check', code: 'overhang', values: { level: 3 } })
    expect(buildModel(R, base({ groups: [{ from: 5, to: 5, cover: 10, units: 1 }] })).issues.map(i => i.code)).toContain('core_above')
  })
  test('groups above the building are ignored, and the last of two overlapping ones counts', () => {
    expect(buildModel(R, base({ groups: [{ from: 20, to: 30, cover: 40, units: 1 }] })).areas).toEqual(buildModel(R, base()).areas)
    expect(units(buildModel(R, base({ groups: [{ from: 1, to: 5, cover: 100, units: 2 }, { from: 3, to: 3, cover: 100, units: 6 }] })), 3).length).toBe(6)
    expect(buildingInput.safeParse(base({ groups: [{ from: 4, to: 2, cover: 50, units: 1 }] })).success).toBe(false); expect(buildingInput.safeParse(base({ groups, mix: [80, 120] })).success).toBe(true)
  })
  test('facades, DXF and IFC follow the smaller floors', () => {
    const m = buildModel(R, base({ groups })), top = m.blocks[1]
    for (const style of STYLES) for (const p of facade(m, { ...base({ groups }), style })) { const w = m.walls[p.side], b = m.blocks[w.block]; expect(p.along + p.width).toBeLessThanOrEqual(w.length + 0.01); expect(p.bottom).toBeGreaterThanOrEqual(b.bottom - 0.5); expect(p.bottom + p.height).toBeLessThanOrEqual(b.top + 2) }
    for (const o of m.openings) { const b = m.blocks[m.walls[o.side].block]; expect(o.level).toBeGreaterThanOrEqual(b.from); expect(o.level).toBeLessThanOrEqual(b.to) }
    expect(m.openings.some(o => o.level === 5)).toBe(true); expect(top.outline.every(([x, y]) => x > 0.5 && x < 29.5 && y > 0.5 && y < 19.5)).toBe(true)
    expect(readDxf(toDxf(m, R.points as Point[]), 1).outlines.filter(o => o.layer === 'MMG-OUTLINE').map(o => Math.round(o.area)).sort()).toEqual([300, 600, 600, 600, 600, 600])
    expect(toIfc(m, 'P', 'D').split('=IFCWALL(').length - 1).toBe(24)
  })
})
