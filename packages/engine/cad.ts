// Files for other programs. DXF R12 text and IFC4, both written from the building model; plots are read from DXF.
import type { BuildingInput, SiteInput } from '@mmg/schema'
import type { Model } from './building.ts'
import { floorPlans } from './rooms.ts'
import { boundaryIssues, type Point, signedArea } from './site.ts'

const n = (x: number) => { const s = (Math.round(x * 1e6) / 1e6).toString(); return s.includes('.') || s.includes('e') ? s : s + '.0' }
const name = (l: number) => l < 0 ? `BASEMENT ${-l}` : l === 0 ? 'GROUND' : `FLOOR ${l}`
const LAYERS = { PLOT: 3, OUTLINE: 7, UNIT: 2, SHOP: 5, CORE: 8, CORRIDOR: 9, SERVICES: 8, PARKING: 4, SHAFT: 1, ROOM: 6, TEXT: 7 }

/** Every floor plan side by side, in metres. Layers start with MMG-. */
export function toDxf(m: Model, plot: Point[], b?: BuildingInput, usage: SiteInput['usage'] = 'residential'): string {
  const out: (string | number)[] = [0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 0, 'ENDSEC', 0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', 70, Object.keys(LAYERS).length]
  for (const [l, color] of Object.entries(LAYERS)) out.push(0, 'LAYER', 2, 'MMG-' + l, 70, 0, 62, color, 6, 'CONTINUOUS')
  out.push(0, 'ENDTAB', 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES')
  const xs = plot.map(p => p[0]), left = Math.min(...xs), step = Math.max(...xs) - left + 12, base = Math.min(...plot.map(p => p[1]))
  const ring = (layer: string, q: Point[], dx: number) => { out.push(0, 'POLYLINE', 8, 'MMG-' + layer, 66, 1, 10, '0.0', 20, '0.0', 30, '0.0', 70, 1); for (const [x, y] of q) out.push(0, 'VERTEX', 8, 'MMG-' + layer, 10, n(x + dx), 20, n(y), 30, '0.0'); out.push(0, 'SEQEND', 8, 'MMG-' + layer) }
  const text = (s: string, x: number, y: number, h: number) => out.push(0, 'TEXT', 8, 'MMG-TEXT', 10, n(x), 20, n(y), 30, '0.0', 40, n(h), 1, s)
  m.floors.forEach((f, i) => {
    const dx = i * step
    ring('PLOT', plot, dx); f.outline.forEach(q => ring('OUTLINE', q, dx)); text(name(f.level), left + dx, base - 3, 1)
    for (const s of f.spaces) { s.shape.forEach(q => ring(s.kind.toUpperCase(), q, dx)); if (s.shape[0] && s.kind !== 'corridor') { const q = s.shape[0], x = q.reduce((t, p) => t + p[0], 0) / q.length, y = q.reduce((t, p) => t + p[1], 0) / q.length; text(`${s.kind.toUpperCase()}${s.number ? ' ' + s.number : ''} ${s.area.toFixed(1)} m2`, x + dx - 2, y, 0.4) } }
    if (b) for (const p of floorPlans(f, b, usage).values()) for (const r of p.rooms) { r.shape.forEach(q => ring('ROOM', q, dx)); const q = r.shape[0]; text(r.kind.toUpperCase(), q.reduce((t, p) => t + p[0], 0) / q.length + dx - 0.7, q.reduce((t, p) => t + p[1], 0) / q.length - 0.7, 0.25) }
  })
  out.push(0, 'ENDSEC', 0, 'EOF')
  return out.join('\r\n') + '\r\n'
}

export type Outline = { layer: string; points: Point[]; area: number }
/** Closed outlines in a text DXF, largest first. `unit` is the length of one drawing unit in metres. Curved sides are refused, not straightened. */
export function readDxf(text: string, unit: number): { outlines: Outline[]; curved: number } {
  if (text.startsWith('AutoCAD Binary DXF')) throw new Error('dxf_binary')
  const lines = text.split(/\r\n|\r|\n/), out: Outline[] = []
  let curved = 0, inside = false, now: { type: string; layer: string; closed: boolean; points: Point[]; bulge: boolean } | null = null, vertex = false
  const done = () => {
    if (now && now.points.length > 2) {
      let q = now.points; const [a, z] = [q[0], q.at(-1)!], shut = Math.hypot(a[0] - z[0], a[1] - z[1]) < 1e-6 / unit
      if (shut) q = q.slice(0, -1)
      if (now.closed || shut) {
        const p = q.map(([x, y]): Point => [x * unit, y * unit])
        if (now.bulge) curved++
        else if (p.length <= 60 && !boundaryIssues(p).length) out.push({ layer: now.layer, points: p, area: Math.abs(signedArea(p)) })
      }
    }
    now = null; vertex = false
  }
  if (!lines.some((l, i) => i % 2 && l.trim() === 'SECTION')) throw new Error('dxf_invalid')
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i]), v = lines[i + 1].trim()
    if (code === 2 && lines[i - 1]?.trim() === 'SECTION') inside = v === 'ENTITIES'
    if (!inside) continue
    if (code === 0) {
      if (v === 'VERTEX' && now?.type === 'POLYLINE') { vertex = true; now.points.push([NaN, NaN]); continue }
      if (v === 'SEQEND') { if (now) now.points = now.points.filter(p => p.every(Number.isFinite)); done(); continue }
      done()
      if (v === 'LWPOLYLINE' || v === 'POLYLINE') now = { type: v, layer: '', closed: false, points: [], bulge: false }
    } else if (now) {
      if (code === 8 && !vertex) now.layer = v
      if (code === 70 && !vertex) now.closed = (Number(v) & 1) === 1
      if (code === 42 && Number(v) !== 0) now.bulge = true
      if (now.type === 'LWPOLYLINE') { if (code === 10) now.points.push([Number(v), NaN]); if (code === 20 && now.points.length) now.points.at(-1)![1] = Number(v) }
      else if (vertex) { if (code === 10) now.points.at(-1)![0] = Number(v); if (code === 20) now.points.at(-1)![1] = Number(v) }
    }
  }
  done()
  return { outlines: out.sort((a, b) => b.area - a.area), curved }
}
/** Moves an outline near the origin, because survey coordinates can be millions of metres away */
export function nearOrigin(p: Point[]): Point[] { const x = Math.min(...p.map(q => q[0])), y = Math.min(...p.map(q => q[1])); return p.map(q => [+(q[0] - x).toFixed(4), +(q[1] - y).toFixed(4)]) }

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$'
function guid() { let b = 0n; for (const x of crypto.getRandomValues(new Uint8Array(16))) b = b << 8n | BigInt(x); let s = ''; for (let i = 0; i < 22; i++) { s = DIGITS[Number(b & 63n)] + s; b >>= 6n } return s }
/** IFC text allows plain letters only; everything else is written as its code */
const str = (s: string) => `'${[...s].map(c => { const k = c.codePointAt(0)!; return c === "'" ? "''" : c === '\\' ? '\\\\' : k > 31 && k < 127 ? c : k > 0xffff ? `\\X4\\${k.toString(16).toUpperCase().padStart(8, '0')}\\X0\\` : `\\X2\\${k.toString(16).toUpperCase().padStart(4, '0')}\\X0\\` }).join('')}'`

