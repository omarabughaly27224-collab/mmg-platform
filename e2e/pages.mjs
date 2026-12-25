// Checks the browser edition from a sub-folder, as GitHub Pages serves it. Usage: node e2e/pages.mjs [url]
import { createReadStream, existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { chromium } from '@playwright/test'
const dir = new URL('../apps/web/dist-pages/', import.meta.url), types = { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png', woff2: 'font/woff2' }
const server = process.argv[2] ? null : createServer((q, r) => { const p = q.url.split('?')[0].replace('/mmg-platform/', '') || 'index.html', f = new URL(p, dir); if (!q.url.startsWith('/mmg-platform/') || !existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { 'content-type': types[p.split('.').pop()] }); createReadStream(f).pipe(r) }).listen(4195)
const b = await chromium.launch({ channel: 'chrome' }), page = await b.newPage(), bad = []
page.on('pageerror', e => bad.push(e.message)); page.on('console', m => m.type() === 'error' && bad.push(m.text())); page.on('response', r => r.status() >= 400 && bad.push(r.status() + ' ' + r.url()))
await page.goto(process.argv[2] ?? 'http://localhost:4195/mmg-platform/')
await page.getByRole('button', { name: 'مشروع جديد' }).click()
await page.getByLabel('الاسم').fill('تجربة'); await page.getByLabel('الكود').fill('T1'); await page.getByRole('button', { name: 'حفظ' }).click()
await page.getByRole('link', { name: 'الأرض تجربة' }).click()
await page.getByLabel('العرض (م)').fill('20'); await page.getByLabel('العمق (م)').fill('30'); await page.getByRole('button', { name: 'إنشاء الأرض' }).click()
await page.getByRole('button', { name: 'حفظ' }).click(); await page.getByText('تم الحفظ.').waitFor()
await page.reload(); await page.getByText('600 m²').first().waitFor()
await page.getByRole('link', { name: 'انتقل إلى التصميمات' }).click()
await page.getByRole('button', { name: 'ولّد 4 مقترحات' }).click(); await page.locator('.card').nth(3).waitFor()
await page.locator('.card h3 a').first().click(); await page.locator('.scene canvas').waitFor()
await page.getByLabel('أدوار فوق الأرض').fill('3'); await page.getByRole('button', { name: 'حفظ', exact: true }).click(); await page.getByText('الإصدار 2.').waitFor()
await page.reload(); await page.getByText('الإصدار 2.').waitFor()
console.log(bad.length ? bad : 'browser edition works, no errors'); await b.close(); server?.close(); process.exit(bad.length ? 1 : 0)
