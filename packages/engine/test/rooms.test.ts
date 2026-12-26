import { type BuildingInput, buildingInput, type RoomPlan, roomPlan, type SiteInput } from '@mmg/schema'
import { describe, expect, test } from 'vitest'
import { areaOf, buildModel, defaultBuilding, fromGrid, moveRoomWall, moveWall, planUnit, type Point, removeRoom, savedDoors, setRoom, splitRoom, toGrid, wallShare } from '../index.ts'

const site = (points: Point[]): SiteInput => ({ points, sides: points.map((_, i) => ({ street: !i, streetWidth: i ? null : 12, setback: 0 })), statedArea: null, north: 0, usage: 'residential', rules: { coverage: null, far: null, maxFloors: null, maxHeight: null, groundHeight: 4, floorHeight: 3, areaPerParking: null, source: '', notes: '' } })
const R = site([[0, 0], [30, 0], [30, 20], [0, 20]]), base = (o: Partial<BuildingInput> = {}): BuildingInput => ({ ...defaultBuilding(R), floors: 3, units: 4, ...o })
const shapes: Point[][] = [[[0, 0], [30, 0], [30, 20], [0, 20]], [[0, 0], [36, 0], [36, 18], [18, 18], [18, 36], [0, 36]], [[0, 0], [34, 0], [26, 22], [4, 20]], [[0, 0], [28, -4], [36, 16], [18, 30], [-4, 18]]]
const floor = (m: ReturnType<typeof buildModel>, l = 1) => m.floors.find(f => f.level === l)!, unit = (m: ReturnType<typeof buildModel>, n: number) => floor(m).spaces.find(s => s.kind === 'unit' && s.number === n)!

describe('placing units, cores and corridors by hand', () => {
  test('moving a wall changes its two units only', () => {
    const m = buildModel(R, base()), f = floor(m), g = f.grid!, zone = g.zones[0], [l, r] = zone.members, mix = moveWall(f, 0, 0, zone.cuts[0] + 2), after = buildModel(R, base({ mix, arrange: g.zones.map(z => z.members) }))
    // 2 m along a side that is 20 / 2 - 0.9 = 9.1 m deep
    expect(unit(after, l + 1).area - unit(m, l + 1).area).toBeCloseTo(18.2, 1); expect(unit(m, r + 1).area - unit(after, r + 1).area).toBeCloseTo(18.2, 1)
    for (const i of g.zones[1].members) expect(unit(after, i + 1).area).toBeCloseTo(unit(m, i + 1).area, 1)
    expect(floor(after).grid!.zones[0].cuts[0]).toBeCloseTo(zone.cuts[0] + 2, 2); expect(Math.min(...moveWall(f, 0, 0, -999))).toBe(15)
  })
  test('units go where they are put; a list that misses one is ignored', () => {
    const at = (m: ReturnType<typeof buildModel>) => floor(m).grid!.zones.map(z => z.members)
    expect(at(buildModel(R, base({ arrange: [[3, 0], [2, 1]] })))).toEqual([[3, 0], [2, 1]]); expect(at(buildModel(R, base({ arrange: [[0, 1], [2]] })))).toEqual(at(buildModel(R, base()))); expect(at(buildModel(R, base({ arrange: [[0], [1, 2, 3]] })))).toEqual([[0], [1, 2, 3]])
  })
  test('the core goes to the chosen place, or the nearest that fits', () => {
    const core = (o: Partial<BuildingInput>) => { const f = floor(buildModel(R, base(o))), q = f.spaces.find(s => s.kind === 'core')!.shape[0]; return [q.reduce((t, p) => t + p[0], 0) / 4, q.reduce((t, p) => t + p[1], 0) / 4].map(x => Math.round(x * 100) / 100) }
    expect(core({ coreAt: { along: 0.25, up: true } })).toEqual([7.5, 13.4]); expect(core({ coreAt: { along: 0.25, up: false } })).toEqual([7.5, 6.6]); expect(core({ coreAt: { along: 0, up: true } })).toEqual([2.5, 13.4])
  })
  test('more cores and corridors: every m² is used once, on every shape', () => {
    for (const p of shapes) for (const o of [{ cores: [{ along: 0.9, up: false }] }, { crossings: [0.3] }, { crossings: [0.25, 0.8], cores: [{ along: 0.5, up: true }], units: 6 }, { corridorAt: 35, units: 3 }] as Partial<BuildingInput>[]) {
      const m = buildModel(site(p), base({ ...o, basements: 1 })), f = floor(m), overlap = f.spaces.reduce((t, s) => t + areaOf(s.shape), 0)
      expect(Math.abs(overlap - f.area), JSON.stringify(o)).toBeLessThan(0.2); expect(f.spaces.filter(s => s.kind === 'core').length).toBe(1 + (o.cores?.length ?? 0)); expect(f.spaces.filter(s => s.kind === 'unit').length).toBe(o.units ?? 4)
      expect(f.spaces.filter(s => s.kind === 'unit').every(s => s.area > 1)).toBe(true)
    }
    // a 1.8 m corridor across a 20 m building takes 1.8 x (20 - 1.8) more
    const a = floor(buildModel(R, base())), b = floor(buildModel(R, base({ crossings: [0.2] }))), hall = (f: typeof a) => f.spaces.find(s => s.kind === 'corridor')!.area; expect(hall(b) - hall(a)).toBeCloseTo(32.76, 1)
    expect(buildModel(R, base({ coreWidth: 14, cores: [{ along: .5, up: true }, { along: .5, up: true }, { along: .5, up: true }, { along: .5, up: true }] })).issues.map(i => i.code)).toContain('core_no_room')
  })
})

