// Demo copy: in memory only, gone when it stops. Never uses the real data folder.
import { buildApp } from '../apps/api/src/app.ts'
import { openDb } from '../apps/api/src/db.ts'

export const demo = { name: 'Demo Admin', email: 'admin@demo.example', password: 'Demo-only-2026' }
const port = Number(process.env.PORT ?? 4199), baseURL = `http://localhost:${port}`
const { db } = await openDb()
const app = buildApp(db, { secret: crypto.randomUUID() + crypto.randomUUID(), baseURL })
const call = async (method: 'GET' | 'POST', url: string, payload?: object, cookie = '') => {
  const r = await app.inject({ method, url, payload, headers: { cookie } })
  if (r.statusCode >= 300) throw new Error(url + ' ' + r.body)
  return r
}
if (process.env.EMPTY !== '1') {
  await call('POST', '/api/v1/setup', demo)
  const signIn = async (email: string) => String((await call('POST', '/api/auth/sign-in/email', { email, password: demo.password })).headers['set-cookie']).split(';')[0]
  const admin = await signIn(demo.email), roles = (await call('GET', '/api/v1/roles', undefined, admin)).json() as { id: string; name: string }[]
  for (const [name, email, role] of [['Demo Project Manager', 'pm@demo.example', 'Project Manager'], ['Demo Reader', 'reader@demo.example', 'Read-Only User']])
    await call('POST', '/api/v1/users', { name, email, password: demo.password, roleId: roles.find(r => r.name === role)!.id }, admin)
  const pm = await signIn('pm@demo.example')
  for (const [code, name, type, stage] of [['DEMO1', 'Demo: برج سكني تجريبي', 'residential', 'construction'], ['DEMO2', 'Demo: مبنى إداري تجريبي', 'administrative', 'design'], ['DEMO3', 'Demo: أرض تجريبية', 'mixed', 'land']])
    await call('POST', '/api/v1/projects', { code, name, type, stage, location: 'Demo' }, pm)
}
await app.listen({ port, host: '127.0.0.1' })
console.log('Demo: ' + baseURL)
