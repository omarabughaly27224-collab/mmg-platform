// Rooms inside one unit. A unit is split by walls, each wall making two parts, so rooms always fill it with no gaps.
import { FillRule, intersect } from 'clipper2-ts'
import type { BuildingInput, RoomKind, RoomNode, RoomPlan, Shaft, SiteInput } from '@mmg/schema'
import { areaOf, buildModel, type Floor, fromGrid, shaftPlaces, type Space, toGrid } from './building.ts'
import { type Issue, type Point, SCALE, signedArea } from './site.ts'

export type Room = { node: number; kind: RoomKind; shape: Point[][]; area: number; window: boolean; air: boolean; door: boolean }
/** A wall that can be moved. `from` and `to` are its ends, before the unit's outline cuts it. */
export type RoomWall = { node: number; cut: 'u' | 't'; from: Point; to: Point }
export type Door = { at: Point; angle: number; width: number; entrance: boolean; index: number }
export type Edge = { a: Point; b: Point; rooms: [number, number] }
export type UnitPlan = { plan: RoomPlan; rooms: Room[]; walls: RoomWall[]; doors: Door[]; edges: Edge[]; issues: Issue[]; box: UnitBox }
/** The unit's own measures: x runs along the corridor and y away from it, both from 0 to 1 */
export type UnitBox = { axis: number; u0: number; u1: number; edge: number; depth: number; side: 0 | 1; entry: Point; entryAngle: number }

const clip = (a: Point[][], b: Point[]) => { const i = (q: Point[]) => q.map(([x, y]) => ({ x: Math.round(x * SCALE), y: Math.round(y * SCALE) })); return intersect(a.map(i), [i(signedArea(b) < 0 ? [...b].reverse() : b)], FillRule.NonZero).map(q => q.map((o): Point => [o.x / SCALE, o.y / SCALE])).filter(q => Math.abs(signedArea(q)) > 0.05) }
export const inUnit = (b: UnitBox, [x, y]: Point): Point => { const t = y * b.depth; return fromGrid(b, [b.u0 + x * (b.u1 - b.u0), b.side ? b.edge + t : b.edge - t]) }
export const toUnit = (b: UnitBox, p: Point): Point => { const [u, v] = toGrid(b, p); return [(u - b.u0) / (b.u1 - b.u0), (b.side ? v - b.edge : b.edge - v) / b.depth] }

/** Stretches where two outlines run along each other */
function shared(a: Point[][], b: Point[][]): { a: Point; b: Point; length: number }[] {
  const out: { a: Point; b: Point; length: number }[] = []
  for (const p of a) p.forEach((s, i) => {
    const e = p[(i + 1) % p.length], l = Math.hypot(e[0] - s[0], e[1] - s[1]); if (l < 0.05) return
    const ux = (e[0] - s[0]) / l, uy = (e[1] - s[1]) / l, off = (q: Point) => Math.abs((q[0] - s[0]) * uy - (q[1] - s[1]) * ux), along = (q: Point) => (q[0] - s[0]) * ux + (q[1] - s[1]) * uy
    for (const q of b) q.forEach((x, j) => { const y = q[(j + 1) % q.length]; if (off(x) > 0.005 || off(y) > 0.005) return; const lo = Math.max(0, Math.min(along(x), along(y))), hi = Math.min(l, Math.max(along(x), along(y))); if (hi - lo > 0.05) out.push({ a: [s[0] + ux * lo, s[1] + uy * lo], b: [s[0] + ux * hi, s[1] + uy * hi], length: hi - lo }) })
  })
  return out.sort((x, y) => y.length - x.length)
}
const mid = (e: { a: Point; b: Point }): Point => [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2]

