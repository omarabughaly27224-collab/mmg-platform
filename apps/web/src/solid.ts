// Turns the building model into 3D shapes. Heights and outlines are read from the model, never set here.
import { type Model, type Part, type UnitPlan, type Point, signedArea, type Space } from '@mmg/engine'
import type { RoomKind } from '@mmg/schema'
import { BoxGeometry, type BufferGeometry, ExtrudeGeometry, IcosahedronGeometry, Path, PlaneGeometry, Shape, Vector2 } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

export type Solid = { kind: 'wall' | 'slab' | 'basement' | 'glass' | 'door' | 'partition' | RoomKind | Space['kind']; level: number; geometry: ExtrudeGeometry | BoxGeometry }
const SLAB = 0.3
/** Plot x stays x, plot y goes away from the viewer, height goes up */
export function prism(rings: Point[][], bottom: number, height: number) {
  const outer = rings.filter(r => signedArea(r) > 0).map(r => new Shape(r.map(([x, y]) => new Vector2(x, y))))
  for (const h of rings.filter(r => signedArea(r) < 0)) outer[0]?.holes.push(new Path(h.map(([x, y]) => new Vector2(x, y))))
  const g = new ExtrudeGeometry(outer, { depth: height, bevelEnabled: false })
  g.rotateX(-Math.PI / 2).translate(0, bottom, 0)
  return g
}
/** `open` shows one floor from above, cut at 1.2 m, with everything over it removed. null shows the whole building. */
export function solids(m: Model, open: number | null, plans?: Map<number, UnitPlan>): Solid[] {
  const out: Solid[] = []
  for (const f of m.floors) {
    if (open !== null && f.level > open) continue
    if (f.level === open) {
      out.push({ kind: 'slab', level: f.level, geometry: prism(f.slab, f.bottom, 0.1) })
      for (const s of f.spaces) if (s.kind === 'unit' && plans?.has(s.number)) {
        // With rooms known, a unit is shown as coloured floors and low walls
        for (const r of plans.get(s.number)!.rooms) {
          out.push({ kind: r.kind, level: f.level, geometry: prism(r.shape, f.bottom + 0.1, 0.04) })
          for (const q of r.shape) q.forEach((a, i) => { const b = q[(i + 1) % q.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > 0.05) out.push({ kind: 'partition', level: f.level, geometry: new BoxGeometry(l + 0.12, 1.1, 0.12).rotateY(Math.atan2(b[1] - a[1], b[0] - a[0])).translate((a[0] + b[0]) / 2, f.bottom + 0.65, -(a[1] + b[1]) / 2) }) })
        }
      } else if (s.shape.length && s.kind !== 'shaft') out.push({ kind: s.kind, level: f.level, geometry: prism(s.shape, f.bottom + 0.1, s.kind === 'corridor' || s.kind === 'parking' ? 0.05 : 1.1) })
    } else if (f.level < 0) out.push({ kind: 'basement', level: f.level, geometry: prism(f.slab, f.bottom, f.height) })
    else out.push({ kind: 'wall', level: f.level, geometry: prism(f.slab, f.bottom, f.height - SLAB) }, { kind: 'slab', level: f.level, geometry: prism(f.slab, f.bottom + f.height - SLAB, SLAB) })
  }
  for (const o of m.openings) {
    if (open !== null && o.level >= open) continue
    const { start: a, end: b, length: l } = m.walls[o.side], u: Point = [(b[0] - a[0]) / l, (b[1] - a[1]) / l], along = o.from + o.width / 2
    const g = new BoxGeometry(o.width, o.height, 0.12)
    g.rotateY(Math.atan2(u[1], u[0])).translate(a[0] + u[0] * along, o.bottom + o.height / 2, -(a[1] + u[1] * along))
    out.push({ kind: o.kind === 'door' ? 'door' : 'glass', level: o.level, geometry: g })
  }
  return out
}
/** A clump of leaves: a ball with an uneven surface */
export function leaves(r: number, seed = 0) {
  const g = new IcosahedronGeometry(r, 3), p = g.attributes.position
  for (let i = 0; i < p.count; i++) { const x = p.getX(i) / r, y = p.getY(i) / r, z = p.getZ(i) / r, k = 1 + 0.13 * Math.sin(x * 9 + seed) * Math.sin(y * 11 + seed * 2) * Math.sin(z * 10) + 0.05 * Math.sin(x * 27) * Math.sin(y * 23) * Math.sin(z * 29); p.setXYZ(i, x * r * k, y * r * k, z * r * k) }
  g.computeVertexNormals()
  return g as BufferGeometry
}
/** One facade part, placed on its wall. Texture positions are in metres. */
export function partShape(m: Model, p: Part): BufferGeometry {
  let g: BufferGeometry
  if (p.material === 'green') { const n = Math.max(1, Math.round(p.width / 0.32)); g = mergeGeometries(Array.from({ length: n }, (_, i) => leaves(p.height * (0.42 + 0.08 * ((i * 7 + p.side) % 3)), i).translate((i + 0.5) / n * p.width - p.width / 2, p.height * 0.5, p.out + p.depth / 2)))! }
  else if (p.round) {
    const w = p.width, d = p.depth, r = Math.min(d * 0.85, w / 2), s = new Shape()
    s.moveTo(0, 0); s.lineTo(w, 0); s.lineTo(w, d - r); s.quadraticCurveTo(w, d, w - r, d); s.lineTo(r, d); s.quadraticCurveTo(0, d, 0, d - r); s.closePath()
    g = new ExtrudeGeometry(s, { depth: p.height, bevelEnabled: false, curveSegments: 8 }).rotateX(Math.PI / 2).translate(-w / 2, p.height, p.out)
  } else if (p.material === 'sign') g = new PlaneGeometry(p.width, p.height).translate(0, p.height / 2, p.out + p.depth)
  else {
    g = new BoxGeometry(p.width, p.height, p.depth).translate(0, p.height / 2, p.out + p.depth / 2)
    const uv = g.attributes.uv // faces come in the order right, left, top, bottom, front, back, four corners each
    // a lit pane shows one whole room, so its picture is stretched to fit
    if (p.material !== 'lit') for (let i = 0; i < 24; i++) uv.setXY(i, uv.getX(i) * (i < 8 ? p.depth : p.width), uv.getY(i) * (i >= 8 && i < 16 ? p.depth : p.height))
  }
  const { start: a, end: b, length: l } = m.walls[p.side], ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l, at = p.along + p.width / 2
  return g.rotateY(Math.atan2(uy, ux)).translate(a[0] + ux * at, p.bottom, -(a[1] + uy * at))
}
