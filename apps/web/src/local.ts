// Browser edition (GitHub Pages): no server, so data lives in this browser only.
// It answers the same requests as the server for projects and plots, using the same input rules and engine.
import { analyseSite } from '@mmg/engine'
import { type Project, projectInput, projectUpdate, type SiteInput, siteSave } from '@mmg/schema'

type Store = { projects: Project[]; sites: Record<string, { input: SiteInput; version: number; updatedAt: string }> }
const KEY = 'mmg-platform-v1'
const read = (): Store => { try { return JSON.parse(localStorage.getItem(KEY)!) ?? { projects: [], sites: {} } } catch { return { projects: [], sites: {} } } }
const write = (s: Store) => { try { localStorage.setItem(KEY, JSON.stringify(s)) } catch { throw new Error('storage') } }
const fail = (code: string): never => { throw new Error(code) }

export async function localApi(method: string, url: string, body?: unknown): Promise<unknown> {
  const s = read(), at = new Date().toISOString(), [, kind, id, part] = url.split('?')[0].split('/')
  if (url === '/me') return { id: 'local', name: '', email: '', role: '', permissions: ['projects:view', 'projects:edit', 'designs:view', 'designs:edit'] }
  if (kind !== 'projects') return fail('other')
  if (!id) {
    if (method === 'GET') return s.projects
    const r = projectInput.safeParse(body)
    if (!r.success) return fail('invalid')
    if (s.projects.some(p => p.code === r.data.code)) return fail('duplicate')
    const p: Project = { ...r.data, id: crypto.randomUUID(), version: 1, updatedAt: at }
    write({ ...s, projects: [...s.projects, p] })
    return p
  }
  const p = s.projects.find(x => x.id === id) ?? fail('not_found')
  if (!part) {
    const r = projectUpdate.safeParse(body)
    if (!r.success) return fail('invalid')
    if (r.data.version !== p.version) return fail('changed_by_other')
    if (s.projects.some(x => x.code === r.data.code && x.id !== id)) return fail('duplicate')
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