function measure(f: Floor, unit: Space): UnitBox {
  const g = f.grid!, zone = g.zones.find(z => z.members.includes(unit.number - 1))!, side = zone.side, edge = side ? g.high : g.low, flat = unit.shape.flat().map(p => toGrid(g, p)), us = flat.map(p => p[0]), depth = Math.max(...flat.map(p => side ? p[1] - edge : edge - p[1]))
  const door = shared(unit.shape, f.spaces.filter(s => s.kind === 'corridor').flatMap(s => s.shape))[0], u0 = Math.min(...us), u1 = Math.max(...us)
  return { axis: g.axis, u0, u1, edge, depth, side, entry: door ? mid(door) : fromGrid(g, [(u0 + u1) / 2, edge]), entryAngle: door ? Math.atan2(door.b[1] - door.a[1], door.b[0] - door.a[0]) : g.axis }
}

/** Metres along the corridor taken by shafts, and cores beside them, at each end of a unit */
function margins(f: Floor, b: UnitBox): [number, number] {
  if (!f.spaces.some(s => s.kind === 'shaft')) return [0, 0]
  const W = b.u1 - b.u0, taken = f.spaces.filter(s => (s.kind === 'shaft' || s.kind === 'core') && s.shape.length).map(s => { const q = s.shape.flat().map(p => toUnit(b, p)), xs = q.map(p => p[0] * W), ys = q.map(p => p[1] * b.depth); return { a: Math.min(...xs), z: Math.max(...xs), near: Math.min(...ys) < 1 && Math.max(...ys) > 0.5, shaft: s.kind === 'shaft' } }).filter(x => x.near && x.z > 0.05 && x.a < W - 0.05)
  const walk = (list: { a: number; z: number; shaft: boolean }[]) => { let m = 0, found = false; for (const x of list.sort((p, q) => p.a - q.a)) if (x.a <= m + 0.3 && x.z > m) { m = x.z; found = x.shaft } return found && m < W * 0.6 ? m : 0 }
  return [walk([...taken]), walk(taken.map(x => ({ ...x, a: W - x.z, z: W - x.a })))]
}

type Tree = RoomKind | { cut: 'u' | 't'; at: number; a: Tree; b: Tree }
function flatten(t: Tree): RoomNode[] { const out: RoomNode[] = [], add = (x: Tree): number => { const i = out.push(typeof x === 'string' ? { kind: x } : { cut: x.cut, at: Math.max(0.02, Math.min(0.98, Math.round(x.at * 1e4) / 1e4)), a: 0, b: 0 }) - 1; if (typeof x !== 'string') { const n = out[i] as Extract<RoomNode, { cut: string }>; n.a = add(x.a); n.b = add(x.b) } return i }; add(t); return out }
/** Rooms in a row with the given widths in metres */
function row(list: [Tree, number][]): Tree { if (list.length === 1) return list[0][0]; const total = list.reduce((s, x) => s + x[1], 0); return { cut: 'u', at: list[0][1] / total, a: list[0][0], b: row(list.slice(1)) } }

