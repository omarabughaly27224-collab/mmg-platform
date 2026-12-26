// Building model. Every plan, elevation, 3D view and area figure is read from the object returned by buildModel.
import { difference, FillRule, intersect, union } from 'clipper2-ts'
import type { BuildingInput, CorePlace, SiteInput } from '@mmg/schema'
import { analyseSite, boundaryIssues, buildableLand, type Issue, lengthsOf, type Point, SCALE, signedArea, type SiteResult } from './site.ts'

export type Space = { kind: 'unit' | 'shop' | 'core' | 'corridor' | 'services' | 'parking'; number: number; shape: Point[][]; area: number }
export type Floor = { level: number; bottom: number; height: number; outline: Point[][]; area: number; spaces: Space[]; grid?: Grid }
/** How a floor is divided, for editing. u runs along the corridor and v across it, both turned by `axis`. */
export type Grid = { axis: number; low: number; high: number; span: [number, number]; zones: Zone[]; cross: number[] }
/** One stretch of corridor: its units in order, and the walls between them */
export type Zone = { side: 0 | 1; from: number; to: number; members: number[]; cuts: number[] }
export type Opening = { side: number; level: number; from: number; width: number; bottom: number; height: number; kind: 'window' | 'shopfront' | 'door' }
export type Areas = { footprint: number; coverage: number; gfa: number; basement: number; bua: number; nsa: number; efficiency: number; far: number; height: number; units: number; shops: number; parking: number; parkingNeeded: number | null }
/** One outside wall. The first ones are the sides of the footprint; floors with another outline add their own. */
export type Wall = { start: Point; end: Point; length: number; block: number }
/** Neighbouring floors with the same outline */
export type Block = { outline: Point[]; from: number; to: number; bottom: number; top: number }
export type Model = { walls: Wall[]; blocks: Block[]; site: SiteResult; issues: Issue[]; valid: boolean; footprint: Point[]; sides: number[]; floors: Floor[]; openings: Opening[]; areas: Areas; axis: number }

const MIN_WIDTH = 6 // metres; narrower links between two parts of a building are flagged
const toInt = (q: Point[]) => q.map(([x, y]) => ({ x: Math.round(x * SCALE), y: Math.round(y * SCALE) }))
const fromInt = (r: { x: number; y: number }[][]) => r.map(q => q.map((o): Point => [o.x / SCALE, o.y / SCALE]))
const ccw = (q: Point[]) => signedArea(q) < 0 ? [...q].reverse() : q
export const areaOf = (r: Point[][]) => r.reduce((s, q) => s + signedArea(q), 0)
const clean = (r: Point[][]) => r.filter(q => Math.abs(signedArea(q)) > 0.01)
const cutOut = (a: Point[][], b: Point[][]) => clean(fromInt(difference(a.map(toInt), b.map(toInt), FillRule.NonZero)))
const overlap = (a: Point[][], b: Point[][]) => clean(fromInt(intersect(a.map(toInt), b.map(toInt), FillRule.NonZero)))
const join = (a: Point[][]) => clean(fromInt(union(a.map(toInt), FillRule.NonZero)))

/** Shrinks a shape evenly until it has the wanted area, so any plot shape gives a sensible footprint. */
function shrinkTo(shape: Point[], target: number): Point[] {
  if (signedArea(shape) <= target + 1e-6) return shape
  const at = (d: number) => buildableLand(shape, shape.map(() => d)).filter(q => signedArea(q) > 0).sort((a, b) => signedArea(b) - signedArea(a))[0]
  let low = 0, high = Math.sqrt(signedArea(shape)), best = shape
  for (let i = 0; i < 40; i++) { const mid = (low + high) / 2, q = at(mid); if (q && signedArea(q) > target) low = mid; else { high = mid; if (q) best = q } }
  return best
}

/** Finds the cut position where `size(position)` reaches `target`. `size` must grow with position. */
function solve(size: (x: number) => number, target: number, low: number, high: number) {
  for (let i = 0; i < 40; i++) { const mid = (low + high) / 2; if (size(mid) < target) low = mid; else high = mid }
  return (low + high) / 2
}

