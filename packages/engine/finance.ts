// Feasibility. Each result line keeps its quantity and rate, so every total can be opened and checked.
import type { FinanceInput } from '@mmg/schema'
import type { Areas } from './building.ts'

export type MoneyKey = keyof FinanceInput['values']
export type Line = { key: MoneyKey; quantity: number; rate: number | null; amount: number | null; basis: 'above' | 'basement' | 'sellable' | 'units' | 'shops' | 'spaces' | 'construction' | 'revenue' | 'once' }
export type FinanceResult = { lines: Line[]; missing: MoneyKey[]; construction: number | null; cost: number | null; revenue: number | null; profit: number | null; margin: number | null; returnOnCost: number | null; costPerBuilt: number | null; costPerSellable: number | null; estimates: MoneyKey[]; assumptions: MoneyKey[] }

const add = (l: Line[]) => l.some(x => x.amount === null) ? null : l.reduce((t, x) => t + x.amount!, 0)

export function feasibility(a: Areas, split: { units: number; shops: number }, input: FinanceInput): FinanceResult {
  const v = input.values
  // A rate matters only when there is something to multiply it by
  const line = (key: MoneyKey, quantity: number | null, basis: Line['basis'], percent = false): Line => ({ key, quantity: quantity ?? 0, rate: v[key], basis, amount: quantity === 0 ? 0 : quantity === null || v[key] === null ? null : quantity * v[key] / (percent ? 100 : 1) })
  const income = [line('priceUnit', split.units, 'units'), line('priceShop', split.shops, 'shops'), line('priceSpace', a.parking, 'spaces')]
  const revenue = add(income)
  const works = [line('buildAbove', a.gfa, 'above'), line('buildBelow', a.basement, 'basement'), line('finishing', a.nsa, 'sellable')], base = add(works)
  const reserve = line('contingency', base, 'construction', true)
  const costs = [line('land', 1, 'once'), ...works, reserve, line('design', base, 'construction', true), line('marketing', revenue, 'revenue', true), line('other', 1, 'once')]
  const cost = add(costs), construction = add([...works, reserve]), profit = cost === null || revenue === null ? null : revenue - cost
  const lines = [...income, ...costs], used = lines.filter(l => l.quantity > 0 || l.amount === null).map(l => l.key), per = (n: number | null, d: number) => n === null || !d ? null : n / d
  return {
    lines, missing: used.filter(k => v[k] === null), construction, cost, revenue, profit, margin: profit === null ? null : per(profit * 100, revenue!), returnOnCost: profit === null ? null : per(profit * 100, cost!),
    costPerBuilt: per(construction, a.bua), costPerSellable: per(cost, a.nsa),
    estimates: used.filter(k => v[k] !== null && input.sources[k] === 'estimate'), assumptions: used.filter(k => v[k] !== null && input.sources[k] === 'assumption'),
  }
}
