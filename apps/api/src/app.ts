import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import fastifyStatic from '@fastify/static'
import { and, asc, count, desc, eq, isNotNull, isNull, lt, sql } from 'drizzle-orm'
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify'
import { z } from 'zod'
import { analyseSite } from '@mmg/engine'
import * as S from '@mmg/schema'
import type { Permission } from '@mmg/schema'
import { createAuth } from './auth.ts'
import type { Db } from './db.ts'
import { noticeRoutes, notify } from './notices.ts'
import { proposalRoutes } from './proposals.ts'
import * as t from './schema.ts'

type Access = Permission | 'public' | 'signed-in'
type Me = { id: string; name: string; email: string; role: string; permissions: Permission[] }
declare module 'fastify' {
  interface FastifyContextConfig { access?: Access }
  interface FastifyRequest { me: Me | null }
  interface FastifyInstance { designRow: ReturnType<typeof proposalRoutes> }
}
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]
export type App = FastifyInstance
export type Kit = { db: Db; Fail: typeof Fail; log: (tx: Tx | Db, who: { id: string | null; email: string }, action: string, entity: string, entityId: string, details?: unknown) => PromiseLike<unknown> }

class Fail extends Error {
  status: number
  code: string
  constructor(status: number, code: string) { super(code); this.status = status; this.code = code }
}
const isUnique = (e: unknown): boolean => !!e && typeof e === 'object' && (('code' in e && e.code === '23505') || ('cause' in e && isUnique(e.cause)))
// Only these sign-in endpoints are reachable; the library ships many more.
const AUTH_ROUTES = new Set(['POST /sign-in/email', 'POST /sign-out', 'POST /change-password'])

