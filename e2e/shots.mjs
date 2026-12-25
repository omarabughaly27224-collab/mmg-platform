// Pictures of each facade style, for checking the look by eye. Usage: npm run build:test && node e2e/shots.mjs <folder>
import { spawn } from 'node:child_process'
import { chromium } from '@playwright/test'
const out = process.argv[2], base = 'http://localhost:4193', srv = spawn('node', ['e2e/demo.ts'], { env: { ...process.env, PORT: '4193' } })
await new Promise(r => srv.stdout.once('data', r))
const b = await chromium.launch({ channel: 'chrome' })
try {
  const page = await b.newPage({ viewport: { width: 1500, height: 1000 } }); page.on('pageerror', e => console.log('ERR', e.message)); page.on('console', m => m.type() === 'error' && !/401/.test(m.text()) && console.log('ERR', m.text()))
  await page.goto(base)
  const call = (m, u, d) => page.evaluate(async ([m, u, d]) => (await fetch(u, { method: m, headers: d ? { 'content-type': 'application/json' } : {}, body: d ? JSON.stringify(d) : undefined })).json(), [m, u, d])
  await call('POST', '/api/auth/sign-in/email', { email: 'pm@demo.example', password: 'Demo-only-2026' })
  const p = await call('POST', '/api/v1/projects', { code: 'SHOT', name: 'Shot', type: 'mixed', stage: 'design' })
  await call('PUT', `/api/v1/projects/${p.id}/site`, { version: 0, input: { points: [[0, 0], [30, 0], [30, 26], [0, 26]], sides: [[14, 4], [12, 3], [null, 2], [null, 2]].map(([w, setback]) => ({ street: !!w, streetWidth: w, setback })), statedArea: null, north: 0, usage: 'mixed', rules: { coverage: null, far: null, maxFloors: 6, maxHeight: null, groundHeight: 4.6, floorHeight: 3.1, areaPerParking: null, source: '', notes: '' } } })
  for (const style of ['wesal', 'azha', 'hub']) {
    const d = await call('POST', `/api/v1/projects/${p.id}/proposals`, { name: style, building: { cover: 100, outline: null, floors: 6, basements: 0, groundHeight: 4.6, floorHeight: 3.1, basementHeight: 3.2, basementExtent: 'footprint', units: 4, groundUse: 'shops', shops: 4, coreWidth: 5, coreDepth: 5, corridor: 1.8, areaPerSpace: 30, windowWidth: 1.6, windowHeight: 1.5, bay: 3.2, style } })
    await page.goto(base + '/#design/' + d.id); await page.reload(); await page.locator('.scene canvas').waitFor(); await page.waitForTimeout(1200)
    await page.getByTestId('scene').screenshot({ path: `${out}/${style}.png` })
    await page.getByLabel('زاوية النظر').selectOption('0'); await page.waitForTimeout(500); await page.getByTestId('scene').screenshot({ path: `${out}/${style}-front.png` })
  }
} finally { await b.close(); srv.kill() }
