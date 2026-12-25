// Site geometry. Pure functions only, so the browser and the server get identical results.
// Lengths are metres. Edge i runs from point i to point i + 1.
import { difference, FillRule } from 'clipper2-ts'
import type { SiteInput } from '@mmg/schema'

export type Point = [number, number]
export type Issue = { level: 'error' | 'conflict' | 'missing' | 'check'; code: string; edge?: number; point?: number; values?: Record<string, number> }
export type Limit = 'setbacks' | 'coverage' | 'floors' | 'height' | 'far'
export type SiteResult = {
  issues: Issue[]
  /** False when the boundary itself is wrong. Then nothing below is calculated. */
  valid: boolean
  area: number; perimeter: number; streetSides: number
  shape: 'square' | 'rectangle' | 'triangle' | 'right_angled' | 'irregular'
  lengths: number[]
  /** Outer rings, and holes if any, of the land left after setbacks */
  buildable: Point[][]; buildableArea: number
  footprint: number; footprintLimit: Limit
  floors: number | null; floorsLimit: Limit | null
  grossArea: number | null; grossLimit: Limit | null
  parking: number | null
}

export const SCALE = 10_000 // clipper works on whole numbers: tenths of a millimetre
const MIN_SIDE = 0.1, SLIVER = 0.01
export const signedArea = (p: Point[]) => p.reduce((s, [x, y], i) => { const [a, b] = p[(i + 1) % p.length]; return s + x * b - a * y }, 0) / 2
const next = <T>(a: T[], i: number) => a[(i + 1) % a.length]
const prev = (n: number, i: number) => (i + n - 1) % n
const cross = (a: Point, b: Point) => a[0] * b[1] - a[1] * b[0]
const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]]
const along = (p: Point, d: Point, k: number): Point => [p[0] + d[0] * k, p[1] + d[1] * k]

function touches(a: Point, b: Point, c: Point, d: Point) {
  const side = (p: Point, q: Point, r: Point) => { const v = cross(sub(q, p), sub(r, p)); return Math.abs(v) < 1e-9 ? 0 : Math.sign(v) }
  const on = (p: Point, q: Point, r: Point) => r[0] >= Math.min(p[0], q[0]) - 1e-9 && r[0] <= Math.max(p[0], q[0]) + 1e-9 && r[1] >= Math.min(p[1], q[1]) - 1e-9 && r[1] <= Math.max(p[1], q[1]) + 1e-9
  const [s1, s2, s3, s4] = [side(a, b, c), side(a, b, d), side(c, d, a), side(c, d, b)]
  return (s1 !== s2 && s3 !== s4) || (!s1 && on(a, b, c)) || (!s2 && on(a, b, d)) || (!s3 && on(c, d, a)) || (!s4 && on(c, d, b))
}
export const lengthsOf = (p: Point[]) => p.map((a, i) => Math.hypot(...sub(next(p, i), a)))
/** Angle inside the plot at each corner, in degrees */
function corners(p: Point[], turn: number) {
  return p.map((v, i) => {
    const into = sub(v, p[prev(p.length, i)]), out = sub(next(p, i), v)
    return 180 - turn * Math.atan2(cross(into, out), into[0] * out[0] + into[1] * out[1]) * 180 / Math.PI
  })
}

export function boundaryIssues(p: Point[]): Issue[] {
  if (p.length < 3) return [{ level: 'error', code: 'too_few_points' }]
  const short = lengthsOf(p).findIndex(l => l < MIN_SIDE)
  if (short >= 0) return [{ level: 'error', code: 'side_too_short', edge: short }]
  // Folding back is checked first, because it also counts as touching
  for (let i = 0; i < p.length; i++) {
    const into = sub(p[i], p[prev(p.length, i)]), out = sub(next(p, i), p[i])
    if (Math.abs(cross(into, out)) < 1e-9 && into[0] * out[0] + into[1] * out[1] < 0) return [{ level: 'error', code: 'folds_back', point: i }]
  }
  for (let i = 0; i < p.length; i++) for (let j = i + 2; j < p.length; j++) if (!(i === 0 && j === p.length - 1) && touches(p[i], next(p, i), p[j], next(p, j))) return [{ level: 'error', code: 'self_crossing', edge: i }]
  return []
}

/** The land left after a setback strip is removed along every side. */
export function buildableLand(p: Point[], setbacks: number[]): Point[][] {
  const turn = Math.sign(signedArea(p)), n = p.length
  const inward = p.map((a, i): Point => { const [x, y] = sub(next(p, i), a), l = Math.hypot(x, y); return [-y / l * turn, x / l * turn] })
  const cuts: Point[][] = []
  const angle = corners(p, turn)
  p.forEach((a, i) => {
    const d = setbacks[i], b = next(p, i), j = prev(n, i), e = setbacks[j], [m, k] = [inward[j], inward[i]]
    if (d) cuts.push([a, b, along(b, k, d), along(a, k, d)])
    // Strips leave a gap at a corner that points into the plot. Extend both setback lines until they meet.
    if (angle[i] > 180 + 1e-6 && (d || e)) {
      const det = cross(m, k), meet: Point = [(e * k[1] - d * m[1]) / det, (m[0] * d - k[0] * e) / det]
      if (Math.hypot(...meet) <= 2 * Math.max(d, e) + 1e-9) cuts.push([a, along(a, m, e), along(a, meet, 1), along(a, k, d)])
      else { // very sharp: the lines would meet far away, so follow the corner at the setback distance instead
        const from = Math.atan2(m[1], m[0]), sweep = (180 - angle[i]) * Math.PI / 180 * turn, steps = 24
        cuts.push([a, ...Array.from({ length: steps + 1 }, (_, s): Point => { const t = s / steps, r = (e + (d - e) * t) / Math.cos(sweep / steps / 2); return [a[0] + r * Math.cos(from + sweep * t), a[1] + r * Math.sin(from + sweep * t)] })])
      }
    }
  })
  const whole = (q: Point[]) => (signedArea(q) < 0 ? [...q].reverse() : q).map(([x, y]) => ({ x: Math.round(x * SCALE), y: Math.round(y * SCALE) }))
  const usable = cuts.filter(q => Math.abs(signedArea(q)) > 1e-9)
  const left = usable.length ? difference([whole(p)], usable.map(whole), FillRule.NonZero) : [whole(p)]
  return left.map(q => q.map((o): Point => [o.x / SCALE, o.y / SCALE])).filter(q => Math.abs(signedArea(q)) > SLIVER)
}