/** A smaller floor. It steps back evenly on all sides; when that would leave the core outside, it keeps the part around the core and the rest becomes a terrace. */
function smaller(shape: Point[], target: number, frame: Frame): Point[] {
  const c = Math.cos(frame.axis), s = Math.sin(frame.axis), out = (q: Point[]) => q.map(([u, v]): Point => [u * c - v * s, u * s + v * c]), core = out(frame.core), holds = (q: Point[]) => areaOf(overlap([q], [core])) > signedArea(core) - 0.01
  const even = shrinkTo(shape, target)
  if (holds(even)) return even
  const at = (frame.core[0][0] + frame.core[2][0]) / 2, far = Math.sqrt(signedArea(shape)) * 10, slice = (h: number) => overlap([shape], [out([[at - h, -far], [at + h, -far], [at + h, far], [at - h, far]].map(([u, v]): Point => [u, v + frame.middle]))])
  return slice(solve(h => areaOf(slice(h)), target, 0, far)).find(holds) ?? even
}
type Frame = { axis: number; middle: number; core: Point[]; extra: Point[][]; cross: number[] }
type Wanted = { wanted: number | number[]; arrange?: number[][] }
/** One floor: a corridor through the middle, the core beside it, and units along both sides, equal or sized by a list.
 *  With a `frame` from another floor, the cores and corridors stay in line with it. */
