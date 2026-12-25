import { expect, type Page, test } from '@playwright/test'

const pass = 'Test-' + crypto.randomUUID()
const value = (page: Page, term: string) => page.locator('.res dl > div', { has: page.locator('dt', { hasText: new RegExp(`^${term}$`) }) }).locator('b')
async function api(page: Page, method: string, url: string, body?: object) {
  const r = await page.evaluate(async ([m, u, b]) => { const r = await fetch(u, { method: m, headers: b ? { 'content-type': 'application/json' } : {}, body: b || undefined }); return { ok: r.ok, data: await r.json() } }, [method, url, body ? JSON.stringify(body) : ''] as const)
  expect(r.ok, url + JSON.stringify(r.data)).toBe(true)
  return r.data
}

test('enter, change, save and draw a plot', async ({ page }) => {
  const errors: string[] = []
  page.on('console', m => m.type() === 'error' && !/40[01]/.test(m.text()) && errors.push(m.text())); page.on('pageerror', e => errors.push(e.message))
  await page.goto('/')
  const mail = 'plot-admin@test.example'
  await api(page, 'POST', '/api/v1/setup', { name: 'Admin', email: mail, password: pass })
  await api(page, 'POST', '/api/auth/sign-in/email', { email: mail, password: pass })
  const roles = await api(page, 'GET', '/api/v1/roles')
  for (const [email, role] of [['pm2@test.example', 'Project Manager'], ['reader2@test.example', 'Read-Only User']]) await api(page, 'POST', '/api/v1/users', { name: role, email, password: pass, roleId: roles.find((r: { name: string }) => r.name === role).id })
  await api(page, 'POST', '/api/auth/sign-in/email', { email: 'pm2@test.example', password: pass })
  const ids: string[] = []
  for (const code of ['PLT1', 'PLT2']) ids.push((await api(page, 'POST', '/api/v1/projects', { code, name: 'أرض ' + code, type: 'residential', stage: 'land' })).id)
  await page.reload()

  await page.getByRole('link', { name: 'الأرض أرض PLT1' }).click()
  await page.getByLabel('العرض (م)').fill('20'); await page.getByLabel('العمق (م)').fill('30')
  await page.getByRole('button', { name: 'إنشاء الأرض' }).click()
  await expect(value(page, 'مساحة الأرض')).toHaveText('600 m²')
  await page.getByLabel('على شارع 1').check(); await page.getByLabel('عرض الشارع (م) 1').fill('14'); await page.getByLabel('الردود (م) 1').fill('4')
  await expect(value(page, 'الأرض بعد الردود')).toHaveText('520 m²')
  await page.getByLabel('نسبة البناء (%)').fill('60'); await page.getByLabel('أقصى عدد أدوار فوق الأرض').fill('5')
  await expect(value(page, 'أقصى إجمالي فوق الأرض')).toHaveText('1,800 m²')
  // a longer side keeps the corners square
  await page.getByLabel('الطول (م) 1').fill('25')
  await expect(value(page, 'مساحة الأرض')).toHaveText('750 m²')
  await expect(page.getByText('مستطيل', { exact: true })).toBeVisible()

  // drag a corner, then undo
  const corner = page.getByRole('button', { name: /^الركن 3,/ })
  await corner.scrollIntoViewIfNeeded()
  const box = (await corner.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + 70, box.y + 60, { steps: 6 }); await page.mouse.up()
  await expect(value(page, 'مساحة الأرض')).not.toHaveText('750 m²')
  await page.getByRole('button', { name: 'تراجع' }).click()
  await expect(value(page, 'مساحة الأرض')).toHaveText('750 m²')
  // add and remove a corner with the keyboard
  await page.getByRole('button', { name: 'إضافة ركن في الضلع 1' }).focus(); await page.keyboard.press('Enter')
  await expect(page.getByLabel('الطول (م) 5')).toBeVisible()
  await page.getByRole('button', { name: /^الركن 2,/ }).focus(); await page.keyboard.press('Delete')
  await expect(page.getByLabel('الطول (م) 5')).toHaveCount(0)

  await page.getByRole('button', { name: 'حفظ' }).click()
  await expect(page.getByText('تم الحفظ.')).toBeVisible()
  await page.reload()
  await expect(value(page, 'مساحة الأرض')).toHaveText('750 m²')
  await expect(value(page, 'أقصى إجمالي فوق الأرض')).toHaveText('2,250 m²')

  // a crossing boundary is explained and cannot be saved; leaving asks first
  await page.getByText('إحداثيات الأركان').click()
  await page.getByLabel('X 3').fill('-10'); await page.getByLabel('Y 3').fill('10')
  await expect(page.getByText(/حدود الأرض تتقاطع/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'حفظ' })).toBeDisabled()
  let asked = 0
  page.on('dialog', d => { asked++; asked === 1 ? d.dismiss() : d.accept() })
  await page.locator('.side').getByRole('link', { name: 'المشروعات' }).click()
  await expect(page.getByText(/حدود الأرض تتقاطع/)).toBeVisible()
  await page.locator('.side').getByRole('link', { name: 'المشروعات' }).click()
  await expect(page.getByRole('heading', { name: 'المشروعات' })).toBeVisible()

  // free drawing: a triangle, closed by clicking the first corner
  await page.getByRole('link', { name: 'الأرض أرض PLT2' }).click()
  await page.getByRole('button', { name: 'من ملف DXF' }).click()
  const land = [[5000, 5000], [25000, 5000], [25000, 35000], [5000, 35000]].flatMap(([x, y]) => [10, x, 20, y])
  await page.getByLabel('ملف DXF').setInputFiles({ name: 'plot.dxf', mimeType: 'application/dxf', buffer: Buffer.from([0, 'SECTION', 2, 'ENTITIES', 0, 'LWPOLYLINE', 8, 'LAND', 70, 1, ...land, 0, 'ENDSEC', 0, 'EOF'].join('\n')) })
  await page.getByLabel('وحدة الرسم').selectOption({ label: 'مليمتر' }); await expect(page.getByRole('cell', { name: '600 m²' })).toBeVisible()
  await page.getByRole('button', { name: 'رسم حر' }).click()
  await page.locator('.canvas').scrollIntoViewIfNeeded()
  const c = (await page.locator('.canvas').boundingBox())!, at = (x: number, y: number) => page.mouse.click(c.x + c.width * x, c.y + c.height * y)
  await at(.35, .8); await at(.65, .8); await at(.35, .2); await at(.35, .8)
  await expect(page.getByText('مثلث', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'حفظ' }).click()
  await expect(page.getByText('تم الحفظ.')).toBeVisible()

  await api(page, 'POST', '/api/auth/sign-in/email', { email: 'reader2@test.example', password: pass })
  for (const width of [360, 1366]) {
    await page.setViewportSize({ width, height: 760 })
    await page.goto('/#site/' + ids[0]); await page.reload()
    await expect(value(page, 'مساحة الأرض')).toHaveText('750 m²')
    await expect(page.getByRole('button', { name: 'حفظ' })).toHaveCount(0)
    await expect(page.getByLabel('الردود (م) 1')).toBeDisabled()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'width ' + width).toBe(true)
  }
  expect(errors).toEqual([])
})
