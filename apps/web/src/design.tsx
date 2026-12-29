import { type PointerEvent, type ReactNode, Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import { type Areas, buildModel, cashFlow, toDxf, toIfc, defaultBuilding, facade, feasibility, type FinanceResult, type Issue, measures, type Model, type Point, STRATEGIES, type UnitPlan, strengths } from '@mmg/engine'
import { type BuildingInput, emptyFinance, emptySchedule, type FinanceInput, type FloorGroup, type Schedule, FACADE_PARTS, FINISHES, GROUND_USES, type Look, MONEY, STYLES, type Origin, type Permission, type ProposalStatus, SOURCES, type SiteInput } from '@mmg/schema'
import { FACADE_COLOR, lookOf, ROOM_COLOR, SPACE_COLOR, WALL_COLOR } from './colors.ts'
import { type Draw, PlanEdit } from './planedit.tsx'
import { fmt, Grid, Num, snap, toMetres, useGuard, usePixel } from './site.tsx'
import { type Key, t } from './text.ts'
import { api, apiText, Bin, errorText, Field, Form, Loaded, LOCAL, remove, useLoad } from './ui.tsx'

const Scene = lazy(() => import('./scene.tsx'))
type Me = { permissions: Permission[] }
type Review = { id: number; version: number; decision: 'approved' | 'returned' | 'rejected'; comment: string; byEmail: string; at: string }
export type Design = { id: string; projectId: string; project: string; name: string; origin: Origin; strategy: string | null; status: ProposalStatus; version: number; updatedAt: string; by: string; site: SiteInput; building: BuildingInput; plotChanged: boolean; areas: Areas; issues: Issue[]; finance?: { input: FinanceInput; version: number; result: FinanceResult }; reviews?: Review[] }
const m2 = (n: number) => fmt(n, 0) + ' m²', money = (n: number | null) => n === null ? '-' : fmt(n, 0) + ' EGP'
const split = (m: Model) => { const sum = (k: string) => m.floors.flatMap(f => f.spaces).filter(s => s.kind === k).reduce((n, s) => n + s.area, 0); return { units: sum('unit'), shops: sum('shop') } }
export const issueText = (i: Issue) => { let s: string = t('i.' + i.code); if (i.values?.level && !s.includes('{level}')) s = `${t('floor')} {level}: ${s}`; for (const [k, v] of Object.entries({ ...i.values, edge: (i.edge ?? 0) + 1, point: (i.point ?? 0) + 1 })) s = s.replace(`{${k}}`, fmt(v)); return s }
export const levelName = (n: number) => n < 0 ? `${t('basement')} ${-n}` : n === 0 ? t('ground') : `${t('floor')} ${n}`
const Tag = ({ d }: { d: Design }) => <span className={'tag ' + ({ approved: 'active', submitted: 'on_hold', returned: 'on_hold', rejected: 'disabled', draft: '' })[d.status]}>{t('ps.' + d.status)}</span>

export function Designs({ id, me }: { id: string; me: Me }) {
  const s = useLoad<Design[]>(`/projects/${id}/proposals`), plot = useLoad<{ name: string; input: SiteInput | null }>(`/projects/${id}/site`), [busy, setBusy] = useState(false), [error, setError] = useState<unknown>(), [pick, setPick] = useState<string[]>([]), [bin, setBin] = useState(0)
  const can = me.permissions.includes('designs:edit'), input = plot.data?.input
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setError(undefined); try { await f(); await s.load() } catch (e) { setError(e) } finally { setBusy(false) } }
  return <>
    <div className="head"><div><a href="#projects">{t('back')}</a><h1>{t('designs')}: {plot.data?.name}</h1></div>{can && input && <div className="acts">
      <button className="btn main" disabled={busy} onClick={() => run(() => api('POST', `/projects/${id}/generate`, { names: Object.fromEntries(STRATEGIES.map(k => [k, t('g.' + k)])) }))}>{t(busy ? 'loading' : 'generate')}</button>
      <button className="btn" disabled={busy} onClick={() => run(async () => { const d = await api<Design>('POST', `/projects/${id}/proposals`, { name: `${t('design')} ${(s.data?.length ?? 0) + 1}`, building: defaultBuilding(input) }); location.hash = 'design/' + d.id })}>{t('newDesign')}</button></div>}</div>
    {error !== undefined && <p className="err" role="alert">{errorText(error)}</p>}
    <Loaded s={plot}>{p => !p.input ? <div className="empty"><p>{t('needPlot')}</p><a className="btn main" href={'#site/' + id}>{t('plot')}</a></div> : <Loaded s={s}>{all => !all.length ? <div className="empty"><p>{t('noDesigns')}</p></div> : <>
      <p className="mut">{t('pickHint')}</p>
      <div className="cards">{all.map(d => <DesignCard key={d.id} d={d} picked={pick.includes(d.id)} onPick={() => setPick(x => x.includes(d.id) ? x.filter(y => y !== d.id) : [...x.slice(-3), d.id])} onDelete={can && d.status !== 'submitted' ? () => remove('/proposals', d.id, d.name).then(gone => { if (gone) { setPick(x => x.filter(y => y !== d.id)); setBin(n => n + 1); s.load() } }, setError) : undefined} />)}</div>
      {pick.length > 1 && <Compare list={pick.flatMap(x => all.find(d => d.id === x) ?? [])} />}</>}</Loaded>}</Loaded>
    {can && <Bin key={'b' + bin} list={`/projects/${id}/proposals`} item="/proposals" onBack={s.load} />}
  </>
}
function DesignCard({ d, picked, onPick, onDelete }: { d: Design; picked: boolean; onPick: () => void; onDelete?: () => void }) {
  const m = useMemo(() => buildModel(d.site, d.building), [d])
  return <article className={'card' + (picked ? ' sel' : '')}><a href={'#design/' + d.id} aria-label={d.name}><Plan model={m} site={d.site} level={Math.min(1, d.building.floors - 1)} small /></a>
    <h3><a href={'#design/' + d.id}>{d.name}</a></h3><p><Tag d={d} /> <span className="mut">{t('o.' + d.origin)}</span></p>
    <dl className="mini"><div><dt>{t('gfa')}</dt><dd className="num">{m2(d.areas.gfa)}</dd></div><div><dt>{t('nsa')}</dt><dd className="num">{m2(d.areas.nsa)}</dd></div><div><dt>{t('units')}</dt><dd>{d.areas.units}</dd></div>{d.finance && <div><dt>{t('profit')}</dt><dd className="num">{money(d.finance.result.profit)}</dd></div>}</dl>
    {d.issues.some(i => i.level === 'conflict') && <p className="msg conflict">{t('hasConflicts')}</p>}{d.plotChanged && <p className="msg missing">{t('plotChanged')}</p>}
    <label className="chk"><input type="checkbox" checked={picked} onChange={onPick} />{t('compare')}</label>{onDelete && <button className="btn bad" aria-label={`${t('delete')} ${d.name}`} onClick={onDelete}>{t('delete')}</button>}</article>
}
function Compare({ list }: { list: Design[] }) {
  const models = useMemo(() => list.map(d => buildModel(d.site, d.building)), [list]), s = strengths(models), show = list.some(d => d.finance)
  const rows: [Key, (d: Design, m: Model) => number | null, (n: number) => string, boolean?][] = [
    ['footprint2', d => d.areas.footprint, m2], ['landUse', d => d.areas.coverage, n => fmt(n, 1) + '%'], ['floors2', d => d.building.floors, n => fmt(n)], ['gfa', d => d.areas.gfa, m2], ['bua', d => d.areas.bua, m2], ['nsa', d => d.areas.nsa, m2], ['efficiency', d => d.areas.efficiency * 100, n => fmt(n, 1) + '%'],
    ['units', d => d.areas.units, n => fmt(n)], ['unitSize', (_, m) => measures(m).unitSize, m2], ['parkingHave', d => d.areas.parking, n => fmt(n)], ['corners2', (_, m) => m.footprint.length, n => fmt(n)],
    ...(show ? [['construction', d => d.finance?.result.construction ?? null, money], ['cost', d => d.finance?.result.cost ?? null, money], ['revenue', d => d.finance?.result.revenue ?? null, money], ['profit', d => d.finance?.result.profit ?? null, money], ['margin', d => d.finance?.result.margin ?? null, n => fmt(n, 1) + '%']] as typeof rows : []),
  ]
  const lead = [...list].map((d, i) => ({ d, i, broken: d.issues.filter(x => x.level === 'conflict').length })).sort((a, b) => a.broken - b.broken || (b.d.finance?.result.profit ?? -Infinity) - (a.d.finance?.result.profit ?? -Infinity) || b.d.areas.nsa - a.d.areas.nsa)[0], byProfit = list.every(d => typeof d.finance?.result.profit === 'number')
  return <section aria-label={t('compare')}><h2>{t('compare')}</h2>
    <p className="note">{t('leading')} <b>{lead.d.name}</b>. {t(byProfit ? 'leadProfit' : 'leadArea')}</p>
    <div className="scroll"><table className="cmp"><thead><tr><th />{list.map(d => <th key={d.id}>{d.name}</th>)}</tr></thead><tbody>
      {rows.map(([k, get, show]) => { const v = list.map((d, i) => get(d, models[i])), top = Math.max(...v.map(x => Math.abs(x ?? 0)), 1e-9); return <tr key={k}><th scope="row">{t(k)}</th>{v.map((x, i) => <td key={i}><span className="num">{x === null ? '-' : show(x)}</span><i className={'bar' + ((x ?? 0) < 0 ? ' neg' : '')} style={{ width: `${Math.abs(x ?? 0) / top * 100}%` }} /></td>)}</tr> })}
      <tr><th scope="row">{t('best')}</th>{s.map((x, i) => <td key={i}>{x.best.map(k => t('ms.' + k)).join('، ') || '-'}</td>)}</tr><tr><th scope="row">{t('worst')}</th>{s.map((x, i) => <td key={i}>{x.worst.map(k => t('ms.' + k)).join('، ') || '-'}</td>)}</tr>
      <tr><th scope="row">{t('openIssues')}</th>{list.map(d => <td key={d.id}>{d.issues.map(issueText).join(' ') || t('none')}</td>)}</tr></tbody></table></div><p className="mut">{t('compareNote')}</p></section>
}