function layout(outline: Point[], b: BuildingInput, { wanted, arrange }: Wanted, kind: 'unit' | 'shop', issues: Issue[], frame?: Frame): { spaces: Space[]; frame: Frame; grid?: Grid } {
  const mix = typeof wanted === 'number' ? null : wanted, count = mix ? mix.length : wanted as number
  const lengths = lengthsOf(outline), longest = lengths.indexOf(Math.max(...lengths)), p = outline[longest], q = outline[(longest + 1) % outline.length]
  const axis = frame?.axis ?? Math.atan2(q[1] - p[1], q[0] - p[0]), c = Math.cos(axis), s = Math.sin(axis)
  const flat = outline.map(([x, y]): Point => [x * c + y * s, -x * s + y * c]), back = (r: Point[][]) => r.map(g => g.map(([u, v]): Point => [u * c - v * s, u * s + v * c]))
  const us = flat.map(o => o[0]), vs = flat.map(o => o[1]), [u0, u1, v0, v1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)]
  const box = (a: number, d: number, e: number, f: number): Point[] => [[a, d], [e, d], [e, f], [a, f]]
  const total = signedArea(flat), below = (v: number) => areaOf(overlap([flat], [box(u0 - 1, v0 - 1, u1 + 1, v)])), size = b.coreWidth * b.coreDepth
  const middle = frame?.middle ?? solve(below, total * (b.corridorAt ?? 50) / 100, v0, v1), low = middle - b.corridor / 2, high = middle + b.corridor / 2
  const cross = frame?.cross ?? [...(b.crossings ?? [])].sort((x, y) => x - y).map(x => u0 + x * (u1 - u0)), strips = cross.map(x => box(x - b.corridor / 2, v0 - 1, x + b.corridor / 2, v1 + 1))
  const inside = (r: Point[]) => areaOf(overlap([flat], [r])) > size - 0.01, clear = (r: Point[], of: Point[][]) => !of.length || areaOf(overlap([r], of)) < 0.01
  const rect = (u: number, up: boolean) => up ? box(u - b.coreWidth / 2, high, u + b.coreWidth / 2, high + b.coreDepth) : box(u - b.coreWidth / 2, low - b.coreDepth, u + b.coreWidth / 2, low)
  /** Nearest place to `centre` where a core fits completely, trying the sides in the order given */
  const seek = (centre: number, sides: boolean[], steps: number, taken: Point[][]) => { for (let k = 0; k <= steps; k++) for (const sign of [1, -1]) for (const up of sides) { const r = rect(centre + sign * k * (u1 - u0) / 120, up); if (inside(r) && clear(r, strips) && clear(r, taken)) return r } }
  const chosen = ({ along, up }: CorePlace, taken: Point[][]) => { const u = u0 + along * (u1 - u0); return seek(u, [up], 120, taken) ?? seek(u, [!up], 120, taken) }
  let core: Point[] | undefined, extra: Point[][] = []
  if (frame) { core = inside(frame.core) ? frame.core : undefined; extra = frame.extra.filter(inside) }
  else {
    core = b.coreAt ? chosen(b.coreAt, []) : seek(solve(u => areaOf(overlap([flat], [box(u0 - 1, v0 - 1, u, v1 + 1)])), total / 2, u0, u1), [true, false], 60, [])
    if (core) for (const place of b.cores ?? []) { const r = chosen(place, [core, ...extra]); if (r) extra.push(r); else issues.push({ level: 'conflict', code: 'core_no_room' }) }
  }
  if (!core) { issues.push({ level: 'conflict', code: frame ? 'core_above' : 'core_does_not_fit' }); return { spaces: [], frame: { axis, middle, core: [], extra: [], cross } } }
  const cores = [core, ...extra], main = box(u0 - 1, low, u1 + 1, high), corridor = strips.length ? join(overlap([flat], [main]).concat(...strips.map(x => overlap([flat], [x])))) : overlap([flat], [main]), free = cutOut([flat], [main, ...strips, ...cores])
  // Every stretch of land between corridors, first below the main corridor and then above it
  const ends = [u0 - 1, ...cross.flatMap(x => [x - b.corridor / 2, x + b.corridor / 2]), u1 + 1], parts = [0, 1].flatMap(side => Array.from({ length: cross.length + 1 }, (_, i) => ({ side: side as 0 | 1, from: ends[i * 2], to: ends[i * 2 + 1], land: overlap(free, [side ? box(ends[i * 2], high, ends[i * 2 + 1], v1 + 1) : box(ends[i * 2], v0 - 1, ends[i * 2 + 1], low)]) }))).filter(x => !cross.length || areaOf(x.land) > 0.01)
  const sizes = parts.map(x => areaOf(x.land)), all = sizes.reduce((t, x) => t + x, 0), order = Array.from({ length: count }, (_, i) => i)
  // Which units go on each stretch, by their place in the list
  let members: number[][]
  if (arrange && arrange.length === parts.length && arrange.flat().sort((x, y) => x - y).join() === order.join()) members = arrange
  else if (mix || parts.length !== 2) {
    // Largest first, always to the stretch with most room left, so all of them end up close to what was asked
    const want = mix ?? order.map(() => 1), asked = want.reduce((t, x) => t + x, 0), left = sizes.map(x => x / all * asked)
    members = parts.map(() => [])
    for (const i of [...order].sort((x, y) => want[y] - want[x] || x - y)) { const h = left.indexOf(Math.max(...left)); members[h].push(i); left[h] -= want[i] }
    members.forEach(m => m.sort((x, y) => x - y))
  } else {
    let first = Math.round(count * sizes[0] / all)
    if (count > 1) first = Math.max(sizes[0] > 1 ? 1 : 0, Math.min(count - (sizes[1] > 1 ? 1 : 0), first))
    members = [order.slice(0, first), order.slice(first)]
  }
  const spaces: Space[] = [], zones: Zone[] = []
  parts.forEach(({ side, from, to, land }, h) => {
    const mine = members[h], n = mine.length, weight = mine.map(i => mix?.[i] ?? 1), whole = weight.reduce((t, x) => t + x, 0), upTo = (u: number) => overlap(land, [box(u0 - 1, v0 - 1, u, v1 + 1)])
    const inner = Array.from({ length: Math.max(0, n - 1) }, (_, i) => solve(u => areaOf(upTo(u)), sizes[h] * weight.slice(0, i + 1).reduce((t, x) => t + x, 0) / whole, u0, u1))
    zones.push({ side, from: Math.max(from, u0), to: Math.min(to, u1), members: mine, cuts: inner })
    if (!n) { if (sizes[h] > 0.01) spaces.push({ kind: 'services', number: 0, shape: back(land), area: sizes[h] }); return }
    const cuts = [u0 - 1, ...inner, u1 + 1], edge = side ? high : low
    for (let i = 0; i < n; i++) {
      const shape = overlap(land, [box(cuts[i], v0 - 1, cuts[i + 1], v1 + 1)]), number = mine[i] + 1
      spaces.push({ kind, number, shape: back(shape), area: areaOf(shape) })
      // A usable unit is one piece, opens on a corridor, and is not a thin strip
      const near = (x: number, y: number) => Math.abs(x - y) < 0.002, side2 = (x: number) => cross.some(k => near(x, k - b.corridor / 2) || near(x, k + b.corridor / 2))
      const door = Math.max(0, ...shape.flatMap(g => g.map((a, j) => { const z = g[(j + 1) % g.length]; return near(a[1], edge) && near(z[1], edge) ? Math.abs(z[0] - a[0]) : near(a[0], z[0]) && side2(a[0]) ? Math.abs(z[1] - a[1]) : 0 })))
      const pieces = shape.filter(g => signedArea(g) > 0).length, us2 = shape.flat().map(o => o[0]), wide = us2.length ? Math.max(...us2) - Math.min(...us2) : 0
      if (pieces !== 1) issues.push({ level: 'check', code: 'unit_split', values: { unit: number } })
      else if (door < 1) issues.push({ level: 'check', code: 'unit_no_access', values: { unit: number } })
      else if (wide < 3) issues.push({ level: 'check', code: 'unit_narrow', values: { unit: number, width: wide } })
    }
  })
  if (mix) {
    const asked = mix.reduce((t, x) => t + x, 0), off = spaces.filter(x => x.kind === kind).map(x => ({ unit: x.number, area: x.area, asked: mix[x.number - 1], by: Math.abs(x.area / mix[x.number - 1] - 1) })).sort((x, y) => y.by - x.by)[0]
    if (Math.abs(asked / all - 1) > 0.05) issues.push({ level: 'check', code: 'mix_total', values: { asked, free: all } })
    else if (off && off.by > 0.1) issues.push({ level: 'check', code: 'mix_unit', values: { unit: off.unit, area: off.area, asked: off.asked } })
  }
  cores.forEach(x => spaces.push({ kind: 'core', number: 0, shape: back([x]), area: size }))
  spaces.push({ kind: 'corridor', number: 0, shape: back(corridor), area: areaOf(corridor) })
  return { spaces, frame: { axis, middle, core, extra, cross }, grid: { axis, low, high, span: [u0, u1], zones, cross } }
}