/** A starting layout. In a unit with a bend, a room can fall outside it; the largest spare room then takes over the missing use. */
export function suggestRooms(f: Floor, unit: Space, usage: SiteInput['usage']): RoomPlan {
  const first = suggest(f, unit, usage, true)
  if (!margins(f, measure(f, unit)).some(Boolean)) return first
  // Beside a shaft there are two layouts to choose from: closed rooms count most, then rooms without air
  const score = (p: RoomPlan) => { const r = planUnit(f, unit, usage, p).rooms; return r.filter(x => !x.door).length * 100 + r.filter(x => ['kitchen', 'bath'].includes(x.kind) && !x.window && !x.air).length }, other = suggest(f, unit, usage, false)
  return score(other) < score(first) ? other : first
}
function suggest(f: Floor, unit: Space, usage: SiteInput['usage'], shafts: boolean): RoomPlan {
  let plan = template(f, unit, usage, shafts)
  for (const need of (['living', 'kitchen', 'bath'] as const).filter(k => plan.nodes.some(n => 'kind' in n && n.kind === k))) {
    const seen = planUnit(f, unit, usage, plan).rooms
    if (seen.some(r => r.kind === need)) continue
    const spare = seen.filter(r => !['living', 'kitchen', 'bath', 'entry'].includes(r.kind) || seen.filter(o => o.kind === r.kind).length > 1).sort((a, b) => b.area - a.area)[0]
    if (spare) plan = setRoom(plan, spare.node, need)
  }
  return plan
}
/** Services by the corridor, a hall, then living and bedrooms by the windows. Sizes are common ones, not MMG data. */
function template(f: Floor, unit: Space, usage: SiteInput['usage'], shafts: boolean): RoomPlan {
  const b = measure(f, unit), W = b.u1 - b.u0, T = b.depth, at = Math.max(0, Math.min(W, toUnit(b, b.entry)[0] * W)), business = usage === 'commercial' || usage === 'administrative' || usage === 'medical'
  const most = Math.max(1, Math.floor(W / 3)), beds = business ? 0 : Math.min(most - 1, unit.area < 55 ? 0 : unit.area < 90 ? 1 : unit.area < 140 ? 2 : unit.area < 200 ? 3 : 4)
  let front: [Tree, number][] = business ? Array.from({ length: Math.max(1, Math.min(8, Math.round(W / 4))) }, (): [Tree, number] => ['office', 1]) : [['living', beds ? 1.5 : 1], ...Array.from({ length: beds }, (_, i): [Tree, number] => [i === beds - 1 ? 'master' : 'bed', i === beds - 1 ? 1.15 : 1])]
  if (at > W / 2) front = front.reverse()
  if (T < 4.2 || W < 4) return { nodes: flatten(W >= T ? row(at > W / 2 ? [['bath', 1], [front[0][0], 2]] : [[front[0][0], 2], ['bath', 1]]) : { cut: 't', at: 0.35, a: 'bath', b: front[0][0] }) }
  // Entrance where the door is, kitchen on the wider side of it, bathrooms on the other
  const lobby = Math.min(1.8, W * 0.3), [ml, mr] = shafts ? margins(f, b) : [0, 0], start = Math.max(ml, Math.min(W - mr - lobby, at - lobby / 2)), left = start - ml, right = W - mr - start - lobby
  const services = (w: number, big: boolean): [Tree, number][] => w < 1.2 ? [] : big ? w > 5.4 && unit.area > 170 ? [['kitchen', w * 0.45], ['bath', w * 0.3], ['maid', w * 0.25]] : w > 3.4 ? [['kitchen', w * 0.6], ['bath', w * 0.4]] : [['kitchen', w]] : w > 4 ? [['bath', w / 2], ['store', w / 2]] : [['bath', w]]
  if (ml || mr) {
    // Beside a shaft the bathroom and kitchen lie one behind the other, so both open on it
    const stack = T >= 8, wet: Tree = stack ? { cut: 't', at: 0.42, a: 'bath', b: 'kitchen' } : 'kitchen', main = left < 1.6 ? 1 : right < 1.6 ? 0 : ml && mr ? left >= right ? 0 : 1 : ml ? 0 : 1
    // The other side: a bedroom where it has a facade, or a second bathroom in a large unit
    const facade = (s: number) => shared(unit.shape, f.outline).some(e => e.length > 1.5 && [e.a, e.b].every(p => Math.abs(toUnit(b, p)[0] - s) < 0.01)), far = (w: number, s: number): [Tree, number][] => {
      const [kind, most]: [RoomKind, number] = stack && unit.area < 140 ? facade(s) && w > 2.8 ? ['bed', 4.5] : ['store', w] : ['bath', 2.4]
      return w - most > 1.2 ? [['store', w - most], [kind, most]] : [[kind, w]]
    }
    const part = (w: number, m: number, s: number): [Tree, number][] => w < 1.2 ? [] : s === main ? w > 5 ? [['store', w - 3.6], [wet, 3.6 + m]] : [[wet, w + m]] : m ? stack && unit.area > 140 ? [[{ cut: 't', at: 0.5, a: 'bath', b: 'bath' }, w + m]] : [['bath', w + m]] : far(w, s)
    const a = part(left, ml, 0).reverse(), z = part(right, mr, 1), spare = (left < 1.2 ? left + ml : 0) + (right < 1.2 ? right + mr : 0), back = row([...a, ['entry', lobby + spare], ...z]), deep = stack ? 3.6 : Math.max(2, Math.min(3, T * 0.3))
    return { nodes: flatten(T < 6.4 ? { cut: 't', at: 2 / T, a: back, b: row(front) } : { cut: 't', at: deep / T, a: back, b: { cut: 't', at: 1.3 / (T - deep), a: 'hall', b: row(front) } }) }
  }
  const l = services(left, left >= right).reverse(), r = services(right, right > left), extra = (left < 1.2 ? left : 0) + (right < 1.2 ? right : 0), back = row([...l, ['entry', lobby + extra], ...r]), rooms = row(front)
  if (T < 6.4) return { nodes: flatten({ cut: 't', at: 2 / T, a: back, b: rooms }) }
  const deep = Math.max(2, Math.min(3, T * 0.3))
  return { nodes: flatten({ cut: 't', at: deep / T, a: back, b: { cut: 't', at: 1.3 / (T - deep), a: 'hall', b: rooms } }) }
}

