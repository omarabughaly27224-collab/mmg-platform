// Browser edition (GitHub Pages): no server, so data lives in this browser only.
// It answers the same requests as the server for projects and plots, using the same input rules and engine.
import { analyseSite, buildModel, feasibility, generate } from '@mmg/engine'
import { type BuildingInput, emptyFinance, financeSave, type FinanceInput, generateInput, type Origin, type Project, projectInput, projectUpdate, proposalCreate, proposalSave, restoreInput, type SiteInput, siteSave } from '@mmg/schema'

type Store = { projects: (Project & { deleted?: true })[]; sites: Record<string, { input: SiteInput; version: number; updatedAt: string }>; designs?: Local[] }
type Local = { deleted?: true; id: string; projectId: string; name: string; origin: Origin; strategy: string | null; updatedAt: string; versions: { version: number; at: string; site: SiteInput; building: BuildingInput; restoredFrom: number | null }[]; finance: { input: FinanceInput; version: number } }
const KEY = 'mmg-platform-v1'
const read = (): Store => { try { return JSON.parse(localStorage.getItem(KEY)!) ?? { projects: [], sites: {} } } catch { return { projects: [], sites: {} } } }
const write = (s: Store) => { try { localStorage.setItem(KEY, JSON.stringify(s)) } catch { throw new Error('storage') } }
const fail = (code: string): never => { throw new Error(code) }

export async function localApi(method: string, url: string, body?: unknown): Promise<unknown> {
  const s = read(), at = new Date().toISOString(), [, kind, id, part] = url.split('?')[0].split('/'), bin = url.endsWith('?deleted=1')
  if (url === '/me') return { id: 'local', name: '', email: '', role: '', permissions: ['projects:view', 'projects:edit', 'designs:view', 'designs:edit', 'finance:view', 'finance:edit'] }
  if (part === 'removed') {
    const gone = (body as { removed: boolean }).removed || undefined, p = s.projects.find(x => x.id === id)
    if (kind === 'projects' && !gone && s.projects.some(x => x.id !== id && !x.deleted && x.code === p?.code)) return fail('duplicate')
    if (kind === 'projects') write({ ...s, projects: s.projects.map(x => x.id === id ? { ...x, deleted: gone } : x) }); else write({ ...s, designs: (s.designs ?? []).map(x => x.id === id ? { ...x, deleted: gone } : x) })
    return { ok: true }
  }
  if (kind === 'dashboard') return s.projects.filter(p => !p.deleted).map(p => { const all = (s.designs ?? []).filter(x => x.projectId === p.id && !x.deleted), d = all[0]; return { ...p, site: s.sites[p.id]?.input ?? null, statuses: all.map(() => 'draft'), design: d ? designs(s, 'GET', 'proposals', d.id, undefined, undefined, at) : null } })
  if (kind === 'proposals' || part === 'proposals' || part === 'generate') return designs(s, method, kind, id, part, body, at, bin)
  if (kind !== 'projects') return fail('other')
  if (!id) {
    if (method === 'GET') return s.projects.filter(p => !!p.deleted === bin)
    const r = projectInput.safeParse(body)
    if (!r.success) return fail('invalid')
    if (s.projects.some(p => !p.deleted && p.code === r.data.code)) return fail('duplicate')
    const p: Project = { ...r.data, id: crypto.randomUUID(), version: 1, updatedAt: at }
    write({ ...s, projects: [...s.projects, p] })
    return p
  }
  const p = s.projects.find(x => x.id === id && !x.deleted) ?? fail('not_found')
  if (!part) {
    const r = projectUpdate.safeParse(body)
    if (!r.success) return fail('invalid')
    if (r.data.version !== p.version) return fail('changed_by_other')
    if (s.projects.some(x => !x.deleted && x.code === r.data.code && x.id !== id)) return fail('duplicate')
    const next: Project = { ...p, ...r.data, version: p.version + 1, updatedAt: at }
    write({ ...s, projects: s.projects.map(x => x.id === id ? next : x) })
    return next
  }
  const old = s.sites[id]
  if (method === 'GET') return old ? { name: p.name, ...old, result: analyseSite(old.input) } : { name: p.name, input: null, version: 0 }
  const r = siteSave.safeParse(body)
  if (!r.success) return fail('invalid')
  if (!analyseSite(r.data.input).valid) return fail('site_invalid')
  if (r.data.version !== (old?.version ?? 0)) return fail('changed_by_other')
  const next = { input: r.data.input, version: r.data.version + 1, updatedAt: at }
  write({ ...s, sites: { ...s.sites, [id]: next } })
  return { name: p.name, ...next }
}

