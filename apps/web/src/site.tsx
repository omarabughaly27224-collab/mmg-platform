import { type KeyboardEvent as KeyPress, type PointerEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { analyseSite, nearOrigin, type Outline, readDxf, type Issue, type Point, type SiteResult } from '@mmg/engine'
import { type SiteInput, TYPES } from '@mmg/schema'
import { type Key, t } from './text.ts'
import { api, errorText, Field, Form, Head, Loaded, Options, useLoad } from './ui.tsx'

type Saved = { name: string; input: SiteInput | null; version: number }
type Side = SiteInput['sides'][number]
const plain: Side = { street: false, streetWidth: null, setback: 0 }
export const fmt = (n: number, d = 2) => n.toLocaleString('en-US', { maximumFractionDigits: d })
const round = (n: number, step = 0.01) => Math.round(n / step) * step
const tidy = ([x, y]: Point): Point => [+x.toFixed(4), +y.toFixed(4)]

const start = (points: Point[]): SiteInput => ({
  points, sides: points.map(() => plain), statedArea: null, north: 0, usage: 'residential',
  rules: { coverage: null, far: null, maxFloors: null, maxHeight: null, groundHeight: 4, floorHeight: 3, areaPerParking: null, source: '', notes: '' },
})

/** Number box that keeps what is being typed, and passes on only values inside the range. */
export function Num({ value, onSet, min = 0, max, label, step = 'any', whole }: { value: number | null; onSet: (n: number | null) => void; min?: number; max: number; label?: string; step?: string; whole?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null)
  const ok = (s: string) => s === '' || (Number.isFinite(+s) && +s >= min && +s <= max && (!whole || Number.isInteger(+s)))
  return <input type="number" inputMode="decimal" dir="ltr" step={step} min={min} max={max} aria-label={label} aria-invalid={draft !== null && !ok(draft)} value={draft ?? (value === null ? '' : +value.toFixed(3))}
    onChange={e => { const s = e.target.value; setDraft(s); if (ok(s) && !e.target.validity.badInput) onSet(s === '' ? null : +s) }} onBlur={() => setDraft(null)} />
}

/** Asks before leaving a page that has unsaved changes */
export function useGuard(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return
    const leave = (e: BeforeUnloadEvent) => e.preventDefault(), link = (e: MouseEvent) => { if ((e.target as Element).closest('a[href^="#"]') && !confirm(t('leave'))) { e.preventDefault(); e.stopPropagation() } }
    addEventListener('beforeunload', leave); addEventListener('click', link, true)
    return () => { removeEventListener('beforeunload', leave); removeEventListener('click', link, true) }
  }, [dirty])
}

/** Changes one side's length. Square corners stay square: the next side moves as a whole. */
function setLength(p: Point[], i: number, length: number, square: boolean): Point[] {
  const n = p.length, a = p[i], b = p[(i + 1) % n], old = Math.hypot(b[0] - a[0], b[1] - a[1]), k = (length - old) / old, dx = (b[0] - a[0]) * k, dy = (b[1] - a[1]) * k
  return p.map((q, j) => j === (i + 1) % n || (square && j === (i + 2) % n) ? tidy([q[0] + dx, q[1] + dy]) : q)
}

export function Site({ id, canEdit }: { id: string; canEdit: boolean }) {
  const s = useLoad<Saved>(`/projects/${id}/site`)
  return <Loaded s={s}>{d => d.input || canEdit ? <Editor key={d.version} id={id} saved={d} canEdit={canEdit} /> : <><Head title="plot" /><div className="empty"><p>{t('noPlot')}</p></div></>}</Loaded>
}