const PASSAGE = ['hall', 'entry', 'living'], NEEDS_WINDOW = ['living', 'master', 'bed', 'office'], DOOR = 0.9
export function planUnit(f: Floor, unit: Space, usage: SiteInput['usage'], saved?: RoomPlan): UnitPlan {
  const box = measure(f, unit), plan = saved ?? suggestRooms(f, unit, usage), rooms: Room[] = [], walls: RoomWall[] = [], issues: Issue[] = [], shafts = f.spaces.filter(s => s.kind === 'shaft').flatMap(s => s.shape)
  const visit = (i: number, x0: number, y0: number, x1: number, y1: number) => {
    const n = plan.nodes[i]
    if ('kind' in n) { const shape = clip(unit.shape, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(p => inUnit(box, p as Point))), area = areaOf(shape); if (area > 0.3) rooms.push({ node: i, kind: n.kind, shape, area, window: shared(shape, f.outline).some(e => e.length > 0.8), air: shared(shape, shafts).some(e => e.length > 0.6), door: false }); return }
    if (n.cut === 'u') { const x = x0 + (x1 - x0) * n.at; walls.push({ node: i, cut: 'u', from: inUnit(box, [x, y0]), to: inUnit(box, [x, y1]) }); visit(n.a, x0, y0, x, y1); visit(n.b, x, y0, x1, y1) }
    else { const y = y0 + (y1 - y0) * n.at; walls.push({ node: i, cut: 't', from: inUnit(box, [x0, y]), to: inUnit(box, [x1, y]) }); visit(n.a, x0, y0, x1, y); visit(n.b, x0, y, x1, y1) }
  }
  visit(0, 0, 0, 1, 1)
  const edges: Edge[] = rooms.flatMap((r, i) => rooms.slice(i + 1).flatMap((o, j) => shared(r.shape, o.shape).map(e => ({ a: e.a, b: e.b, rooms: [i, i + 1 + j] as [number, number] })))), long = (e: Edge) => Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1])
  const place = (e: Edge, at: Point, index: number): Door => ({ at, angle: Math.atan2(e.b[1] - e.a[1], e.b[0] - e.a[0]), width: Math.min(DOOR, long(e) - 0.1), entrance: false, index })
  // The front door opens into the room that touches the corridor there
  const away = (r: Room) => Math.min(...r.shape.flatMap(q => q.map((a, i) => { const b = q[(i + 1) % q.length], l2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2 || 1, k = Math.max(0, Math.min(1, ((box.entry[0] - a[0]) * (b[0] - a[0]) + (box.entry[1] - a[1]) * (b[1] - a[1])) / l2)); return Math.hypot(box.entry[0] - a[0] - k * (b[0] - a[0]), box.entry[1] - a[1] - k * (b[1] - a[1])) })))
  const first = rooms.length ? rooms.map((r, i) => [away(r), i]).sort((a, b) => a[0] - b[0])[0][1] : -1, doors: Door[] = [{ at: box.entry, angle: box.entryAngle, width: 1, entrance: true, index: -1 }], links: [number, number][] = []
  if (plan.doors) plan.doors.forEach((d, index) => {
    // A saved door sits on the nearest wall between two rooms; when a wall moved away from it, it is left out and reported
    const p = inUnit(box, [d.x, d.y]), found = edges.filter(e => long(e) >= 0.7).map(e => { const l = long(e), ux = (e.b[0] - e.a[0]) / l, uy = (e.b[1] - e.a[1]) / l, k = Math.max(0.4, Math.min(l - 0.4, (p[0] - e.a[0]) * ux + (p[1] - e.a[1]) * uy)), at: Point = l < 0.8 ? mid(e) : [e.a[0] + ux * k, e.a[1] + uy * k]; return { e, at, gap: Math.hypot(at[0] - p[0], at[1] - p[1]) } }).sort((a, b) => a.gap - b.gap)[0]
    if (found && found.gap < 0.8) { doors.push(place(found.e, found.at, index)); links.push(found.e.rooms) } else issues.push({ level: 'check', code: 'door_off', values: { unit: unit.number } })
  })
  else if (first >= 0) {
    // Walk from the entrance: passages first, then anything still closed off
    const seen = new Set([first]), rank = (i: number) => { const k = PASSAGE.indexOf(rooms[i].kind); return k < 0 ? 9 : k }
    const step = (any: boolean) => {
      for (;;) {
        const next = edges.filter(e => long(e) >= 0.8).flatMap(e => { const [i, j] = e.rooms, from = seen.has(i) ? i : seen.has(j) ? j : -1, to = from === i ? j : i; return from < 0 || seen.has(to) || (!any && from !== first && rank(from) > 8) ? [] : [{ e, from, to }] })
          // The hall comes first, both as the next room to reach and as the room to open from
          .sort((a, b) => Math.min(rank(b.to), 9) === Math.min(rank(a.to), 9) ? rank(a.from) - rank(b.from) || long(b.e) - long(a.e) : rank(a.to) - rank(b.to))[0]
        if (!next) return
        seen.add(next.to); doors.push(place(next.e, mid(next.e), doors.length - 1)); links.push(next.e.rooms)
      }
    }
    step(false); step(true)
  }
  const open = new Set([first]); for (let more = true; more;) { more = false; for (const [i, j] of links) if (open.has(i) !== open.has(j)) { open.add(i); open.add(j); more = true } }
  rooms.forEach((r, i) => { r.door = open.has(i) })
  const closed = rooms.filter(r => !r.door).length, dark = rooms.filter(r => NEEDS_WINDOW.includes(r.kind) && !r.window).length, airless = rooms.filter(r => (r.kind === 'kitchen' || r.kind === 'bath') && !r.window && !r.air).length
  if (closed) issues.push({ level: 'check', code: 'room_closed', values: { unit: unit.number, rooms: closed } })
  if (dark) issues.push({ level: 'check', code: 'room_dark', values: { unit: unit.number, rooms: dark } })
  if (airless) issues.push({ level: 'check', code: 'room_airless', values: { unit: unit.number, rooms: airless } })
  return { plan, rooms, walls, doors, edges, issues, box }
}