function designs(s: Store, method: string, kind: string, id: string, part: string | undefined, body: unknown, at: string, bin = false) {
  const all = s.designs ?? [], save = (d: Local) => { write({ ...s, designs: [d, ...all.filter(x => x.id !== d.id)] }); return full(d) }
  const full = (d: Local) => {
    const v = d.versions[0], m = buildModel(v.site, v.building), sum = (k: string) => m.floors.flatMap(f => f.spaces).filter(x => x.kind === k).reduce((n, x) => n + x.area, 0)
    return { id: d.id, projectId: d.projectId, project: s.projects.find(p => p.id === d.projectId)?.name ?? '', name: d.name, origin: d.origin, strategy: d.strategy, status: 'draft', version: v.version, updatedAt: d.updatedAt, by: '', site: v.site, building: v.building, plotChanged: JSON.stringify(s.sites[d.projectId]?.input) !== JSON.stringify(v.site), areas: m.areas, issues: [...m.site.issues.filter(i => i.level !== 'missing'), ...m.issues], finance: { ...d.finance, result: feasibility(m.areas, { units: sum('unit'), shops: sum('shop') }, d.finance.input) }, reviews: [] }
  }
  const make = (name: string, building: BuildingInput, site: SiteInput, origin: Origin, strategy: string | null): Local => ({ id: crypto.randomUUID(), projectId: id, name, origin, strategy, updatedAt: at, versions: [{ version: 1, at, site, building, restoredFrom: null }], finance: { input: emptyFinance(), version: 0 } })
  if (kind === 'projects') {
    if (method === 'GET') return all.filter(d => d.projectId === id && !!d.deleted === bin).map(full)
    const site = s.sites[id]?.input ?? fail('no_plot')
    if (part === 'generate') {
      const r = generateInput.safeParse(body), made = generate(site)
      if (!r.success || !made.length) return fail('design_invalid')
      const list = made.map(g => make(r.data.names[g.strategy], g.building, site, 'rules', g.strategy))
      write({ ...s, designs: [...list, ...all] })
      return list.map(full)
    }
    const r = proposalCreate.safeParse(body)
    if (!r.success) return fail('invalid')
    return buildModel(site, r.data.building).valid ? save(make(r.data.name, r.data.building, site, 'human', null)) : fail('design_invalid')
  }
  const d = all.find(x => x.id === id && !x.deleted) ?? fail('not_found'), v = d.versions[0]
  if (part === 'versions') return d.versions.map(x => ({ ...x, by: '', areas: buildModel(x.site, x.building).areas }))
  if (method === 'GET') return full(d)
  const next = (name: string, site: SiteInput, building: BuildingInput, restoredFrom: number | null) => buildModel(site, building).valid ? save({ ...d, name, origin: d.origin === 'human' ? 'human' : 'modified', updatedAt: at, versions: [{ version: v.version + 1, at, site, building, restoredFrom }, ...d.versions] }) : fail('design_invalid')
  if (part === 'finance') {
    const r = financeSave.safeParse(body)
    if (!r.success) return fail('invalid')
    return r.data.version === d.finance.version ? save({ ...d, updatedAt: at, finance: { input: r.data.input, version: r.data.version + 1 } }) : fail('changed_by_other')
  }
  if (part === 'restore') {
    const r = restoreInput.safeParse(body), old = r.success && d.versions.find(x => x.version === r.data.to)
    if (!r.success || !old) return fail('invalid')
    return r.data.version === v.version ? next(d.name, old.site, old.building, old.version) : fail('changed_by_other')
  }
  const r = proposalSave.safeParse(body)
  if (!r.success) return fail('invalid')
  return r.data.version === v.version ? next(r.data.name, r.data.useLatestPlot ? s.sites[d.projectId]?.input ?? v.site : v.site, r.data.building, null) : fail('changed_by_other')
}