function shapeOf(p: Point[], angles: number[], lengths: number[]): SiteResult['shape'] {
  const right = angles.every(a => Math.abs(a - 90) < 0.05 || Math.abs(a - 270) < 0.05)
  if (p.length === 3) return 'triangle'
  if (right && p.length === 4) return Math.abs(lengths[0] - lengths[1]) < 0.01 ? 'square' : 'rectangle'
  return right ? 'right_angled' : 'irregular'
}

export function analyseSite(input: SiteInput): SiteResult {
  const p = input.points as Point[], { rules, sides } = input
  const issues = boundaryIssues(p)
  if (!issues.length && sides.length !== p.length) issues.push({ level: 'error', code: 'sides_mismatch' })
  const lengths = p.length > 1 ? lengthsOf(p) : []
  const base: SiteResult = { issues, valid: false, area: 0, perimeter: 0, streetSides: 0, shape: 'irregular', lengths, buildable: [], buildableArea: 0, footprint: 0, footprintLimit: 'setbacks', floors: null, floorsLimit: null, grossArea: null, grossLimit: null, parking: null }
  if (issues.length) return base

  const area = Math.abs(signedArea(p)), angles = corners(p, Math.sign(signedArea(p)))
  angles.forEach((a, i) => { if (a < 30 || a > 300) issues.push({ level: 'check', code: 'sharp_corner', point: i, values: { angle: a } }) })
  const streetSides = sides.filter(s => s.street).length
  if (!streetSides) issues.push({ level: 'missing', code: 'no_street' })
  sides.forEach((s, i) => { if (s.street && s.streetWidth === null) issues.push({ level: 'missing', code: 'street_width', edge: i }) })
  if (input.statedArea !== null && Math.abs(input.statedArea - area) > Math.max(0.5, area * 0.005)) issues.push({ level: 'conflict', code: 'area_mismatch', values: { stated: input.statedArea, drawn: area } })

  const buildable = buildableLand(p, sides.map(s => s.setback))
  const buildableArea = Math.max(0, buildable.reduce((s, q) => s + signedArea(q), 0))
  const rings = buildable.filter(q => signedArea(q) > 0).length
  if (!rings) issues.push({ level: 'conflict', code: 'setbacks_use_all' })
  if (rings > 1) issues.push({ level: 'check', code: 'split_land', values: { parts: rings } })

  const byCoverage = rules.coverage === null ? Infinity : area * rules.coverage / 100
  if (rules.coverage === null) issues.push({ level: 'missing', code: 'coverage' })
  const footprint = Math.min(buildableArea, byCoverage), footprintLimit: Limit = byCoverage < buildableArea ? 'coverage' : 'setbacks'

  let floors: number | null = null, floorsLimit: Limit | null = null
  const byHeight = rules.maxHeight === null ? null : rules.maxHeight + 1e-9 < rules.groundHeight ? 0 : 1 + Math.floor((rules.maxHeight - rules.groundHeight) / rules.floorHeight + 1e-9)
  if (byHeight === null && rules.maxFloors === null) issues.push({ level: 'missing', code: 'floors_or_height' })
  else {
    floors = Math.min(byHeight ?? Infinity, rules.maxFloors ?? Infinity)
    floorsLimit = byHeight !== null && byHeight < (rules.maxFloors ?? Infinity) ? 'height' : 'floors'
    if (byHeight !== null && rules.maxFloors !== null && byHeight < rules.maxFloors) issues.push({ level: 'conflict', code: 'floors_do_not_fit', values: { floors: rules.maxFloors, fit: byHeight } })
  }

  let grossArea: number | null = null, grossLimit: Limit | null = null
  if (floors !== null) {
    const byFloors = footprint * floors, byFar = rules.far === null ? Infinity : area * rules.far
    grossArea = Math.min(byFloors, byFar)
    grossLimit = byFar < byFloors ? 'far' : footprintLimit === 'coverage' ? 'coverage' : floorsLimit
  }
  if (!rules.source) issues.push({ level: 'missing', code: 'rules_source' })
  return {
    ...base, valid: true, area, perimeter: lengths.reduce((a, b) => a + b, 0), streetSides, shape: shapeOf(p, angles, lengths), buildable, buildableArea,
    footprint, footprintLimit, floors, floorsLimit, grossArea, grossLimit,
    parking: grossArea === null || rules.areaPerParking === null ? null : Math.ceil(grossArea / rules.areaPerParking - 1e-9),
  }
}