function Editor({ id, saved, canEdit }: { id: string; saved: Saved; canEdit: boolean }) {
  const [input, setInput] = useState(saved.input), [past, setPast] = useState<SiteInput[]>([]), [future, setFuture] = useState<SiteInput[]>([])
  const [base, setBase] = useState({ input: saved.input, version: saved.version }), [side, setSide] = useState<number>(), [busy, setBusy] = useState(false), [error, setError] = useState<unknown>(), [done, setDone] = useState(false)
  const last = useRef({ tag: '', at: 0 }), result = useMemo(() => input && analyseSite(input), [input]), dirty = input !== base.input

  /** `tag` groups quick repeats of the same edit into one undo step */
  function change(next: SiteInput, tag = '') {
    const same = tag && tag === last.current.tag && Date.now() - last.current.at < 1200
    if (input && !same) setPast(p => [...p.slice(-99), input])
    last.current = { tag, at: Date.now() }
    setFuture([]); setInput(next); setDone(false); setError(undefined)
  }
  const step = (from: SiteInput[], setFrom: typeof setPast, setTo: typeof setPast) => { if (!from.length || !input) return; setTo(x => [...x, input]); setInput(from.at(-1)!); setFrom(from.slice(0, -1)); last.current.tag = ''; setDone(false) }
  const undo = () => step(past, setPast, setFuture), redo = () => step(future, setFuture, setPast)

  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (!(e.ctrlKey || e.metaKey) || (e.target as HTMLElement).matches('input,textarea,select')) return; if (e.code === 'KeyZ' && !e.shiftKey) { e.preventDefault(); undo() } else if (e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey)) { e.preventDefault(); redo() } }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })
  useGuard(dirty)
  async function save() {
    if (!input) return
    setBusy(true); setError(undefined)
    try { const r = await api<Saved>('PUT', `/projects/${id}/site`, { input, version: base.version }); setBase({ input, version: r.version }); setDone(true) } catch (e) { setError(e) } finally { setBusy(false) }
  }

  if (!input || !result) return <><Title name={saved.name} /><NewPlot onReady={p => { setInput(start(p)) }} /></>
  const n = input.points.length, square = result.valid && ['square', 'rectangle', 'right_angled'].includes(result.shape)
  const setPoint = (i: number, p: Point, tag: string) => change({ ...input, points: input.points.map((q, j) => j === i ? tidy(p) : q) }, tag)
  const editSide = (i: number, x: Partial<Side>, tag: string) => change({ ...input, sides: input.sides.map((q, j) => j === i ? { ...q, ...x } : q) }, tag + i)
  const rule = (x: Partial<SiteInput['rules']>, tag: string) => change({ ...input, rules: { ...input.rules, ...x } }, tag)
  const addPoint = (i: number, p: Point) => { change({ ...input, points: input.points.toSpliced(i + 1, 0, tidy(p)), sides: input.sides.toSpliced(i + 1, 0, input.sides[i]) }); setSide(undefined) }
  const removePoint = (i: number) => { if (n > 3) { change({ ...input, points: input.points.toSpliced(i, 1), sides: input.sides.toSpliced(i, 1) }); setSide(undefined) } }

  return <>
    <Title name={saved.name}>{canEdit && <div className="acts"><button className="btn" onClick={undo} disabled={!past.length}>{t('undo')}</button><button className="btn" onClick={redo} disabled={!future.length}>{t('redo')}</button><button className="btn main" onClick={save} disabled={busy || !dirty || !result.valid}>{t('save')}</button></div>}{!dirty && base.version > 0 && <a className="btn main" href={'#designs/' + id}>{t('toDesigns')}</a>}</Title>
    {error !== undefined && <p className="err" role="alert">{errorText(error)}</p>}
    <p className={done ? 'ok' : 'mut'} role="status">{t(done ? 'saved' : dirty ? 'unsaved' : canEdit ? 'plotHint' : 'readOnly')}</p>
    <div className="plot">
      <Drawing input={input} result={result} canEdit={canEdit} side={side} onSide={setSide} onMove={setPoint} onAdd={addPoint} onRemove={removePoint} />
      <Results r={result} />
    </div>
    <fieldset disabled={!canEdit}>
      <h2>{t('sides')}</h2>
      <div className="scroll"><table className="grid"><thead><tr><th>{t('side')}</th><th>{t('length')}</th><th>{t('street')}</th><th>{t('streetWidth')}</th><th>{t('setback')}</th></tr></thead>
        <tbody>{input.sides.map((x, i) => <tr key={i} className={i === side ? 'sel' : ''} onFocus={() => setSide(i)}><td><b>{i + 1}</b></td>
          <td><Num label={`${t('length')} ${i + 1}`} value={result.lengths[i] ?? null} min={0.1} max={5000} onSet={v => v && change({ ...input, points: setLength(input.points as Point[], i, v, square) }, 'len' + i)} /></td>
          <td><input type="checkbox" aria-label={`${t('street')} ${i + 1}`} checked={x.street} onChange={e => editSide(i, { street: e.target.checked, streetWidth: e.target.checked ? x.streetWidth : null }, '')} /></td>
          <td>{x.street ? <Num label={`${t('streetWidth')} ${i + 1}`} value={x.streetWidth} min={0.5} max={200} onSet={v => editSide(i, { streetWidth: v }, 'sw')} /> : '-'}</td>
          <td><Num label={`${t('setback')} ${i + 1}`} value={x.setback} max={500} onSet={v => editSide(i, { setback: v ?? 0 }, 'sb')} /></td></tr>)}</tbody></table></div>
      <details><summary>{t('corners')}</summary><p className="mut">{t('cornersHint')}</p><div className="scroll"><table className="grid"><thead><tr><th>{t('corner')}</th><th>X</th><th>Y</th><th /></tr></thead>
        <tbody>{input.points.map((p, i) => <tr key={i}><td><b>{i + 1}</b></td>{[0, 1].map(k => <td key={k}><Num label={`${'XY'[k]} ${i + 1}`} value={p[k]} min={-5000} max={5000} onSet={v => v !== null && setPoint(i, k ? [p[0], v] : [v, p[1]], 'xy' + k + i)} /></td>)}<td><button type="button" className="btn" disabled={n <= 3} aria-label={`${t('remove')} ${i + 1}`} onClick={() => removePoint(i)}>{t('remove')}</button></td></tr>)}</tbody></table></div></details>

      <h2>{t('limits')}</h2><p className="mut">{t('limitsHint')}</p>
      <div className="pair">
        <Field label="coverage"><Num value={input.rules.coverage} min={1} max={100} onSet={v => rule({ coverage: v }, 'cov')} /></Field>
        <Field label="far"><Num value={input.rules.far} min={0.01} max={50} onSet={v => rule({ far: v }, 'far')} /></Field>
        <Field label="maxFloors"><Num value={input.rules.maxFloors} min={1} max={200} step="1" whole onSet={v => rule({ maxFloors: v }, 'mf')} /></Field>
        <Field label="maxHeight"><Num value={input.rules.maxHeight} min={1} max={900} onSet={v => rule({ maxHeight: v }, 'mh')} /></Field>
        <Field label="groundHeight"><Num value={input.rules.groundHeight} min={2} max={20} onSet={v => v && rule({ groundHeight: v }, 'gh')} /></Field>
        <Field label="floorHeight"><Num value={input.rules.floorHeight} min={2} max={20} onSet={v => v && rule({ floorHeight: v }, 'fh')} /></Field>
        <Field label="areaPerParking"><Num value={input.rules.areaPerParking} min={1} max={10000} onSet={v => rule({ areaPerParking: v }, 'pk')} /></Field>
        <Field label="statedArea"><Num value={input.statedArea} min={0.01} max={25e6} onSet={v => change({ ...input, statedArea: v }, 'sa')} /></Field>
        <Field label="north"><Num value={input.north} max={360} onSet={v => change({ ...input, north: v ?? 0 }, 'no')} /></Field>
        <Field label="usage"><select value={input.usage} onChange={e => change({ ...input, usage: e.target.value as SiteInput['usage'] })}><Options list={TYPES} prefix="t." /></select></Field>
      </div>
      <Field label="source" hint="sourceHint"><input maxLength={300} value={input.rules.source} onChange={e => rule({ source: e.target.value }, 'src')} /></Field>
      <Field label="notes"><textarea rows={3} maxLength={2000} value={input.rules.notes} onChange={e => rule({ notes: e.target.value }, 'nt')} /></Field>
    </fieldset>
  </>
}
const Title = ({ name, children }: { name: string; children?: ReactNode }) => <div className="head"><div><a href="#projects">{t('back')}</a><h1>{t('plot')}: {name}</h1></div>{children}</div>

