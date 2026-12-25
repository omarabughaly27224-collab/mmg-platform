// Demo copy: in memory only, gone when it stops. Never uses the real data folder.
import { fileURLToPath } from 'node:url'
import { buildApp } from '../apps/api/src/app.ts'
import { openDb } from '../apps/api/src/db.ts'

export const demo = { name: 'Demo Admin', email: 'admin@demo.example', password: 'Demo-only-2026' }
process.env.WEB_DIST ??= fileURLToPath(new URL('../apps/web/dist-test', import.meta.url))
const port = Number(process.env.PORT ?? 4199), baseURL = `http://localhost:${port}`
const { db } = await openDb()
const app = buildApp(db, { secret: crypto.randomUUID() + crypto.randomUUID(), baseURL })
const call = async (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object, cookie = '') => {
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
  let last = ''
  for (const [code, name, type, stage] of [['DEMO1', 'Demo: برج سكني تجريبي', 'residential', 'construction'], ['DEMO2', 'Demo: مبنى إداري تجريبي', 'administrative', 'design'], ['DEMO3', 'Demo: أرض تجريبية', 'mixed', 'land']])
    last = (await call('POST', '/api/v1/projects', { code, name, type, stage, location: 'Demo' }, pm)).json().id
  const sides = [[14, 4], [null, 2], [null, 2], [10, 3], [null, 2], [null, 2]].map(([w, setback]) => ({ street: w !== null, streetWidth: w, setback }))
  await call('PUT', `/api/v1/projects/${last}/site`, { version: 0, input: {
    points: [[0, 0], [30, 0], [30, 18], [18, 18], [18, 32], [0, 32]], sides, statedArea: null, north: 20, usage: 'mixed',
    rules: { coverage: 60, far: 3, maxFloors: 5, maxHeight: 18, groundHeight: 4, floorHeight: 3, areaPerParking: 120, source: 'Demo: أرقام تجريبية وليست اشتراطات حقيقية', notes: '' },
  } }, pm)
  await call('POST', `/api/v1/projects/${last}/generate`, { names: { max: 'Demo: أقصى استغلال', premium: 'Demo: وحدات فاخرة', usage: 'Demo: كفاءة', court: 'Demo: ساحة ركنية' } }, pm)
}
await app.listen({ port, host: '127.0.0.1' })
console.log('Demo: ' + baseURL)
