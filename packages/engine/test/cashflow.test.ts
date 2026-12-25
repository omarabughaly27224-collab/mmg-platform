import { emptyFinance, emptySchedule, scheduleInput, type Schedule } from '@mmg/schema'
import { expect, test } from 'vitest'
import { type Areas, cashFlow, feasibility } from '../index.ts'

const areas = { gfa: 100, basement: 0, bua: 100, nsa: 100, parking: 0 } as Areas
// Revenue 1200; land 100, construction 600, design 5% = 30, marketing 5% = 60. Profit 410
const money = feasibility(areas, { units: 100, shops: 0 }, { ...emptyFinance(), values: { ...emptyFinance().values, land: 100, buildAbove: 6, finishing: 0, contingency: 0, design: 5, marketing: 5, other: 0, priceUnit: 12 } })
const plan: Schedule = { landMonths: 1, startMonth: 3, buildMonths: 6, salesStart: 3, salesMonths: 2, down: 25, atHandover: 15, instalmentMonths: 10, discount: null }

test('month by month, as worked out by hand', () => {
  const c = cashFlow(money, plan)!, round = (n: number) => Math.round(n * 1e6) / 1e6
  expect(c.months.map(m => round(m.spending))).toEqual([110, 10, 10, 130, 130, 100, 100, 100, 100, 0, 0, 0, 0, 0, 0])
  expect(c.months.map(m => round(m.income))).toEqual([0, 0, 0, 150, 186, 72, 72, 72, 72, 252, 72, 72, 72, 72, 36])
  expect(c.months.map(m => round(m.balance))).toEqual([-110, -120, -130, -110, -54, -82, -110, -138, -166, 86, 158, 230, 302, 374, 410])
  expect(c).toMatchObject({ peakMonth: 8, payback: 9, handover: 9, presentValue: null }); expect(c.peak).toBeCloseTo(-166, 6)
})
test('timing never creates or loses money', () => {
  for (const over of [{}, { salesStart: 20, salesMonths: 30 }, { down: 100, atHandover: 0 }, { down: 0, atHandover: 100 }, { startMonth: 0, landMonths: 24 }, { instalmentMonths: 96, down: 10, atHandover: 0 }] as Partial<Schedule>[]) {
    const c = cashFlow(money, { ...plan, ...over, discount: 0 })!, sum = (k: 'income' | 'spending') => c.months.reduce((t, m) => t + m[k], 0)
    expect(sum('income')).toBeCloseTo(1200, 6); expect(sum('spending')).toBeCloseTo(790, 6); expect(c.months.at(-1)!.balance).toBeCloseTo(410, 6); expect(c.presentValue).toBeCloseTo(410, 6)
  }
})
test('present value falls as the rate rises, and a loss never pays back', () => {
  const at = (discount: number) => cashFlow(money, { ...plan, discount })!.presentValue!
  expect(at(10)).toBeLessThan(410); expect(at(30)).toBeLessThan(at(10))
  // one payment of 100 now and 121 after two years is worth nothing at 10%
  const two = feasibility({ ...areas, gfa: 0 }, { units: 1, shops: 0 }, { ...emptyFinance(), values: { ...emptyFinance().values, land: 100, finishing: 0, contingency: 0, design: 0, marketing: 0, other: 0, priceUnit: 121 } })
  expect(cashFlow(two, { ...plan, salesStart: 24, salesMonths: 1, down: 100, atHandover: 0, discount: 10 })!.presentValue).toBeCloseTo(0, 6)
  const loss = feasibility(areas, { units: 100, shops: 0 }, { ...emptyFinance(), values: { ...emptyFinance().values, land: 100, buildAbove: 60, finishing: 0, contingency: 0, design: 0, marketing: 0, other: 0, priceUnit: 12 } })
  expect(cashFlow(loss, plan)!.payback).toBeNull()
})
test('nothing is shown until it is known, and impossible payments are refused', () => {
  expect(cashFlow(money, emptySchedule())).toBeNull(); expect(cashFlow({ ...money, profit: null }, plan)).toBeNull(); expect(cashFlow(money, { ...plan, down: 90 })).toBeNull()
  expect(scheduleInput.safeParse({ ...plan, down: 90 }).success).toBe(false); expect(scheduleInput.safeParse(emptySchedule()).success).toBe(true); expect(scheduleInput.safeParse({ ...plan, buildMonths: 1.5 }).success).toBe(false)
})
