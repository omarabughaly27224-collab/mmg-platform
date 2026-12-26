// Building model. Every plan, elevation, 3D view and area figure is read from the object returned by buildModel.
import { difference, FillRule, intersect, union } from 'clipper2-ts'
import type { BuildingInput, CorePlace, Shaft, SiteInput } from '@mmg/schema'
import { analyseSite, boundaryIssues, buildableLand, type Issue, lengthsOf, type Point, SCALE, signedArea, type SiteResult } from './site.ts'

export type Space = { kind: 'unit' | 'shop' | 'core' | 'corridor' | 'services' | 'parking' | 'shaft'; number: number; shape: Point[][]; area: number }
/** `slab` is the outline without the air shafts, and `area` is its size */
export type Floor = { level: number; bottom: number; height: number; outline: Point[][]; slab: Point[][]; area: number; spaces: Space[]; grid?: Grid }
/** How a floor is divided, for editing. u runs along the corridor and v across it, both turned by `axis`. */
export type Grid = { axis: number; low: number; high: number; span: [number, number]; rise: [number, number]; zones: Zone[]; cross: number[] }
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
type Frame = { axis: number; middle: number; core: Point[]; extra: Point[][]; cross: number[]; shafts: Point[][][] }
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
  if (!core) { issues.push({ level: 'conflict', code: frame ? 'core_above' : 'core_does_not_fit' }); return { spaces: [], frame: { axis, middle, core: [], extra: [], cross, shafts: [] } } }
  const cores = [core, ...extra], main = box(u0 - 1, low, u1 + 1, high), corridor = strips.length ? join(overlap([flat], [main]).concat(...strips.map(x => overlap([flat], [x])))) : overlap([flat], [main])
  // Shafts slide along the main corridor and give way to cores, other corridors and earlier shafts
  const shafts: Point[][][] = frame ? frame.shafts.map(r => overlap(r, [flat])) : []
  if (!frame) for (const [i, x] of (b.shafts ?? []).entries()) {
    const u = u0 + x.along * (u1 - u0), raw = v0 + x.across * (v1 - v0), gap = (b.corridor + x.depth) / 2, v = Math.abs(raw - middle) < gap ? middle + (raw < middle ? -gap : gap) : raw
    const left = cutOut(overlap([flat], [box(u - x.width / 2, v - x.depth / 2, u + x.width / 2, v + x.depth / 2)]), [...strips, ...cores, ...shafts.flat()]), size = areaOf(left), whole = x.width * x.depth
    shafts.push(left)
    if (size < whole * 0.98) issues.push({ level: 'check', code: 'shaft_cut', values: { shaft: i + 1, area: size, whole } })
  }
  const free = cutOut([flat], [main, ...strips, ...cores, ...shafts.flat()])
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
  shafts.forEach((x, i) => { if (x.length) spaces.push({ kind: 'shaft', number: i + 1, shape: back(x), area: areaOf(x) }) })
  spaces.push({ kind: 'corridor', number: 0, shape: back(corridor), area: areaOf(corridor) })
  return { spaces, frame: { axis, middle, core, extra, cross, shafts }, grid: { axis, low, high, span: [u0, u1], rise: [v0, v1], zones, cross } }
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

/** Smallest inside shaft for kitchens, bathrooms and stairs in a building of this height, from article 98 of the executive regulations of law 119 of 2008. The figure must still be confirmed by an engineer. */
export const SHAFT_SIDE = 2.5
export const shaftArea = (height: number) => 7.5 + 2.5 * Math.max(0, Math.ceil(height / 10 - 1e-9) - 1)
export function shaftSize(height: number): { width: number; depth: number } { const up = (x: number) => Math.ceil(x * 10 - 1e-6) / 10, need = shaftArea(height), width = Math.max(SHAFT_SIDE, up(need / 4)); return { width, depth: up(need / width) } }
/** Shafts beside the corridor where two units meet, so both can open kitchens and bathrooms on them. Where a core is in the way, or would leave a gap too narrow to use, one goes on each side of it. */
export function shaftPlaces(m: Model): Shaft[] {
  const f = m.floors.find(x => x.level === 1) ?? m.floors.find(x => x.level === 0), g = f?.grid
  if (!f || !g) return []
  const { width, depth } = shaftSize(m.areas.height), flat = (r: Point[][]) => r.map(q => q.map(p => toGrid(g, p))), land = flat(f.outline), taken = f.spaces.filter(s => s.kind === 'core').flatMap(s => flat(s.shape)), out: Shaft[] = []
  const add = (u: number, side: 0 | 1) => {
    const v = side ? g.high : g.low - depth, r: Point[] = [[u - width / 2, v], [u + width / 2, v], [u + width / 2, v + depth], [u - width / 2, v + depth]], whole = width * depth
    if (out.length > 15 || areaOf(overlap(land, [r])) < whole - 0.01 || areaOf(overlap(taken, [r])) > 0.01 || g.cross.some(x => Math.abs(x - u) < (width + g.high - g.low) / 2)) return
    taken.push(r); out.push({ along: (u - g.span[0]) / (g.span[1] - g.span[0]), across: (v + depth / 2 - g.rise[0]) / (g.rise[1] - g.rise[0]), width, depth })
  }
  for (const z of g.zones) z.cuts.forEach((u, i) => {
    if (i % 2 && i < z.cuts.length - 1) return
    const v = z.side ? g.high + 0.1 : g.low - 0.1, core = taken.find(q => { const us = q.map(p => p[0]), vs = q.map(p => p[1]); return Math.min(...us) < u + width / 2 + 1.2 && Math.max(...us) > u - width / 2 - 1.2 && Math.min(...vs) < v && Math.max(...vs) > v })
    if (core) { const us = core.map(p => p[0]); add(Math.min(...us) - width / 2, z.side); add(Math.max(...us) + width / 2, z.side) } else add(u, z.side)
  })
  return out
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

  for (const s of typical.spaces.filter(x => x.kind === 'shaft')) {
    const x = b.shafts![s.number - 1], need = shaftArea(b.groundHeight + (b.floors - 1) * b.floorHeight)
    if (s.area < need - 0.05 || Math.min(x.width, x.depth) < SHAFT_SIDE - 1e-6) issues.push({ level: 'check', code: 'shaft_small', values: { shaft: s.number, area: s.area, need, side: SHAFT_SIDE } })
  }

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
    floors.push({ level: -i, bottom: -i * b.basementHeight, height: b.basementHeight, outline: [under], slab: [under], area: signedArea(under), spaces: [...core, { kind: 'parking', number: 0, shape: rest, area: areaOf(rest) }] })
  }
  for (let i = 0; i < b.floors; i++) {
    const own = i ? special.get(groupOf(i)!) : undefined, outline = own?.outline ?? footprint, last = floors.at(-1), spaces = own?.spaces ?? (i ? typical.spaces : ground), holes = spaces.filter(x => x.kind === 'shaft')
    const slab = holes.length ? cutOut([outline], holes.flatMap(x => x.shape)) : [outline]
    if (i && last && signedArea(outline) > signedArea(last.outline[0]) + 1) issues.push({ level: 'check', code: 'overhang', values: { level: i } })
    floors.push({ level: i, bottom: i ? b.groundHeight + (i - 1) * b.floorHeight : 0, height: i ? b.floorHeight : b.groundHeight, outline: [outline], slab, area: holes.length ? areaOf(slab) : own ? signedArea(outline) : area, spaces, grid: own ? own.grid : i ? typical.grid : lower.grid })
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