export const toGrid = (g: { axis: number }, [x, y]: Point): Point => { const c = Math.cos(g.axis), s = Math.sin(g.axis); return [x * c + y * s, -x * s + y * c] }
export const fromGrid = (g: { axis: number }, [u, v]: Point): Point => { const c = Math.cos(g.axis), s = Math.sin(g.axis); return [u * c - v * s, u * s + v * c] }
/** Unit areas after the wall between two neighbours moves to `u`. Only those two change, and neither gets smaller than 15 m². */
export function moveWall(f: Floor, zone: number, cut: number, u: number): number[] {
  const g = f.grid!, units = f.spaces.filter(s => s.kind === 'unit').sort((a, b) => a.number - b.number), mix = units.map(x => Math.round(x.area * 100) / 100), [l, r] = [g.zones[zone].members[cut], g.zones[zone].members[cut + 1]], both = units[l].area + units[r].area
  const left = [l, r].reduce((t, i) => t + areaOf(overlap(units[i].shape.map(q => q.map(p => toGrid(g, p))), [[[-1e5, -1e5], [u, -1e5], [u, 1e5], [-1e5, 1e5]]])), 0), a = Math.max(15, Math.min(both - 15, left))
  mix[l] = Math.round(a * 100) / 100; mix[r] = Math.round((both - a) * 100) / 100
  return mix
}

