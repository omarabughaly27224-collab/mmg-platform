// Rule-based proposals. Each strategy searches its own set of buildings and keeps the best by its own measure.
// Every figure comes from buildModel; nothing here estimates an area.
import type { BuildingInput, SiteInput } from '@mmg/schema'
import { areaOf, buildModel, defaultBuilding, type Model } from './building.ts'
import { difference, FillRule } from 'clipper2-ts'
import { lengthsOf, type Point, SCALE, signedArea } from './site.ts'

export const STRATEGIES = ['max', 'premium', 'usage', 'court'] as const
export type Strategy = (typeof STRATEGIES)[number]
export type Proposal = { strategy: Strategy; building: BuildingInput; model: Model; tried: number }
/** Measures used to compare designs. Higher is better except for `built`, which drives cost. */
export const measures = (m: Model) => ({
  nsa: m.areas.nsa, efficiency: m.areas.efficiency, unitSize: m.areas.units ? m.floors.flatMap(f => f.spaces).filter(s => s.kind === 'unit').reduce((t, s) => t + s.area, 0) / m.areas.units : 0,
  daylight: m.openings.reduce((t, o) => t + o.width * o.height, 0) / (m.areas.nsa || 1), parking: m.areas.parking - (m.areas.parkingNeeded ?? 0), built: m.areas.bua,
})
export type Measure = keyof ReturnType<typeof measures>

// Target unit size in m² for each usage, for the strategy that follows the intended usage. Assumptions, not MMG data.
const TARGET = { residential: 150, commercial: 80, administrative: 90, medical: 60, mixed: 120 }
const conflicts = (m: Model) => m.issues.filter(i => i.level !== 'check').length
const warnings = (m: Model) => m.issues.filter(i => i.level === 'check').length

/** Adds just enough basement for the parking rule, up to three levels */
function withParking(site: SiteInput, b: BuildingInput): Model & { input: BuildingInput } {
  let best: (Model & { input: BuildingInput }) | undefined
  for (const [basements, basementExtent] of [[0, 'footprint'], [1, 'footprint'], [1, 'plot'], [2, 'footprint'], [2, 'plot'], [3, 'plot']] as const) {
    const input = { ...b, basements, basementExtent }, m = { ...buildModel(site, input), input }
    if (!m.issues.some(i => i.code === 'short_parking')) return m
    best = !best || m.areas.parking > best.areas.parking ? m : best
  }
  return best!
}

/** Cuts a corner out of the footprint to make an open court */
function corners(f: Point[], share: number): Point[][] {
  const ints = (q: Point[]) => q.map(([x, y]) => ({ x: Math.round(x * SCALE), y: Math.round(y * SCALE) })), len = lengthsOf(f)
  return f.flatMap((c, i) => {
    const n = f[(i + 1) % f.length], p = f[(i + f.length - 1) % f.length], a = len[i], b = len[(i + f.length - 1) % f.length]
    if (a < 8 || b < 8) return []
    const u: Point = [(n[0] - c[0]) * share, (n[1] - c[1]) * share], v: Point = [(p[0] - c[0]) * share, (p[1] - c[1]) * share]
    const cut: Point[] = [c, [c[0] + u[0], c[1] + u[1]], [c[0] + u[0] + v[0], c[1] + u[1] + v[1]], [c[0] + v[0], c[1] + v[1]]], bigger = cut.map(([x, y]): Point => [x + (x - (c[0] + u[0] + v[0])) * 0.001, y + (y - (c[1] + u[1] + v[1])) * 0.001])
    const r = difference([ints(f)], [ints(signedArea(bigger) < 0 ? [...bigger].reverse() : bigger)], FillRule.NonZero).map(q => q.map((o): Point => [o.x / SCALE, o.y / SCALE])).filter(q => Math.abs(signedArea(q)) > 0.05)
    return r.length === 1 && signedArea(r[0]) > 0 && areaOf(r) < signedArea(f) - 1 ? [r[0]] : []
  })
}

