import { buildingInput, STYLES, type SiteInput } from '@mmg/schema'
import { expect, test } from 'vitest'
import { buildModel, defaultBuilding, facade, MAX_PARAPET, MAX_PROJECTION, type Point } from '../index.ts'

const site = (points: Point[]): SiteInput => ({ points, sides: points.map((_, i) => ({ street: !i, streetWidth: i ? null : 12, setback: 1 })), statedArea: null, north: 0, usage: 'mixed', rules: { coverage: null, far: null, maxFloors: 5, maxHeight: null, groundHeight: 4, floorHeight: 3, areaPerParking: null, source: '', notes: '' } })
const shapes: Point[][] = [[[0, 0], [32, 0], [32, 22], [0, 22]], [[0, 0], [9, 0], [9, 14], [0, 14]], [[0, 0], [30, 0], [30, 15], [15, 15], [15, 30], [0, 30]], [[0, 0], [28, -4], [36, 16], [18, 30], [-4, 18]]]

test('facade parts stay on their wall and never change an area', () => {
  for (const p of shapes) for (const style of STYLES) for (const [floors, groundUse] of [[1, 'units'], [5, 'shops'], [9, 'services']] as const) {
    const s = site(p), b = { ...defaultBuilding(s), floors, groundUse, style }, m = buildModel(s, b), parts = facade(m, b), name = `${style} ${floors}`
    expect(parts.length > 0, name).toBe(style !== 'plain')
    expect(m.areas).toEqual(buildModel(s, { ...b, style: 'plain' }).areas)
    for (const x of parts) {
      expect(x.along, name).toBeGreaterThanOrEqual(-0.01); expect(x.along + x.width, `${name} ${x.material}`).toBeLessThanOrEqual(m.walls[x.side].length + 0.01)
      expect(x.bottom).toBeGreaterThanOrEqual(0); expect(x.out + x.depth, `${name} ${x.material}`).toBeLessThanOrEqual(MAX_PROJECTION)
      expect(x.bottom + x.height, `${name} ${x.material}`).toBeLessThanOrEqual(m.areas.height + (x.material === 'sign' ? 2 : MAX_PARAPET))
      expect(Object.values(x).some(v => typeof v === 'number' && !Number.isFinite(v))).toBe(false)
    }
  }
})
test('each style is different, and designs saved without one get the first', () => {
  const s = site(shapes[0]), b = defaultBuilding(s), m = buildModel(s, b), look = (style?: (typeof STYLES)[number]) => JSON.stringify(facade(m, { ...b, style }))
  expect(new Set(STYLES.map(look)).size).toBe(4); expect(look(undefined)).toBe(look('wesal'))
})
test('chosen colours and materials are checked, and change no part and no area', () => {
  const s = site(shapes[0]), b = defaultBuilding(s), looks = { wesal: { brick: { color: '#aa3322', finish: 'stone' as const }, glass: { color: '#113355' } } }, c = { ...b, looks }
  expect(buildingInput.safeParse(c).success).toBe(true); expect(buildModel(s, c).areas).toEqual(buildModel(s, b).areas); expect(facade(buildModel(s, c), c)).toEqual(facade(buildModel(s, b), b))
  for (const bad of [{ wesal: { brick: { color: 'red' } } }, { wesal: { brick: { finish: 'gold' } } }, { wesal: { roof: { color: '#aa3322' } } }, { other: {} }]) expect(buildingInput.safeParse({ ...b, looks: bad }).success, JSON.stringify(bad)).toBe(false)
})
