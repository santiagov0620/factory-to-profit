// Where every unit is and what it really cost.
//
// A lot is one product in one delivery. Its units are numbered 0..n, and a holding says who has units lo..hi: the warehouse,
// a customer's order, or the bin. The real freight and duty often arrive weeks later, when part of the lot is already sold.
// Because each sold unit keeps its number, a late bill corrects the profit of the exact orders that took those units.
import { accrued, post } from './books.ts'
import type { Q } from './db.ts'
import { slice } from './money.ts'

export type CostKind = 'goods' | 'freight' | 'duty'
const holder = { stock: 'inventory', sold: 'cost of goods sold', damaged: 'damaged goods' } as const

export async function addLot(q: Q, lot: { id: string; sku: string; shipment: string; po: string | null; units: number; at: string }) {
  await q.query('insert into lots(id, sku, shipment, po, units, at) values($1, $2, $3, $4, $5, $6)', [lot.id, lot.sku, lot.shipment, lot.po, lot.units, lot.at])
  await q.query(`insert into holdings(lot, lo, hi, state) values($1, 0, $2, 'stock')`, [lot.id, lot.units])
}

/** Sets one part of a lot's cost and moves the difference to whoever holds the units now. A second real bill adds to the first: only an estimate is replaced. */
export async function setCost(q: Q, entry: string, at: string, lot: string, kind: CostKind, amount: number, estimate: boolean, doc: string | null) {
  const [l] = await q.query('select l.units, coalesce(c.total, 0) as total, c.estimate from lots l left join lot_costs c on c.lot = l.id and c.kind = $2 where l.id = $1 for update of l', [lot, kind]), total = !estimate && l!.estimate === false ? l!.total + amount : amount
  await q.query(`insert into lot_costs(lot, kind, total, estimate, doc) values($1, $2, $3, $4, $5)
    on conflict(lot, kind) do update set total = excluded.total, estimate = excluded.estimate, doc = excluded.doc`, [lot, kind, total, estimate, doc])
  if (total === l!.total) return
  const moved = { stock: 0, sold: 0, damaged: 0 }
  for (const h of await q.query('select lo, hi, state, order_id from holdings where lot = $1 order by lo', [lot])) {
    const d = slice(total, l!.units, h.lo, h.hi) - slice(l!.total, l!.units, h.lo, h.hi)
    moved[h.state as keyof typeof moved] += d
    if (d && h.order_id) await q.query('insert into cost_changes(order_id, doc, kind, amount, at) values($1, $2, $3, $4, $5)', [h.order_id, doc ?? '', kind, d, at])
  }
  await post(q, `${entry}/${lot}/${kind}`, at, `${estimate ? 'Expected' : 'Real'} ${kind} cost of ${lot}`, doc ?? lot,
    [[holder.stock, moved.stock], [holder.sold, moved.sold], [holder.damaged, moved.damaged], [accrued[kind], l!.total - total]])
}

const costOf = async (q: Q, lot: string, lo: number, hi: number) => {
  const rows = await q.query('select c.total, l.units from lot_costs c join lots l on l.id = c.lot where c.lot = $1', [lot])
  return rows.reduce((a, r) => a + slice(r.total, r.units, lo, hi), 0)
}

/** Takes the oldest units for an order. Returns their cost as known today. */
export async function take(q: Q, order: string, sku: string, units: number): Promise<number> {
  let need = units, cost = 0
  for (const h of await q.query(`select h.* from holdings h join lots l on l.id = h.lot where l.sku = $1 and h.state = 'stock' order by l.at, l.id, h.lo limit $2 for update of h`, [sku, units])) {
    if (!need) break
    const n = Math.min(need, h.hi - h.lo)
    if (n === h.hi - h.lo) await q.query(`update holdings set state = 'sold', order_id = $2 where id = $1`, [h.id, order])
    else {
      await q.query('update holdings set lo = $2 where id = $1', [h.id, h.lo + n])
      await q.query(`insert into holdings(lot, lo, hi, state, order_id) values($1, $2, $3, 'sold', $4)`, [h.lot, h.lo, h.lo + n, order])
    }
    cost += await costOf(q, h.lot, h.lo, h.lo + n)
    need -= n
  }
  if (need) throw new Error(`${order} needs ${need} more of ${sku} than the warehouse has`)
  return cost
}

/** A customer sends one unit back. It keeps its number, so it keeps its cost. */
export async function giveBack(q: Q, order: string, sku: string, condition: 'resale' | 'damaged'): Promise<number> {
  const [h] = await q.query(`select h.* from holdings h join lots l on l.id = h.lot where h.order_id = $1 and l.sku = $2 and h.state = 'sold' order by l.at desc, l.id desc, h.hi desc limit 1 for update of h`, [order, sku])
  if (!h) throw new Error(`${order} has no ${sku} to return`)
  if (h.hi - h.lo === 1) await q.query('delete from holdings where id = $1', [h.id])
  else await q.query('update holdings set hi = hi - 1 where id = $1', [h.id])
  await q.query('insert into holdings(lot, lo, hi, state, order_id) values($1, $2, $3, $4, $5)', [h.lot, h.hi - 1, h.hi, condition === 'resale' ? 'stock' : 'damaged', condition === 'resale' ? null : order])
  return costOf(q, h.lot, h.hi - 1, h.hi)
}

export interface Profit { order: string; revenue: number; refunded: number; goods: number; freight: number; duty: number; fee: number; parcel: number; profit: number; estimate: boolean }

/** Real profit per shipped order, from the units each one holds. Goods returned damaged stay as a cost of their order. */
export async function profits(q: Q, orders?: string[]): Promise<Profit[]> {
  const rows = await q.query(
    `select o.id, o.revenue, o.refunded, o.fee, o.shipping_cost, c.kind, c.estimate,
       sum(trunc(c.total::numeric * h.hi / l.units) - trunc(c.total::numeric * h.lo / l.units))::int as cost
     from orders o left join holdings h on h.order_id = o.id left join lots l on l.id = h.lot left join lot_costs c on c.lot = l.id
     where o.shipped_at is not null and ($1::text[] is null or o.id = any($1)) group by o.id, c.kind, c.estimate order by o.id`, [orders ?? null])
  const out = new Map<string, Profit>()
  for (const r of rows) {
    const p = out.get(r.id) ?? { order: r.id, revenue: r.revenue, refunded: r.refunded, goods: 0, freight: 0, duty: 0, fee: r.fee, parcel: r.shipping_cost, profit: 0, estimate: false }
    if (r.kind) { p[r.kind as CostKind] += r.cost; p.estimate ||= r.estimate }
    p.profit = p.revenue - p.refunded - p.goods - p.freight - p.duty - p.fee - p.parcel
    out.set(r.id, p)
  }
  return [...out.values()]
}
