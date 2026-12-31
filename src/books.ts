// Double-entry books. Positive is debit, negative is credit, and every entry adds up to zero.
import type { Q } from './db.ts'

export type Account =
  | 'bank' | 'store balance' | 'inventory' | 'refunds due from customs'
  | 'owed for goods, not billed' | 'owed for freight, not billed' | 'owed for duty, not billed' | 'owed to suppliers' | 'owed for parcels' | 'paid by customers, not shipped' | 'opening equity'
  | 'sales' | 'returns' | 'cost of goods sold' | 'damaged goods' | 'parcel cost' | 'store fees' | 'bank fees' | 'paid without goods' | 'exchange difference'

export const accrued = { goods: 'owed for goods, not billed', freight: 'owed for freight, not billed', duty: 'owed for duty, not billed' } as const

/** Saves an entry once. The same id twice changes nothing. */
export async function post(q: Q, id: string, at: string, memo: string, ref: string, lines: [Account, number][]) {
  const net = new Map<string, number>()
  for (const [a, v] of lines) net.set(a, (net.get(a) ?? 0) + v)
  const real = [...net].filter(([, v]) => v !== 0)
  if (!real.length) return
  const made = await q.query('insert into entries(id, at, memo, ref) values($1, $2, $3, $4) on conflict do nothing returning id', [id, at, memo, ref])
  if (!made.length) return
  await q.query('insert into entry_lines(entry, account, amount) select $1, * from unnest($2::text[], $3::bigint[])', [id, real.map(x => x[0]), real.map(x => x[1])])
}

export async function balances(q: Q): Promise<Record<string, number>> {
  const rows = await q.query('select account, sum(amount)::bigint as v from entry_lines group by account order by account')
  return Object.fromEntries(rows.map(r => [r.account, Number(r.v)]))
}
