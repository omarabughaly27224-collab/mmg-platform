import { expect, type Page, test } from '@playwright/test'

const pass = 'Test-' + crypto.randomUUID()
const signIn = async (page: Page, email: string) => { await page.getByLabel('البريد الإلكتروني').fill(email); await page.getByLabel('كلمة المرور').fill(pass); await page.getByRole('button', { name: 'تسجيل الدخول' }).click() }

test('first run, users, projects, permissions and audit', async ({ page }) => {
  const errors: string[] = []
  page.on('console', m => m.type() === 'error' && !m.text().includes('401') && errors.push(m.text()))
  page.on('pageerror', e => errors.push(e.message))
  await page.goto('/')
  await page.getByLabel('الاسم').fill('مدير الاختبار')
  await page.getByLabel('البريد الإلكتروني').fill('admin@test.example')
  await page.getByLabel('كلمة المرور').fill(pass)
  await page.getByRole('button', { name: 'إنشاء الحساب' }).click()
  await expect(page.getByText('لا توجد مشروعات بعد.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'مشروع جديد' })).toHaveCount(0) // an administrator does not edit projects

  await page.getByRole('link', { name: 'المستخدمون' }).click()
  for (const [name, email, role] of [['مدير مشروع', 'pm@test.example', 'مدير مشروعات'], ['قارئ', 'reader@test.example', 'مستخدم للاطلاع فقط']]) {
    await page.getByRole('button', { name: 'مستخدم جديد' }).click()
    const d = page.getByRole('dialog')
    await d.getByLabel('الاسم').fill(name); await d.getByLabel('البريد الإلكتروني').fill(email)
    await d.getByLabel('الدور').selectOption({ label: role }); await d.getByLabel('كلمة المرور الأولى').fill(pass)
    await d.getByRole('button', { name: 'حفظ' }).click()
    await expect(page.getByRole('cell', { name: email })).toBeVisible()
  }
  await page.getByRole('button', { name: 'تسجيل الخروج' }).click()

  await signIn(page, 'pm@test.example')
  await expect(page.getByRole('link', { name: 'المستخدمون' })).toHaveCount(0)
  await page.getByRole('button', { name: 'مشروع جديد' }).click()
  const d = page.getByRole('dialog')
  await d.getByLabel('الاسم').fill('مشروع اختبار'); await d.getByLabel('الكود').fill('tst1')
  await d.getByRole('button', { name: 'حفظ' }).click()
  await expect(page.getByRole('cell', { name: 'TST1' })).toBeVisible()
  await page.getByRole('button', { name: 'تعديل مشروع اختبار' }).click()
  await d.getByLabel('المرحلة').selectOption({ label: 'تنفيذ' }); await d.getByRole('button', { name: 'حفظ' }).click()
  await expect(page.getByRole('cell', { name: 'تنفيذ' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('cell', { name: 'تنفيذ' })).toBeVisible()
  await page.getByRole('button', { name: 'تسجيل الخروج' }).click()

  await signIn(page, 'reader@test.example')
  await expect(page.getByRole('cell', { name: 'TST1' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'تعديل مشروع اختبار' })).toHaveCount(0)
  await page.getByRole('button', { name: 'تسجيل الخروج' }).click()

  await signIn(page, 'admin@test.example')
  await page.getByRole('link', { name: 'سجل النشاط' }).click()
  await expect(page.getByRole('row', { name: /pm@test\.example.*مشروع: مشروع اختبار/ })).toHaveCount(2)
  await page.getByRole('button', { name: 'English' }).click()
  await expect(page.getByRole('heading', { name: 'Audit trail' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.dir)).toBe('ltr')
  for (const width of [360, 1366]) {
    await page.setViewportSize({ width, height: 760 })
    for (const h of ['projects', 'users', 'roles', 'audit', 'settings']) {
      await page.goto('/#' + h)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${h} at ${width}`).toBe(true)
    }
  }
  expect(errors).toEqual([])
})
