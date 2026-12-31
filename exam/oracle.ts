// A second calculation of the same quarter, written without any of the engine's code. It gives every single unit its own
// row and walks through time. If the engine and this file disagree by one cent, the tests fail.
import type { World } from '../src/world/build.ts'
import { duty, products } from '../src/world/catalog.ts'

interface Unit { sku: string; cost: number; where: 'stock' | 'sold' | 'damaged'; order: string | null }
export interface Books { profit: Map<string, number>; inventory: number; damaged: number; units: Map<string, number>; billed: number }

const P = new Map(products.map(p => [p.sku, p]))
const usd = (cents: number, rate: number) => Math.round((cents * rate) / 1e6)
/** Hands out whole cents: everybody gets the floor, and the largest remainders get the rest. */
function deal(total: number, w: number[]): number[] {
  const all = w.reduce((a, b) => a + b, 0), exact = w.map(x => (total * x) / all), out = exact.map(Math.floor)
  const order = w.map((_, i) => i).sort((a, b) => (total * w[b]!) % all - (total * w[a]!) % all || a - b)
  for (let i = 0, left = total - out.reduce((a, b) => a + b, 0); i < left; i++) out[order[i]!]!++
  return out
}
const perUnit = (total: number, n: number) => Array.from({ length: n }, (_, k) => Math.floor((total * (k + 1)) / n) - Math.floor((total * k) / n))

/** `payable` and `parts` say what each document was finally worth, so the same code can price any set of decisions. */
export function oracle(w: World, payable: Map<string, number> = new Map(w.truth.map(t => [t.doc, t.payable]))): Books {
  const rate = (c: string, d: string) => (c === 'USD' ? 1e6 : w.rates[d]!)
  const shelf = new Map<string, Unit[]>(), all: Unit[] = [], units = new Map<string, number>()
  const add = (sku: string, us: Unit[]) => { shelf.set(sku, [...(shelf.get(sku) ?? []), ...us]); all.push(...us) }
  for (const o of w.opening) add(o.sku, perUnit(o.cost, o.units).map(cost => ({ sku: o.sku, cost, where: 'stock', order: null })))
  const worth = (doc: string) => payable.get(doc) ?? 0
  let billed = 0

  // What each delivery really cost, product by product.
  const lotCost = new Map<string, number>()
  for (const b of w.bookings) {
    const scan = w.events.find(e => e.type === 'scan' && e.container === b.id)
    if (scan?.type !== 'scan') continue
    const got = scan.lines.filter(l => l.units > 0).map(l => ({ ...l, po: w.pos.find(p => b.pos.includes(p.id) && p.lines.some(x => x.sku === l.sku))! })).sort((a, c) => (a.sku < c.sku ? -1 : 1))
    const cost = new Map(got.map(l => [l.sku, [0, 0, 0]])), agreed = (l: (typeof got)[number]) => l.units * l.po.lines.find(x => x.sku === l.sku)!.price
    for (const t of w.truth) {
      const v = worth(t.doc)
      if (!v) continue
      if (t.kind === 'invoice' && b.pos.includes(t.ref)) {
        const mine = got.filter(l => l.po.id === t.ref), money = usd(v, rate(t.currency, t.bill!.date)); billed += money
        const full = v === t.billed, line = (l: (typeof got)[number]) => t.bill!.lines.find(x => x.sku === l.sku)?.amount ?? 0
        const extra = full ? v - t.bill!.lines.reduce((a, x) => a + x.amount, 0) : 0, first = t.bill!.lines.find(x => x.sku)!.sku
        deal(money, mine.map(l => (full && t.case !== 'clean' ? line(l) + (l.sku === first ? extra : 0) : agreed(l)))).forEach((c, i) => (cost.get(mine[i]!.sku)![0] = c))
      }
      if (t.ref !== b.id) continue
      billed += v
      if (t.kind === 'freight_bill') deal(v, got.map(l => l.units * P.get(l.sku)!.volume)).forEach((c, i) => (cost.get(got[i]!.sku)![1] = c))
      else {
        const codes = [...new Set(got.map(l => P.get(l.sku)!.hs))].sort(), order = w.pos.filter(p => b.pos.includes(p.id))
        const value = (hs: string) => order.reduce((a, p) => a + p.lines.filter(x => P.get(x.sku)!.hs === hs).reduce((c, x) => c + usd(x.qty * x.price, rate(p.currency, b.sailed)), 0), 0)
        const owed = deal(v, codes.map(hs => Math.round((value(hs) * duty[hs]!) / 10000)))
        codes.forEach((hs, k) => { const mine = got.filter(l => P.get(l.sku)!.hs === hs); deal(owed[k]!, mine.map(agreed)).forEach((c, i) => (cost.get(mine[i]!.sku)![2] = c)) })
      }
    }
    for (const l of got) { const c = cost.get(l.sku)!; lotCost.set(`${b.id}/${l.sku}`, c.reduce((a, x) => a + x, 0)); const parts = c.map(x => perUnit(x, l.units)); units.set(`${b.id}/${l.sku}`, l.units); (scan as any)[l.sku] = parts[0]!.map((x, i) => x + parts[1]![i]! + parts[2]![i]!) }
  }

  const profit = new Map<string, number>()
  for (const e of w.events) {
    if (e.type === 'scan') for (const l of e.lines) if (l.units) add(l.sku, (e as any)[l.sku].map((cost: number) => ({ sku: l.sku, cost, where: 'stock', order: null })))
    if (e.type === 'order') profit.set(e.order.id, (profit.get(e.order.id) ?? 0) + e.order.lines.reduce((a, l) => a + l.units * l.price, 0) + e.order.shippingCharged - e.order.fee)
    if (e.type === 'shipped') {
      profit.set(e.order, (profit.get(e.order) ?? 0) - e.cost)
      for (const l of e.lines) for (let i = 0; i < l.units; i++) { const u = shelf.get(l.sku)!.find(u => u.where === 'stock')!; u.where = 'sold'; u.order = e.order; profit.set(e.order, profit.get(e.order)! - u.cost) }
    }
    if (e.type === 'refund') {
      const u = shelf.get(e.sku)!.findLast(u => u.order === e.order && u.where === 'sold')!
      profit.set(e.order, profit.get(e.order)! - e.amount + (e.condition === 'resale' ? u.cost : 0))
      if (e.condition === 'resale') { u.where = 'stock'; u.order = null } else u.where = 'damaged'
    }
  }
  const total = (s: Unit['where']) => all.filter(u => u.where === s).reduce((a, u) => a + u.cost, 0)
  return { profit, inventory: total('stock'), damaged: total('damaged'), units: lotCost, billed }
}