describe('rooms', () => {
  test('suggested rooms fill every unit, open from the entrance, on every shape', () => {
    for (const p of shapes) for (const units of [1, 2, 4, 6]) for (const usage of ['residential', 'administrative'] as const) {
      const m = buildModel(site(p), base({ units })), f = floor(m)
      for (const s of f.spaces.filter(x => x.kind === 'unit')) {
        const u = planUnit(f, s, usage), name = `${units} units, unit ${s.number}`
        expect(Math.abs(u.rooms.reduce((t, r) => t + r.area, 0) - s.area), name).toBeLessThan(0.8); expect(u.rooms.every(r => r.door), name).toBe(true); expect(roomPlan.safeParse(u.plan).success).toBe(true)
        if (usage === 'residential' && s.area > 60) for (const k of ['kitchen', 'bath', 'living']) expect(u.rooms.some(r => r.kind === k), `${name} ${k} ${s.area}`).toBe(true)
      }
    }
  })
  test('with a hall, bedrooms and the living room open from it', () => {
    const m = buildModel(R, base()), u = planUnit(floor(m), unit(m, 1), 'residential'), hall = u.rooms.findIndex(r => r.kind === 'hall'); expect(hall).toBeGreaterThan(-1)
    for (const [i, r] of u.rooms.entries()) if (['bed', 'master', 'living'].includes(r.kind)) expect(u.doors.some(d => u.edges.some(e => e.rooms.includes(i) && e.rooms.includes(hall) && Math.hypot((e.a[0] + e.b[0]) / 2 - d.at[0], (e.a[1] + e.b[1]) / 2 - d.at[1]) < 0.01)), r.kind).toBe(true)
  })
  const m = buildModel(R, base()), f = floor(m), s = unit(m, 1), two: RoomPlan = { nodes: [{ cut: 'u', at: 0.5, a: 1, b: 2 }, { kind: 'living' }, { kind: 'bed' }] }
  test('split, move, rename and remove', () => {
    const area = (p: RoomPlan) => planUnit(f, s, 'residential', p).rooms.map(r => [r.kind, Math.round(r.area / s.area * 100)])
    const three = splitRoom(two, 2, 't', 'bath'); expect(area(three).map(x => x[0])).toEqual(['living', 'bed', 'bath']); expect(area(three).reduce((t, x) => t + (x[1] as number), 0)).toBeGreaterThan(98)
    expect(area(setRoom(three, 1, 'office'))[0][0]).toBe('office'); expect(area(removeRoom(three, 3)).map(x => x[0])).toEqual(['living', 'bath']); expect(area(removeRoom(three, 1)).map(x => x[0])).toEqual(['bed', 'bath']); expect(removeRoom({ nodes: [{ kind: 'bed' }] }, 0).nodes.length).toBe(1)
    const moved = moveRoomWall(two, 0, 0.3); expect(moved.nodes[0]).toMatchObject({ at: 0.3 }); expect(two.nodes[0]).toMatchObject({ at: 0.5 }); expect(area(moved)[0][1]).toBeLessThan(area(two)[0][1] as number)
    for (const p of [three, removeRoom(three, 3), removeRoom(three, 1)]) expect(roomPlan.safeParse(p).success).toBe(true)
  })
  test('dragging a wall puts it under the pointer, also inside another part', () => {
    const p = splitRoom(splitRoom(two, 2, 't', 'bath'), 4, 'u', 'store'), u = planUnit(f, s, 'residential', p)
    for (const w of u.walls) { const c: Point = [(w.from[0] + w.to[0]) / 2, (w.from[1] + w.to[1]) / 2]; expect(wallShare(u, w.node, c)).toBeCloseTo((p.nodes[w.node] as { at: number }).at, 3) }
  })
  test('doors: automatic ones reach every room, saved ones stay, and a closed or dark room is reported', () => {
    const auto = planUnit(f, s, 'residential', two), fixed = planUnit(f, s, 'residential', { ...two, doors: savedDoors(auto) }); expect(auto.doors.length).toBe(2); expect(fixed.doors.map(d => d.at.map(x => Math.round(x * 100)))).toEqual(auto.doors.map(d => d.at.map(x => Math.round(x * 100)))); expect(fixed.issues).toEqual([])
    expect(planUnit(f, s, 'residential', { ...two, doors: [] }).issues).toContainEqual({ level: 'check', code: 'room_closed', values: { unit: 1, rooms: 1 } }); expect(planUnit(f, s, 'residential', { ...two, doors: [{ x: 0.02, y: 0.5 }] }).issues.map(i => i.code)).toContain('door_off')
    expect(planUnit(f, s, 'residential', { nodes: [{ cut: 't', at: 0.3, a: 1, b: 2 }, { cut: 'u', at: 0.5, a: 3, b: 4 }, { kind: 'living' }, { kind: 'bath' }, { kind: 'bed' }] }).issues.map(i => i.code)).toContain('room_dark')
  })
  test('broken room lists are refused', () => {
    const bad: object[] = [{ nodes: [] }, { nodes: [{ cut: 'u', at: 0.5, a: 1, b: 1 }, { kind: 'bed' }] }, { nodes: [{ cut: 'u', at: 0.5, a: 1, b: 2 }, { kind: 'bed' }] }, { nodes: [{ kind: 'bed' }, { kind: 'bed' }] }, { nodes: [{ cut: 'u', at: 0.5, a: 1, b: 2 }, { cut: 'u', at: 0.5, a: 1, b: 2 }, { kind: 'bed' }] }, { nodes: [{ kind: 'pool' }] }]
    for (const b of bad) expect(roomPlan.safeParse(b).success, JSON.stringify(b)).toBe(false)
    expect(buildingInput.safeParse(base({ rooms: { 0: two }, arrange: [[0, 1], [2, 3]], coreAt: { along: .5, up: true } })).success).toBe(true); expect(buildingInput.safeParse(base({ rooms: { x: two } as never })).success).toBe(false)
  })
  test('grid coordinates go both ways', () => { const g = { axis: 0.7 }, p: Point = [3, -8], q = fromGrid(g, toGrid(g, p)); expect(q[0]).toBeCloseTo(3); expect(q[1]).toBeCloseTo(-8) })
})
