import * as S from '@mmg/schema'
import { and, count, desc, eq, isNull, ne, notExists, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { App, Kit } from './app.ts'
import * as t from './schema.ts'

/** Which audit events tell people something, and the permission that makes it their business */
const EVENTS: Record<string, [S.NoticeKind, S.Permission]> = {
  'create proposal': ['proposal_new', 'designs:edit'], 'update proposal': ['design_changed', 'designs:edit'], 'restore proposal': ['design_changed', 'designs:edit'],
  'submit proposal': ['approval_request', 'proposals:approve'], 'approved proposal': ['decision', 'designs:edit'], 'returned proposal': ['decision', 'designs:edit'], 'rejected proposal': ['decision', 'designs:edit'],
  'update finance': ['finance_changed', 'finance:view'], 'update project': ['project_status', 'projects:view'],
}
type Details = { before?: { stage?: string; status?: string }; after?: { name?: string; stage?: string; status?: string } }
type Db = Kit['db']

/** Runs inside the same transaction as the change, so a notice never describes something that was not saved */
export async function notify(tx: Db, who: { id: string | null }, action: string, entity: string, entityId: string, details: unknown) {
  const event = EVENTS[`${action} ${entity}`], { before, after } = details as Details
  if (!event || (entity === 'project' && before?.stage === after?.stage && before?.status === after?.status)) return
  const [kind, need] = event
  const people = await tx.select({ id: t.user.id }).from(t.user).innerJoin(t.rolePermission, and(eq(t.rolePermission.roleId, t.user.roleId), eq(t.rolePermission.permission, need)))
    .where(and(eq(t.user.active, true), who.id ? ne(t.user.id, who.id) : undefined, notExists(tx.select({ x: sql`1` }).from(t.noticeOff).where(and(eq(t.noticeOff.userId, t.user.id), eq(t.noticeOff.kind, kind))))))
  if (people.length) await tx.insert(t.notice).values(people.map(p => ({ userId: p.id, kind, link: `${entity === 'project' ? 'projects' : 'design/' + entityId}`, name: after?.name ?? '', result: kind === 'decision' ? action : kind === 'project_status' ? after?.stage ?? null : null })))
}

export function noticeRoutes(app: App, { db }: Kit) {
  const mine = (id: string) => eq(t.notice.userId, id)
  const off = async (id: string) => (await db.select().from(t.noticeOff).where(eq(t.noticeOff.userId, id))).map(x => x.kind)
  app.get('/api/v1/notices', { config: { access: 'signed-in' } }, async req => ({
    items: await db.select().from(t.notice).where(mine(req.me!.id)).orderBy(desc(t.notice.id)).limit(100), unread: (await db.select({ n: count() }).from(t.notice).where(and(mine(req.me!.id), isNull(t.notice.readAt))))[0].n, off: await off(req.me!.id),
  }))
  app.post('/api/v1/notices/read', { config: { access: 'signed-in' } }, async req => { await db.update(t.notice).set({ readAt: new Date() }).where(and(mine(req.me!.id), isNull(t.notice.readAt))); return { ok: true } })
  app.put<{ Body: z.infer<typeof S.noticeSettings> }>('/api/v1/notices/settings', { config: { access: 'signed-in' }, schema: { body: S.noticeSettings } }, async req => db.transaction(async tx => {
    await tx.delete(t.noticeOff).where(eq(t.noticeOff.userId, req.me!.id))
    if (req.body.off.length) await tx.insert(t.noticeOff).values([...new Set(req.body.off)].map(kind => ({ userId: req.me!.id, kind })))
    return { off: req.body.off }
  }))

  /** One row per project. The approved design speaks for a project; without one, the latest design does, marked as an estimate. */
  app.get('/api/v1/dashboard', { config: { access: 'projects:view' } }, async req => {
    const can = (p: S.Permission) => req.me!.permissions.includes(p), projects = await db.select().from(t.project).where(isNull(t.project.deletedAt)), seeDesigns = can('designs:view')
    const [sites, designs] = seeDesigns ? [await db.select().from(t.site), await db.select().from(t.proposal).where(isNull(t.proposal.deletedAt)).orderBy(desc(t.proposal.updatedAt))] : [[], []]
    const chosen = projects.map(p => { const all = designs.filter(d => d.projectId === p.id); return all.find(d => d.status === 'approved') ?? all[0] })
    const full = new Map((await Promise.all(chosen.filter(d => !!d).map(d => app.designRow(d, can('finance:view'))))).map(d => [d.id, d]))
    return projects.map((p, i) => ({ ...p, site: sites.find(s => s.projectId === p.id)?.input ?? null, statuses: designs.filter(d => d.projectId === p.id).map(d => d.status), design: chosen[i] ? full.get(chosen[i].id) : null }))
  })
}