export function generate(site: SiteInput): Proposal[] {
  const base = defaultBuilding(site), full = buildModel(site, base)
  if (!full.valid) return []
  const business = site.usage !== 'residential', ground = business ? 'shops' as const : 'units' as const
  const count = (area: number, target: number) => Math.max(1, Math.min(24, Math.round(area * 0.85 / target))), around = (n: number) => [...new Set([n - 1, n, n + 1].filter(x => x >= 1 && x <= 24))]
  const make = (cover: number, target: number, more: Partial<BuildingInput>) => { const a = full.areas.footprint * cover / 100; return around(count(a, target)).map(units => ({ ...base, cover, units, groundUse: ground, shops: Math.max(1, Math.min(24, Math.round(a / 90))), ...more })) }
  const taller = [0.4, 0.2, 0].map(x => base.floorHeight + x).find(h => site.rules.maxHeight === null || base.groundHeight + (base.floors - 1) * h <= site.rules.maxHeight + 1e-9) ?? base.floorHeight

  const sets: Record<Strategy, { options: BuildingInput[]; score: (m: Model) => number }> = {
    max: { options: [100, 97].flatMap(c => [100, 120].flatMap(t => make(c, t, { corridor: 1.5, style: 'wesal' }))), score: m => m.areas.nsa },
    premium: { options: [75, 85, 95].flatMap(c => make(c, 230, { floorHeight: taller, windowWidth: 2.4, windowHeight: 2, bay: 3.4, corridor: 2, style: 'hub' })), score: m => measures(m).daylight * 1000 + measures(m).unitSize },
    usage: { options: [90, 100].flatMap(c => [[5, 5], [4, 6], [6, 4]].flatMap(([coreWidth, coreDepth]) => make(c, TARGET[site.usage], { coreWidth, coreDepth, corridor: 1.6, style: 'azha' }))), score: m => m.areas.efficiency },
    court: { options: [0.3, 0.4].flatMap(s => corners(full.footprint, s).flatMap(outline => make(100, 160, { outline: outline as [number, number][], windowWidth: 2, bay: 3.2, style: 'azha' }))), score: m => measures(m).daylight * 1000 + m.areas.efficiency },
  }
  const out: Proposal[] = []
  for (const strategy of STRATEGIES) {
    const { options, score } = sets[strategy], models = options.map(o => withParking(site, o)).filter(m => m.valid && !m.issues.some(i => i.code === 'core_does_not_fit'))
    // Fewest broken limits first, then fewest layout warnings, then the strategy's own measure
    models.sort((a, b) => conflicts(a) - conflicts(b) || warnings(a) - warnings(b) || score(b) - score(a))
    // A proposal must really differ from the ones before it
    const pick = models.find(m => out.every(o => differ(o.model, m)))
    if (pick) { const { input, ...model } = pick; out.push({ strategy, building: input, model, tried: options.length }) }
  }
  return out
}
/** Different means at least 3% in footprint or sellable area, or another number of units */
export const differ = (a: Model, b: Model) => a.areas.units !== b.areas.units || (['footprint', 'nsa'] as const).some(k => Math.abs(a.areas[k] - b.areas[k]) > 0.03 * Math.max(a.areas[k], b.areas[k]))

/** For each design, the measures where it is best and worst of the group */
export function strengths(models: Model[]): { best: Measure[]; worst: Measure[] }[] {
  const all = models.map(measures), keys = Object.keys(all[0] ?? {}) as Measure[]
  return all.map(me => {
    const best: Measure[] = [], worst: Measure[] = []
    for (const k of keys) { const v = all.map(x => k === 'built' ? -x[k] : x[k]), mine = k === 'built' ? -me[k] : me[k], hi = Math.max(...v), lo = Math.min(...v); if (hi - lo > Math.abs(hi) * 0.01) { if (mine === hi) best.push(k); if (mine === lo) worst.push(k) } }
    return { best, worst }
  })
}
