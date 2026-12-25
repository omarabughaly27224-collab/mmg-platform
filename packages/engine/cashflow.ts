// Spreads the feasibility totals over months. It adds no money: the last running balance equals the profit.
import type { Schedule } from '@mmg/schema'
import type { FinanceResult, MoneyKey } from './finance.ts'

export type Month = { month: number; income: number; spending: number; balance: number }
export type CashFlow = { months: Month[]; peak: number; peakMonth: number; payback: number | null; handover: number; presentValue: number | null }

/** null until every amount and date is known, apart from the discount rate, which only the present value needs */
export function cashFlow(r: FinanceResult, s: Schedule): CashFlow | null {
  const { landMonths, startMonth, buildMonths, salesStart, salesMonths, down, atHandover, instalmentMonths, discount } = s
  if (r.profit === null || landMonths === null || startMonth === null || buildMonths === null || salesStart === null || salesMonths === null || down === null || atHandover === null || instalmentMonths === null || down + atHandover > 100) return null
  const handover = startMonth + buildMonths, income: number[] = [], spending: number[] = []
  /** Pays `amount` in equal parts over `count` months */
  const spread = (to: number[], amount: number, from: number, count: number) => { for (let i = 0; i < count; i++) to[from + i] = (to[from + i] ?? 0) + amount / count }
  const cost = (...keys: MoneyKey[]) => r.lines.filter(l => keys.includes(l.key)).reduce((t, l) => t + l.amount!, 0)
  spread(spending, cost('land'), 0, landMonths)
  spread(spending, cost('design'), 0, Math.max(1, startMonth))
  spread(spending, cost('buildAbove', 'buildBelow', 'finishing', 'contingency', 'other'), startMonth, buildMonths)
  spread(spending, cost('marketing'), salesStart, salesMonths)
  const monthly = r.revenue! / salesMonths, rest = 100 - down - atHandover
  for (let m = salesStart; m < salesStart + salesMonths; m++) {
    spread(income, monthly * down / 100, m, 1)
    spread(income, monthly * atHandover / 100, Math.max(m, handover), 1)
    if (rest) spread(income, monthly * rest / 100, m + 1, instalmentMonths)
  }
  let balance = 0
  const months = Array.from({ length: Math.max(income.length, spending.length) }, (_, month): Month => ({ month, income: income[month] ?? 0, spending: spending[month] ?? 0, balance: balance += (income[month] ?? 0) - (spending[month] ?? 0) }))
  const peak = Math.min(0, ...months.map(m => m.balance)), lastShort = months.findLastIndex(m => m.balance < -0.005)
  return {
    months, peak, peakMonth: Math.max(0, months.findIndex(m => m.balance === peak)), handover, payback: lastShort === months.length - 1 ? null : lastShort + 1,
    presentValue: discount === null ? null : months.reduce((t, m) => t + (m.income - m.spending) / (1 + discount / 100) ** (m.month / 12), 0),
  }
}
