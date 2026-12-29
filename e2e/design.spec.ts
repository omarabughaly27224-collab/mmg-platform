import { readFileSync } from 'node:fs'
import { expect, type Page, test } from '@playwright/test'

const pass = 'Test-' + crypto.randomUUID()
const figure = (page: Page, term: string) => page.locator('.figs > div', { has: page.locator('dt', { hasText: term }) }).locator('dd').first()
async function api(page: Page, method: string, url: string, body?: object) {
  const r = await page.evaluate(async ([m, u, b]) => { const r = await fetch(u, { method: m, headers: b ? { 'content-type': 'application/json' } : {}, body: b || undefined }); return { ok: r.ok, data: await r.json() } }, [method, url, body ? JSON.stringify(body) : ''] as const)
  expect(r.ok, url + JSON.stringify(r.data)).toBe(true)
  return r.data
}
/** Share of dark pixels: the building's frames and glass, which the sky and ground never have */
const drawn = (page: Page) => page.getByTestId('scene').screenshot().then(async png => page.evaluate(async src => { const i = new Image(); i.src = src; await i.decode(); const c = new OffscreenCanvas(i.width, i.height).getContext('2d')!; c.drawImage(i, 0, 0); const d = c.getImageData(0, 0, i.width, i.height).data; let n = 0; for (let k = 0; k < d.length; k += 4) if (d[k] + d[k + 1] + d[k + 2] < 200) n++; return n / (d.length / 4) }, 'data:image/png;base64,' + png.toString('base64')))

