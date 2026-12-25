// Building model. Every plan, elevation, 3D view and area figure is read from the object returned by buildModel.
import { difference, FillRule, intersect, union } from 'clipper2-ts'
import type { BuildingInput, SiteInput } from '@mmg/schema'
import { analyseSite, boundaryIssues, buildableLand, type Issue, lengthsOf, type Point, SCALE, signedArea, type SiteResult } from './site.ts'

export type Space = { kind: 'unit' | 'shop' | 'core' | 'corridor' | 'services' | 'parking'; number: number; shape: Point[][]; area: number }
export type Floor = { level: number; bottom: number; height: number; outline: Point[][]; area: number; spaces: Space[] }
export type Opening = { side: number; level: number; from: number; width: number; bottom: number; height: number; kind: 'window' | 'shopfront' | 'door' }
export type Areas = { footprint: number; coverage: number; gfa: number; basement: number; bua: number; nsa: number; efficiency: number; far: number; height: number; units: number; shops: number; parking: number; parkingNeeded: number | null }
export type Model = { site: SiteResult; issues: Issue[]; valid: boolean; footprint: Point[]; sides: number[]; floors: Floor[]; openings: Opening[]; areas: Areas; axis: number }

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

/** One typical floor: a corridor through the middle, the core beside it, and equal units along both sides. */
function layout(outline: Point[], b: BuildingInput, count: number, kind: 'unit' | 'shop', issues: Issue[]): { spaces: Space[]; axis: number } {
  const lengths = lengthsOf(outline), longest = lengths.indexOf(Math.max(...lengths)), p = outline[longest], q = outline[(longest + 1) % outline.length]
  const axis = Math.atan2(q[1] - p[1], q[0] - p[0]), c = Math.cos(axis), s = Math.sin(axis)
  // u runs along the corridor, v across it
  const flat = outline.map(([x, y]): Point => [x * c + y * s, -x * s + y * c]), back = (r: Point[][]) => r.map(g => g.map(([u, v]): Point => [u * c - v * s, u * s + v * c]))
  const us = flat.map(o => o[0]), vs = flat.map(o => o[1]), [u0, u1, v0, v1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)]
  const box = (a: number, d: number, e: number, f: number): Point[] => [[a, d], [e, d], [e, f], [a, f]]
  const total = signedArea(flat), below = (v: number) => areaOf(overlap([flat], [box(u0 - 1, v0 - 1, u1 + 1, v)]))
  const middle = solve(below, total / 2, v0, v1), low = middle - b.corridor / 2, high = middle + b.corridor / 2
  // Core: nearest place to the middle where it fits completely, on either side of the corridor
  let core: Point[] | undefined
  const centre = solve(u => areaOf(overlap([flat], [box(u0 - 1, v0 - 1, u, v1 + 1)])), total / 2, u0, u1), size = b.coreWidth * b.coreDepth
  search: for (let k = 0; k <= 60; k++) for (const sign of [1, -1]) for (const up of [true, false]) {
    const u = centre + sign * k * (u1 - u0) / 120, r = up ? box(u - b.coreWidth / 2, high, u + b.coreWidth / 2, high + b.coreDepth) : box(u - b.coreWidth / 2, low - b.coreDepth, u + b.coreWidth / 2, low)
    if (areaOf(overlap([flat], [r])) > size - 0.01) { core = r; break search }
  }
  if (!core) { issues.push({ level: 'conflict', code: 'core_does_not_fit' }); return { spaces: [], axis } }
  const corridor = overlap([flat], [box(u0 - 1, low, u1 + 1, high)]), free = cutOut([flat], [box(u0 - 1, low, u1 + 1, high), core])
  const halves = [overlap(free, [box(u0 - 1, v0 - 1, u1 + 1, low)]), overlap(free, [box(u0 - 1, high, u1 + 1, v1 + 1)])], sizes = halves.map(areaOf), all = sizes[0] + sizes[1]
  let first = Math.round(count * sizes[0] / all)
  if (count > 1) first = Math.max(sizes[0] > 1 ? 1 : 0, Math.min(count - (sizes[1] > 1 ? 1 : 0), first))
  const spaces: Space[] = []
  halves.forEach((half, h) => {
    const n = h ? count - first : first, upTo = (u: number) => overlap(half, [box(u0 - 1, v0 - 1, u, v1 + 1)])
    if (!n) { if (sizes[h] > 0.01) spaces.push({ kind: 'services', number: 0, shape: back(half), area: sizes[h] }); return }
    const cuts = [u0 - 1, ...Array.from({ length: n - 1 }, (_, i) => solve(u => areaOf(upTo(u)), sizes[h] * (i + 1) / n, u0, u1)), u1 + 1]
    for (let i = 0; i < n; i++) {
      const shape = overlap(half, [box(cuts[i], v0 - 1, cuts[i + 1], v1 + 1)]), number = spaces.filter(x => x.kind === kind).length + 1
      spaces.push({ kind, number, shape: back(shape), area: areaOf(shape) })
      // A usable unit is one piece, opens on the corridor, and is not a thin strip
      const door = corridor.length ? Math.max(0, ...shape.flatMap(g => g.map((a, j) => { const z = g[(j + 1) % g.length], edge = h ? high : low; return Math.abs(a[1] - edge) < 0.002 && Math.abs(z[1] - edge) < 0.002 ? Math.abs(z[0] - a[0]) : 0 }))) : 0
      const pieces = shape.filter(g => signedArea(g) > 0).length, us2 = shape.flat().map(o => o[0]), wide = us2.length ? Math.max(...us2) - Math.min(...us2) : 0
      if (pieces !== 1) issues.push({ level: 'check', code: 'unit_split', values: { unit: number } })
      else if (door < 1) issues.push({ level: 'check', code: 'unit_no_access', values: { unit: number } })
      else if (wide < 3) issues.push({ level: 'check', code: 'unit_narrow', values: { unit: number, width: wide } })
    }
  })
  spaces.push({ kind: 'core', number: 0, shape: back([core]), area: size }, { kind: 'corridor', number: 0, shape: back(corridor), area: areaOf(corridor) })
  return { spaces, axis }
}

