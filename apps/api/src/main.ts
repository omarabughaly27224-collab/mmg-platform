import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { buildApp } from './app.ts'
import { backup } from './backup.ts'
import { openDb } from './db.ts'

const port = Number(process.env.PORT ?? 4100), host = process.env.HOST ?? '127.0.0.1'
const data = process.env.DATA_DIR ?? fileURLToPath(new URL('../../../data', import.meta.url))
const baseURL = process.env.BASE_URL ?? `http://localhost:${port}`

function secret() {
  if (process.env.AUTH_SECRET) return process.env.AUTH_SECRET
  if (process.env.NODE_ENV === 'production') throw new Error('AUTH_SECRET is required in production')
  mkdirSync(data, { recursive: true })
  const file = data + '/secret'
  if (!existsSync(file)) writeFileSync(file, Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex'), { mode: 0o600 })
  return readFileSync(file, 'utf8')
}
if (!process.env.DATABASE_URL) backup(data)
const { db, close } = await openDb(process.env.DATABASE_URL ? { url: process.env.DATABASE_URL } : { dir: data + '/db' })
const app = buildApp(db, { secret: secret(), baseURL, logger: process.env.NODE_ENV === 'production' })
await app.listen({ port, host })
console.log(`MMG platform: ${baseURL}`)
for (const s of ['SIGINT', 'SIGTERM', 'SIGBREAK'] as const) process.once(s, async () => { await app.close(); await close(); process.exit(0) })
