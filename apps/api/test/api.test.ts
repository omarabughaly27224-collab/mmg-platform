import { buildModel, defaultBuilding } from '@mmg/engine'
import { emptyFinance, type SiteInput } from '@mmg/schema'
import { count, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { buildApp } from '../src/app.ts'
import { openDb, type Db } from '../src/db.ts'
import * as t from '../src/schema.ts'

const baseURL = 'http://localhost:4100'
const pw = () => 'Test-' + crypto.randomUUID()
let db: Db, close: () => Promise<unknown>, app: ReturnType<typeof buildApp>, ip = 1
const adminPw = pw(), cookies: Record<string, string> = {}, ids: Record<string, string> = {}, roleIds: Record<string, string> = {}, passwords: Record<string, string> = {}

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
const call = (method: Method, url: string, opt: { as?: string; body?: object; headers?: Record<string, string>; from?: string } = {}) =>
  app.inject({ method, url, payload: opt.body, remoteAddress: opt.from ?? '127.0.0.1', headers: { ...(opt.as && { cookie: cookies[opt.as] }), ...opt.headers } })
const signIn = (email: string, password: string, from = `10.0.0.${ip++}`) => call('POST', '/api/auth/sign-in/email', { body: { email, password }, from })
const cookieOf = (r: { headers: Record<string, unknown> }) => ([] as string[]).concat(r.headers['set-cookie'] as string[]).map(c => c.split(';')[0]).join('; ')
const audits = async () => (await db.select({ n: count() }).from(t.audit))[0].n
const lastAudit = async () => (await db.select().from(t.audit).orderBy(sql`id desc`).limit(1))[0]

// Copied by hand from section 3.8 of the plan, on purpose not imported from the code under test
const ROLES: Record<string, string[]> = {
  'System Administrator': ['projects:view', 'designs:view', 'users:manage', 'audit:view'],
  'Executive Management': ['projects:view', 'designs:view', 'finance:view', 'proposals:approve'],
  'Project Manager': ['projects:view', 'projects:edit', 'designs:view', 'designs:edit', 'finance:view'],
  'Architect': ['projects:view', 'designs:view', 'designs:edit'],
  'Financial Analyst': ['projects:view', 'designs:view', 'finance:view', 'finance:edit'],
  'Reviewer': ['projects:view', 'designs:view', 'finance:view', 'proposals:approve'],
  'Read-Only User': ['projects:view', 'designs:view'],
}
const mail = (r: string) => r.toLowerCase().replace(/\W+/g, '-') + '@test.example'
const sample = (code: string) => ({ code, name: 'Test ' + code, location: '', type: 'residential', stage: 'land' })

beforeAll(async () => {
  ({ db, close } = await openDb())
  app = buildApp(db, { secret: 'x'.repeat(40), baseURL })
  await app.ready()
})
afterAll(async () => { await app.close(); await close() })

describe('first run', () => {
  const body = { name: 'First Admin', email: 'Admin@Test.example', password: adminPw }
  test('is refused from another computer or through a proxy', async () => {
    expect((await call('POST', '/api/v1/setup', { body, from: '10.1.1.1' })).statusCode).toBe(403)
    expect((await call('POST', '/api/v1/setup', { body, headers: { 'x-forwarded-for': '1.2.3.4' } })).statusCode).toBe(403)
    expect((await call('GET', '/api/v1/setup', { from: '10.1.1.1' })).json()).toEqual({ needed: false })
  })
  test('creates one administrator, once, even when two requests race', async () => {
    expect((await call('GET', '/api/v1/setup')).json()).toEqual({ needed: true })
    const r = await Promise.all([call('POST', '/api/v1/setup', { body }), call('POST', '/api/v1/setup', { body: { ...body, email: 'b@test.example' } })])
    expect(r.map(x => x.statusCode).sort()).toEqual([201, 409])
    expect((await db.select().from(t.user)).length).toBe(1)
    const u = (await db.select().from(t.user))[0]
    cookies.admin = cookieOf(await signIn(u.email, adminPw)); ids.admin = u.id
    expect((await call('GET', '/api/v1/setup')).json()).toEqual({ needed: false })
  })
  test('every role can be given to a new user', async () => {
    for (const r of (await call('GET', '/api/v1/roles', { as: 'admin' })).json()) {
      roleIds[r.name] = r.id
      expect([...r.permissions].sort(), r.name).toEqual([...ROLES[r.name]].sort())
      passwords[r.name] = pw()
      const c = await call('POST', '/api/v1/users', { as: 'admin', body: { name: r.name, email: mail(r.name), password: passwords[r.name], roleId: r.id } })
      expect(c.statusCode).toBe(201)
      expect(c.body).not.toContain(passwords[r.name])
      ids[r.name] = c.json().id
      cookies[r.name] = cookieOf(await signIn(mail(r.name), passwords[r.name]))
    }
    expect(Object.keys(roleIds).sort()).toEqual(Object.keys(ROLES).sort())
  })
})

describe('permissions', () => {
  const X = '00000000-0000-4000-8000-000000000000'
  // Access expected for every route. A new route fails the first test until it is added here.
  const EXPECT: Record<string, string> = {
    'GET /api/v1/setup': 'public', 'POST /api/v1/setup': 'public', 'GET,POST /api/auth/*': 'public',
    'GET /api/v1/me': 'signed-in', 'GET /api/v1/features': 'signed-in', 'GET /api/v1/openapi.json': 'signed-in',
    'GET /api/v1/users': 'users:manage', 'POST /api/v1/users': 'users:manage', 'PATCH /api/v1/users/:id': 'users:manage', 'POST /api/v1/users/:id/password': 'users:manage',
    'GET /api/v1/roles': 'users:manage', 'POST /api/v1/roles': 'users:manage', 'PATCH /api/v1/roles/:id': 'users:manage',
    'GET /api/v1/projects': 'projects:view', 'POST /api/v1/projects': 'projects:edit', 'PATCH /api/v1/projects/:id': 'projects:edit',
    'GET /api/v1/projects/:id/site': 'designs:view', 'PUT /api/v1/projects/:id/site': 'designs:edit',
    'POST /api/v1/projects/:id/removed': 'projects:edit', 'POST /api/v1/proposals/:id/removed': 'designs:edit',
    'GET /api/v1/notices': 'signed-in', 'POST /api/v1/notices/read': 'signed-in', 'PUT /api/v1/notices/settings': 'signed-in', 'GET /api/v1/dashboard': 'projects:view',
    'GET /api/v1/projects/:id/proposals': 'designs:view', 'POST /api/v1/projects/:id/proposals': 'designs:edit', 'POST /api/v1/projects/:id/generate': 'designs:edit',
    'GET /api/v1/proposals/:id': 'designs:view', 'PUT /api/v1/proposals/:id': 'designs:edit', 'GET /api/v1/proposals/:id/versions': 'designs:view', 'POST /api/v1/proposals/:id/restore': 'designs:edit', 'GET /api/v1/proposals/:id/export': 'designs:view',
    'PUT /api/v1/proposals/:id/finance': 'finance:edit', 'POST /api/v1/proposals/:id/submit': 'designs:edit', 'POST /api/v1/proposals/:id/decision': 'proposals:approve',
    'GET /api/v1/audit': 'audit:view',
  }
  test('the list of routes is complete', () =>
    expect(app.routeList.map(r => `${r.method} ${r.url}`).sort()).toEqual(Object.keys(EXPECT).sort()))

  for (const role of [null, ...Object.keys(ROLES)]) test(`${role ?? 'signed out'}: every route`, async () => {
    for (const [key, need] of Object.entries(EXPECT)) {
      if (need === 'public') continue
      const [m, url] = key.split(' ')
      const { statusCode } = await call(m as Method, url.replace(':id', X) + (url.endsWith('/export') ? '?format=dxf' : ''), { as: role ?? undefined, ...(m !== 'GET' && { body: {} }) })
      if (!role) expect(statusCode, key).toBe(401)
      else if (need === 'signed-in' || ROLES[role].includes(need)) expect([200, 400, 404], key).toContain(statusCode)
      else expect(statusCode, key).toBe(403)
    }
  })
  test('a route without an access rule cannot be added', async () => {
    const other = buildApp(db, { secret: 'x'.repeat(40), baseURL })
    expect(() => other.get('/api/v1/oops', async () => 1)).toThrow('no access rule')
  })
  test('requests sent by another website are refused', async () =>
    expect((await call('POST', '/api/v1/projects', { as: 'Project Manager', body: sample('CSRF'), headers: { origin: 'https://evil.example' } })).statusCode).toBe(403))
})

describe('sign-in', () => {
  test('unused library endpoints are closed', async () => {
    for (const p of ['sign-up/email', 'update-user', 'delete-user', 'change-email', 'request-password-reset'])
      expect((await call('POST', '/api/auth/' + p, { as: 'Architect', body: { email: 'z@test.example', password: pw(), name: 'zz' } })).statusCode, p).toBe(404)
  })
  test('cookie is hidden from scripts and the token is not in the reply', async () => {
    const r = await signIn(mail('Architect'), passwords.Architect)
    expect(String(r.headers['set-cookie'])).toMatch(/HttpOnly/i)
    expect(r.json()).toEqual({ ok: true })
  })
  test('wrong password and unknown e-mail look the same, and are recorded', async () => {
    const [a, b] = [await signIn(mail('Architect'), 'wrong-password'), await signIn('nobody@test.example', 'wrong-password')]
    expect([a.statusCode, a.body]).toEqual([b.statusCode, b.body])
    expect((await lastAudit()).action).toBe('sign_in_failed')
  })
  test('repeated guessing is slowed down', async () => {
    const codes = []
    for (let i = 0; i < 8; i++) codes.push((await signIn(mail('Reviewer'), 'wrong-password', '10.9.9.9')).statusCode)
    expect(codes.at(-1)).toBe(429)
    expect((await signIn(mail('Reviewer'), passwords.Reviewer)).statusCode).toBe(200)
  })
  test('changing a password needs the old one and ends other sessions', async () => {
    const mine = cookieOf(await signIn(mail('Reviewer'), passwords.Reviewer)), next = pw()
    const change = (currentPassword: string) => call('POST', '/api/auth/change-password', { headers: { cookie: mine }, body: { currentPassword, newPassword: next } })
    expect((await change('wrong-password')).statusCode).toBe(400)
    const ok = await change(passwords.Reviewer)
    expect(ok.statusCode).toBe(200)
    expect((await lastAudit()).action).toBe('password_change')
    expect((await call('GET', '/api/v1/me', { as: 'Reviewer' })).statusCode).toBe(401)
    cookies.Reviewer = cookieOf(ok)
    expect((await call('GET', '/api/v1/me', { as: 'Reviewer' })).statusCode).toBe(200)
  })
  test('signing out ends the session on the server', async () => {
    const mine = cookieOf(await signIn(mail('Architect'), passwords.Architect))
    expect((await call('POST', '/api/auth/sign-out', { headers: { cookie: mine }, body: {} })).statusCode).toBe(200)
    expect((await call('GET', '/api/v1/me', { headers: { cookie: mine } })).statusCode).toBe(401)
  })
})

describe('users and roles', () => {
  const patch = (id: string, body: object) => call('PATCH', '/api/v1/users/' + id, { as: 'admin', body })
  test('a disabled user is out at once and cannot return until enabled', async () => {
    const id = ids['Financial Analyst'], go = () => signIn(mail('Financial Analyst'), passwords['Financial Analyst'])
    expect((await patch(id, { active: false })).statusCode).toBe(200)
    expect((await call('GET', '/api/v1/me', { as: 'Financial Analyst' })).statusCode).toBe(401)
    expect((await go()).statusCode).not.toBe(200)
    await patch(id, { active: true })
    expect((await go()).statusCode).toBe(200)
  })
  test('an open session of a disabled user is refused even if the session row survives', async () => {
    await db.update(t.user).set({ active: false }).where(eq(t.user.id, ids.Architect))
    expect((await call('GET', '/api/v1/me', { as: 'Architect' })).statusCode).toBe(401)
    await db.update(t.user).set({ active: true }).where(eq(t.user.id, ids.Architect))
    expect((await call('GET', '/api/v1/me', { as: 'Architect' })).statusCode).toBe(200)
  })
  test('a changed role applies to the open session', async () => {
    await patch(ids.Architect, { roleId: roleIds['Project Manager'] })
    expect((await call('GET', '/api/v1/me', { as: 'Architect' })).json().permissions).toContain('projects:edit')
    await patch(ids.Architect, { roleId: roleIds.Architect })
    expect((await call('GET', '/api/v1/me', { as: 'Architect' })).json().permissions).not.toContain('projects:edit')
  })
  test('the last administrator cannot be removed in any way', async () => {
    await patch(ids['System Administrator'], { active: false })
    const n = await audits()
    expect((await patch(ids.admin, { active: false })).json()).toEqual({ error: 'last_admin' })
    expect((await patch(ids.admin, { roleId: roleIds.Architect })).json()).toEqual({ error: 'last_admin' })
    expect((await call('PATCH', '/api/v1/roles/' + roleIds['System Administrator'], { as: 'admin', body: { name: 'System Administrator', permissions: [] } })).json()).toEqual({ error: 'last_admin' })
    expect((await call('GET', '/api/v1/me', { as: 'admin' })).statusCode).toBe(200)
    expect(await audits()).toBe(n)
  })
  test('a password reset ends sessions, and the password is stored only as a hash', async () => {
    const next = pw(), id = ids['Executive Management']
    expect((await call('POST', `/api/v1/users/${id}/password`, { as: 'admin', body: { password: next } })).statusCode).toBe(200)
    expect((await call('GET', '/api/v1/me', { as: 'Executive Management' })).statusCode).toBe(401)
    expect((await signIn(mail('Executive Management'), next)).statusCode).toBe(200)
    const dump = JSON.stringify([await db.select().from(t.account), await db.select().from(t.audit)])
    for (const p of [next, adminPw, ...Object.values(passwords)]) expect(dump).not.toContain(p)
  })
  test('a new role works, and edit includes view', async () => {
    const r = await call('POST', '/api/v1/roles', { as: 'admin', body: { name: 'Site Team', permissions: ['projects:edit'] } })
    expect(r.json().permissions).toEqual(['projects:view', 'projects:edit'])
    expect((await call('POST', '/api/v1/roles', { as: 'admin', body: { name: 'Site Team', permissions: [] } })).statusCode).toBe(409)
    expect((await call('POST', '/api/v1/roles', { as: 'admin', body: { name: 'Bad', permissions: ['root'] } })).statusCode).toBe(400)
  })
  test('the same e-mail in other letter case is refused', async () =>
    expect((await call('POST', '/api/v1/users', { as: 'admin', body: { name: 'Copy', email: mail('Architect').toUpperCase(), password: pw(), roleId: roleIds.Architect } })).statusCode).toBe(409))
})

describe('plots', () => {
  const plot = (w = 20) => ({
    points: [[0, 0], [w, 0], [w, 30], [0, 30]], sides: [4, 0, 0, 0].map((setback, i) => ({ street: i === 0, streetWidth: i === 0 ? 14 : null, setback })), statedArea: null, north: 0, usage: 'residential',
    rules: { coverage: 60, far: null, maxFloors: 5, maxHeight: null, groundHeight: 4, floorHeight: 3, areaPerParking: null, source: '', notes: '' },
  })
  let id = ''
  const put = (body: object, as = 'Architect', to = id) => call('PUT', `/api/v1/projects/${to}/site`, { as, body })
  test('save, read back, and the server calculates the result itself', async () => {
    id = (await call('POST', '/api/v1/projects', { as: 'Project Manager', body: sample('PLOT') })).json().id
    expect((await call('GET', `/api/v1/projects/${id}/site`, { as: 'Reviewer' })).json()).toEqual({ name: 'Test PLOT', input: null, version: 0 })
    const r = (await put({ input: plot(), version: 0 })).json()
    expect(r).toMatchObject({ version: 1, result: { area: 600, buildableArea: 520, footprint: 360, footprintLimit: 'coverage', floors: 5, grossArea: 1800 } })
    expect((await call('GET', `/api/v1/projects/${id}/site`, { as: 'Read-Only User' })).json()).toEqual(r)
    expect((await put({ input: plot(), version: 1, result: { area: 9999 } })).statusCode).toBe(400)
  })
  test('old copies, wrong boundaries, bad values and missing projects are refused without a record', async () => {
    const n = await audits()
    expect((await put({ input: plot(25), version: 0 })).json()).toEqual({ error: 'changed_by_other' })
    expect((await put({ input: { ...plot(), points: [[0, 0], [10, 10], [10, 0], [0, 10]] }, version: 1 })).json()).toEqual({ error: 'site_invalid' })
    expect((await put({ input: { ...plot(), north: 400 }, version: 1 })).json()).toEqual({ error: 'invalid', fields: ['input.north'] })
    expect((await put({ input: plot(), version: 0 }, 'Architect', '00000000-0000-4000-8000-000000000000')).statusCode).toBe(404)
    expect(await audits()).toBe(n)
  })
  test('a change records both versions, and two first saves cannot both win', async () => {
    expect((await put({ input: plot(25), version: 1 })).json().result.area).toBe(750)
    expect(await lastAudit()).toMatchObject({ action: 'update', entity: 'site', entityId: id, details: { before: { points: [[0, 0], [20, 0], [20, 30], [0, 30]] }, after: { name: 'Test PLOT' } } })
    const other = (await call('POST', '/api/v1/projects', { as: 'Project Manager', body: sample('RACE') })).json().id
    const r = await Promise.all([put({ input: plot(), version: 0 }, 'Architect', other), put({ input: plot(30), version: 0 }, 'Project Manager', other)])
    expect(r.map(x => x.statusCode).sort()).toEqual([200, 409])
  })
})

describe('designs, money and approval', () => {
  const PM = 'Project Manager', site = {
    points: [[0, 0], [30, 0], [30, 25], [0, 25]], sides: [3, 2, 2, 2].map((setback, i) => ({ street: i === 0, streetWidth: i ? null : 14, setback })), statedArea: null, north: 0, usage: 'residential',
    rules: { coverage: 65, far: null, maxFloors: 5, maxHeight: 18, groundHeight: 4, floorHeight: 3, areaPerParking: null, source: 'x', notes: '' },
  } as SiteInput
  const building = { ...defaultBuilding(site), units: 4 }, u = (p: string) => '/api/v1/proposals/' + pid + p
  let project = '', pid = ''
  const save = (over: object, version: number, as = 'Architect') => call('PUT', u(''), { as, body: { name: 'Design A', building: { ...building, ...over }, version } })
  const money = (over: object, version: number, as = 'Financial Analyst') => call('PUT', u('/finance'), { as, body: { input: { ...emptyFinance(), values: { ...emptyFinance().values, land: 1e6, buildAbove: 1000, finishing: 0, contingency: 0, design: 0, marketing: 0, other: 0, priceUnit: 5000, ...over } }, version } })
  beforeAll(async () => { cookies['Financial Analyst'] = cookieOf(await signIn(mail('Financial Analyst'), passwords['Financial Analyst'])) })
  test('a design needs a plot, and is calculated by the server', async () => {
    project = (await call('POST', '/api/v1/projects', { as: PM, body: sample('DSGN') })).json().id
    const url = `/api/v1/projects/${project}/proposals`, body = { name: 'Design A', building }
    expect((await call('POST', url, { as: 'Architect', body })).json()).toEqual({ error: 'no_plot' })
    await call('PUT', `/api/v1/projects/${project}/site`, { as: PM, body: { input: site, version: 0 } })
    const r = await call('POST', url, { as: 'Architect', body })
    expect(r.statusCode).toBe(201); expect(r.json()).toMatchObject({ version: 1, status: 'draft', origin: 'human', plotChanged: false }); expect(r.json().areas).toEqual(buildModel(site, building).areas)
    pid = r.json().id
    expect((await call('POST', url, { as: 'Architect', body: { ...body, building: { ...building, outline: [[0, 0], [9, 9], [9, 0], [0, 9]] } } })).json()).toEqual({ error: 'design_invalid' })
  })
  test('money is hidden from people without the finance permission, everywhere', async () => {
    expect((await money({}, 0)).statusCode).toBe(200)
    for (const url of [u(''), `/api/v1/projects/${project}/proposals`]) {
      expect((await call('GET', url, { as: 'Architect' })).body).not.toContain('priceUnit')
      expect((await call('GET', url, { as: 'Reviewer' })).body).toContain('priceUnit')
    }
    const f = (await call('GET', u(''), { as: PM })).json(), a = f.areas
    expect(f.finance.result.profit).toBeCloseTo(a.nsa * 5000 - a.gfa * 1000 - 1e6, 0)
  })
  test('each save is a new version, and restoring adds one more', async () => {
    expect((await save({ floors: 4 }, 1)).json()).toMatchObject({ version: 2 }); expect((await save({ floors: 3 }, 1)).json()).toEqual({ error: 'changed_by_other' })
    const r = (await call('POST', u('/restore'), { as: 'Architect', body: { to: 1, version: 2 } })).json()
    expect(r).toMatchObject({ version: 3, building: { floors: building.floors } })
    const v = (await call('GET', u('/versions'), { as: 'Reviewer' })).json()
    expect(v.map((x: { version: number; restoredFrom: number | null; building: { floors: number } }) => [x.version, x.restoredFrom, x.building.floors])).toEqual([[3, 1, building.floors], [2, null, 4], [1, null, building.floors]])
  })
  test('an old design keeps its plot until told otherwise', async () => {
    await call('PUT', `/api/v1/projects/${project}/site`, { as: PM, body: { input: { ...site, rules: { ...site.rules, coverage: 50 } }, version: 1 } })
    expect((await call('GET', u(''), { as: 'Architect' })).json()).toMatchObject({ plotChanged: true, site: { rules: { coverage: 65 } } })
    const r = (await call('PUT', u(''), { as: 'Architect', body: { name: 'Design A', building, version: 3, useLatestPlot: true } })).json()
    expect(r).toMatchObject({ version: 4, plotChanged: false }); expect(r.areas.footprint).toBeCloseTo(375, 1)
  })
  test('submit, own work refused, return needs a reason, then approve', async () => {
    const decide = (decision: string, as: string, comment = '') => call('POST', u('/decision'), { as, body: { decision, comment, version: 4 } }), submit = () => call('POST', u('/submit'), { as: 'Architect', body: { version: 4 } })
    expect((await decide('approved', 'Reviewer')).json()).toEqual({ error: 'wrong_status' })
    expect((await submit()).json().status).toBe('submitted'); expect((await submit()).json()).toEqual({ error: 'wrong_status' })
    expect((await save({}, 4)).json()).toEqual({ error: 'under_review' }); expect((await money({}, 1)).json()).toEqual({ error: 'under_review' })
    expect((await decide('returned', 'Reviewer')).statusCode).toBe(400)
    expect((await decide('returned', 'Reviewer', 'Fewer units')).json().status).toBe('returned')
    await submit(); expect((await decide('approved', 'Reviewer')).json().status).toBe('approved')
    expect((await call('GET', u(''), { as: 'Reviewer' })).json().reviews.map((x: { decision: string }) => x.decision)).toEqual(['approved', 'returned'])
    await call('PATCH', '/api/v1/roles/' + roleIds.Reviewer, { as: 'admin', body: { name: 'Reviewer', permissions: ['projects:view', 'designs:edit', 'finance:view', 'proposals:approve'] } })
    // changing it starts a new draft; someone who edited it cannot approve it
    expect((await save({ floors: 4 }, 4, 'Reviewer')).json()).toMatchObject({ version: 5, status: 'draft' })
    await call('POST', u('/submit'), { as: 'Architect', body: { version: 5 } })
    expect((await call('POST', u('/decision'), { as: 'Reviewer', body: { decision: 'approved', comment: '', version: 5 } })).json()).toEqual({ error: 'own_work' })
  })
  test('the generator saves four drafts, and changing one is recorded as modified', async () => {
    const r = await call('POST', `/api/v1/projects/${project}/generate`, { as: 'Architect', body: { names: { max: 'M1', premium: 'M2', usage: 'M3', court: 'M4' } } })
    expect(r.json().map((x: { strategy: string; origin: string }) => x.strategy + x.origin)).toEqual(['maxrules', 'premiumrules', 'usagerules', 'courtrules'])
    const x = r.json()[0]
    expect((await call('PUT', '/api/v1/proposals/' + x.id, { as: 'Architect', body: { name: x.name, building: { ...x.building, floors: 3 }, version: 1 } })).json().origin).toBe('modified')
  })
  test('deleting hides a design or project everywhere, and it can come back complete', async () => {
    const remove = (url: string, removed: boolean, as = PM) => call('POST', url + '/removed', { as, body: { removed } }), list = async (url: string) => (await call('GET', url, { as: PM })).json().map((x: { id: string }) => x.id)
    const code = { ...sample('BIN'), name: 'Bin' }, pr = (await call('POST', '/api/v1/projects', { as: PM, body: code })).json().id, here = '/api/v1/projects/' + pr
    await call('PUT', here + '/site', { as: PM, body: { input: site, version: 0 } }); const d = (await call('POST', here + '/proposals', { as: PM, body: { name: 'Old one', building } })).json(), at = '/api/v1/proposals/' + d.id
    expect((await remove(at, true, 'Read-Only User')).statusCode).toBe(403); expect((await remove(at, false)).statusCode).toBe(404); expect((await remove(at, true)).statusCode).toBe(200)
    expect(await list(here + '/proposals')).toEqual([]); expect(await list(here + '/proposals?deleted=1')).toEqual([d.id]); expect((await call('GET', at, { as: PM })).statusCode).toBe(404)
    for (const [m, url, body] of [['PUT', at, { name: 'xx', building, version: 1 }], ['POST', at + '/submit', { version: 1 }], ['GET', at + '/export?format=dxf', undefined]] as const) expect((await call(m, url, { as: PM, body })).statusCode, url).toBe(404)
    expect((await remove(at, false)).statusCode).toBe(200); expect((await call('GET', at, { as: PM })).json()).toMatchObject({ version: 1, name: 'Old one' })
    await call('POST', at + '/submit', { as: PM, body: { version: 1 } }); expect((await remove(at, true)).json()).toEqual({ error: 'under_review' }); expect((await remove(here, true)).json()).toEqual({ error: 'under_review' })
    await call('POST', at + '/decision', { as: 'Reviewer', body: { decision: 'returned', comment: 'x', version: 1 } }); expect((await remove(here, true)).statusCode).toBe(200)
    expect(await list('/api/v1/projects')).not.toContain(pr); expect(await list('/api/v1/dashboard')).not.toContain(pr); expect((await call('GET', here + '/site', { as: PM })).statusCode).toBe(404); expect(await lastAudit()).toMatchObject({ action: 'remove', entity: 'project' })
    // its code is free again, so it cannot come back while another project uses it
    const other = (await call('POST', '/api/v1/projects', { as: PM, body: code })).json().id; expect((await remove(here, false)).json()).toEqual({ error: 'duplicate' }); await remove('/api/v1/projects/' + other, true)
    expect((await remove(here, false)).statusCode).toBe(200); expect(await list(here + '/proposals')).toEqual([d.id])
  })
  test('files for AutoCAD and Revit, each download recorded', async () => {
    const get = (f: string) => call('GET', u('/export?format=' + f), { as: 'Read-Only User' })
    expect((await get('dxf')).body).toContain('MMG-UNIT'); expect((await get('ifc')).body).toContain('IFCBUILDINGSTOREY'); expect(await lastAudit()).toMatchObject({ action: 'export', entity: 'proposal', details: { after: { format: 'ifc' } } })
    expect((await get('dwg')).statusCode).toBe(400)
  })
  test('the right people are told, never the person who did it, and only for kinds they want', async () => {
    const mine = async (as: string) => (await call('GET', '/api/v1/notices', { as })).json() as { items: { kind: string; name: string; result: string | null; link: string }[]; unread: number; off: string[] }
    const has = async (as: string, kind: string) => (await mine(as)).items.filter(x => x.kind === kind).length
    expect(await has('Reviewer', 'approval_request')).toBeGreaterThan(0); expect(await has('Architect', 'approval_request')).toBe(0)
    expect((await mine('Architect')).items.find(x => x.kind === 'decision' && x.result === 'approved')).toMatchObject({ name: 'Design A', result: 'approved', link: 'design/' + pid }); expect(await has('Financial Analyst', 'finance_changed')).toBe(0); expect(await has(PM, 'finance_changed')).toBeGreaterThan(0)
    expect((await mine(PM)).unread).toBeGreaterThan(0); await call('POST', '/api/v1/notices/read', { as: PM, body: {} }); expect((await mine(PM)).unread).toBe(0)
    const n = await has(PM, 'design_changed'); await call('PUT', '/api/v1/notices/settings', { as: PM, body: { off: ['design_changed'] } })
    const x = (await call('POST', `/api/v1/projects/${project}/proposals`, { as: 'Architect', body: { name: 'Quiet', building } })).json(); await call('PUT', '/api/v1/proposals/' + x.id, { as: 'Architect', body: { name: 'Quiet', building: { ...building, floors: 2 }, version: 1 } })
    expect(await has(PM, 'design_changed')).toBe(n); expect(await has('Reviewer', 'design_changed')).toBeGreaterThan(0)
    expect((await call('PUT', '/api/v1/notices/settings', { as: PM, body: { off: ['nope'] } })).statusCode).toBe(400)
  })
  test('the dashboard uses the approved design, marks nothing hidden, and hides money', async () => {
    const row = async (as: string) => (await call('GET', '/api/v1/dashboard', { as })).json().find((x: { id: string }) => x.id === project)
    const ids2 = (await call('GET', `/api/v1/projects/${project}/proposals`, { as: 'Architect' })).json(), pick = ids2.find((x: { name: string }) => x.name === 'M2')
    await call('POST', `/api/v1/proposals/${pick.id}/submit`, { as: 'Architect', body: { version: 1 } }); expect((await call('POST', `/api/v1/proposals/${pick.id}/decision`, { as: 'Reviewer', body: { decision: 'approved', comment: '', version: 1 } })).statusCode).toBe(200)
    await call('PUT', `/api/v1/proposals/${ids2.find((x: { name: string }) => x.name === 'M4').id}`, { as: 'Architect', body: { name: 'Newer', building, version: 1 } })
    const r = await row('Reviewer'); expect(r.design).toMatchObject({ id: pick.id, status: 'approved', areas: pick.areas }); expect(r.design.finance).toBeDefined(); expect(r.site.points.length).toBe(4)
    expect((await row('Architect')).design.finance).toBeUndefined()
  })
  test('saved versions and reviews cannot be rewritten in the database', async () => {
    for (const table of [t.proposalVersion, t.financeVersion, t.review]) await expect(db.delete(table)).rejects.toThrow()
  })
})

describe('projects and audit', () => {
  test('create, edit, and refuse an edit made on an old copy', async () => {
    const as = 'Project Manager'
    const p = (await call('POST', '/api/v1/projects', { as, body: { ...sample('ab1'), name: '  مشروع تجربة ' } })).json()
    expect([p.code, p.name, p.version, p.status]).toEqual(['AB1', 'مشروع تجربة', 1, 'active'])
    const edit = (version: number, stage: string) => call('PATCH', '/api/v1/projects/' + p.id, { as, body: { ...sample('AB1'), stage, version } })
    expect((await edit(1, 'design')).json().version).toBe(2)
    expect((await edit(1, 'permit')).json()).toEqual({ error: 'changed_by_other' })
    const a = await lastAudit()
    expect(a).toMatchObject({ action: 'update', entity: 'project', entityId: p.id, userEmail: mail(as), details: { before: { stage: 'land' }, after: { stage: 'design' } } })
  })
  test('invalid and duplicate projects are refused and leave no audit record', async () => {
    const as = 'Project Manager', n = await audits()
    expect((await call('POST', '/api/v1/projects', { as, body: { ...sample('x'), type: 'castle' } })).json()).toEqual({ error: 'invalid', fields: ['code', 'type'] })
    expect((await call('POST', '/api/v1/projects', { as, body: { ...sample('OK'), extra: 1 } })).statusCode).toBe(400)
    expect((await call('POST', '/api/v1/projects', { as, body: sample('AB1') })).json()).toEqual({ error: 'duplicate' })
    expect(await audits()).toBe(n)
  })
  test('every kind of change leaves exactly one record', async () => {
    const steps: [string, string, Method, string, object][] = [
      ['create', 'project', 'POST', '/api/v1/projects', sample('ONE')], ['create', 'role', 'POST', '/api/v1/roles', { name: 'One', permissions: [] }],
      ['create', 'user', 'POST', '/api/v1/users', { name: 'One', email: 'one@test.example', password: pw(), roleId: roleIds.Architect }],
      ['update', 'user', 'PATCH', '/api/v1/users/' + ids.Architect, { name: 'New Name' }], ['password_reset', 'user', 'POST', `/api/v1/users/${ids.Architect}/password`, { password: pw() }],
      ['update', 'role', 'PATCH', '/api/v1/roles/' + roleIds.Reviewer, { name: 'Reviewer', permissions: ['projects:view'] }],
    ]
    for (const [action, entity, m, url, body] of steps) {
      const n = await audits()
      expect((await call(m, url, { as: entity === 'project' ? 'Project Manager' : 'admin', body })).statusCode, url).toBeLessThan(300)
      expect(await audits(), url).toBe(n + 1)
      expect(await lastAudit()).toMatchObject({ action, entity })
    }
  })
  test('audit records cannot be changed or deleted, even in the database', async () => {
    const n = await audits()
    await expect(db.update(t.audit).set({ action: 'x' })).rejects.toThrow()
    await expect(db.delete(t.audit)).rejects.toThrow()
    await expect(db.execute(sql`truncate audit_log`)).rejects.toThrow()
    expect(await audits()).toBe(n)
  })
  test('audit pages do not overlap', async () => {
    const a = (await call('GET', '/api/v1/audit?limit=5', { as: 'admin' })).json(), b = (await call('GET', `/api/v1/audit?limit=5&before=${a[4].id}`, { as: 'admin' })).json()
    expect(a.length + b.length).toBe(10)
    expect(b[0].id).toBeLessThan(a[4].id)
  })
  test('API documentation lists the real rules', async () => {
    const d = (await call('GET', '/api/v1/openapi.json', { as: 'admin' })).json()
    expect(d.paths['/api/v1/projects'].post.summary).toBe('Access: projects:edit')
    expect(d.paths['/api/v1/projects'].post.requestBody.content['application/json'].schema.required).toContain('code')
  })
})