function NewPlot({ onReady }: { onReady: (p: Point[]) => void }) {
  const [kind, setKind] = useState<'rect' | 'ell' | 'draw' | 'dxf'>('rect')
  const size = (name: string, label: Key) => <Field label={label}><input name={name} type="number" inputMode="decimal" dir="ltr" step="any" min="1" max="2000" required /></Field>
  return <><h2 style={{ marginTop: 0 }}>{t('newPlot')}</h2><div className="acts" role="group" aria-label={t('newPlot')}>{(['rect', 'ell', 'draw', 'dxf'] as const).map(k => <button key={k} className={'btn' + (k === kind ? ' main' : '')} aria-pressed={k === kind} onClick={() => setKind(k)}>{t('k.' + k)}</button>)}</div>
    {kind === 'draw' ? <FreeDraw onReady={onReady} /> : kind === 'dxf' ? <FromDxf onReady={onReady} /> : <div style={{ maxWidth: 480, marginTop: 20 }}><Form key={kind} submit="createPlot" onSend={async d => {
      const w = +d.w, h = +d.d
      if (kind === 'rect') return onReady([[0, 0], [w, 0], [w, h], [0, h]])
      if (+d.cw >= w || +d.cd >= h) throw new Error('cut_too_big')
      onReady([[0, 0], [w, 0], [w, h - +d.cd], [w - +d.cw, h - +d.cd], [w - +d.cw, h], [0, h]])
    }}><div className="pair">{size('w', 'width')}{size('d', 'depth')}{kind === 'ell' && <>{size('cw', 'cutWidth')}{size('cd', 'cutDepth')}</>}</div></Form></div>}</>
}

