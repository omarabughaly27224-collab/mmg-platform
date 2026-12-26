import { bigint, boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import type { BuildingInput, FinanceInput, NoticeKind, Origin, ProposalStatus, SiteInput } from '@mmg/schema'

const now = (n: string) => timestamp(n, { withTimezone: true }).notNull().defaultNow()

export const role = pgTable('roles', { id: uuid('id').primaryKey().defaultRandom(), name: text('name').notNull().unique() })
export const rolePermission = pgTable('role_permissions', {
  roleId: uuid('role_id').notNull().references(() => role.id, { onDelete: 'cascade' }),
  permission: text('permission').notNull(),
}, t => [primaryKey({ columns: [t.roleId, t.permission] })])

// user, session, account, verification: column set required by Better Auth
export const user = pgTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: now('created_at'),
  updatedAt: now('updated_at'),
  roleId: uuid('role_id').notNull().references(() => role.id),
  active: boolean('active').notNull().default(true),
})
export const session = pgTable('sessions', {
  id: text('id').primaryKey(),
  token: text('token').notNull().unique(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  createdAt: now('created_at'),
  updatedAt: now('updated_at'),
}, t => [index('sessions_user').on(t.userId)])
export const account = pgTable('accounts', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
  refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
  scope: text('scope'),
  password: text('password'),
  createdAt: now('created_at'),
  updatedAt: now('updated_at'),
}, t => [index('accounts_user').on(t.userId)])
export const verification = pgTable('verifications', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: now('created_at'),
  updatedAt: now('updated_at'),
})

export const project = pgTable('projects', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  location: text('location').notNull(),
  type: text('type').notNull(),
  stage: text('stage').notNull(),
  status: text('status').notNull(),
  version: integer('version').notNull().default(1),
  createdAt: now('created_at'),
  updatedAt: now('updated_at'),
  deletedAt: timestamp('deleted_at', { withTimezone: true }), // removed things are hidden, not erased, so they can come back
}, t => [uniqueIndex('projects_code_in_use').on(t.code).where(sql`${t.deletedAt} is null`)])

/** One plot per project. Results are always recalculated from `input`, never stored. */
export const site = pgTable('sites', {
  projectId: uuid('project_id').primaryKey().references(() => project.id, { onDelete: 'cascade' }),
  input: jsonb('input').$type<SiteInput>().notNull(),
  version: integer('version').notNull().default(1),
  updatedAt: now('updated_at'),
})

export const proposal = pgTable('proposals', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id').notNull().references(() => project.id),
  name: text('name').notNull(),
  origin: text('origin').$type<Origin>().notNull(),
  strategy: text('strategy'),
  status: text('status').$type<ProposalStatus>().notNull().default('draft'),
  version: integer('version').notNull().default(1),
  financeVersion: integer('finance_version').notNull().default(0),
  submittedBy: text('submitted_by'),
  updatedAt: now('updated_at'),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
}, t => [index('proposals_project').on(t.projectId)])
const author = { by: text('by').notNull(), byEmail: text('by_email').notNull(), at: now('at') }
/** Complete snapshots that never change. The plot is copied, so an old design keeps the plot it was made for. */
export const proposalVersion = pgTable('proposal_versions', {
  proposalId: uuid('proposal_id').notNull().references(() => proposal.id), version: integer('version').notNull(),
  site: jsonb('site').$type<SiteInput>().notNull(), building: jsonb('building').$type<BuildingInput>().notNull(), restoredFrom: integer('restored_from'), ...author,
}, t => [primaryKey({ columns: [t.proposalId, t.version] })])
export const financeVersion = pgTable('finance_versions', {
  proposalId: uuid('proposal_id').notNull().references(() => proposal.id), version: integer('version').notNull(), input: jsonb('input').$type<FinanceInput>().notNull(), ...author,
}, t => [primaryKey({ columns: [t.proposalId, t.version] })])
export const review = pgTable('reviews', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  proposalId: uuid('proposal_id').notNull().references(() => proposal.id), version: integer('version').notNull(), financeVersion: integer('finance_version').notNull(),
  decision: text('decision').$type<'approved' | 'returned' | 'rejected'>().notNull(), comment: text('comment').notNull(), ...author,
}, t => [index('reviews_proposal').on(t.proposalId)])

export const notice = pgTable('notices', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  kind: text('kind').$type<NoticeKind>().notNull(), link: text('link').notNull(), name: text('name').notNull(), result: text('result'), at: now('at'), readAt: timestamp('read_at', { withTimezone: true }),
}, t => [index('notices_user').on(t.userId, t.id)])
/** Kinds a person switched off */
export const noticeOff = pgTable('notices_off', { userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }), kind: text('kind').$type<NoticeKind>().notNull() }, t => [primaryKey({ columns: [t.userId, t.kind] })])

// Add-only: a trigger in the migrations refuses UPDATE, DELETE and TRUNCATE.
// No foreign key to users, and the e-mail is copied, so a record never changes with the user.
export const audit = pgTable('audit_log', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  at: now('at'),
  userId: text('user_id'),
  userEmail: text('user_email').notNull(),
  action: text('action').notNull(),
  entity: text('entity').notNull(),
  entityId: text('entity_id').notNull(),
  details: jsonb('details').notNull(),
})
