import assert from 'node:assert/strict'
import { agreeable } from '../src/ai/people.ts'
import { standin } from '../src/ai/standin.ts'
import { balances } from '../src/books.ts'
import { Db } from '../src/db.ts'
import { logIsIntact } from '../src/desk.ts'
import type { Chaos } from '../src/engine.ts'
import { profits } from '../src/stock.ts'
import { drive, outsiders, setup, type Drive } from '../src/system.ts'
import { oracle } from '../exam/oracle.ts'
import type { World } from '../src/world/build.ts'

export async function play(w: World, extra: Partial<Drive> = {}, db?: Db) {
  db ??= await Db.open()
  await db.wipe(); await setup(db, w)
  const out = await outsiders()
  const { crashes } = await drive({ world: w, db, out, ai: standin(w), desk: agreeable, ...extra })
  return { db, out: out as Awaited<ReturnType<typeof outsiders>>, crashes }
}

/** Everything that must be true at the end of any quarter, crashed or not. */
export async function audit(db: Db, out: Awaited<ReturnType<typeof outsiders>>, w: World) {
  const b = await balances(db), sum = async (sql: string) => Number((await db.query(sql))[0]!.v ?? 0)
  assert.equal(Object.values(b).reduce((a, x) => a + x, 0), 0, 'the books balance')
  assert.deepEqual(await db.query(`select id, error from runs where status in ('stuck', 'ready')`), [], 'no work is stuck')
  for (const k of ['owed for goods, not billed', 'owed for freight, not billed', 'owed for duty, not billed', 'paid by customers, not shipped']) assert.equal(b[k] ?? 0, 0, k)

  const o = oracle(w), mine = new Map((await profits(db)).map(p => [p.order, p]))
  assert.equal(mine.size, o.profit.size, 'every order has a profit')
  for (const [id, v] of o.profit) assert.equal(mine.get(id)!.profit, v, `profit of ${id}`)
  assert.equal(b.inventory, o.inventory, 'stock is worth what the units on the shelf cost')
  assert.equal(b['damaged goods'] ?? 0, o.damaged, 'damaged goods')
  assert.equal(-(b.sales ?? 0) - (b.returns ?? 0) - b['cost of goods sold']! - (b['damaged goods'] ?? 0) - b['parcel cost']! - b['store fees']!, [...o.profit.values()].reduce((a, x) => a + x, 0), 'the profit of all orders is the profit in the books')

  assert.equal(await sum('select count(*) as v from (select lot from holdings h join lots l on l.id = h.lot group by lot, units having sum(hi - lo) <> units) x'), 0, 'no unit is lost or doubled')
  assert.equal(-(b['owed to suppliers'] ?? 0), await sum(`select sum(usd) as v from payments where status <> 'paid'`), 'what we owe is what we have not paid')
  assert.equal(out.bank.lines.filter(l => l.text.startsWith('TRANSFER')).length, await sum(`select count(*) as v from payments where status = 'paid'`), 'nobody was paid twice')
  assert.equal(b.bank ?? 0, out.bank.lines.reduce((a, l) => a + l.amount, 0), 'our bank account agrees with the bank')
  assert.deepEqual(out.accounting.balances(), b, 'the accounting app has the same books')

  const erp = new Map((await out.erp.list()).map(p => [p.sku, p]))
  const shelf = new Map((await db.query(`select l.sku, sum(hi - lo)::int as n from holdings h join lots l on l.id = h.lot where state = 'stock' group by l.sku`)).map(r => [r.sku, r.n]))
  for (const p of await out.store.list()) {
    const e = erp.get(p.sku)!
    assert.deepEqual([e.price, e.stock, e.name], [p.price, shelf.get(p.sku) ?? 0, out.erp.nameFor(p.title)], `${p.sku} is the same in both systems`)
    assert.equal(p.stock, e.stock)
  }
  const receipts = await out.erp.receipts()
  assert.equal(new Set(receipts.map(r => r.ref + r.sku)).size, receipts.length, 'the ERP has each delivery once')
  assert.ok(await logIsIntact(db), 'the log is intact')
}
export const quiet: Chaos = { point() {} }