export function DesignPage({ id, me }: { id: string; me: Me }) {
  const s = useLoad<Design>('/proposals/' + id)
  return <Loaded s={s}>{d => <Studio key={`${d.version}.${d.finance?.version}.${d.status}`} d={d} me={me} reload={s.load} />}</Loaded>
}
const TABS = ['view3d', 'plan', 'elevation', 'finance', 'versions', 'review'] as const
let lastTab: (typeof TABS)[number] = 'view3d' // kept when saving reloads the page
function Studio({ d, me, reload }: { d: Design; me: Me; reload: () => Promise<void> }) {
  const [b, setB] = useState(d.building), [name, setName] = useState(d.name), [plot, setPlot] = useState(false), [fin, setFin] = useState(d.finance?.input ?? emptyFinance()), [tab, setTabState] = useState(lastTab), [busy, setBusy] = useState(false), [error, setError] = useState<unknown>()
  const fresh = useLoad<{ input: SiteInput }>(`/projects/${d.projectId}/site`), site = plot && fresh.data ? fresh.data.input : d.site, model = useMemo(() => buildModel(site, b), [site, b]), locked = d.status === 'submitted'
  const can = me.permissions.includes('designs:edit') && !locked, canMoney = me.permissions.includes('finance:edit') && !locked, dirty = b !== d.building || name !== d.name || plot, finDirty = fin !== (d.finance?.input ?? fin)
  const setTab = (x: typeof tab) => { lastTab = x; setTabState(x) }, set = (x: Partial<BuildingInput>) => setB(o => ({ ...o, ...x }))
  useGuard(dirty || finDirty)
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setError(undefined); try { await f(); await reload() } catch (e) { setError(e) } finally { setBusy(false) } }
  const n = (k: keyof BuildingInput, min: number, max: number, whole?: boolean) => <Field label={('b.' + k) as Key}><Num value={b[k] as number} min={min} max={max} whole={whole} step={whole ? '1' : 'any'} onSet={v => v !== null && set({ [k]: v })} /></Field>
  const groups = b.groups ?? [], typicalLevel = model.floors.find(f => f.level > 0 && !groups.some(g => f.level >= g.from && f.level <= g.to))?.level ?? 0
  const tabs = TABS.filter(x => (x !== 'finance' || d.finance) && (x !== 'review' || !LOCAL)), money2 = d.finance ? feasibility(model.areas, split(model), fin) : null
  return <>
    <div className="head"><div><a href={'#designs/' + d.projectId}>{t('designs')}: {d.project}</a><h1>{d.name} <Tag d={d} /></h1></div>
      <div className="acts">{can && <><button className="btn" disabled={!dirty} onClick={() => { setB(d.building); setName(d.name); setPlot(false) }}>{t('discard')}</button><button className="btn main" disabled={busy || !dirty || !model.valid || name.trim().length < 2} onClick={() => run(() => api('PUT', '/proposals/' + d.id, { name, building: b, version: d.version, useLatestPlot: plot }))}>{t('save')}</button></>}</div></div>
    {error !== undefined && <p className="err" role="alert">{errorText(error)}</p>}
    <p className="mut" role="status">{t(locked ? 'lockedHint' : dirty ? 'unsaved' : can ? 'designHint' : 'readOnly')} {t('version')} {d.version}.</p>
    {d.plotChanged && !plot && <p className="msg missing">{t('plotChanged')} {can && <button className="btn" onClick={() => setPlot(true)}>{t('usePlot')}</button>}</p>}
    {model.issues.map((i, k) => <p key={k} className={'msg ' + i.level}>{issueText(i)}</p>)}
    <div className="studio"><fieldset disabled={!can} className="params">
      <details open><summary>{t('shape')}</summary><Field label="name"><input value={name} maxLength={120} onChange={e => setName(e.target.value)} /></Field>
        {b.outline ? <p>{t('manualShape')} <button type="button" className="btn" onClick={() => set({ outline: null })}>{t('autoShape')}</button></p> : <>{<Field label="b.cover"><input type="range" min={10} max={100} value={b.cover} onChange={e => set({ cover: +e.target.value })} /><small className="num">{b.cover}%</small></Field>}<button type="button" className="btn" disabled={!model.valid} onClick={() => { set({ outline: model.footprint.map(([x, y]): Point => [+x.toFixed(2), +y.toFixed(2)]) }); setTab('plan') }}>{t('editShape')}</button></>}
        <div className="pair" style={{ marginTop: 14 }}>{n('floors', 1, 200, true)}{n('basements', 0, 6, true)}{n('groundHeight', 2, 20)}{n('floorHeight', 2, 20)}{n('basementHeight', 2, 10)}<Field label="b.basementExtent"><select value={b.basementExtent} onChange={e => set({ basementExtent: e.target.value as BuildingInput['basementExtent'] })}><option value="footprint">{t('x2.footprint')}</option><option value="plot">{t('x2.plot')}</option></select></Field></div></details>
      <details open><summary>{t('inside')}</summary><UnitMix units={b.units} mix={b.mix} model={model} level={typicalLevel} onChange={set} /><div className="pair"><Field label="b.groundUse"><select value={b.groundUse} onChange={e => set({ groundUse: e.target.value as BuildingInput['groundUse'] })}>{GROUND_USES.map(x => <option key={x} value={x}>{t('gu.' + x)}</option>)}</select></Field>{b.groundUse === 'shops' && n('shops', 1, 24, true)}{n('coreWidth', 2, 40)}{n('coreDepth', 2, 40)}{n('corridor', 1, 6)}{n('areaPerSpace', 12, 100)}</div></details>
      <details open><summary>{t('groups')}</summary><p className="mut">{t('groupsHint')}</p>{groups.map((g, i) => { const put = (x: Partial<FloorGroup>) => { const y = { ...g, ...x }; if (y.from > y.to) x.from !== undefined ? y.to = y.from : y.from = y.to; set({ groups: groups.map((o, j) => j === i ? y : o) }) }, num = (k: 'from' | 'to', max: number) => <Field label={('gr.' + k) as Key}><Num label={`${t('gr.' + k)} ${i + 1}`} value={g[k]} min={1} max={max} step="1" whole onSet={v => v !== null && put({ [k]: v })} /></Field>
        return <fieldset key={i} className="group"><legend>{t('group')} {i + 1}</legend><div className="pair">{num('from', 199)}{num('to', 199)}</div><Field label="gr.cover"><input type="range" min={10} max={100} aria-label={`${t('gr.cover')} ${i + 1}`} value={g.cover} onChange={e => put({ cover: +e.target.value })} /><small className="num">{g.cover}%</small></Field>{g.from >= b.floors ? <p className="msg missing">{t('groupAbove')}</p> : <UnitMix units={g.units} mix={g.mix} model={model} level={g.from} onChange={put} name={` ${t('group')} ${i + 1}`} />}<button type="button" className="btn" onClick={() => set({ groups: groups.filter((_, j) => j !== i) })}>{t('removeGroup')}</button></fieldset> })}
        <button type="button" className="btn" disabled={b.floors < 2 || groups.length > 9} onClick={() => set({ groups: [...groups, { from: b.floors - 1, to: b.floors - 1, cover: 60, units: Math.max(1, Math.round(b.units / 2)) }] })}>{t('addGroup')}</button></details>
      <details open><summary>{t('facade')}</summary><Field label="b.style"><select value={b.style ?? 'wesal'} onChange={e => set({ style: e.target.value as BuildingInput['style'] })}>{STYLES.map(x => <option key={x} value={x}>{t('st2.' + x)}</option>)}</select></Field>{b.style === 'plain' && <div className="pair">{n('bay', 1, 12)}{n('windowWidth', 0.5, 6)}{n('windowHeight', 0.5, 6)}</div>}<Looks model={model} b={b} set={set} /></details>
    </fieldset><div>
      <div className="tabs" role="tablist">{tabs.map(x => <button key={x} role="tab" aria-selected={x === tab} onClick={() => setTab(x)}>{t(x)}</button>)}</div>
      <div role="tabpanel">{!model.valid ? <div className="empty"><p>{t('noModel')}</p></div> : tab === 'view3d' ? <View3d model={model} building={b} site={site} /> : tab === 'plan' ? <PlanEdit model={model} site={site} b={b} can={can} set={set} /> : tab === 'elevation' ? <ElevationTab model={model} building={b} />
        : tab === 'finance' && money2 ? <Finance r={money2} input={fin} can={canMoney} onChange={setFin} dirty={finDirty} busy={busy} onSave={() => run(() => api('PUT', `/proposals/${d.id}/finance`, { input: fin, version: d.finance!.version }))} blocked={dirty} />
        : tab === 'versions' ? <Versions d={d} can={can && !dirty} onRestore={to => run(() => api('POST', `/proposals/${d.id}/restore`, { to, version: d.version }))} />
        : <ReviewTab d={d} me={me} dirty={dirty || finDirty} act={(path, body) => api('POST', `/proposals/${d.id}/${path}`, body).then(reload)} />}</div>
      {model.valid && <><Figures a={model.areas} /><Exports d={d} dirty={dirty} /></>}
    </div></div></>
}
function Exports({ d, dirty }: { d: Design; dirty: boolean }) {
  const [error, setError] = useState<unknown>()
  const save = async (format: 'dxf' | 'ifc') => {
    setError(undefined)
    try {
      const m = LOCAL ? buildModel(d.site, d.building) : null, text = m ? format === 'dxf' ? toDxf(m, d.site.points as Point[], d.building, d.site.usage) : toIfc(m, d.project, d.name) : await apiText(`/proposals/${d.id}/export?format=${format}`)
      const url = URL.createObjectURL(new Blob([text])), a = Object.assign(document.createElement('a'), { href: url, download: `${d.project} ${d.name}.${format}`.replace(/[\\/:*?"<>|]/g, ' ') })
      a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) { setError(e) }
  }
  return <section><h2>{t('files')}</h2>{error !== undefined && <p className="err" role="alert">{errorText(error)}</p>}<div className="acts"><button className="btn" disabled={dirty} onClick={() => save('dxf')}>{t('getDxf')}</button><button className="btn" disabled={dirty} onClick={() => save('ifc')}>{t('getIfc')}</button></div><p className="mut">{t(dirty ? 'saveToExport' : 'filesHint')}</p></section>
}
/** The colour picker sends a change for every step of a drag; only the last one is used, because each one redraws the building */
function ColorInput({ value, label, onSet }: { value: string; label: string; onSet: (c: string) => void }) {
  const ref = useRef<HTMLInputElement>(null), act = useRef(onSet); act.current = onSet
  useEffect(() => { const el = ref.current!, done = () => act.current(el.value); el.addEventListener('change', done); return () => el.removeEventListener('change', done) }, [])
  useEffect(() => { ref.current!.value = value }, [value])
  return <input ref={ref} type="color" defaultValue={value} aria-label={label} />
}
/** Colour and surface of each part the chosen style has on this building */
function Looks({ model, b, set }: { model: Model; b: BuildingInput; set: (x: Partial<BuildingInput>) => void }) {
  const style = b.style ?? 'wesal', used = useMemo(() => new Set<string>(style === 'plain' ? ['wall', 'glass', 'wood'] : facade(model, b).map(p => p.material)), [model, b, style]), own = b.looks?.[style] ?? {}
  const save = (next: typeof own) => { const { [style]: _, ...rest } = b.looks ?? {}, all = Object.keys(next).length ? { ...rest, [style]: next } : rest; set({ looks: Object.keys(all).length ? all : undefined }) }
  const put = (part: (typeof FACADE_PARTS)[number], x: Look) => { const { [part]: old, ...rest } = own, { color, finish } = { ...old, ...x }; save(color || finish ? { ...rest, [part]: { ...(color && { color }), ...(finish && { finish }) } } : rest) }
  return <div className="looks"><b>{t('looks')}</b>{FACADE_PARTS.filter(p => used.has(p)).map(p => { const name = t(style === 'plain' && p === 'wood' ? 'fp.door' : `fp.${p}`); return <div key={p} role="group" aria-label={name}><span>{name}</span><ColorInput label={`${t('color')} ${name}`} value={own[p]?.color ?? (p === 'wall' ? WALL_COLOR : FACADE_COLOR[p])} onSet={color => put(p, { color })} />
    {p !== 'glass' && <select aria-label={`${t('finish')} ${name}`} value={own[p]?.finish ?? ''} onChange={e => put(p, { finish: (e.target.value || undefined) as Look['finish'] })}><option value="">{t('ownFinish')}</option>{FINISHES.map(f => <option key={f} value={f}>{t(`fn.${f}`)}</option>)}</select>}</div> })}
    <button type="button" className="btn" disabled={!b.looks?.[style]} onClick={() => save({})}>{t('ownLooks')}</button><p className="mut">{t('looksHint')}</p></div>
}
/** Units on a floor: a number of equal ones, or a wanted area for each */
function UnitMix({ units, mix, model, level, onChange, name = '' }: { units: number; mix?: number[]; model: Model; level: number; onChange: (x: { units?: number; mix?: number[] }) => void; name?: string }) {
  const real = model.floors.find(f => f.level === level)?.spaces.filter(s => s.kind === 'unit') ?? [], area = (i: number) => real.find(s => s.number === i + 1)?.area
  return <div className="mix"><Field label="b.units"><Num label={t('b.units') + name} value={mix?.length ?? units} min={1} max={24} step="1" whole onSet={v => v !== null && onChange(mix ? { units: v, mix: Array.from({ length: v }, (_, i) => mix[i] ?? mix.at(-1)!) } : { units: v })} /></Field>
    <label className="chk"><input type="checkbox" checked={!!mix} aria-label={t('mixOn') + name} onChange={e => onChange({ mix: e.target.checked ? Array.from({ length: units }, (_, i) => Math.max(15, Math.round(area(i) ?? 100))) : undefined })} />{t('mixOn')}</label>
    {mix && <table className="mixes"><thead><tr><th>{t('sp.unit')}</th><th>{t('asked')}</th><th>{t('real')}</th></tr></thead><tbody>{mix.map((v, i) => <tr key={i}><td>{i + 1}</td><td><Num label={`${t('asked')} ${i + 1}${name}`} value={v} min={15} max={5000} onSet={x => x !== null && onChange({ mix: mix.map((o, j) => j === i ? x : o) })} /></td><td className="num">{area(i) === undefined ? '-' : m2(area(i)!)}</td></tr>)}</tbody></table>}</div>
}
function Figures({ a }: { a: Areas }) {
  const r = (k: Key, v: ReactNode) => <div><dt>{t(k)}</dt><dd className="num">{v}</dd></div>
  return <><dl className="figs" aria-live="polite">{r('footprint2', `${m2(a.footprint)} (${fmt(a.coverage, 1)}%)`)}{r('gfa', m2(a.gfa))}{r('bua', m2(a.bua))}{r('nsa', m2(a.nsa))}{r('efficiency', fmt(a.efficiency * 100, 1) + '%')}{r('height', fmt(a.height) + ' m')}{r('units', a.units)}{a.shops > 0 && r('shopsCount', a.shops)}{r('parkingHave', a.parkingNeeded === null ? a.parking : `${a.parking} / ${a.parkingNeeded}`)}{r('far2', fmt(a.far))}</dl><p className="mut">{t('concept')}</p></>
}

function View3d({ model, building, site }: { model: Model; building: BuildingInput; site: SiteInput }) {
  const [open, setOpen] = useState(''), [face, setFace] = useState(''), level = open === '' || !model.floors.some(f => f.level === +open) ? null : +open
  return <><div className="acts bar2"><label className="inline">{t('camera')} <select value={face} onChange={e => setFace(e.target.value)}><option value="">{t('corner3d')}</option>{model.sides.map((l, i) => <option key={i} value={i}>{t('facadeOf')} {i + 1} ({fmt(l, 1)} m)</option>)}</select></label>
    <label className="inline">{t('openFloor')} <select value={level === null ? '' : open} onChange={e => setOpen(e.target.value)}><option value="">{t('whole')}</option>{model.floors.map(f => <option key={f.level} value={f.level}>{levelName(f.level)}</option>)}</select></label></div>
    <Suspense fallback={<div className="scene" role="status">{t('loading')}</div>}><Scene model={model} building={building} site={site} open={level} face={face === '' || +face >= model.sides.length ? null : +face} /></Suspense><p className="mut">{t('sceneHint')}</p></>
}

export function Plan({ model, site, level, small, edit, plans, focus, children }: { model: Model; site: SiteInput; level: number; small?: boolean; edit?: (o: Point[]) => void; plans?: Map<number, UnitPlan>; focus?: Point[][]; children?: (d: Draw) => ReactNode }) {
  const f = model.floors.find(x => x.level === level) ?? model.floors.at(-1), all = focus ? focus.flat() : [...site.points, ...model.footprint], xs = all.map(p => p[0]), ys = all.map(p => -p[1]), [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const h = Math.max((x1 - x0) / 1.4, y1 - y0, 2) * (small ? 1.12 : focus ? 1.2 : 1.3), [drag, setDrag] = useState<{ i: number; v: { x: number; y: number; w: number; h: number } }>(), v = drag?.v ?? { x: (x0 + x1) / 2 - h * .7, y: (y0 + y1) / 2 - h / 2, w: h * 1.4, h }, [ref, k] = usePixel(v)
  const path = (r: Point[][]) => r.map(q => 'M' + q.map(([x, y]) => `${x} ${-y}`).join('L') + 'z').join('')
  if (!f) return null
  const down = (i: number) => (e: PointerEvent) => { ref.current!.setPointerCapture(e.pointerId); setDrag({ i, v }) }
  return <svg ref={ref} className={small ? 'thumb' : 'canvas'} viewBox={`${v.x} ${v.y} ${v.w} ${v.h}`} role="img" aria-label={`${t('plan')} ${levelName(f.level)}`} onPointerMove={e => { if (drag && edit) edit(model.footprint.map((p, j) => j === drag.i ? snap(toMetres(ref.current!, e)) : p)) }} onPointerUp={() => setDrag(undefined)} onPointerCancel={() => setDrag(undefined)}>
    {!small && <Grid v={v} k={k} />}<path d={path([site.points as Point[]])} fill="#dfe6d2" stroke="#6b7a55" strokeWidth={1.5 * k} />
    {f.spaces.map((s, i) => <path key={i} d={path(s.shape)} fill={SPACE_COLOR[s.kind]} fillRule="evenodd" stroke="#1c1c1c" strokeWidth={(small ? 1 : 2) * k} />)}<path d={path(f.outline)} fill="none" stroke="#1c1c1c" strokeWidth={(small ? 2 : 4) * k} />
    {plans && [...plans].map(([n, p]) => <g key={'r' + n} opacity={focus && focus[0] !== p.rooms[0]?.shape[0] ? 0.25 : 1} pointerEvents="none">{p.rooms.map(r => <path key={r.node} d={path(r.shape)} fill={ROOM_COLOR[r.kind]} stroke="#4a4a4a" strokeWidth={(focus ? 3 : 1) * k} />)}
      {p.doors.map((o, i) => { const c = Math.cos(o.angle), z = Math.sin(o.angle), w = o.width / 2, a = [o.at[0] - c * w, -(o.at[1] - z * w)], e = [o.at[0] + c * w, -(o.at[1] + z * w)], leaf = [a[0] - z * o.width, a[1] - c * o.width]; return <g key={i}><path d={`M${a}L${e}`} stroke="#fff" strokeWidth={(focus ? 5 : 2.5) * k} />{focus && <path d={`M${a}L${leaf}A${o.width} ${o.width} 0 0 1 ${e}`} fill="none" stroke={o.entrance ? '#a3172b' : '#4a4a4a'} strokeWidth={1.5 * k} />}</g> })}
      {focus && p.rooms.map(r => { const q = r.shape[0]; if (Math.sqrt(r.area) < 34 * k) return null; const [cx, cy] = middle(q); return <text key={r.node} x={cx} y={-cy} fontSize={14 * k} textAnchor="middle"><tspan x={cx}>{t('r.' + r.kind)}</tspan><tspan x={cx} dy={17 * k}>{fmt(r.area, 1)} m²</tspan></text> })}</g>)}
    {plans && <path d={f.spaces.filter(s => s.kind === 'unit').map(s => path(s.shape)).join('')} fill="none" stroke="#1c1c1c" strokeWidth={3 * k} pointerEvents="none" />}
    {!small && !focus && f.spaces.map((s, i) => { const g = s.shape[0]; if (!g || s.kind === 'corridor' || Math.sqrt(s.area) < 62 * k) return null; const [cx, cy] = middle(g); return <text key={i} x={cx} y={-cy} fontSize={13 * k} textAnchor="middle" fill={s.kind === 'core' ? '#fff' : '#1c1c1c'} pointerEvents="none" {...(plans && s.kind === 'unit' && { fontWeight: 700, stroke: '#fff', strokeWidth: 3 * k, paintOrder: 'stroke' })}><tspan x={cx}>{t('sp.' + s.kind)}{s.number ? ' ' + s.number : ''}</tspan><tspan x={cx} dy={16 * k}>{fmt(s.area, 1)} m²</tspan></text> })}
    {!small && !focus && f.level >= 0 && f.outline[0].map((a, i) => { const b = f.outline[0][(i + 1) % f.outline[0].length], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < 1) return null; const nx = (b[1] - a[1]) / l, ny = -(b[0] - a[0]) / l; return <text key={i} x={(a[0] + b[0]) / 2 + nx * 22 * k} y={-((a[1] + b[1]) / 2 + ny * 22 * k) + 4 * k} fontSize={12 * k} textAnchor="middle" fontWeight="700" direction="ltr">{fmt(l)} m</text> })}
    {edit && model.footprint.map((p, i) => <circle key={i} cx={p[0]} cy={-p[1]} r={9 * k} fill="#1d3fae" stroke="#fff" strokeWidth={2 * k} role="button" tabIndex={0} aria-label={`${t('corner')} ${i + 1}, ${t('cornerKeys2')}`} style={{ cursor: 'move', touchAction: 'none' }} onPointerDown={down(i)} onKeyDown={e => { const m = { ArrowLeft: [-.1, 0], ArrowRight: [.1, 0], ArrowUp: [0, .1], ArrowDown: [0, -.1] }[e.key]; if (m) { e.preventDefault(); edit(model.footprint.map((q, j) => j === i ? [+(q[0] + m[0]).toFixed(3), +(q[1] + m[1]).toFixed(3)] : q)) } }} />)}
    {children?.({ k, svg: () => ref.current! })}
  </svg>
}
/** A label position inside the shape: middle of the widest horizontal slice through it */
function middle(g: Point[]): Point {
  const ys = g.map(p => p[1]), lo = Math.min(...ys), hi = Math.max(...ys); let best: Point = g[0], wide = -1
  for (const f of [.5, .35, .65, .2, .8]) { const y = lo + (hi - lo) * f + 1e-6, cuts = g.flatMap((a, i) => { const b = g[(i + 1) % g.length]; return (a[1] > y) !== (b[1] > y) ? [a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1])] : [] }).sort((a, b) => a - b); for (let i = 0; i + 1 < cuts.length; i += 2) if (cuts[i + 1] - cuts[i] > wide * 1.15) { wide = cuts[i + 1] - cuts[i]; best = [(cuts[i] + cuts[i + 1]) / 2, y] } }
  return best
}
function ElevationTab({ model, building }: { model: Model; building: BuildingInput }) {
  const skin = useMemo(() => facade(model, building).sort((a, b) => model.walls[b.side].block - model.walls[a.side].block || a.out + a.depth - b.out - b.depth), [model, building])
  const [side, setSide] = useState(Math.max(0, model.openings.find(o => o.kind === 'door')?.side ?? 0)), i = side < model.sides.length ? side : 0, w = model.sides[i], h = model.areas.height, H = Math.max(h + 5, (w + 8) / 1.4), v = { x: w / 2 - H * .7, y: -H + 2, w: H * 1.4, h: H }, [ref, k] = usePixel(v)
  /** Where a wall appears on this elevation: this side itself, and walls of smaller floors above that face the same way */
  const seen = (j: number) => { if (j === i) return 0; const a = model.walls[i], o = model.walls[j]; if (!o.block) return null; const ux = (a.end[0] - a.start[0]) / w, uy = (a.end[1] - a.start[1]) / w, same = ((o.end[0] - o.start[0]) * ux + (o.end[1] - o.start[1]) * uy) / o.length, at = (o.start[0] - a.start[0]) * ux + (o.start[1] - a.start[1]) * uy; return same > 0.999 && at > -0.5 && at + o.length < w + 0.5 ? at : null }
  return <><div className="acts bar2"><label className="inline">{t('facadeOf')} <select value={i} onChange={e => setSide(+e.target.value)}>{model.sides.map((l, j) => <option key={j} value={j}>{j + 1} ({fmt(l, 1)} m)</option>)}</select></label></div>
    <svg ref={ref} className="canvas" viewBox={`${v.x} ${v.y} ${v.w} ${v.h}`} role="img" aria-label={`${t('elevation')} ${i + 1}`}><path d={`M${v.x} 0h${v.w}v2h${-v.w}z`} fill="#b9c7a3" />{model.walls.map((o, j) => { const at = seen(j); if (at === null || !o.block) return null; const k2 = model.blocks[o.block]; return <g key={'w' + j}><rect x={at} y={-k2.top} width={o.length} height={k2.top - k2.bottom} fill={skin.length ? '#57514b' : lookOf(building, 'wall')?.color ?? WALL_COLOR} stroke="#1c1c1c" strokeWidth={2 * k} /></g> })}<rect x={0} y={-model.blocks[0].top} width={w} height={model.blocks[0].top} fill={skin.length ? '#57514b' : lookOf(building, 'wall')?.color ?? WALL_COLOR} stroke="#1c1c1c" strokeWidth={3 * k} />
      {model.floors.filter(f => f.level >= 0).map(f => <g key={f.level}>{f.level <= model.blocks[0].to && <path d={`M0 ${-(f.bottom + f.height)}h${w}`} stroke="#c9a13e" strokeWidth={4 * k} />}<text x={w + 10 * k} y={-f.bottom - f.height / 2} fontSize={12 * k} direction="ltr">+{fmt(f.bottom)} m</text></g>)}
      {skin.filter(p => seen(p.side) !== null).map((p, j) => <rect key={'s' + j} x={seen(p.side)! + p.along} y={-(p.bottom + p.height)} width={p.width} height={p.height} rx={p.round ? 0.25 : 0} fill={lookOf(building, p.material)?.color ?? FACADE_COLOR[p.material]} opacity={p.material === 'rail' ? 0.45 : 1} />)}
      {!skin.length && model.openings.filter(o => seen(o.side) !== null).map((o, j) => <rect key={j} x={seen(o.side)! + o.from} y={-(o.bottom + o.height)} width={o.width} height={o.height} fill={lookOf(building, o.kind === 'door' ? 'wood' : 'glass')?.color ?? (o.kind === 'door' ? '#5a3a1c' : '#27435e')} />)}
      <text x={w / 2} y={-h - 1.8 - 10 * k} fontSize={14 * k} fontWeight="700" textAnchor="middle" direction="ltr">{fmt(w)} m × {fmt(h)} m</text></svg></>
}

function Finance({ r, input, can, onChange, dirty, busy, onSave, blocked }: { r: FinanceResult; input: FinanceInput; can: boolean; onChange: (f: FinanceInput) => void; dirty: boolean; busy: boolean; onSave: () => void; blocked: boolean }) {
  const big = (k: Key, v: string) => <div><dt>{t(k)}</dt><dd className="num">{v}</dd></div>, pct = (n: number | null) => n === null ? '-' : fmt(n, 1) + '%'
  return <><dl className="figs">{big('cost', money(r.cost))}{big('revenue', money(r.revenue))}{big('profit', money(r.profit))}{big('margin', pct(r.margin))}{big('costPerBuilt', money(r.costPerBuilt))}{big('costPerSellable', money(r.costPerSellable))}</dl>
    {r.missing.length > 0 && <p className="msg missing">{t('missingMoney')} {r.missing.map(k => t('m.' + k)).join('، ')}</p>}
    <fieldset disabled={!can}><div className="scroll"><table><thead><tr><th>{t('item')}</th><th>{t('rate')}</th><th>{t('sourceOf')}</th><th>{t('times')}</th><th>{t('amount')}</th></tr></thead><tbody>{MONEY.map(k => { const l = r.lines.find(x => x.key === k)!, percent = ['contingency', 'design', 'marketing'].includes(k); return <tr key={k}><td><b>{t('m.' + k)}</b></td><td><Num label={t('m.' + k)} value={input.values[k]} max={percent ? 100 : 1e12} onSet={v => onChange({ ...input, values: { ...input.values, [k]: v } })} /></td>
      <td><select aria-label={`${t('sourceOf')} ${t('m.' + k)}`} value={input.sources[k]} onChange={e => onChange({ ...input, sources: { ...input.sources, [k]: e.target.value } as FinanceInput['sources'] })}>{SOURCES.map(x => <option key={x} value={x}>{t('src.' + x)}</option>)}</select></td><td className="num">{l.basis === 'once' ? '1' : l.basis === 'construction' || l.basis === 'revenue' ? `% × ${fmt(l.quantity, 0)}` : l.basis === 'spaces' ? fmt(l.quantity) : m2(l.quantity)}</td><td className="num">{money(l.amount)}</td></tr> })}</tbody></table></div></fieldset>
    <p className="mut">{t('moneyNote')}</p>
    <Cash r={r} s={input.schedule ?? emptySchedule()} can={can} onChange={schedule => onChange({ ...input, schedule })} />{can && <div className="acts"><button className="btn main" disabled={!dirty || busy || blocked || overPaid(input.schedule)} onClick={onSave}>{t('saveMoney')}</button>{blocked && dirty && <span>{t('saveDesignFirst')}</span>}</div>}</>
}
const overPaid = (s?: Schedule) => (s?.down ?? 0) + (s?.atHandover ?? 0) > 100
const PLAN: [keyof Schedule, number, number][] = [['landMonths', 1, 240], ['startMonth', 0, 240], ['buildMonths', 1, 240], ['salesStart', 0, 240], ['salesMonths', 1, 240], ['down', 0, 100], ['atHandover', 0, 100], ['instalmentMonths', 1, 240], ['discount', 0, 100]]
function Cash({ r, s, can, onChange }: { r: FinanceResult; s: Schedule; can: boolean; onChange: (s: Schedule) => void }) {
  const c = useMemo(() => cashFlow(r, s), [r, s]), empty = PLAN.filter(([k]) => k !== 'discount' && s[k] === null), big = (k: Key, v: string, note?: string) => <div><dt>{t(k)}</dt><dd className="num">{v}{note && <small> {note}</small>}</dd></div>, at = (m: number) => `${t('month')} ${m}`
  const quarters = c ? Array.from({ length: Math.ceil(c.months.length / 3) }, (_, i) => { const q = c.months.slice(i * 3, i * 3 + 3); return { from: q[0].month, to: q.at(-1)!.month, income: q.reduce((n, m) => n + m.income, 0), spending: q.reduce((n, m) => n + m.spending, 0), balance: q.at(-1)!.balance } }) : []
  return <section><h2>{t('cash')}</h2><p className="mut">{t('cashHint')}</p>
    <fieldset disabled={!can}><div className="pair">{PLAN.map(([k, min, max]) => { const pct = max === 100; return <Field key={k} label={('c.' + k) as Key}><Num value={s[k]} min={min} max={max} whole={!pct} step={pct ? 'any' : '1'} onSet={v => onChange({ ...s, [k]: v })} /></Field> })}</div></fieldset>
    {overPaid(s) ? <p className="err" role="alert">{t('overPaid')}</p> : !c && <p className="msg missing">{r.profit === null ? t('cashNeedsMoney') : `${t('cashNeeds')} ${empty.map(([k]) => t('c.' + k)).join('، ')}`}</p>}
    {c && <><dl className="figs">{big('peak', money(-c.peak), c.peak < 0 ? at(c.peakMonth) : '')}{big('payback', c.payback === null ? t('never') : at(c.payback))}{big('handover', at(c.handover))}{big('presentValue', money(c.presentValue))}</dl>
      <CashChart c={c} /><div className="scroll"><table><thead><tr><th>{t('months')}</th><th>{t('income')}</th><th>{t('spending')}</th><th>{t('balance')}</th></tr></thead><tbody>{quarters.map(q => <tr key={q.from}><td className="num">{q.from === q.to ? q.from : `${q.from}-${q.to}`}</td><td className="num">{money(q.income)}</td><td className="num">{money(q.spending)}</td><td className={'num' + (q.balance < -0.5 ? ' short' : '')}>{money(q.balance)}</td></tr>)}</tbody></table></div><p className="mut">{t('cashNote')}</p></>}</section>
}
/** Time runs left to right in both languages, like the plans */
function CashChart({ c }: { c: NonNullable<ReturnType<typeof cashFlow>> }) {
  const W = 900, H = 320, n = c.months.length, hi = Math.max(1, ...c.months.map(m => Math.max(m.income, m.balance))), lo = Math.min(0, ...c.months.map(m => Math.min(-m.spending, m.balance))), y = (v: number) => 16 + (hi - v) / (hi - lo) * (H - 46), x = (i: number) => 10 + (i + 0.5) / n * (W - 20), w = Math.max(1, (W - 20) / n * 0.7), every = [1, 3, 6, 12, 24].find(k => n / k <= 16) ?? 48
  return <figure><svg viewBox={`0 0 ${W} ${H}`} className="cash" role="img" aria-label={t('cash')}>{c.months.map(m => <g key={m.month}><rect x={x(m.month) - w / 2} y={y(m.income)} width={w} height={y(0) - y(m.income)} fill="#c9a13e" /><rect x={x(m.month) - w / 2} y={y(0)} width={w} height={y(-m.spending) - y(0)} fill="#8a8a8a" />{m.month % every === 0 && <text x={x(m.month)} y={H - 8} fontSize="13" textAnchor="middle">{m.month}</text>}</g>)}
    <path d={`M10 ${y(0)}H${W - 10}`} stroke="#1c1c1c" /><polyline points={c.months.map(m => `${x(m.month)},${y(m.balance)}`).join(' ')} fill="none" stroke="#1d3fae" strokeWidth="3" /></svg>
    <figcaption className="acts"><span className="key"><i style={{ background: '#c9a13e' }} />{t('income')}</span><span className="key"><i style={{ background: '#8a8a8a' }} />{t('spending')}</span><span className="key"><i style={{ background: '#1d3fae' }} />{t('balance')}</span></figcaption></figure>
}
const groupText = (g: FloorGroup) => `${t('floor')} ${g.from}${g.to > g.from ? '-' + g.to : ''} (${g.cover}%, ${g.mix ? g.mix.map(x => fmt(x)).join('/') : g.units})`
type Version = { version: number; at: string; by: string; restoredFrom: number | null; areas: Areas; building: BuildingInput; site: SiteInput }
function Versions({ d, can, onRestore }: { d: Design; can: boolean; onRestore: (to: number) => void }) {
  const s = useLoad<Version[]>(`/proposals/${d.id}/versions`)
  const diff = (a: Version, b?: Version) => !b ? t('first') : [...(Object.keys({ ...b.building, ...a.building }) as (keyof BuildingInput)[]).filter(k => JSON.stringify(a.building[k]) !== JSON.stringify(b.building[k])).map(k => `${t('b.' + k)}${k === 'outline' ? '' : `: ${show(b.building[k])} ← ${show(a.building[k])}`}`), ...(JSON.stringify(a.site) !== JSON.stringify(b.site) ? [t('plot')] : [])].join('، ') || t('none')
  const show = (x: unknown): string => x && typeof x === 'object' && !Array.isArray(x) || Array.isArray(x) && Array.isArray(x[0]) ? t('edited') : Array.isArray(x) && x[0]?.along !== undefined ? String(x.length) : Array.isArray(x) ? x.map(y => typeof y === 'number' ? fmt(y) : groupText(y as FloorGroup)).join(' + ') : typeof x === 'string' ? t((x === 'footprint' || x === 'plot' ? 'x2.' : (STYLES as readonly string[]).includes(x) ? 'st2.' : 'gu.') + x) : x === undefined ? '-' : String(x)
  return <Loaded s={s}>{all => <div className="scroll"><table><thead><tr><th>{t('version')}</th><th>{t('when')}</th>{!LOCAL && <th>{t('who')}</th>}<th>{t('changed')}</th><th>{t('nsa')}</th><th /></tr></thead><tbody>{all.map((v, i) => <tr key={v.version}><td><b>{v.version}</b></td><td className="num">{new Date(v.at).toLocaleString('en-GB')}</td>{!LOCAL && <td className="num">{v.by}</td>}<td>{v.restoredFrom ? `${t('restoredFrom')} ${v.restoredFrom}. ` : ''}{diff(v, all[i + 1])}</td><td className="num">{m2(v.areas.nsa)}</td><td>{can && v.version !== d.version && <button className="btn" onClick={() => onRestore(v.version)}>{t('restore')}</button>}</td></tr>)}</tbody></table></div>}</Loaded>
}
function ReviewTab({ d, me, dirty, act }: { d: Design; me: Me; dirty: boolean; act: (path: string, body: object) => Promise<unknown> }) {
  const choice = useRef('approved')
  return <>{me.permissions.includes('designs:edit') && ['draft', 'returned'].includes(d.status) && (dirty ? <p>{t('saveFirst')}</p> : <Form submit="submitReview" onSend={() => act('submit', { version: d.version })}><p>{t('submitHint')}</p></Form>)}
    {me.permissions.includes('proposals:approve') && d.status === 'submitted' && <Form submit="decide" onSend={x => act('decision', { decision: choice.current, comment: x.comment ?? '', version: d.version })}><Field label="decision"><select defaultValue="approved" onChange={e => { choice.current = e.target.value }}>{['approved', 'returned', 'rejected'].map(x => <option key={x} value={x}>{t('ps.' + x)}</option>)}</select></Field><Field label="comment" hint="commentHint"><textarea name="comment" rows={3} maxLength={2000} /></Field></Form>}
    <h2>{t('decisions')}</h2>{d.reviews?.length ? <div className="scroll"><table><thead><tr><th>{t('decision')}</th><th>{t('version')}</th><th>{t('who')}</th><th>{t('when')}</th><th>{t('comment')}</th></tr></thead><tbody>{d.reviews.map(r => <tr key={r.id}><td>{t('ps.' + r.decision)}</td><td>{r.version}</td><td className="num">{r.byEmail}</td><td className="num">{new Date(r.at).toLocaleString('en-GB')}</td><td>{r.comment || '-'}</td></tr>)}</tbody></table></div> : <p className="mut">{t('noDecisions')}</p>}</>
}
