import { buildModel, defaultBuilding } from '@mmg/engine'
import type { SiteInput } from '@mmg/schema'
import type { BufferGeometry } from 'three'
import { expect, test } from 'vitest'
import { partShape, solids } from '../src/solid.ts'

/** Volume enclosed by the triangles, so the check does not trust any stored size */
function volume(g: BufferGeometry) { const n = g.index ? g.toNonIndexed() : g, p = n.attributes.position; let v = 0; for (let i = 0; i < p.count; i += 3) { const [a, b, c] = [0, 1, 2].map(k => [p.getX(i + k), p.getY(i + k), p.getZ(i + k)]); v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6 } return v }
const L: [number, number][] = [[0, 0], [30, 0], [30, 18], [16, 18], [16, 32], [0, 32]]
const site: SiteInput = { points: L, sides: L.map((_, i) => ({ street: !i, streetWidth: i ? null : 12, setback: 2 })), statedArea: null, north: 0, usage: 'residential', rules: { coverage: 60, far: null, maxFloors: 5, maxHeight: null, groundHeight: 4, floorHeight: 3, areaPerParking: null, source: '', notes: '' } }

test('the 3D building has the volume, height and position of the model', () => {
  for (const over of [{}, { floors: 3, groundHeight: 5 }, { cover: 60, floorHeight: 3.4 }]) {
    const m = buildModel(site, { ...defaultBuilding(site), basements: 2, ...over }), s = solids(m, null), sum = (k: string[]) => s.filter(x => k.includes(x.kind)).reduce((t, x) => t + volume(x.geometry), 0)
    expect(sum(['wall', 'slab'])).toBeCloseTo(m.floors.filter(f => f.level >= 0).reduce((t, f) => t + f.area * f.height, 0), 1)
    expect(sum(['basement'])).toBeCloseTo(m.areas.basement * 3.2, 1)
    const top = Math.max(...s.map(x => { x.geometry.computeBoundingBox(); return x.geometry.boundingBox!.max.y })), box = s.find(x => x.kind === 'wall')!.geometry.boundingBox!
    expect(top).toBeCloseTo(m.areas.height, 4)
    expect(box.min.x).toBeCloseTo(Math.min(...m.footprint.map(p => p[0])), 3); expect(-box.max.z).toBeCloseTo(Math.min(...m.footprint.map(p => p[1])), 3)
    expect(s.filter(x => x.kind === 'glass' || x.kind === 'door').length).toBe(m.openings.length)
    // every opening sits on its wall: half inside, half outside the outline
    for (const x of s.filter(x => x.kind === 'glass').slice(0, 40)) { x.geometry.computeBoundingBox(); const b = x.geometry.boundingBox!; expect(b.min.x).toBeGreaterThan(box.min.x - 0.07); expect(b.max.x).toBeLessThan(box.max.x + 0.07) }
  }
})
test('an opened floor shows its own spaces and nothing above', () => {
  const m = buildModel(site, defaultBuilding(site)), s = solids(m, 2), f = m.floors.find(x => x.level === 2)!
  expect(Math.max(...s.map(x => x.level))).toBe(2)
  const units = s.filter(x => x.level === 2 && x.kind === 'unit')
  expect(units.length).toBe(f.spaces.filter(x => x.kind === 'unit').length); expect(units.reduce((t, x) => t + volume(x.geometry), 0)).toBeCloseTo(f.spaces.filter(x => x.kind === 'unit').reduce((t, x) => t + x.area, 0) * 1.1, 1)
})
test('facade parts stand outside the wall, at the right height and size', () => {
  const sq: SiteInput = { ...site, points: [[0, 0], [20, 0], [20, 20], [0, 20]], sides: site.sides.slice(0, 4).map(s => ({ ...s, setback: 0 })), rules: { ...site.rules, coverage: null } }, m = buildModel(sq, defaultBuilding(sq))
  for (const round of [undefined, true] as const) for (const [side, axis, at] of [[0, 'z', 0.2], [1, 'x', 20.2], [2, 'z', -20.2], [3, 'x', -0.2]] as const) {
    const g = partShape(m, { material: 'dark', side, along: 4, width: 6, bottom: 5, height: 2, out: 0.2, depth: 1, round }); g.computeBoundingBox(); const b = g.boundingBox!, near = at > 0 && axis === 'x' || axis === 'z' && at > 0 ? b.min[axis] : b.max[axis]
    expect(near).toBeCloseTo(at, 4); expect(b.min.y).toBeCloseTo(5, 4); expect(b.max.y).toBeCloseTo(7, 4); expect(volume(g)).toBeCloseTo(round ? 6 * 2 - 2 * 2 * 0.85 ** 2 / 6 : 12, 1)
  }
})
