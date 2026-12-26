import { buildModel, feasibility, generate, type Model, type Point, toDxf, toIfc } from '@mmg/engine'
import * as S from '@mmg/schema'
import type { BuildingInput, SiteInput } from '@mmg/schema'
import { and, desc, eq, isNotNull, isNull } from 'drizzle-orm'
import { z } from 'zod'
import type { App, Kit } from './app.ts'
import * as t from './schema.ts'

const byId = z.object({ id: z.uuid() })
type Row = typeof t.proposal.$inferSelect
export const splitOf = (m: Model) => { const sum = (k: string) => m.floors.flatMap(f => f.spaces).filter(s => s.kind === k).reduce((n, s) => n + s.area, 0); return { units: sum('unit'), shops: sum('shop') } }

export function proposalRoutes(app: App, { db, Fail, log }: Kit) {
  type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
  const designOf = async (tx: Tx | typeof db, p: Row) => (await tx.select().from(t.proposalVersion).where(and(eq(t.proposalVersion.proposalId, p.id), eq(t.proposalVersion.version, p.version))))[0]
  const financeOf = async (tx: Tx | typeof db, p: Row) => p.financeVersion ? (await tx.select().from(t.financeVersion).where(and(eq(t.financeVersion.proposalId, p.id), eq(t.financeVersion.version, p.financeVersion))))[0].input : S.emptyFinance()
  const plotOf = async (tx: Tx | typeof db, projectId: string) => (await tx.select().from(t.site).where(eq(t.site.projectId, projectId)))[0]?.input
  /** Locks the proposal, so two people cannot save, submit or decide at the same moment */
  async function lock(tx: Tx, id: string, version?: number, removed = false) {
    const [p] = await tx.select().from(t.proposal).where(eq(t.proposal.id, id)).for('update')
    if (!p || !!p.deletedAt !== removed) throw new Fail(404, 'not_found')
    if (version !== undefined && p.version !== version) throw new Fail(409, 'changed_by_other')
    return p
  }
  const editable = (p: Row) => { if (p.status === 'submitted') throw new Fail(409, 'under_review') }
  const check = (site: SiteInput, b: BuildingInput) => { if (!buildModel(site, b).valid) throw new Fail(400, 'design_invalid') }

  /** Money is added only for people allowed to see it */
  async function full(tx: Tx | typeof db, p: Row, money: boolean) {
    const d = await designOf(tx, p), plot = await plotOf(tx, p.projectId), [project] = await tx.select({ name: t.project.name }).from(t.project).where(eq(t.project.id, p.projectId))
    const m = buildModel(d.site, d.building), f = money ? await financeOf(tx, p) : null
    return {
      id: p.id, projectId: p.projectId, project: project.name, name: p.name, origin: p.origin, strategy: p.strategy, status: p.status, version: p.version, updatedAt: p.updatedAt, by: d.byEmail,
      site: d.site, building: d.building, plotChanged: JSON.stringify(plot) !== JSON.stringify(d.site), areas: m.areas, issues: [...m.site.issues.filter(i => i.level !== 'missing'), ...m.issues],
      ...(f && { finance: { input: f, version: p.financeVersion, result: feasibility(m.areas, splitOf(m), f) } }),
    }
  }
  const sees = (req: { me: { permissions: S.Permission[] } | null }) => req.me!.permissions.includes('finance:view')

  app.get<{ Params: { id: string }; Querystring: z.infer<typeof S.listQuery> }>('/api/v1/projects/:id/proposals', { config: { access: 'designs:view' }, schema: { params: byId, querystring: S.listQuery } }, async req => {
    const rows = await db.select().from(t.proposal).where(and(eq(t.proposal.projectId, req.params.id), req.query.deleted ? isNotNull(t.proposal.deletedAt) : isNull(t.proposal.deletedAt))).orderBy(desc(t.proposal.updatedAt))
    return Promise.all(rows.map(p => full(db, p, sees(req))))
  })
  app.post<{ Params: { id: string }; Body: z.infer<typeof S.proposalCreate> }>('/api/v1/projects/:id/proposals', { config: { access: 'designs:edit' }, schema: { params: byId, body: S.proposalCreate } }, async (req, reply) => {
    const out = await db.transaction(async tx => {
      const site = await plotOf(tx, req.params.id)
      if (!site) throw new Fail(409, 'no_plot')
      check(site, req.body.building)
      return full(tx, await add(tx, req.me!, req.params.id, site, { ...req.body, origin: 'human', strategy: null }), sees(req))
    })
    return reply.code(201).send(out)
  })
  /** Makes the four rule-based proposals as separate drafts */
  app.post<{ Params: { id: string }; Body: z.infer<typeof S.generateInput> }>('/api/v1/projects/:id/generate', { config: { access: 'designs:edit' }, schema: { params: byId, body: S.generateInput } }, async (req, reply) => {
    const out = await db.transaction(async tx => {
      const site = await plotOf(tx, req.params.id)
      if (!site) throw new Fail(409, 'no_plot')
      const made = generate(site)
      if (!made.length) throw new Fail(400, 'design_invalid')
      const rows = []
      for (const g of made) rows.push(await full(tx, await add(tx, req.me!, req.params.id, site, { name: req.body.names[g.strategy], building: g.building, origin: 'rules', strategy: g.strategy }), sees(req)))
      return rows
    })
    return reply.code(201).send(out)
  })
  async function add(tx: Tx, me: { id: string; email: string }, projectId: string, site: SiteInput, d: { name: string; building: BuildingInput; origin: S.Origin; strategy: string | null }) {
    const [p] = await tx.insert(t.proposal).values({ projectId, name: d.name, origin: d.origin, strategy: d.strategy }).returning()
    await tx.insert(t.proposalVersion).values({ proposalId: p.id, version: 1, site, building: d.building, by: me.id, byEmail: me.email })
    await log(tx, me, 'create', 'proposal', p.id, { after: { name: d.name, origin: d.origin, building: d.building } })
    return p
  }
  app.get<{ Params: { id: string } }>('/api/v1/proposals/:id', { config: { access: 'designs:view' }, schema: { params: byId } }, async req => {
    const [p] = await db.select().from(t.proposal).where(and(eq(t.proposal.id, req.params.id), isNull(t.proposal.deletedAt)))
    if (!p) throw new Fail(404, 'not_found')
    return { ...await full(db, p, sees(req)), reviews: await db.select().from(t.review).where(eq(t.review.proposalId, p.id)).orderBy(desc(t.review.id)) }
  })
  /** Hides a design, or brings it back. One under review has to be decided first. */
  app.post<{ Params: { id: string }; Body: z.infer<typeof S.removeInput> }>('/api/v1/proposals/:id/removed', { config: { access: 'designs:edit' }, schema: { params: byId, body: S.removeInput } }, async req => db.transaction(async tx => {
    const p = await lock(tx, req.params.id, undefined, !req.body.removed)
    editable(p)
    await tx.update(t.proposal).set({ deletedAt: req.body.removed ? new Date() : null }).where(eq(t.proposal.id, p.id))
    await log(tx, req.me!, req.body.removed ? 'remove' : 'bring_back', 'proposal', p.id, { after: { name: p.name, status: p.status } })
    return { ok: true }
  }))
  app.get<{ Params: { id: string }; Querystring: z.infer<typeof S.exportQuery> }>('/api/v1/proposals/:id/export', { config: { access: 'designs:view' }, schema: { params: byId, querystring: S.exportQuery } }, async (req, reply) => {
    const [p] = await db.select().from(t.proposal).where(and(eq(t.proposal.id, req.params.id), isNull(t.proposal.deletedAt)))
    if (!p) throw new Fail(404, 'not_found')
    const d = await full(db, p, false), m = buildModel(d.site, d.building), { format } = req.query
    await log(db, req.me!, 'export', 'proposal', p.id, { after: { name: p.name, version: p.version, format } })
    return reply.type('text/plain; charset=utf-8').send(format === 'dxf' ? toDxf(m, d.site.points as Point[], d.building, d.site.usage) : toIfc(m, d.project, p.name))
  })
  async function newVersion(tx: Tx, me: { id: string; email: string }, p: Row, d: { name: string; site: SiteInput; building: BuildingInput; restoredFrom?: number }) {
    editable(p); check(d.site, d.building)
    const before = await designOf(tx, p), version = p.version + 1
    await tx.insert(t.proposalVersion).values({ proposalId: p.id, version, site: d.site, building: d.building, restoredFrom: d.restoredFrom ?? null, by: me.id, byEmail: me.email })
    // Changing an approved design starts a new draft. The approval stays on the version that was approved.
    const [after] = await tx.update(t.proposal).set({ name: d.name, version, status: 'draft', submittedBy: null, origin: p.origin === 'human' ? 'human' : 'modified', updatedAt: new Date() }).where(eq(t.proposal.id, p.id)).returning()
    await log(tx, me, d.restoredFrom ? 'restore' : 'update', 'proposal', p.id, { before: { name: p.name, version: p.version, building: before.building }, after: { name: d.name, version, building: d.building } })
    return after
  }
  app.put<{ Params: { id: string }; Body: z.infer<typeof S.proposalSave> }>('/api/v1/proposals/:id', { config: { access: 'designs:edit' }, schema: { params: byId, body: S.proposalSave } }, async req => db.transaction(async tx => {
    const p = await lock(tx, req.params.id, req.body.version), old = await designOf(tx, p), site = req.body.useLatestPlot ? await plotOf(tx, p.projectId) ?? old.site : old.site
    return full(tx, await newVersion(tx, req.me!, p, { name: req.body.name, site, building: req.body.building }), sees(req))
  }))
  app.get<{ Params: { id: string } }>('/api/v1/proposals/:id/versions', { config: { access: 'designs:view' }, schema: { params: byId } }, async req =>
    (await db.select().from(t.proposalVersion).where(eq(t.proposalVersion.proposalId, req.params.id)).orderBy(desc(t.proposalVersion.version))).map(v => ({ version: v.version, at: v.at, by: v.byEmail, restoredFrom: v.restoredFrom, site: v.site, building: v.building, areas: buildModel(v.site, v.building).areas })))
  app.post<{ Params: { id: string }; Body: z.infer<typeof S.restoreInput> }>('/api/v1/proposals/:id/restore', { config: { access: 'designs:edit' }, schema: { params: byId, body: S.restoreInput } }, async req => db.transaction(async tx => {
    const p = await lock(tx, req.params.id, req.body.version), [v] = await tx.select().from(t.proposalVersion).where(and(eq(t.proposalVersion.proposalId, p.id), eq(t.proposalVersion.version, req.body.to)))
    if (!v) throw new Fail(404, 'not_found')
    return full(tx, await newVersion(tx, req.me!, p, { name: p.name, site: v.site, building: v.building, restoredFrom: v.version }), sees(req))
  }))

  app.put<{ Params: { id: string }; Body: z.infer<typeof S.financeSave> }>('/api/v1/proposals/:id/finance', { config: { access: 'finance:edit' }, schema: { params: byId, body: S.financeSave } }, async req => db.transaction(async tx => {
    const p = await lock(tx, req.params.id), before = await financeOf(tx, p), version = p.financeVersion + 1
    editable(p)
    if (p.financeVersion !== req.body.version) throw new Fail(409, 'changed_by_other')
    await tx.insert(t.financeVersion).values({ proposalId: p.id, version, input: req.body.input, by: req.me!.id, byEmail: req.me!.email })
    const [after] = await tx.update(t.proposal).set({ financeVersion: version, status: 'draft', submittedBy: null, updatedAt: new Date() }).where(eq(t.proposal.id, p.id)).returning()
    await log(tx, req.me!, 'update', 'finance', p.id, { before: { name: p.name, ...before }, after: { name: p.name, ...req.body.input } })
    return full(tx, after, true)
  }))

  app.post<{ Params: { id: string }; Body: z.infer<typeof S.versionOnly> }>('/api/v1/proposals/:id/submit', { config: { access: 'designs:edit' }, schema: { params: byId, body: S.versionOnly } }, async req => db.transaction(async tx => {
    const p = await lock(tx, req.params.id, req.body.version)
    if (p.status !== 'draft' && p.status !== 'returned') throw new Fail(409, 'wrong_status')
    const [after] = await tx.update(t.proposal).set({ status: 'submitted', submittedBy: req.me!.id, updatedAt: new Date() }).where(eq(t.proposal.id, p.id)).returning()
    await log(tx, req.me!, 'submit', 'proposal', p.id, { after: { name: p.name, version: p.version } })
    return full(tx, after, sees(req))
  }))
  app.post<{ Params: { id: string }; Body: z.infer<typeof S.decisionInput> }>('/api/v1/proposals/:id/decision', { config: { access: 'proposals:approve' }, schema: { params: byId, body: S.decisionInput } }, async req => db.transaction(async tx => {
    const p = await lock(tx, req.params.id, req.body.version), me = req.me!
    if (p.status !== 'submitted') throw new Fail(409, 'wrong_status')
    // Nobody decides on work they prepared: the design, its money figures, or the submission itself
    const [design, money] = [await tx.select({ by: t.proposalVersion.by }).from(t.proposalVersion).where(eq(t.proposalVersion.proposalId, p.id)), await tx.select({ by: t.financeVersion.by }).from(t.financeVersion).where(eq(t.financeVersion.proposalId, p.id))]
    if (p.submittedBy === me.id || [...design, ...money].some(x => x.by === me.id)) throw new Fail(403, 'own_work')
    await tx.insert(t.review).values({ proposalId: p.id, version: p.version, financeVersion: p.financeVersion, decision: req.body.decision, comment: req.body.comment, by: me.id, byEmail: me.email })
    const [after] = await tx.update(t.proposal).set({ status: req.body.decision, updatedAt: new Date() }).where(eq(t.proposal.id, p.id)).returning()
    await log(tx, me, req.body.decision, 'proposal', p.id, { after: { name: p.name, version: p.version, financeVersion: p.financeVersion, comment: req.body.comment } })
    return full(tx, after, sees(req))
  }))
  return (p: Row, money: boolean) => full(db, p, money)
}