export function buildApp(db: Db, opt: { secret: string; baseURL: string; logger?: boolean }) {
  const auth = createAuth(db, opt)
  const app = Fastify({ logger: opt.logger ?? false, bodyLimit: 256 * 1024 })
  const routes: { method: string; url: string; access: Access; body?: z.ZodType; query?: z.ZodType }[] = []

  app.setValidatorCompiler(({ schema }) => data => {
    const r = (schema as unknown as z.ZodType).safeParse(data)
    return r.success ? { value: r.data } : { error: r.error }
  })
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof Fail) return reply.code(err.status).send({ error: err.code })
    const cause = (err as { cause?: unknown }).cause ?? err
    if (cause instanceof z.ZodError) return reply.code(400).send({ error: 'invalid', fields: cause.issues.map(i => i.path.join('.')) })
    if (isUnique(err)) return reply.code(409).send({ error: 'duplicate' })
    const status = (err as { statusCode?: number }).statusCode ?? 500
    if (status >= 500) req.log.error(err)
    return reply.code(status).send({ error: status >= 500 ? 'server' : 'invalid' })
  })

  // A route that forgets to state who may use it stops the server from starting.
  app.addHook('onRoute', r => {
    if (!r.url.startsWith('/api/') || r.method === 'HEAD') return
    if (!r.config?.access) throw new Error(`Route ${r.url} has no access rule`)
    routes.push({ method: String(r.method), url: r.url, access: r.config.access, body: r.schema?.body as z.ZodType, query: r.schema?.querystring as z.ZodType })
  })
  app.decorateRequest('me', null)
  app.addHook('onRequest', async (req, reply) => {
    reply.headers({ 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'same-origin', 'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'" })
    const access = req.routeOptions.config.access
    if (!access) return
    reply.header('cache-control', 'no-store')
    if (req.method !== 'GET' && req.headers.origin && req.headers.origin !== opt.baseURL) throw new Fail(403, 'origin')
    if (access === 'public') return
    req.me = await whoIs(req)
    if (!req.me) throw new Fail(401, 'signed_out')
    if (access !== 'signed-in' && !req.me.permissions.includes(access)) throw new Fail(403, 'forbidden')
  })

  async function whoIs(req: FastifyRequest): Promise<Me | null> {
    const s = await auth.api.getSession({ headers: new Headers({ cookie: req.headers.cookie ?? '' }) })
    if (!s) return null
    const [u] = await db.select({ id: t.user.id, name: t.user.name, email: t.user.email, active: t.user.active, roleId: t.user.roleId, role: t.role.name })
      .from(t.user).innerJoin(t.role, eq(t.role.id, t.user.roleId)).where(eq(t.user.id, s.user.id))
    if (!u?.active) return null
    const ps = await db.select().from(t.rolePermission).where(eq(t.rolePermission.roleId, u.roleId))
    return { id: u.id, name: u.name, email: u.email, role: u.role, permissions: ps.map(p => p.permission as Permission) }
  }
  const log = async (tx: Tx | Db, who: { id: string | null; email: string }, action: string, entity: string, entityId: string, details: unknown = {}) => {
    await tx.insert(t.audit).values({ userId: who.id, userEmail: who.email, action, entity, entityId, details })
    await notify(tx as Db, who, action, entity, entityId, details)
  }

  // ---- sign-in
  app.route({
    method: ['GET', 'POST'], url: '/api/auth/*', config: { access: 'public' },
    handler: async (req, reply) => {
      const path = '/' + (req.params as { '*': string })['*']
      if (!AUTH_ROUTES.has(`${req.method} ${path}`)) throw new Fail(404, 'not_found')
      const before = path === '/sign-in/email' ? null : await whoIs(req)
      const headers = new Headers({ 'content-type': 'application/json', cookie: req.headers.cookie ?? '', origin: opt.baseURL, 'user-agent': req.headers['user-agent'] ?? '', 'x-mmg-client-ip': req.ip })
      const body = path === '/change-password' ? { ...(req.body as object), revokeOtherSessions: true } : req.body ?? {}
      const res = await auth.handler(new Request(opt.baseURL + '/api/auth' + path, { method: req.method, headers, body: JSON.stringify(body) }))
      if (path === '/sign-in/email' && res.status !== 429) {
        const email = String((req.body as { email?: unknown })?.email ?? '').slice(0, 200).toLowerCase()
        const [u] = await db.select({ id: t.user.id }).from(t.user).where(eq(t.user.email, email))
        await log(db, { id: u?.id ?? null, email }, res.ok ? 'sign_in' : 'sign_in_failed', 'session', u?.id ?? '-', { ip: req.ip })
      } else if (before && res.ok) await log(db, before, path === '/sign-out' ? 'sign_out' : 'password_change', 'user', before.id)
      const cookies = res.headers.getSetCookie()
      if (cookies.length) reply.header('set-cookie', cookies)
      // The session token stays in the httpOnly cookie and is never sent to page scripts.
      return reply.code(res.status).send(res.ok ? { ok: true } : { error: res.status === 429 ? 'too_many' : path === '/change-password' ? 'password_wrong' : 'sign_in_failed' })
    },
  })

  const hash = async (p: string) => (await auth.$context).password.hash(p)
  async function addUser(tx: Tx, u: { name: string; email: string; password: string; roleId: string }) {
    const id = crypto.randomUUID()
    const [row] = await tx.insert(t.user).values({ id, name: u.name, email: u.email.toLowerCase(), roleId: u.roleId }).returning(userCols)
    await tx.insert(t.account).values({ id: crypto.randomUUID(), accountId: id, providerId: 'credential', userId: id, password: await hash(u.password) })
    return row
  }
  // Serialises access changes, then refuses any that would leave nobody able to manage users.
  const lockAccess = (tx: Tx) => tx.execute(sql`select pg_advisory_xact_lock(4100)`)
  async function keepAnAdmin(tx: Tx) {
    const [{ n }] = await tx.select({ n: count() }).from(t.user).innerJoin(t.rolePermission, eq(t.rolePermission.roleId, t.user.roleId))
      .where(and(eq(t.user.active, true), eq(t.rolePermission.permission, 'users:manage')))
    if (!n) throw new Fail(409, 'last_admin')
  }
  const needRole = async (tx: Tx, id: string) => { if (!(await tx.select().from(t.role).where(eq(t.role.id, id))).length) throw new Fail(400, 'role_missing') }

  // ---- first run: allowed only from this computer, only while there are no users
  const noUsers = async (tx: Tx | Db) => (await tx.select({ n: count() }).from(t.user))[0].n === 0
  const isLocal = (req: FastifyRequest) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip) && !req.headers['x-forwarded-for'] && !req.headers.forwarded
  app.get('/api/v1/setup', { config: { access: 'public' } }, async req => ({ needed: isLocal(req) && await noUsers(db) }))
  app.post<{ Body: z.infer<typeof S.setupInput> }>('/api/v1/setup', { config: { access: 'public' }, schema: { body: S.setupInput } }, async (req, reply) => {
    if (!isLocal(req)) throw new Fail(403, 'forbidden')
    await db.transaction(async tx => {
      await lockAccess(tx)
      if (!await noUsers(tx)) throw new Fail(409, 'setup_done')
      const [admin] = await tx.select({ id: t.rolePermission.roleId }).from(t.rolePermission).where(eq(t.rolePermission.permission, 'users:manage'))
      const u = await addUser(tx, { ...req.body, roleId: admin.id })
      await log(tx, u, 'create', 'user', u.id, { after: u, firstRun: true })
    })
    return reply.code(201).send({ ok: true })
  })

  app.get('/api/v1/me', { config: { access: 'signed-in' } }, async req => req.me)
  app.get('/api/v1/features', { config: { access: 'signed-in' } }, async () => S.FEATURES)

  // ---- users
  const userCols = { id: t.user.id, name: t.user.name, email: t.user.email, roleId: t.user.roleId, active: t.user.active }
  app.get('/api/v1/users', { config: { access: 'users:manage' } }, async () => db.select(userCols).from(t.user).orderBy(asc(t.user.name)))
  app.post<{ Body: z.infer<typeof S.userCreate> }>('/api/v1/users', { config: { access: 'users:manage' }, schema: { body: S.userCreate } }, async (req, reply) => {
    const u = await db.transaction(async tx => {
      await needRole(tx, req.body.roleId)
      const u = await addUser(tx, req.body)
      await log(tx, req.me!, 'create', 'user', u.id, { after: u })
      return u
    })
    return reply.code(201).send(u)
  })
  app.patch<{ Params: { id: string }; Body: z.infer<typeof S.userUpdate> }>('/api/v1/users/:id', { config: { access: 'users:manage' }, schema: { params: S.id, body: S.userUpdate } }, async req =>
    db.transaction(async tx => {
      await lockAccess(tx)
      const [before] = await tx.select(userCols).from(t.user).where(eq(t.user.id, req.params.id))
      if (!before) throw new Fail(404, 'not_found')
      if (req.body.roleId) await needRole(tx, req.body.roleId)
      const [after] = await tx.update(t.user).set({ ...req.body, updatedAt: new Date() }).where(eq(t.user.id, before.id)).returning(userCols)
      if (!after.active) await tx.delete(t.session).where(eq(t.session.userId, before.id))
      await keepAnAdmin(tx)
      await log(tx, req.me!, 'update', 'user', before.id, { before, after })
      return after
    }))
  app.post<{ Params: { id: string }; Body: z.infer<typeof S.passwordReset> }>('/api/v1/users/:id/password', { config: { access: 'users:manage' }, schema: { params: S.id, body: S.passwordReset } }, async req =>
    db.transaction(async tx => {
      const done = await tx.update(t.account).set({ password: await hash(req.body.password), updatedAt: new Date() })
        .where(and(eq(t.account.userId, req.params.id), eq(t.account.providerId, 'credential'))).returning({ id: t.account.id })
      if (!done.length) throw new Fail(404, 'not_found')
      await tx.delete(t.session).where(eq(t.session.userId, req.params.id))
      await log(tx, req.me!, 'password_reset', 'user', req.params.id)
      return { ok: true }
    }))

  // ---- roles
  async function roles(tx: Tx | Db) {
    const [rs, ps] = [await tx.select().from(t.role).orderBy(asc(t.role.name)), await tx.select().from(t.rolePermission)]
    return rs.map(r => ({ ...r, permissions: S.PERMISSIONS.filter(p => ps.some(x => x.roleId === r.id && x.permission === p)) }))
  }
  // Editing something always includes seeing it
  const withView = (ps: Permission[]) => S.PERMISSIONS.filter(p => ps.includes(p) || (p.endsWith(':view') && ps.includes(p.replace(':view', ':edit') as Permission)))
  const setPermissions = async (tx: Tx, roleId: string, ps: Permission[]) => {
    await tx.delete(t.rolePermission).where(eq(t.rolePermission.roleId, roleId))
    if (ps.length) await tx.insert(t.rolePermission).values(withView(ps).map(permission => ({ roleId, permission })))
  }
  const oneRole = async (tx: Tx, id: string) => (await roles(tx)).find(r => r.id === id)
  app.get('/api/v1/roles', { config: { access: 'users:manage' } }, async () => roles(db))
  app.post<{ Body: z.infer<typeof S.roleInput> }>('/api/v1/roles', { config: { access: 'users:manage' }, schema: { body: S.roleInput } }, async (req, reply) => {
    const r = await db.transaction(async tx => {
      const [{ id }] = await tx.insert(t.role).values({ name: req.body.name }).returning()
      await setPermissions(tx, id, req.body.permissions)
      const after = await oneRole(tx, id)
      await log(tx, req.me!, 'create', 'role', id, { after })
      return after
    })
    return reply.code(201).send(r)
  })
  app.patch<{ Params: { id: string }; Body: z.infer<typeof S.roleInput> }>('/api/v1/roles/:id', { config: { access: 'users:manage' }, schema: { params: z.object({ id: z.uuid() }), body: S.roleInput } }, async req =>
    db.transaction(async tx => {
      await lockAccess(tx)
      const before = await oneRole(tx, req.params.id)
      if (!before) throw new Fail(404, 'not_found')
      await tx.update(t.role).set({ name: req.body.name }).where(eq(t.role.id, before.id))
      await setPermissions(tx, before.id, req.body.permissions)
      await keepAnAdmin(tx)
      const after = await oneRole(tx, before.id)
      await log(tx, req.me!, 'update', 'role', before.id, { before, after })
      return after
    }))

  // ---- projects
  app.get<{ Querystring: z.infer<typeof S.listQuery> }>('/api/v1/projects', { config: { access: 'projects:view' }, schema: { querystring: S.listQuery } }, async req => db.select().from(t.project).where(req.query.deleted ? isNotNull(t.project.deletedAt) : isNull(t.project.deletedAt)).orderBy(asc(t.project.name)))
  app.post<{ Body: z.infer<typeof S.projectInput> }>('/api/v1/projects', { config: { access: 'projects:edit' }, schema: { body: S.projectInput } }, async (req, reply) => {
    const p = await db.transaction(async tx => {
      const [after] = await tx.insert(t.project).values(req.body).returning()
      await log(tx, req.me!, 'create', 'project', after.id, { after })
      return after
    })
    return reply.code(201).send(p)
  })
  app.patch<{ Params: { id: string }; Body: z.infer<typeof S.projectUpdate> }>('/api/v1/projects/:id', { config: { access: 'projects:edit' }, schema: { params: z.object({ id: z.uuid() }), body: S.projectUpdate } }, async req =>
    db.transaction(async tx => {
      const { version, ...fields } = req.body
      const [before] = await tx.select().from(t.project).where(and(eq(t.project.id, req.params.id), isNull(t.project.deletedAt))).for('update')
      if (!before) throw new Fail(404, 'not_found')
      if (before.version !== version) throw new Fail(409, 'changed_by_other')
      const [after] = await tx.update(t.project).set({ ...fields, version: version + 1, updatedAt: new Date() }).where(eq(t.project.id, before.id)).returning()
      await log(tx, req.me!, 'update', 'project', before.id, { before, after })
      return after
    }))

  app.post<{ Params: { id: string }; Body: z.infer<typeof S.removeInput> }>('/api/v1/projects/:id/removed', { config: { access: 'projects:edit' }, schema: { params: z.object({ id: z.uuid() }), body: S.removeInput } }, async req =>
    db.transaction(async tx => {
      const [p] = await tx.select().from(t.project).where(eq(t.project.id, req.params.id)).for('update')
      if (!p || !!p.deletedAt === req.body.removed) throw new Fail(404, 'not_found')
      if (req.body.removed && (await tx.select().from(t.proposal).where(and(eq(t.proposal.projectId, p.id), eq(t.proposal.status, 'submitted'), isNull(t.proposal.deletedAt)))).length) throw new Fail(409, 'under_review')
      await tx.update(t.project).set({ deletedAt: req.body.removed ? new Date() : null }).where(eq(t.project.id, p.id))
      await log(tx, req.me!, req.body.removed ? 'remove' : 'bring_back', 'project', p.id, { after: { name: p.name, code: p.code } })
      return { ok: true }
    }))

  // ---- plot of a project
  const uuidParam = z.object({ id: z.uuid() })
  const siteReply = (name: string, s: typeof t.site.$inferSelect) => ({ name, input: s.input, version: s.version, updatedAt: s.updatedAt, result: analyseSite(s.input) })
  app.get<{ Params: { id: string } }>('/api/v1/projects/:id/site', { config: { access: 'designs:view' }, schema: { params: uuidParam } }, async req => {
    const [row] = await db.select({ name: t.project.name, site: t.site }).from(t.project).leftJoin(t.site, eq(t.site.projectId, t.project.id)).where(and(eq(t.project.id, req.params.id), isNull(t.project.deletedAt)))
    if (!row) throw new Fail(404, 'not_found')
    return row.site ? siteReply(row.name, row.site) : { name: row.name, input: null, version: 0 }
  })
  app.put<{ Params: { id: string }; Body: z.infer<typeof S.siteSave> }>('/api/v1/projects/:id/site', { config: { access: 'designs:edit' }, schema: { params: uuidParam, body: S.siteSave } }, async req => {
    const { input, version } = req.body
    if (!analyseSite(input).valid) throw new Fail(400, 'site_invalid')
    return db.transaction(async tx => {
      // Locking the project also covers two people saving the first plot at once
      const [p] = await tx.select({ id: t.project.id, name: t.project.name }).from(t.project).where(and(eq(t.project.id, req.params.id), isNull(t.project.deletedAt))).for('update')
      if (!p) throw new Fail(404, 'not_found')
      const [before] = await tx.select().from(t.site).where(eq(t.site.projectId, p.id))
      if ((before?.version ?? 0) !== version) throw new Fail(409, 'changed_by_other')
      const row = { projectId: p.id, input, version: version + 1, updatedAt: new Date() }
      const [after] = await tx.insert(t.site).values(row).onConflictDoUpdate({ target: t.site.projectId, set: row }).returning()
      await log(tx, req.me!, before ? 'update' : 'create', 'site', p.id, { ...(before && { before: { name: p.name, ...before.input } }), after: { name: p.name, ...after.input } })
      return siteReply(p.name, after)
    })
  })

  app.decorate('designRow', proposalRoutes(app, { db, Fail, log }))
  noticeRoutes(app, { db, Fail, log })

  app.get<{ Querystring: z.infer<typeof S.auditQuery> }>('/api/v1/audit', { config: { access: 'audit:view' }, schema: { querystring: S.auditQuery } }, async req =>
    db.select().from(t.audit).where(req.query.before ? lt(t.audit.id, req.query.before) : undefined).orderBy(desc(t.audit.id)).limit(req.query.limit))

  // API documentation, generated from the same rules the server enforces
  app.get('/api/v1/openapi.json', { config: { access: 'signed-in' } }, async () => ({
    openapi: '3.1.0', info: { title: 'MMG Platform API', version: '0.1.0' },
    paths: routes.filter(r => r.url.startsWith('/api/v1')).reduce<Record<string, Record<string, unknown>>>((all, r) => {
      const url = r.url.replace(/:(\w+)/g, '{$1}')
      ;(all[url] ??= {})[r.method.toLowerCase()] = {
        summary: `Access: ${r.access}`,
        parameters: [...url.matchAll(/\{(\w+)\}/g)].map(m => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }))
          .concat(r.query ? Object.entries((z.toJSONSchema(r.query, { io: 'input' }) as { properties: Record<string, { type: string }> }).properties).map(([name, schema]) => ({ name, in: 'query', required: false, schema })) : []),
        ...(r.body && { requestBody: { required: true, content: { 'application/json': { schema: z.toJSONSchema(r.body, { io: 'input' }) } } } }),
        responses: { default: { description: 'JSON' } },
      }
      return all
    }, {}),
  }))

  const dist = process.env.WEB_DIST ?? fileURLToPath(new URL('../../web/dist', import.meta.url)) // tests use their own build
  if (existsSync(dist)) app.register(fastifyStatic, { root: dist })
  app.setNotFoundHandler((_req, reply: FastifyReply) => reply.code(404).send({ error: 'not_found' }))
  return Object.assign(app, { routeList: routes })
}