export function buildModel(input: SiteInput, b: BuildingInput): Model {
  const site = analyseSite(input), issues: Issue[] = [], none: Areas = { footprint: 0, coverage: 0, gfa: 0, basement: 0, bua: 0, nsa: 0, efficiency: 0, far: 0, height: 0, units: 0, shops: 0, parking: 0, parkingNeeded: null }
  const empty = (): Model => ({ site, issues, valid: false, footprint: [], sides: [], floors: [], openings: [], areas: none, axis: 0, walls: [], blocks: [] })
  const land = site.buildable.filter(q => signedArea(q) > 0).sort((p, q) => signedArea(q) - signedArea(p))[0]
  if (!site.valid || !land) { issues.push({ level: 'error', code: 'no_land' }); return empty() }
  if (b.outline) {
    const wrong = boundaryIssues(b.outline as Point[])
    if (wrong.length) { issues.push(...wrong); return empty() }
  }
  const footprint = b.outline ? ccw(b.outline as Point[]) : shrinkTo(land, Math.min(signedArea(land), site.footprint) * b.cover / 100)
  const area = signedArea(footprint), plot = ccw(input.points as Point[])
  const outside = areaOf(cutOut([footprint], site.buildable))
  if (outside > 0.05) issues.push({ level: 'conflict', code: 'outside_land', values: { area: outside } })

  // Shrinking by half the least width splits a building that is joined by a thin neck
  if (buildableLand(footprint, footprint.map(() => MIN_WIDTH / 2)).filter(q => signedArea(q) > 1).length > 1) issues.push({ level: 'check', code: 'thin_neck', values: { width: MIN_WIDTH } })
  const groupOf = (level: number) => b.groups?.findLast(g => level >= g.from && level <= g.to), upperLevels = Array.from({ length: b.floors - 1 }, (_, i) => i + 1)
  const typicalIssues: Issue[] = [], typical = layout(footprint, b, { wanted: b.mix ?? b.units, arrange: b.arrange }, 'unit', typicalIssues), groundIssues: Issue[] = [], isTypical = b.groundUse === 'units' || b.floors === 1 || upperLevels.some(i => !groupOf(i))
  issues.push(...typicalIssues.filter(x => isTypical || x.level !== 'check'))
  const lower = b.groundUse === 'units' ? typical : layout(footprint, b, { wanted: b.groundUse === 'shops' ? b.shops : 1 }, 'shop', groundIssues), ground = b.groundUse === 'units' ? typical.spaces : lower.spaces.map((x): Space => b.groundUse === 'services' && x.kind === 'shop' ? { ...x, kind: 'services', number: 0 } : x)
  if (b.groundUse === 'shops') issues.push(...groundIssues.filter(x => !x.code.startsWith('core_')).map(x => ({ ...x, code: x.code.replace('unit_', 'shop_') })))

  // Each group is laid out once, around the same core and corridor as the floors below it
  const special = new Map((b.groups ?? []).filter(g => typical.frame.core.length && upperLevels.some(i => groupOf(i) === g)).map(g => {
    const outline = g.cover < 100 ? smaller(footprint, area * g.cover / 100, typical.frame) : footprint, own: Issue[] = [], plan = layout(outline, b, { wanted: g.mix ?? g.units, arrange: g.arrange }, 'unit', own, typical.frame)
    issues.push(...own.map(x => ({ ...x, values: { ...x.values, level: upperLevels.find(i => groupOf(i) === g)! } })))
    return [g, { outline, spaces: plan.spaces, grid: plan.grid }] as const
  }))
  const floors: Floor[] = []
  const under = b.basementExtent === 'plot' ? plot : footprint, core = typical.spaces.filter(x => x.kind === 'core')
  for (let i = b.basements; i > 0; i--) {
    const rest = cutOut([under], core.flatMap(x => x.shape))
    floors.push({ level: -i, bottom: -i * b.basementHeight, height: b.basementHeight, outline: [under], area: signedArea(under), spaces: [...core, { kind: 'parking', number: 0, shape: rest, area: areaOf(rest) }] })
  }
  for (let i = 0; i < b.floors; i++) {
    const own = i ? special.get(groupOf(i)!) : undefined, outline = own?.outline ?? footprint, last = floors.at(-1)
    if (i && last && signedArea(outline) > last.area + 1) issues.push({ level: 'check', code: 'overhang', values: { level: i } })
    floors.push({ level: i, bottom: i ? b.groundHeight + (i - 1) * b.floorHeight : 0, height: i ? b.floorHeight : b.groundHeight, outline: [outline], area: own ? signedArea(outline) : area, spaces: own?.spaces ?? (i ? typical.spaces : ground), grid: own ? own.grid : i ? typical.grid : lower.grid })
  }
  const blocks: Block[] = []
  for (const f of floors) if (f.level >= 0) { const last = blocks.at(-1), top = f.bottom + f.height; if (last && last.outline === f.outline[0]) { last.to = f.level; last.top = top } else blocks.push({ outline: f.outline[0], from: f.level, to: f.level, bottom: f.bottom, top }) }
  const walls = blocks.flatMap((k, block) => lengthsOf(k.outline).map((length, i): Wall => ({ start: k.outline[i], end: k.outline[(i + 1) % k.outline.length], length, block })))

  const sides = lengthsOf(footprint), openings: Opening[] = [], entrance = nearestStreetSide(footprint, input)
  walls.forEach(({ length, block }, side) => {
    const n = Math.floor((length - 0.6) / b.bay + 1e-9), start = (length - n * b.bay) / 2
    for (const f of floors) if (f.level >= blocks[block].from && f.level <= blocks[block].to) for (let i = 0; i < n; i++) {
      const centre = start + (i + 0.5) * b.bay, door = f.level === 0 && side === entrance && i === Math.floor(n / 2), shop = f.level === 0 && b.groundUse === 'shops'
      const width = Math.min(shop ? b.bay - 0.4 : b.windowWidth, b.bay - 0.2), height = Math.min(door ? 2.4 : shop ? f.height - 0.9 : b.windowHeight, f.height - 0.4)
      openings.push({ side, level: f.level, from: centre - width / 2, width, bottom: f.bottom + (door || shop ? 0.05 : Math.max(0.1, Math.min(0.9, f.height - height - 0.3))), height, kind: door ? 'door' : shop ? 'shopfront' : 'window' })
    }
  })

  const sum = (kind: Space['kind']) => floors.flatMap(f => f.spaces).filter(x => x.kind === kind), size = (a: Space[]) => a.reduce((t, x) => t + x.area, 0)
  const gfa = floors.filter(f => f.level >= 0).reduce((t, f) => t + f.area, 0), basement = floors.filter(f => f.level < 0).reduce((t, f) => t + f.area, 0), nsa = size(sum('unit')) + size(sum('shop'))
  const height = b.groundHeight + (b.floors - 1) * b.floorHeight, rules = input.rules
  const areas: Areas = {
    footprint: area, coverage: area / site.area * 100, gfa, basement, bua: gfa + basement, nsa, efficiency: nsa / gfa, far: gfa / site.area, height, units: sum('unit').length, shops: sum('shop').length,
    parking: floors.filter(f => f.level < 0).reduce((t, f) => t + Math.floor(size(f.spaces.filter(x => x.kind === 'parking')) / b.areaPerSpace + 1e-9), 0),
    parkingNeeded: rules.areaPerParking === null ? null : Math.ceil(gfa / rules.areaPerParking - 1e-9),
  }
  const over = (code: string, value: number, limit: number | null) => { if (limit !== null && value > limit * (1 + 1e-6) + 1e-6) issues.push({ level: 'conflict', code, values: { value, limit } }) }
  over('over_coverage', areas.coverage, rules.coverage); over('over_floors', b.floors, rules.maxFloors); over('over_height', height, rules.maxHeight); over('over_far', areas.far, rules.far)
  if (areas.parkingNeeded !== null && areas.parking < areas.parkingNeeded) issues.push({ level: 'conflict', code: 'short_parking', values: { have: areas.parking, need: areas.parkingNeeded } })
  return { site, issues, valid: true, footprint, sides, floors, openings, areas, axis: typical.frame.axis, walls, blocks }
}