/** Storeys, floor slabs, outside walls with openings, windows, doors, and every space with its area */
export function toIfc(m: Model, project: string, design: string, when = new Date()): string {
  const lines: string[] = [], add = (s: string) => { lines.push(`#${lines.length + 1}=${s};`); return `#${lines.length}` }
  const pt = (...c: number[]) => add(`IFCCARTESIANPOINT((${c.map(n).join(',')}))`), refs = (a: string[]) => `(${a.join(',')})`
  const person = add("IFCPERSON($,'MMG',$,$,$,$,$,$)"), org = add("IFCORGANIZATION($,'MMG platform',$,$,$)"), both = add(`IFCPERSONANDORGANIZATION(${person},${org},$)`), app = add(`IFCAPPLICATION(${org},'0.1','MMG platform','mmg-platform')`)
  const owner = add(`IFCOWNERHISTORY(${both},${app},$,.NOCHANGE.,$,$,$,${Math.floor(when.getTime() / 1000)})`)
  const zero = pt(0, 0, 0), up = add('IFCDIRECTION((0.,0.,1.))'), world = add(`IFCAXIS2PLACEMENT3D(${zero},$,$)`), context = add(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${world},$)`)
  const units = add(`IFCUNITASSIGNMENT(${refs([add('IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)'), add('IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)'), add('IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)'), add('IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)')])})`)
  const root = (type: string, rest: string) => add(`${type}('${guid()}',${owner},${rest})`), place = (parent: string, at = world) => add(`IFCLOCALPLACEMENT(${parent},${at})`)
  const proj = root('IFCPROJECT', `${str(project)},$,$,$,$,${refs([context])},${units}`), sitePlace = place('$'), site = root('IFCSITE', `'Site',$,$,${sitePlace},$,$,.ELEMENT.,$,$,$,$,$`), buildPlace = place(sitePlace), building = root('IFCBUILDING', `${str(design)},'Concept design, not for construction',$,${buildPlace},$,$,.ELEMENT.,$,$,$`)
  root('IFCRELAGGREGATES', `$,$,${proj},${refs([site])}`); root('IFCRELAGGREGATES', `$,$,${site},${refs([building])}`)
  const solid = (rings: Point[][], bottom: number, height: number) => {
    const line = (q: Point[]) => add(`IFCPOLYLINE(${refs([...q, q[0]].map(p => pt(...p)))})`), holes = rings.filter(r => signedArea(r) < 0).map(line)
    const items = rings.filter(r => signedArea(r) > 0).map((r, i) => { const o = line(r), prof = !i && holes.length ? add(`IFCARBITRARYPROFILEDEFWITHVOIDS(.AREA.,$,${o},${refs(holes)})`) : add(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${o})`); return add(`IFCEXTRUDEDAREASOLID(${prof},${add(`IFCAXIS2PLACEMENT3D(${pt(0, 0, bottom)},$,$)`)},${up},${n(height)})`) })
    return add(`IFCPRODUCTDEFINITIONSHAPE($,$,${refs([add(`IFCSHAPEREPRESENTATION(${context},'Body','SweptSolid',${refs(items)})`)])})`)
  }
  const SLAB = 0.2, WALL = 0.25, storeys: string[] = []
  for (const f of m.floors) {
    const at = place(buildPlace, add(`IFCAXIS2PLACEMENT3D(${pt(0, 0, f.bottom)},$,$)`)), storey = root('IFCBUILDINGSTOREY', `${str(name(f.level))},$,$,${at},$,$,.ELEMENT.,${n(f.bottom)}`), inside: string[] = [], rooms: string[] = []
    storeys.push(storey)
    inside.push(root('IFCSLAB', `'Floor slab',$,$,${place(at)},${solid(f.slab, -SLAB, SLAB)},$,.FLOOR.`))
    if (f.level >= 0) for (const [i, side] of m.walls.entries()) {
      if (f.level < m.blocks[side.block].from || f.level > m.blocks[side.block].to) continue
      const { start: a, end: b, length: l } = side, u: Point = [(b[0] - a[0]) / l, (b[1] - a[1]) / l], w: Point = [-u[1], u[0]], box = (from: number, to: number, d0: number, d1: number): Point[] => [[from, d0], [to, d0], [to, d1], [from, d1]].map(([x, y]): Point => [a[0] + u[0] * x + w[0] * y, a[1] + u[1] * x + w[1] * y])
      const wall = root('IFCWALL', `${str(`Wall ${i + 1}`)},$,$,${place(at)},${solid([box(0, l, 0, WALL)], 0, f.height - SLAB)},$,.STANDARD.`); inside.push(wall)
      for (const o of m.openings.filter(o => o.level === f.level && o.side === i)) {
        const z = o.bottom - f.bottom, h = Math.min(o.height, f.height - SLAB - z - 0.02), hole = root('IFCOPENINGELEMENT', `'Opening',$,$,${place(at)},${solid([box(o.from, o.from + o.width, -0.05, WALL + 0.05)], z, h)},$,.OPENING.`), body = solid([box(o.from, o.from + o.width, 0.08, 0.14)], z, h)
        const fill = o.kind === 'door' ? root('IFCDOOR', `'Door',$,$,${place(at)},${body},$,${n(h)},${n(o.width)},.DOOR.,$,$`) : root('IFCWINDOW', `'Window',$,$,${place(at)},${body},$,${n(h)},${n(o.width)},.WINDOW.,$,$`)
        root('IFCRELVOIDSELEMENT', `$,$,${wall},${hole}`); root('IFCRELFILLSELEMENT', `$,$,${hole},${fill}`); inside.push(fill)
      }
    }
    for (const s of f.spaces) if (s.shape.length) {
      const label = `${s.kind}${s.number ? ' ' + s.number : ''}`, room = root('IFCSPACE', `${str(label)},$,$,${place(at)},${solid(s.shape, 0, f.height - SLAB)},${str(label)},.ELEMENT.,.INTERNAL.,$`)
      root('IFCRELDEFINESBYPROPERTIES', `$,$,${refs([room])},${root('IFCELEMENTQUANTITY', `'Qto_SpaceBaseQuantities',$,$,${refs([add(`IFCQUANTITYAREA('GrossFloorArea',$,$,${n(s.area)},$)`)])}`)}`); rooms.push(room)
    }
    root('IFCRELCONTAINEDINSPATIALSTRUCTURE', `$,$,${refs(inside)},${storey}`); if (rooms.length) root('IFCRELAGGREGATES', `$,$,${storey},${refs(rooms)}`)
  }
  root('IFCRELAGGREGATES', `$,$,${building},${refs(storeys)}`)
  return `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');\nFILE_NAME(${str(design + '.ifc')},'${when.toISOString().slice(0, 19)}',(''),(''),'MMG platform','MMG platform','');\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\n${lines.join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`
}