export function buildModel(input: SiteInput, b: BuildingInput): Model {
  const site = analyseSite(input), issues: Issue[] = [], none: Areas = { footprint: 0, coverage: 0, gfa: 0, basement: 0, bua: 0, nsa: 0, efficiency: 0, far: 0, height: 0, units: 0, shops: 0, parking: 0, parkingNeeded: null }
  const empty = (): Model => ({ site, issues, valid: false, footprint: [], sides: [], floors: [], openings: [], areas: none, axis: 0 })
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
  const typical = layout(footprint, b, b.units, 'unit', issues), groundIssues: Issue[] = []
  const ground = b.groundUse === 'units' ? typical.spaces : layout(footprint, b, b.groundUse === 'shops' ? b.shops : 1, 'shop', groundIssues).spaces.map((x): Space => b.groundUse === 'services' && x.kind === 'shop' ? { ...x, kind: 'services', number: 0 } : x)
  if (b.groundUse === 'shops') issues.push(...groundIssues.filter(x => x.code !== 'core_does_not_fit').map(x => ({ ...x, code: x.code.replace('unit_', 'shop_') })))

  const floors: Floor[] = []
  const under = b.basementExtent === 'plot' ? plot : footprint, core = typical.spaces.filter(x => x.kind === 'core')
  for (let i = b.basements; i > 0; i--) {
    const rest = cutOut([under], core.flatMap(x => x.shape))
    floors.push({ level: -i, bottom: -i * b.basementHeight, height: b.basementHeight, outline: [under], area: signedArea(under), spaces: [...core, { kind: 'parking', number: 0, shape: rest, area: areaOf(rest) }] })
  }
  for (let i = 0; i < b.floors; i++) floors.push({ level: i, bottom: i ? b.groundHeight + (i - 1) * b.floorHeight : 0, height: i ? b.floorHeight : b.groundHeight, outline: [footprint], area, spaces: i ? typical.spaces : ground })

  const sides = lengthsOf(footprint), openings: Opening[] = [], entrance = nearestStreetSide(footprint, input)
  sides.forEach((length, side) => {
    const n = Math.floor((length - 0.6) / b.bay + 1e-9), start = (length - n * b.bay) / 2
    for (const f of floors) if (f.level >= 0) for (let i = 0; i < n; i++) {
      const centre = start + (i + 0.5) * b.bay, door = f.level === 0 && side === entrance && i === Math.floor(n / 2), shop = f.level === 0 && b.groundUse === 'shops'
      const width = Math.min(shop ? b.bay - 0.4 : b.windowWidth, b.bay - 0.2), height = Math.min(door ? 2.4 : shop ? f.height - 0.9 : b.windowHeight, f.height - 0.4)
      openings.push({ side, level: f.level, from: centre - width / 2, width, bottom: f.bottom + (door || shop ? 0.05 : Math.max(0.1, Math.min(0.9, f.height - height - 0.3))), height, kind: door ? 'door' : shop ? 'shopfront' : 'window' })
    }
  })

  const sum = (kind: Space['kind']) => floors.flatMap(f => f.spaces).filter(x => x.kind === kind), size = (a: Space[]) => a.reduce((t, x) => t + x.area, 0)
  const gfa = area * b.floors, basement = floors.filter(f => f.level < 0).reduce((t, f) => t + f.area, 0), nsa = size(sum('unit')) + size(sum('shop'))
  const height = b.groundHeight + (b.floors - 1) * b.floorHeight, rules = input.rules
  const areas: Areas = {
    footprint: area, coverage: area / site.area * 100, gfa, basement, bua: gfa + basement, nsa, efficiency: nsa / gfa, far: gfa / site.area, height, units: sum('unit').length, shops: sum('shop').length,
    parking: floors.filter(f => f.level < 0).reduce((t, f) => t + Math.floor(size(f.spaces.filter(x => x.kind === 'parking')) / b.areaPerSpace + 1e-9), 0),
    parkingNeeded: rules.areaPerParking === null ? null : Math.ceil(gfa / rules.areaPerParking - 1e-9),
  }
  const over = (code: string, value: number, limit: number | null) => { if (limit !== null && value > limit * (1 + 1e-6) + 1e-6) issues.push({ level: 'conflict', code, values: { value, limit } }) }
  over('over_coverage', areas.coverage, rules.coverage); over('over_floors', b.floors, rules.maxFloors); over('over_height', height, rules.maxHeight); over('over_far', areas.far, rules.far)
  if (areas.parkingNeeded !== null && areas.parking < areas.parkingNeeded) issues.push({ level: 'conflict', code: 'short_parking', values: { have: areas.parking, need: areas.parkingNeeded } })
  return { site, issues, valid: true, footprint, sides, floors, openings, areas, axis: typical.axis }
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
