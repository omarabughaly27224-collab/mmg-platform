// Turns the building model into 3D shapes. Heights and outlines are read from the model, never set here.
import { type Model, type Point, signedArea, type Space } from '@mmg/engine'
import { BoxGeometry, ExtrudeGeometry, Path, Shape, Vector2 } from 'three'

export type Solid = { kind: 'wall' | 'slab' | 'basement' | 'glass' | 'door' | Space['kind']; level: number; geometry: ExtrudeGeometry | BoxGeometry }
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
export function solids(m: Model, open: number | null): Solid[] {
  const out: Solid[] = []
  for (const f of m.floors) {
    if (open !== null && f.level > open) continue
    if (f.level === open) {
      out.push({ kind: 'slab', level: f.level, geometry: prism(f.outline, f.bottom, 0.1) })
      for (const s of f.spaces) if (s.shape.length) out.push({ kind: s.kind, level: f.level, geometry: prism(s.shape, f.bottom + 0.1, s.kind === 'corridor' || s.kind === 'parking' ? 0.05 : 1.1) })
    } else if (f.level < 0) out.push({ kind: 'basement', level: f.level, geometry: prism(f.outline, f.bottom, f.height) })
    else out.push({ kind: 'wall', level: f.level, geometry: prism(f.outline, f.bottom, f.height - SLAB) }, { kind: 'slab', level: f.level, geometry: prism(f.outline, f.bottom + f.height - SLAB, SLAB) })
  }
  for (const o of m.openings) {
    if (open !== null && o.level >= open) continue
    const a = m.footprint[o.side], b = m.footprint[(o.side + 1) % m.footprint.length], l = m.sides[o.side], u: Point = [(b[0] - a[0]) / l, (b[1] - a[1]) / l], along = o.from + o.width / 2
    const g = new BoxGeometry(o.width, o.height, 0.12)
    g.rotateY(Math.atan2(u[1], u[0])).translate(a[0] + u[0] * along, o.bottom + o.height / 2, -(a[1] + u[1] * along))
    out.push({ kind: o.kind === 'door' ? 'door' : 'glass', level: o.level, geometry: g })
  }
  return out
}