/** The side of the building that faces a street and lies closest to it */
function nearestStreetSide(f: Point[], input: SiteInput) {
  const mid = (p: Point[], i: number): Point => { const a = p[i], z = p[(i + 1) % p.length]; return [(a[0] + z[0]) / 2, (a[1] + z[1]) / 2] }
  const p = input.points as Point[], streets = input.sides.flatMap((s, i) => s.street ? [mid(p, i)] : []), lengths = lengthsOf(f)
  if (!streets.length) return lengths.indexOf(Math.max(...lengths))
  const far = f.map((_, i) => lengths[i] < 3 ? Infinity : Math.min(...streets.map(s => Math.hypot(s[0] - mid(f, i)[0], s[1] - mid(f, i)[1]))))
  return far.indexOf(Math.min(...far))
}

/** Starting values for a new design. They are assumptions, shown and editable on screen. */
export function defaultBuilding(site: SiteInput): BuildingInput {
  const r = analyseSite(site)
  return {
    cover: 100, outline: null, floors: Math.max(1, Math.min(200, r.floors ?? 1)), basements: 0, groundHeight: site.rules.groundHeight, floorHeight: site.rules.floorHeight, basementHeight: 3.2, basementExtent: 'footprint',
    units: Math.max(1, Math.min(24, Math.round(r.footprint / 150))), groundUse: 'units', shops: 3, coreWidth: 5, coreDepth: 5, corridor: 1.8, areaPerSpace: 30, windowWidth: 1.6, windowHeight: 1.5, bay: 3.2, style: 'wesal',
  }
}
export { join as joinShapes }
