// Faults that a review found after the exams. Each test failed before its fix.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { balances } from '../src/books.ts'
import { Db } from '../src/db.ts'
import { decide } from '../src/desk.ts'
import { Engine } from '../src/engine.ts'
import { flows } from '../src/flows.ts'
import { outsiders, receive, setup } from '../src/system.ts'
import { build, WEEKS } from '../src/world/build.ts'

const m = (c: number) => (c / 100).toFixed(2)

/** One delivery on the shelf, and papers that are read exactly as written. */
async function desk() {
  const w = build(3, WEEKS) as any, db = await Db.open(), out = await outsiders()
  await setup(db, w)
  const t = { now: '2026-08-01T10:00' }, readings: Record<string, any> = {}
  const ai: any = { read: async (p: any) => structuredClone(readings[p.id]), investigate: async () => null }
  const work = async (now = t.now) => { t.now = now; await new Engine(db, { now: () => t.now }, flows(ai, out)).drain() }
  const b = w.bookings[0], pos = w.pos.filter((p: any) => p.container === b.id), po = pos[0]
  await receive(db, { id: 'SCAN', at: t.now, type: 'scan', container: b.id, lines: pos.flatMap((p: any) => p.lines.map((l: any) => ({ sku: l.sku, units: l.qty }))) } as any)
  await work()
  const paper = async (id: string, kind: string, r: any, at = t.now) => {
    const text = [`Paper ${r.number} date ${r.date} ref ${r.order ?? r.shipment} size ${r.size ?? ''} account ${r.bank ?? ''}`]
    for (const x of [...(r.lines ?? []), ...(r.charges ?? [])]) { text.push(x.label ? `${x.label}  ${x.amount}` : `${x.text}  ${x.count}  ${x.amount}`); x.at = text.length }
    readings[id] = r
    await receive(db, { id: `EV-${id}`, at, type: 'document', doc: { id, kind, from: 'Sender', text: [...text, `Total ${r.total}`] } } as any)
  }
  const [s] = await db.query('select bank from suppliers where id = $1', [po.factory])
  const invoice = (lines = po.lines, extra = {}) => ({ number: 'INV-1', date: b.sailed, order: po.id, currency: po.currency, bank: s!.bank, charges: [], total: m(lines.reduce((a: number, l: any) => a + l.qty * l.price, 0)), lines: lines.map((l: any) => ({ at: 0, sku: l.sku, text: l.sku, count: l.qty, unit: 'piece', per_carton: null, amount: m(l.qty * l.price) })), ...extra })
  const freight = (charges = b.quote, number = 'BM-1') => ({ number, date: '2026-08-01', shipment: b.id, size: b.size, charges: charges.map((c: any) => ({ at: 0, label: c.label, amount: m(c.amount) })), total: m(charges.reduce((a: number, c: any) => a + c.amount, 0)) })
  const paid = () => out.bank.lines.filter((l: any) => l.text.startsWith('TRANSFER')).length
  return { db, work, paper, invoice, freight, paid, po, quote: b.quote, at: () => t.now, cases: () => db.query('select * from exceptions order by id') }
}
const LATER = '2026-12-01T10:00'

test('a line printed twice stops the bill, on invoices and on freight', async () => {
  const x = await desk()
  await x.paper('DOC-1', 'invoice', x.invoice([x.po.lines[0], ...x.po.lines]))
  await x.paper('DOC-2', 'freight_bill', x.freight([x.quote[0], ...x.quote]))
  await x.work(); await x.work(LATER)
  assert.deepEqual((await x.cases()).map(c => c.findings.some((f: any) => f.code === 'repeated')), [true, true])
  assert.equal(x.paid(), 0)
})

test('a duplicate that is handled first does not let the original be paid too', async () => {
  const x = await desk()
  await x.paper('DOC-2', 'invoice', x.invoice(), '2026-08-01T10:00'); await x.work()
  await x.paper('DOC-1', 'invoice', x.invoice(), '2026-08-01T09:59'); await x.work()
  await x.work(LATER)
  assert.equal(x.paid(), 1)
  assert.equal((await x.cases()).length, 1)
})

test('one bill that cannot be handled does not stop the others', async () => {
  const x = await desk()
  await x.paper('DOC-1', 'invoice', x.invoice(undefined, { currency: 'GBP' }))
  await x.paper('DOC-2', 'freight_bill', x.freight())
  await x.work(); await x.work(LATER)
  assert.equal(x.paid(), 1)
  assert.equal((await x.db.query(`select 1 from runs where status = 'stuck'`)).length, 1)
})

test('a bill takes only answers for bills, and nobody goes over their limit', async () => {
  const x = await desk()
  await x.paper('DOC-1', 'invoice', x.invoice(x.po.lines.map((l: any) => ({ ...l, price: l.price * 10 })))); await x.work()
  for (const action of ['pay_matched', 'wait', 'release'] as const) await assert.rejects(decide(x.db, x.at(), 'CASE-DOC-1', 'Dana', { action }), action)
  await x.work(LATER)
  assert.equal(x.paid(), 0)
})

test('a bill on hold is paid when a person who may pay it lets it go, and only once', async () => {
  const x = await desk()
  await x.paper('DOC-1', 'invoice', x.invoice(x.po.lines.map((l: any) => ({ ...l, price: l.price * 10 })))); await x.work()
  const [owner] = await x.db.query(`select name from people where role = 'owner'`)
  await decide(x.db, x.at(), 'CASE-DOC-1', 'Dana', { action: 'hold' }); await x.work(LATER)
  assert.equal(x.paid(), 0)
  await assert.rejects(decide(x.db, x.at(), 'CASE-DOC-1', 'Dana', { action: 'release' }))
  await decide(x.db, x.at(), 'CASE-DOC-1', owner!.name, { action: 'release' }); await x.work(); await x.work('2026-12-20T10:00')
  assert.equal(x.paid(), 1)
  await assert.rejects(decide(x.db, x.at(), 'CASE-DOC-1', owner!.name, { action: 'release' }))
})

test('a second real freight bill adds to the cost, and does not replace the first', async () => {
  const x = await desk(), cost = async () => Number((await x.db.query(`select sum(total) as v from lot_costs where kind = 'freight'`))[0]!.v)
  await x.paper('DOC-1', 'freight_bill', x.freight()); await x.work()
  const first = await cost()
  await x.paper('DOC-2', 'freight_bill', x.freight([{ label: 'Port storage', amount: 15000 }], 'BM-2')); await x.work()
  const [owner] = await x.db.query(`select name from people where role = 'owner'`)
  await decide(x.db, x.at(), 'CASE-DOC-2', owner!.name, { action: 'pay_billed' }); await x.work()
  assert.equal(await cost(), first + 15000)
  assert.equal((await balances(x.db))['owed for freight, not billed'] ?? 0, 0)
})
