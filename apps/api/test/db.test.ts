import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import { expect, test } from 'vitest'
import { backup } from '../src/backup.ts'
import { openDb } from '../src/db.ts'
import { project, role } from '../src/schema.ts'

const row = { code: 'KEEP', name: 'Keep', location: '', type: 'residential', stage: 'land', status: 'active' }

test('data survives a restart, and starting twice does not repeat the default roles', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mmg-'))
  try {
    const a = await openDb({ dir: join(dir, 'db') })
    await a.db.insert(project).values(row)
    await a.close()
    const b = await openDb({ dir: join(dir, 'db') })
    expect((await b.db.select().from(project)).map(p => p.code)).toEqual(['KEEP'])
    expect((await b.db.select().from(role)).length).toBe(7)
    await b.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('a daily copy can be opened as a database, and old copies are removed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mmg-')), open = async (p: string) => { const d = await openDb({ dir: p }); try { return (await d.db.select().from(project)).map(x => x.code) } finally { await d.close() } }
  try {
    backup(dir) // nothing to copy yet
    const a = await openDb({ dir: join(dir, 'db') }); await a.db.insert(project).values(row); await a.close()
    backup(dir, '2026-01-01', 2)
    const b = await openDb({ dir: join(dir, 'db') }); await b.db.insert(project).values({ ...row, code: 'LATER' }); await b.close()
    backup(dir, '2026-01-01', 2) // the same day is not overwritten
    expect(await open(join(dir, 'backups', '2026-01-01'))).toEqual(['KEEP'])
    backup(dir, '2026-01-02', 2); backup(dir, '2026-01-03', 2)
    expect(readdirSync(join(dir, 'backups')).sort()).toEqual(['2026-01-02', '2026-01-03']); expect((await open(join(dir, 'backups', '2026-01-03'))).sort()).toEqual(['KEEP', 'LATER'])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('the production driver works over a network connection', async () => {
  const lite = await PGlite.create(), server = new PGLiteSocketServer({ db: lite, port: 54329, host: '127.0.0.1', maxConnections: 10 })
  await server.start()
  const a = await openDb({ url: 'postgres://postgres:postgres@127.0.0.1:54329/postgres?sslmode=disable' })
  try {
    await a.db.transaction(async tx => { await tx.insert(project).values(row) })
    await expect(a.db.insert(project).values(row)).rejects.toMatchObject({ cause: { code: '23505' } })
    expect((await a.db.select().from(role)).length).toBe(7)
  } finally { await a.close(); await server.stop(); await lite.close() }
})