/** Offers the closed outlines found in a DXF file; the person says which one is the plot */
function FromDxf({ onReady }: { onReady: (p: Point[]) => void }) {
  const [text, setText] = useState(''), [unit, setUnit] = useState(1), [all, setAll] = useState(false)
  const found = useMemo((): { outlines: Outline[]; curved: number; error?: string } => { try { return text ? readDxf(text, unit) : { outlines: [], curved: 0 } } catch (e) { return { outlines: [], curved: 0, error: (e as Error).message } } }, [text, unit]), fits = found.outlines.filter(o => o.area >= 1 && o.area < 25e6)
  return <div style={{ marginTop: 20 }}><div className="pair" style={{ maxWidth: 640 }}><Field label="dxfFile" hint="dxfHint"><input type="file" accept=".dxf" onChange={async e => { const f = e.target.files?.[0]; setText(!f ? '' : f.size > 30e6 ? 'too big' : await f.text()) }} /></Field>
    <Field label="dxfUnit"><select value={unit} onChange={e => setUnit(+e.target.value)}><option value={1}>{t('un.m')}</option><option value={0.01}>{t('un.cm')}</option><option value={0.001}>{t('un.mm')}</option></select></Field></div>
    {found.error && <p className="err" role="alert">{errorText(new Error(found.error))}</p>}{found.curved > 0 && <p className="msg missing">{t('dxfCurved')} {found.curved}</p>}
    {text && !found.error && (fits.length ? <><p>{t('dxfPick')}</p><div className="scroll"><table><thead><tr><th>{t('plotArea')}</th><th>{t('sides')}</th><th>{t('dxfLayer')}</th><th /></tr></thead><tbody>{fits.slice(0, all ? undefined : 8).map((o, i) => <tr key={i}><td className="num">{fmt(o.area)} m²</td><td>{o.points.length}</td><td className="num">{o.layer}</td><td><button className="btn" onClick={() => onReady(nearOrigin(o.points))}>{t('dxfUse')}</button></td></tr>)}</tbody></table></div>{!all && fits.length > 8 && <button className="btn" onClick={() => setAll(true)}>{t('all')} ({fits.length})</button>}</> : <p className="msg conflict">{t('dxfNone')}</p>)}</div>
}