test('generate, simulate, change, compare, price and approve', async ({ page }) => {
  const errors: string[] = []
  page.on('console', m => m.type() === 'error' && !/401/.test(m.text()) && errors.push(m.text())); page.on('pageerror', e => errors.push(e.message))
  await page.setViewportSize({ width: 1366, height: 900 })
  await page.goto('/')
  await api(page, 'POST', '/api/v1/setup', { name: 'Admin', email: 'a@test.example', password: pass })
  await api(page, 'POST', '/api/auth/sign-in/email', { email: 'a@test.example', password: pass })
  const roles = await api(page, 'GET', '/api/v1/roles')
  for (const [email, role] of [['pm@test.example', 'Project Manager'], ['fin@test.example', 'Financial Analyst'], ['ceo@test.example', 'Executive Management']]) await api(page, 'POST', '/api/v1/users', { name: role, email, password: pass, roleId: roles.find((r: { name: string }) => r.name === role).id })
  const as = async (who: string) => { await api(page, 'POST', '/api/auth/sign-in/email', { email: who + '@test.example', password: pass }) }
  await as('pm')
  const { id } = await api(page, 'POST', '/api/v1/projects', { code: 'DSN1', name: 'برج اختبار', type: 'residential', stage: 'design' })
  await page.goto('/#designs/' + id); await page.reload()
  await expect(page.getByText('أضف الأرض أولًا')).toBeVisible()
  await api(page, 'PUT', `/api/v1/projects/${id}/site`, { version: 0, input: { points: [[0, 0], [30, 0], [30, 25], [0, 25]], sides: [3, 2, 2, 2].map((setback, i) => ({ street: !i, streetWidth: i ? null : 14, setback })), statedArea: null, north: 0, usage: 'residential', rules: { coverage: 60, far: null, maxFloors: 5, maxHeight: 18, groundHeight: 4, floorHeight: 3, areaPerParking: null, source: 'x', notes: '' } } })
  await page.reload()
  await page.getByRole('button', { name: 'ولّد 4 مقترحات' }).click()
  await expect(page.locator('.card')).toHaveCount(4)

  await page.getByLabel('مقارنة').nth(0).check(); await page.getByLabel('مقارنة').nth(1).check()
  await expect(page.getByRole('row', { name: /المساحة البيعية NSA/ })).toBeVisible()
  await page.getByRole('link', { name: 'أقصى استغلال للأرض' }).first().click()

  // 750 m² plot at 60% = 450 m² a floor, five floors
  await expect(figure(page, 'GFA')).toHaveText('2,250 m²')
  await expect(page.locator('.scene canvas')).toBeVisible()
  await expect.poll(() => drawn(page)).toBeGreaterThan(0.08)
  const parts = () => page.getByTestId('scene').getAttribute('data-parts').then(Number), before = await parts()
  await page.getByLabel('أدوار فوق الأرض').fill('7')
  await expect(figure(page, 'GFA')).toHaveText('3,150 m²'); await expect(figure(page, 'الارتفاع')).toHaveText('22 m')
  await expect(page.getByText('عدد الأدوار 7 أكبر من الحد 5.')).toBeVisible()
  await expect.poll(parts).toBeGreaterThan(before)
  await page.getByLabel('أدوار فوق الأرض').fill('4')
  await page.getByLabel('افتح دورًا').selectOption({ label: 'الدور 2' }); await expect.poll(parts).toBeLessThan(before)

  // another facade look changes the picture and no area
  await page.getByLabel('افتح دورًا').selectOption(''); const area = await figure(page, 'NSA').textContent(), old = await parts()
  await page.getByLabel('طراز الواجهة').selectOption({ label: 'طراز 9Hub' }); await expect.poll(parts).not.toBe(old); await expect(figure(page, 'NSA')).toHaveText(area!)
  // colours and materials belong to one style; the button brings its own look back
  const color = page.getByLabel('لون الشرائح الرأسية'), own = await color.inputValue(), back = page.getByRole('button', { name: 'ارجع لألوان الطراز' }); await expect(back).toBeDisabled()
  await color.fill('#aa3322'); await page.getByLabel('خامة الشرائح الرأسية').selectOption({ label: 'حجر' }); await expect(back).toBeEnabled()
  await page.getByRole('tab', { name: 'الواجهة' }).click(); await expect(page.locator('svg.canvas rect[fill="#aa3322"]').first()).toBeAttached(); await page.getByRole('tab', { name: 'ثلاثي الأبعاد' }).click()
  await page.getByLabel('طراز الواجهة').selectOption({ label: 'طراز وصال' }); await expect(color).toHaveValue(own); await page.getByLabel('طراز الواجهة').selectOption({ label: 'طراز 9Hub' }); await expect(color).toHaveValue('#aa3322')
  await back.click(); await expect(color).toHaveValue(own); await color.fill('#aa3322')

  // units of different sizes, and a smaller top floor; both change the figures at once
  await page.getByLabel('كل وحدة بمساحة مختلفة', { exact: true }).check(); const first = await page.getByLabel('المطلوب (م²) 1', { exact: true }).inputValue()
  await page.getByLabel('المطلوب (م²) 1', { exact: true }).fill(String(Number(first) + 25)); await expect(page.locator('.mixes td.num').first()).not.toHaveText(first + ' m²')
  await page.getByLabel('كل وحدة بمساحة مختلفة', { exact: true }).uncheck()
  await page.getByRole('button', { name: 'أضف أدوارًا مختلفة' }).click(); await expect(figure(page, 'GFA')).toHaveText('1,620 m²') // 3 floors of 450 and one of 270
  await page.getByRole('button', { name: 'حذف المجموعة' }).click(); await expect(figure(page, 'GFA')).toHaveText('1,800 m²')

  // edit the shape by hand: drag one corner of the plan
  await page.getByRole('button', { name: 'عدّل الشكل يدويًا' }).click()
  const corner = page.getByRole('button', { name: /^الركن 1,/ }); await corner.scrollIntoViewIfNeeded()
  const box = (await corner.boundingBox())!, gfa = await figure(page, 'GFA').textContent()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + 60, box.y - 40, { steps: 5 }); await page.mouse.up()
  await expect(figure(page, 'GFA')).not.toHaveText(gfa!)
  await page.getByRole('button', { name: 'عد إلى الشكل التلقائي' }).click()
  await expect(figure(page, 'GFA')).toHaveText('1,800 m²')
  await page.getByRole('tab', { name: 'الواجهة' }).click(); await expect(page.getByRole('img', { name: /^الواجهة/ })).toBeVisible()
  // the plan by hand: move a wall, a core, split a room, remove a door, add and remove a corridor and a unit
  await page.getByRole('tab', { name: 'المسقط' }).click()
  const name = (r: RegExp) => page.getByRole('button', { name: r }), unit1 = async () => (await page.locator('svg.canvas text', { hasText: 'وحدة 1' }).textContent())!, count = await figure(page, 'الوحدات').textContent()
  const wall = name(/^حائط بين الوحدتين/).first(), was = await unit1(); await wall.scrollIntoViewIfNeeded(); const w = (await wall.boundingBox())!
  await page.mouse.move(w.x + w.width / 2, w.y + w.height / 2); await page.mouse.down(); await page.mouse.move(w.x + w.width / 2 + 30, w.y + w.height / 2, { steps: 5 }); await page.mouse.up(); await expect.poll(unit1).not.toBe(was)
  const core = name(/^سلم ومصاعد 1,/), before2 = (await core.boundingBox())!; await core.focus(); for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowRight'); await expect.poll(async () => Math.round((await core.boundingBox())!.x - before2.x)).toBeGreaterThan(3)
  await name(/^أضف ممرًا/).click(); await name(/^احذف الممر الإضافي 1/).click(); await name(/^أضف سلمًا/).click(); await name(/^احذف السلم 2/).click()
  await name(/^أضف وحدة/).click(); await expect(figure(page, 'الوحدات')).not.toHaveText(count!); await name(/^وحدة 1$/).press('Enter'); await name(/^احذف الوحدة/).click(); await expect(figure(page, 'الوحدات')).toHaveText(count!)
  // shafts leave the sellable area; removing them brings it back
  const sold = await figure(page, 'المساحة البيعية NSA').textContent(); await name(/^ضع المناور تلقائيًا/).click(); await expect(figure(page, 'المساحة البيعية NSA')).not.toHaveText(sold!); await expect(name(/^منور 1,/)).toBeVisible()
  while (await name(/^احذف المنور/).count()) await name(/^احذف المنور/).first().click()
  await expect(figure(page, 'المساحة البيعية NSA')).toHaveText(sold!); await name(/^أضف منورًا/).click(); await page.getByLabel('العرض (م) 1').fill('3')
  const shaft = name(/^منور 1,/), before3 = (await shaft.boundingBox())!; await shaft.focus(); for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowRight'); await expect.poll(async () => Math.round((await shaft.boundingBox())!.x - before3.x)).toBeGreaterThan(3)
  await name(/^احذف المنور 1/).click()
  await name(/^وحدة 1$/).press('Enter'); await name(/^عدّل الغرف/).click()
  const walls = name(/^حائط بين غرفتين/), rooms = await walls.count(), doors = await name(/^حذف الباب/).count()
  await name(/^صالة,/).press('Enter'); await name(/^أضف حائطًا بالطول/).click(); await expect(walls).toHaveCount(rooms + 1); await name(/^احذف الغرفة/).click(); await expect(walls).toHaveCount(rooms)
  await name(/^حذف الباب 1$/).press('Enter'); await expect(name(/^حذف الباب/)).toHaveCount(doors - 1); await name(/^أضف بابًا/).click(); await name(/^ضع بابًا في الحائط 1$/).press('Enter'); await expect(name(/^حذف الباب/)).toHaveCount(doors)
  await page.getByRole('button', { name: 'حفظ', exact: true }).click()
  await expect(page.getByText('الإصدار 2.')).toBeVisible()
  for (const [button, mark] of [['تنزيل DXF لأوتوكاد', 'MMG-UNIT'], ['تنزيل IFC لريفيت', 'IFCSPACE']]) { const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: button }).click()]); expect(readFileSync(await file.path(), 'utf8')).toContain(mark) }
  await page.getByRole('tab', { name: 'الإصدارات' }).click(); await expect(page.getByText('أدوار فوق الأرض: 5 ← 4')).toBeVisible(); await expect(page.getByText('ألوان وخامات الواجهة').first()).toBeVisible()
  const link = page.url()

  await as('fin'); await page.goto(link); await page.reload()
  await page.getByRole('tab', { name: 'المالية' }).click()
  await expect(page.getByText('لن يظهر الربح قبل إدخال:')).toBeVisible()
  for (const [k, v] of [['ثمن الأرض', '1000000'], ['إنشاء المتر فوق الأرض', '1000'], ['تشطيب المتر البيعي', '0'], ['احتياطي (%)', '0'], ['تصميم وتراخيص (%)', '0'], ['تسويق (% من الإيراد)', '0'], ['تكاليف أخرى', '0'], ['سعر متر الوحدات', '5000']]) await page.getByLabel(k, { exact: true }).fill(v)
  await expect(figure(page, 'إجمالي التكلفة')).toHaveText(/^2,(799,9..|800,0..) EGP$/)
  await expect(page.getByText('يظهر التدفق بعد إدخال:')).toBeVisible()
  for (const [k, v] of [['سداد الأرض على (شهر)', '1'], ['بداية التنفيذ (شهر رقم)', '2'], ['مدة التنفيذ (شهر)', '10'], ['بداية البيع (شهر رقم)', '12'], ['مدة البيع (شهر)', '1'], ['مقدم العميل (%)', '60'], ['دفعة الاستلام (%)', '50'], ['تقسيط الباقي على (شهر)', '6']]) await page.getByLabel(k).fill(v)
  await expect(page.getByText('أكثر من 100%')).toBeVisible(); await expect(page.getByRole('button', { name: 'حفظ الأرقام المالية' })).toBeDisabled()
  await page.getByLabel('دفعة الاستلام (%)').fill('10')
  await expect(figure(page, 'أقصى تمويل مطلوب')).toHaveText(/^2,(799,9..|800,0..) EGP الشهر 11$/); await expect(figure(page, 'يغطي المشروع نفسه من')).toHaveText('الشهر 12')
  await page.getByRole('button', { name: 'حفظ الأرقام المالية' }).click()
  await page.reload(); await page.getByRole('tab', { name: 'المالية' }).click(); await expect(page.getByLabel('دفعة الاستلام (%)')).toHaveValue('10')

  await as('pm'); await page.goto(link); await page.reload()
  await page.getByRole('tab', { name: 'المراجعة' }).click(); await page.getByRole('button', { name: 'أرسل للمراجعة' }).click()
  await expect(page.getByText('قيد المراجعة ولا يمكن')).toBeVisible(); await expect(page.getByLabel('أدوار فوق الأرض')).toBeDisabled()
  // delete a design and bring it back
  await page.goto('/#designs/' + id); await page.reload(); await expect(page.locator('.card')).toHaveCount(4); page.on('dialog', d => d.accept())
  await page.getByRole('button', { name: /^حذف/ }).last().click(); await expect(page.locator('.card')).toHaveCount(3); await page.getByText('المحذوفات (1)').click(); await page.getByRole('button', { name: /^استرجاع/ }).click(); await expect(page.locator('.card')).toHaveCount(4)
  await as('ceo'); await page.goto(link); await page.reload()
  await page.getByRole('tab', { name: 'المراجعة' }).click(); await page.getByRole('button', { name: 'سجل القرار' }).click()
  await expect(page.locator('h1 .tag')).toHaveText('معتمد')

  for (const width of [360, 1366]) { await page.setViewportSize({ width, height: 800 }); for (const tab of ['ثلاثي الأبعاد', 'المسقط', 'المالية', 'الإصدارات']) { await page.getByRole('tab', { name: tab }).click(); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${tab} at ${width}`).toBe(true) } }
  expect(errors).toEqual([])
})