const list = (p: RoomPlan) => structuredClone(p.nodes)
/** Adds a wall through the middle of a room; the new part gets `kind` */
export function splitRoom(p: RoomPlan, node: number, cut: 'u' | 't', kind: RoomKind): RoomPlan { const nodes = list(p), old = nodes[node]; if (!('kind' in old) || nodes.length > 61) return p; nodes[node] = { cut, at: 0.5, a: nodes.length, b: nodes.length + 1 }; nodes.push({ kind: old.kind }, { kind }); return { ...p, nodes } }
export function moveRoomWall(p: RoomPlan, node: number, at: number): RoomPlan { const nodes = list(p), n = nodes[node]; if ('cut' in n) n.at = Math.max(0.02, Math.min(0.98, Math.round(at * 1e4) / 1e4)); return { ...p, nodes } }
export function setRoom(p: RoomPlan, node: number, kind: RoomKind): RoomPlan { const nodes = list(p); if ('kind' in nodes[node]) nodes[node] = { kind }; return { ...p, nodes } }
/** Removes a room: the wall beside it goes, and what was on the other side takes its place */
export function removeRoom(p: RoomPlan, node: number): RoomPlan {
  const at = p.nodes.findIndex(n => 'cut' in n && (n.a === node || n.b === node))
  if (at < 0) return p
  const wall = p.nodes[at] as Extract<RoomNode, { cut: string }>, keep = wall.a === node ? wall.b : wall.a
  const tree = (i: number): Tree => { const j = i === at ? keep : i, n = p.nodes[j]; return 'kind' in n ? n.kind : { cut: n.cut, at: n.at, a: tree(n.a), b: tree(n.b) } }
  return { ...p, nodes: flatten(tree(0)) }
}
/** Share of a wall's own part of the unit, for a point on the plan */
export function wallShare(u: UnitPlan, node: number, p: Point): number {
  const [x, y] = toUnit(u.box, p); let r = [0, 0, 1, 1], i = 0
  while (i !== node) { const n = u.plan.nodes[i] as Extract<RoomNode, { cut: string }>, k = n.cut === 'u' ? r[0] + (r[2] - r[0]) * n.at : r[1] + (r[3] - r[1]) * n.at, holds = (j: number): boolean => { if (j === node) return true; const m = u.plan.nodes[j]; return 'cut' in m && (holds(m.a) || holds(m.b)) }; if (holds(n.a)) { r = n.cut === 'u' ? [r[0], r[1], k, r[3]] : [r[0], r[1], r[2], k]; i = n.a } else { r = n.cut === 'u' ? [k, r[1], r[2], r[3]] : [r[0], k, r[2], r[3]]; i = n.b } }
  return (u.plan.nodes[node] as { cut: string }).cut === 'u' ? (x - r[0]) / (r[2] - r[0]) : (y - r[1]) / (r[3] - r[1])
}
export const savedDoors = (u: UnitPlan) => u.doors.filter(d => !d.entrance).map(d => { const [x, y] = toUnit(u.box, d.at); return { x: Math.round(x * 1e4) / 1e4, y: Math.round(y * 1e4) / 1e4 } })
/** Which group a floor belongs to, or -1 for a typical floor */
export const groupAt = (b: BuildingInput, level: number) => level > 0 ? b.groups?.findLastIndex(g => level >= g.from && level <= g.to) ?? -1 : -1
/** Rooms of every unit on one floor, by unit number */
export function floorPlans(f: Floor, b: BuildingInput, usage: SiteInput['usage']): Map<number, UnitPlan> {
  const own = b.groups?.[groupAt(b, f.level)] ?? b
  return new Map(f.grid ? f.spaces.filter(s => s.kind === 'unit' && s.shape.length).map(s => [s.number, planUnit(f, s, usage, own.rooms?.[s.number - 1])]) : [])
}
/** Shafts for a design, on every floor it has. One that would close off a unit or a room is left out. */
export function suggestShafts(site: SiteInput, b: BuildingInput): Shaft[] {
  const at = (shafts?: Shaft[]) => { const x = { ...b, floors: Math.min(b.floors, 2), groups: undefined, shafts }, m = buildModel(site, x); return { m, bad: m.issues.filter(i => ['unit_no_access', 'unit_split', 'shaft_cut'].includes(i.code)).length + [...floorPlans(m.floors.at(-1)!, x, site.usage).values()].flatMap(u => u.rooms).filter(r => !r.door).length } }
  const allowed = at().bad
  return shaftPlaces(buildModel(site, { ...b, shafts: undefined })).reduce<Shaft[]>((kept, x) => at([...kept, x]).bad > allowed ? kept : [...kept, x], [])
}
/** Percent of the floor on the first side of a corridor whose middle is at `v` */
export function corridorShare(f: Floor, v: number): number {
  const g = f.grid!, flat = f.outline.map(q => q.map(p => toGrid(g, p)))
  return Math.max(15, Math.min(85, Math.round(areaOf(flat.flatMap(q => clip([q], [[-1e4, -1e4], [1e4, -1e4], [1e4, v], [-1e4, v]]))) / areaOf(flat) * 1000) / 10))
}