type View = { x: number; y: number; w: number; h: number }
/** Pointer position in metres. The drawing's Y axis points up. */
export function toMetres(svg: SVGSVGElement, e: { clientX: number; clientY: number }): Point { const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM()!.inverse()); return [p.x, -p.y] }
export const snap = ([x, y]: Point): Point => [round(x, 0.1), round(y, 0.1)]
/** Metres covered by one screen pixel, so handles and text keep their size */
export function usePixel(v: View) {
  const ref = useRef<SVGSVGElement>(null), [px, setPx] = useState(600)
  useEffect(() => { const el = ref.current!, ro = new ResizeObserver(() => setPx(Math.max(1, Math.min(el.clientWidth, el.clientHeight * v.w / v.h)))); ro.observe(el); return () => ro.disconnect() }, [v.w, v.h])
  return [ref, v.w / px] as const
}
export function Grid({ v, k }: { v: View; k: number }) {
  const step = [1, 5, 10, 50, 100, 500, 1000].find(s => s / k > 14) ?? 5000, lines = (from: number, size: number) => Array.from({ length: Math.ceil(size / step) + 1 }, (_, i) => (Math.floor(from / step) + i) * step)
  return <g stroke="#dedede" strokeWidth={k}>{lines(v.x, v.w).map(x => <path key={'x' + x} d={`M${x} ${v.y}v${v.h}`} />)}{lines(v.y, v.h).map(y => <path key={'y' + y} d={`M${v.x} ${y}h${v.w}`} />)}
    <text x={v.x + 10 * k} y={v.y + v.h - 10 * k} fontSize={13 * k} fill="#5c5c5c" stroke="none" direction="ltr">{t('gridSize')} {step} m</text></g>
}

function FreeDraw({ onReady }: { onReady: (p: Point[]) => void }) {
  const [size, setSize] = useState(50), [p, setP] = useState<Point[]>([]), v = { x: -size * .1, y: -size * .9, w: size * 1.4, h: size }, [ref, k] = usePixel(v)
  const click = (e: PointerEvent<SVGSVGElement>) => {
    const q = snap(toMetres(ref.current!, e))
    if (p.length > 2 && Math.hypot(q[0] - p[0][0], q[1] - p[0][1]) < 14 * k) return onReady(p.map(tidy))
    const l = p.at(-1); if (p.length < 60 && (!l || Math.hypot(q[0] - l[0], q[1] - l[1]) >= 0.1)) setP([...p, q])
  }
  return <><p style={{ marginTop: 20 }}>{t('drawHint')}</p><div className="acts" style={{ marginBottom: 12 }}><label className="inline">{t('drawSize')} <select value={size} onChange={e => { setSize(+e.target.value); setP([]) }}>{[25, 50, 100, 250, 500].map(x => <option key={x} value={x}>{x} m</option>)}</select></label>
    <button className="btn" disabled={!p.length} onClick={() => setP(p.slice(0, -1))}>{t('undo')}</button><button className="btn main" disabled={p.length < 3} onClick={() => onReady(p.map(tidy))}>{t('closeShape')}</button></div>
    <svg ref={ref} className="canvas" viewBox={`${v.x} ${v.y} ${v.w} ${v.h}`} onPointerDown={click} role="img" aria-label={t('drawHint')} style={{ cursor: 'crosshair' }}><Grid v={v} k={k} />
      <polyline points={p.map(q => `${q[0]},${-q[1]}`).join(' ')} fill="#c9a13e55" stroke="#1c1c1c" strokeWidth={2.5 * k} />
      {p.map((q, i) => <g key={i}><circle cx={q[0]} cy={-q[1]} r={(i ? 6 : 10) * k} fill={i ? '#1c1c1c' : '#1d3fae'} />{i > 0 && <text x={(q[0] + p[i - 1][0]) / 2} y={-(q[1] + p[i - 1][1]) / 2 - 7 * k} fontSize={14 * k} textAnchor="middle">{fmt(Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]))}</text>}</g>)}</svg></>
}

