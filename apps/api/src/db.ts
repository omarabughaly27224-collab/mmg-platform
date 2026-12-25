import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { count } from 'drizzle-orm'
import { drizzle as pgDrizzle } from 'drizzle-orm/node-postgres'
import { migrate as pgMigrate } from 'drizzle-orm/node-postgres/migrator'
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import { drizzle as liteDrizzle } from 'drizzle-orm/pglite'
import { migrate as liteMigrate } from 'drizzle-orm/pglite/migrator'
import pg from 'pg'
import type { Permission } from '@mmg/schema'
import * as schema from './schema.ts'

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>
const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url))

/** PostgreSQL when `url` is given; otherwise PostgreSQL inside Node, in `dir` or in memory. */
export async function openDb({ url, dir }: { url?: string; dir?: string } = {}) {
  if (url) {
    const pool = new pg.Pool({ connectionString: url })
    pool.on('error', e => console.error('Idle database connection lost:', e.message)) // without this a dropped connection stops the server
    const db = pgDrizzle(pool, { schema })
    await pgMigrate(db, { migrationsFolder })
    await seedRoles(db)
    return { db: db as Db, close: () => pool.end() }
  }
  if (dir) mkdirSync(dir, { recursive: true })
  const lite = new PGlite(dir)
  const db = liteDrizzle(lite, { schema })
  await liteMigrate(db, { migrationsFolder })
  await seedRoles(db)
  return { db: db as Db, close: () => lite.close() }
}

// Section 3.8 of the plan. Administrators can change these later.
const DEFAULT_ROLES: [string, Permission[]][] = [
  ['System Administrator', ['projects:view', 'designs:view', 'users:manage', 'audit:view']],
  ['Executive Management', ['projects:view', 'designs:view', 'finance:view', 'proposals:approve']],
  ['Project Manager', ['projects:view', 'projects:edit', 'designs:view', 'designs:edit', 'finance:view']],
  ['Architect', ['projects:view', 'designs:view', 'designs:edit']],
  ['Financial Analyst', ['projects:view', 'designs:view', 'finance:view', 'finance:edit']],
  ['Reviewer', ['projects:view', 'designs:view', 'finance:view', 'proposals:approve']],
  ['Read-Only User', ['projects:view', 'designs:view']],
]
async function seedRoles(db: Db) {
  await db.transaction(async tx => {
    const [{ n }] = await tx.select({ n: count() }).from(schema.role)
    if (n) return
    const rows = await tx.insert(schema.role).values(DEFAULT_ROLES.map(([name]) => ({ name }))).returning()
    await tx.insert(schema.rolePermission).values(DEFAULT_ROLES.flatMap(([name, ps]) => ps.map(permission => ({ roleId: rows.find(r => r.name === name)!.id, permission }))))
  })
}
