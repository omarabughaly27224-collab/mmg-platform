import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import { expect, test } from 'vitest'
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