function Drawing({ input, result, canEdit, side, onSide, onMove, onAdd, onRemove }: { input: SiteInput; result: SiteResult; canEdit: boolean; side?: number; onSide: (i: number) => void; onMove: (i: number, p: Point, tag: string) => void; onAdd: (i: number, p: Point) => void; onRemove: (i: number) => void }) {
  const p = input.points as Point[], [zoom, setZoom] = useState(1), [drag, setDrag] = useState<{ i: number; view: View; tag: string }>()
  const xs = p.map(q => q[0]), ys = p.map(q => -q[1]), [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)], span = Math.max((x1 - x0) / 1.4, y1 - y0, 2) * 1.45 / zoom
  const fit = { x: (x0 + x1) / 2 - span * .7, y: (y0 + y1) / 2 - span / 2, w: span * 1.4, h: span }, v = drag?.view ?? fit, [ref, k] = usePixel(v)
  const turn = p.reduce((s, [x, y], i) => { const [a, b] = p[(i + 1) % p.length]; return s + x * b - a * y }, 0) < 0 ? -1 : 1
  const wrong = result.valid ? undefined : result.issues[0]
  const path = (q: Point[]) => 'M' + q.map(([x, y]) => `${x} ${-y}`).join('L') + 'z'
  return <div><svg ref={ref} className="canvas" viewBox={`${v.x} ${v.y} ${v.w} ${v.h}`} role="group" aria-label={t('plot')}
    onPointerMove={e => { if (drag) onMove(drag.i, snap(toMetres(ref.current!, e)), drag.tag) }} onPointerUp={() => setDrag(undefined)} onPointerCancel={() => setDrag(undefined)}>
    <Grid v={v} k={k} />
    <path d={path(p)} fill={result.valid ? '#ece6d6' : '#f6d0d6'} fillRule="evenodd" />
    <path d={result.buildable.map(path).join('')} fill="#c9a13e" fillRule="evenodd" stroke="#7a5f17" strokeWidth={1.5 * k} strokeDasharray={`${6 * k} ${4 * k}`} data-testid="buildable" />
    {p.map((a, i) => {
      const b = p[(i + 1) % p.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = (b[1] - a[1]) / l * turn, ny = -(b[0] - a[0]) / l * turn, mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, s = input.sides[i], on = i === side
      const pick = () => onSide(i)
      return <g key={i}>
        {s?.street && <path d={`M${a[0] + nx * 9 * k} ${-(a[1] + ny * 9 * k)}L${b[0] + nx * 9 * k} ${-(b[1] + ny * 9 * k)}`} stroke="#8d8d8d" strokeWidth={11 * k} />}
        <path d={`M${a[0]} ${-a[1]}L${b[0]} ${-b[1]}`} stroke={wrong?.edge === i ? '#a3172b' : on ? '#1d3fae' : '#1c1c1c'} strokeWidth={(on ? 5 : 3) * k} />
        <path d={`M${a[0]} ${-a[1]}L${b[0]} ${-b[1]}`} stroke="transparent" strokeWidth={24 * k} tabIndex={0} role="button" aria-label={`${t('side')} ${i + 1}, ${fmt(l)} m`} aria-pressed={on} style={{ cursor: 'pointer' }} onClick={pick} onFocus={pick} />
        <text x={mx + nx * (34 + 20 * Math.abs(nx)) * k} y={-(my + ny * 34 * k) + 5 * k} fontSize={14 * k} textAnchor="middle" direction="ltr" fontWeight="700" fill={on ? '#1d3fae' : '#1c1c1c'} pointerEvents="none">{`${i + 1}: ${fmt(l)} m`}</text>
      </g>
    })}
    {canEdit && p.length < 60 && p.map((a, i) => { const b = p[(i + 1) % p.length], x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2; return <g key={'m' + i} role="button" tabIndex={0} aria-label={`${t('addCorner')} ${i + 1}`} style={{ cursor: 'copy' }} onClick={() => onAdd(i, [x, y])} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onAdd(i, [x, y]) } }}><circle cx={x} cy={-y} r={9 * k} fill="#fff" stroke="#1c1c1c" strokeWidth={1.5 * k} /><path d={`M${x - 4 * k} ${-y}h${8 * k}M${x} ${-y - 4 * k}v${8 * k}`} stroke="#1c1c1c" strokeWidth={1.5 * k} /></g> })}
    {p.map((a, i) => <circle key={'p' + i} cx={a[0]} cy={-a[1]} r={9 * k} fill={wrong?.point === i ? '#a3172b' : '#1c1c1c'} stroke="#fff" strokeWidth={2 * k} {...(canEdit && {
      tabIndex: 0, role: 'button', 'aria-label': `${t('corner')} ${i + 1}, ${t('cornerKeys')}`, style: { cursor: 'move', touchAction: 'none' },
      onPointerDown: (e: PointerEvent<SVGCircleElement>) => { ref.current!.setPointerCapture(e.pointerId); setDrag({ i, view: v, tag: 'drag' + Date.now() }) },
      onKeyDown: (e: KeyPress) => { const m = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key]; if (m) { e.preventDefault(); const d = e.shiftKey ? 1 : 0.1; onMove(i, [a[0] + m[0] * d, a[1] + m[1] * d], 'key' + i) } else if (e.key === 'Delete') onRemove(i) },
    })} />)}
    <g transform={`translate(${v.x + v.w - 34 * k} ${v.y + 40 * k}) rotate(${input.north}) scale(${k})`} aria-label={`${t('north')} ${input.north}`}><path d="M0 -24L9 12L0 5L-9 12z" fill="#1c1c1c" /><text y="-28" fontSize="14" fontWeight="700" textAnchor="middle">N</text></g>
  </svg><div className="acts" style={{ marginTop: 10 }}><button className="btn" onClick={() => setZoom(z => Math.min(8, z * 1.4))}>{t('zoomIn')}</button><button className="btn" onClick={() => setZoom(z => Math.max(.3, z / 1.4))}>{t('zoomOut')}</button><span className="key"><i style={{ background: '#c9a13e' }} />{t('buildable')}</span><span className="key"><i style={{ background: '#ece6d6' }} />{t('setback')}</span><span className="key"><i style={{ background: '#8d8d8d' }} />{t('street')}</span></div></div>
}

