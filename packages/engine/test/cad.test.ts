import type { SiteInput } from '@mmg/schema'
import { expect, test } from 'vitest'
import { buildModel, defaultBuilding, nearOrigin, type Point, readDxf, toDxf, toIfc } from '../index.ts'

const L: Point[] = [[0, 0], [30, 0], [30, 18], [16, 18], [16, 32], [0, 32]]
const site: SiteInput = { points: L, sides: L.map((_, i) => ({ street: !i, streetWidth: i ? null : 12, setback: 2 })), statedArea: null, north: 0, usage: 'mixed', rules: { coverage: null, far: null, maxFloors: 3, maxHeight: null, groundHeight: 4, floorHeight: 3, areaPerParking: null, source: '', notes: '' } }
const model = buildModel(site, { ...defaultBuilding(site), basements: 1, groundUse: 'shops' })
const dxf = (...e: (string | number)[]) => [0, 'SECTION', 2, 'ENTITIES', ...e, 0, 'ENDSEC', 0, 'EOF'].join('\n')
const light = (pts: number[][], closed: number, extra: (string | number)[] = []) => [0, 'LWPOLYLINE', 8, 'LAND', 90, pts.length, 70, closed, ...extra, ...pts.flatMap(([x, y]) => [10, x, 20, y])]

test('areas and corners survive a DXF round trip', () => {
  const back = readDxf(toDxf(model, L), 1).outlines, of = (l: string) => back.filter(o => o.layer === 'MMG-' + l)
  expect(of('PLOT').length).toBe(4); expect(of('PLOT')[0].points).toEqual(L)
  for (const kind of ['unit', 'shop', 'core'] as const) { const want = model.floors.flatMap(f => f.spaces).filter(s => s.kind === kind).map(s => s.area).sort((a, b) => b - a), got = of(kind.toUpperCase()).map(o => o.area); expect(got.length).toBe(want.length); got.forEach((a, i) => expect(a).toBeCloseTo(want[i], 2)) }
})
test('reading a plot: units, repeated last point, open lines, curves and survey coordinates', () => {
  const box = [[500000, 3300000], [500020, 3300000], [500020, 3300030], [500000, 3300030]]
  const mm = readDxf(dxf(...light(box.map(p => p.map(v => v * 1000)), 1)), 0.001).outlines[0]
  expect(mm.area).toBeCloseTo(600, 3); expect(nearOrigin(mm.points)).toEqual([[0, 0], [20, 0], [20, 30], [0, 30]])
  expect(readDxf(dxf(...light([...box, box[0]], 0)), 1).outlines[0].points.length).toBe(4)
  expect(readDxf(dxf(...light(box, 0)), 1).outlines).toEqual([])
  expect(readDxf(dxf(...light(box, 1), 42, 0.5), 1)).toEqual({ outlines: [], curved: 1 })
  for (const bad of ['', 'hello\nworld', '%PDF-1.7']) expect(() => readDxf(bad, 1)).toThrow('dxf_invalid')
  expect(() => readDxf('AutoCAD Binary DXF\r\n', 1)).toThrow('dxf_binary')
})
test('IFC: every reference exists, ids are unique, and Arabic names are encoded', () => {
  const s = toIfc(model, 'برج وصال', "O'Neil"), ids = new Set([...s.matchAll(/^#(\d+)=/gm)].map(x => x[1])), guids = [...s.matchAll(/^#\d+=IFC\w+\('([\w$]{22})'/gm)].map(x => x[1])
  for (const x of s.matchAll(/#(\d+)/g)) expect(ids.has(x[1])).toBe(true)
  expect(new Set(guids).size).toBe(guids.length); expect(s).toContain("'\\X2\\0628\\X0\\"); expect(s).toContain("'O''Neil'")
  const n = (t: string) => s.split(`=${t}(`).length - 1; expect(n('IFCBUILDINGSTOREY')).toBe(4); expect(n('IFCWINDOW') + n('IFCDOOR')).toBe(model.openings.length); expect(n('IFCSPACE')).toBe(model.floors.flatMap(f => f.spaces).length)
})
