import { analyseSite } from '@mmg/engine'
import { type Permission, type Project, type ProposalStatus, type SiteInput, STAGES, STATUSES, TYPES } from '@mmg/schema'
import { type ReactNode, useMemo, useState } from 'react'
import type { Design } from './design.tsx'
import { fmt } from './site.tsx'
import { type Key, t } from './text.ts'
import { Head, Loaded, Options, useLoad } from './ui.tsx'

export type Row = Project & { site: SiteInput | null; statuses: ProposalStatus[]; design: Design | null }
/** Adds a figure over the projects that have it, and says how many did not */
export function total<T>(rows: T[], get: (r: T) => number | null | undefined) { const v = rows.map(get).filter((x): x is number => typeof x === 'number'); return { sum: v.reduce((a, b) => a + b, 0), missing: rows.length - v.length, count: v.length } }

export function Dashboard({ me }: { me: { permissions: Permission[] } }) {
  const s = useLoad<Row[]>('/dashboard')
  return <><Head title="dashboard" /><Loaded s={s}>{rows => rows.length ? <Board rows={rows} money={me.permissions.includes('finance:view')} /> : <div className="empty"><p>{t('dashEmpty')}</p><a className="btn main" href="#projects">{t('projects')}</a></div>}</Loaded></>
}
function Board({ rows, money }: { rows: Row[]; money: boolean }) {
  const [f, setF] = useState({ q: '', stage: '', type: '', status: 'active', since: '' }), set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const list = useMemo(() => rows.filter(r => `${r.name} ${r.code} ${r.location}`.toLowerCase().includes(f.q.trim().toLowerCase()) && (!f.stage || r.stage === f.stage) && (!f.type || r.type === f.type) && (!f.status || r.status === f.status) && (!f.since || r.updatedAt >= f.since)), [rows, f])
  const land = (r: Row) => r.site && analyseSite(r.site).area, a = (k: 'gfa' | 'bua' | 'nsa' | 'units') => (r: Row) => r.design?.areas[k], fin = (k: 'cost' | 'revenue' | 'profit' | 'construction') => (r: Row) => r.design?.finance?.result[k]
  const open = list.filter(r => r.design && r.design.status !== 'approved').length
  const card = (k: Key, get: (r: Row) => number | null | undefined, unit: string) => { const x = total(list, get); return <div key={k}><dt>{t(k)}</dt><dd className="num">{x.count ? `${fmt(x.sum, 0)} ${unit}` : '-'}</dd>{x.missing > 0 && <small>{t('withoutData')} {x.missing}</small>}</div> }
  const bars = (title: Key, keys: readonly string[], prefix: string, get: (r: Row) => string[]) => { const n = keys.map(k => list.flatMap(get).filter(x => x === k).length), top = Math.max(1, ...n); return <section><h2>{t(title)}</h2>{keys.map((k, i) => <div key={k} className="hbar"><span>{t(prefix + k)}</span><i style={{ width: `${n[i] / top * 100}%` }} /><b>{n[i]}</b></div>)}</section> }
  const cols: [Key, (r: Row) => number | null | undefined, string][] = [['plotArea', land, 'm²'], ['gfa', a('gfa'), 'm²'], ['nsa', a('nsa'), 'm²'], ['units', a('units'), ''], ...(money ? [['cost', fin('cost'), 'EGP'], ['revenue', fin('revenue'), 'EGP'], ['profit', fin('profit'), 'EGP']] as [Key, (r: Row) => number | null | undefined, string][] : [])]
  const pick = (k: 'stage' | 'type' | 'status', opts: readonly string[], prefix: string): ReactNode => <label className="f"><span>{t(k)}</span><select value={f[k]} onChange={set(k)}><option value="">{t('all')}</option><Options list={opts} prefix={prefix} /></select></label>
  return <>
    <div className="pair filters"><label className="f"><span>{t('project')}</span><input type="search" placeholder={t('search')} value={f.q} onChange={set('q')} /></label>{pick('stage', STAGES, 's.')}{pick('type', TYPES, 't.')}{pick('status', STATUSES, 'st.')}<label className="f"><span>{t('since')}</span><input type="date" value={f.since} onChange={set('since')} /></label></div>
    {open > 0 && <p className="msg missing">{t('estimateNote')} {open}.</p>}
    <dl className="kpis"><div><dt>{t('projects')}</dt><dd className="num">{list.length}</dd></div>{card('plotArea', land, 'm²')}{card('gfa', a('gfa'), 'm²')}{card('bua', a('bua'), 'm²')}{card('nsa', a('nsa'), 'm²')}{card('units', a('units'), '')}{money && <>{card('construction', fin('construction'), 'EGP')}{card('revenue', fin('revenue'), 'EGP')}{card('profit', fin('profit'), 'EGP')}</>}</dl>
    <div className="cols2">{bars('byStage', STAGES, 's.', r => [r.stage])}{bars('byDesign', ['draft', 'submitted', 'approved', 'returned', 'rejected'], 'ps.', r => r.statuses)}</div>
    <h2>{t('compareProjects')}</h2>{list.length ? <div className="scroll"><table><thead><tr><th>{t('project')}</th><th>{t('stage')}</th><th>{t('design')}</th>{cols.map(([k]) => <th key={k}>{t(k)}</th>)}</tr></thead><tbody>{list.map(r => <tr key={r.id}><td><a href={'#designs/' + r.id}><b>{r.name}</b></a></td><td>{t('s.' + r.stage)}</td><td>{r.design ? <a href={'#design/' + r.design.id}>{r.design.name} ({t('ps.' + r.design.status)})</a> : t('none')}</td>{cols.map(([k, get, unit]) => { const v = get(r); return <td key={k} className="num">{typeof v === 'number' ? `${fmt(v, 0)} ${unit}` : '-'}</td> })}</tr>)}</tbody></table></div> : <p>{t('noMatch')}</p>}
    <p className="mut">{t('dashNote')}</p></>
}