function Results({ r }: { r: SiteResult }) {
  const m2 = (n: number) => <span className="num">{fmt(n)} m²</span>, by = (l: string | null) => l && <small>{t('limitedBy')} {t('l.' + l)}</small>, none = <span className="mut">{t('unknown')}</span>
  const row = (k: Key, v: ReactNode, note?: ReactNode) => <div><dt>{t(k)}</dt><dd><b>{v}</b>{note}</dd></div>
  const text = (i: Issue) => { let s: string = t('i.' + i.code); for (const [k, v] of Object.entries({ ...i.values, edge: (i.edge ?? 0) + 1, point: (i.point ?? 0) + 1 })) s = s.replace(`{${k}}`, fmt(v)); return s }
  return <div className="res" aria-live="polite">
    {r.issues.map((i, n) => <p key={n} className={'msg ' + i.level}>{text(i)}</p>)}
    {r.valid && <><dl>
      {row('plotArea', m2(r.area), <small>{t('h.' + r.shape)}</small>)}{row('perimeter', <span className="num">{fmt(r.perimeter)} m</span>)}{row('streetSides', r.streetSides)}
      {row('buildable', m2(r.buildableArea))}{row('footprint', m2(r.footprint), by(r.footprintLimit))}{row('floors', r.floors ?? none, by(r.floorsLimit))}
      {row('grossArea', r.grossArea === null ? none : m2(r.grossArea), by(r.grossLimit))}{row('parking', r.parking ?? none)}
    </dl><p className="mut">{t('disclaimer')}</p></>}
  </div>
}
