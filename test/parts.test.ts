import assert from 'node:assert/strict'
import { test } from 'node:test'
import { guard, type Ai } from '../src/ai/ai.ts'
import { agreeable } from '../src/ai/people.ts'
import { post } from '../src/books.ts'
import { proof, type InvoiceReading } from '../src/check.ts'
import { Db } from '../src/db.ts'
import { fits, looksLike, near, unblur } from '../src/blur.ts'
import { decide, log, logIsIntact } from '../src/desk.ts'
import { allocate, cents, slice, toUsd } from '../src/money.ts'
import { rng } from '../src/rng.ts'
import { flows } from '../src/flows.ts'
import { Engine, start } from '../src/engine.ts'
import { drive, outsiders, setup } from '../src/system.ts'
import { build, WEEKS } from '../src/world/build.ts'
import { standin } from '../src/ai/standin.ts'

test('splitting money never loses or invents a cent', () => {
  const R = rng(1)
  for (let i = 0; i < 2000; i++) {
    const total = R.int(-500000, 500000), w = Array.from({ length: R.int(1, 8) }, () => R.int(0, 900)); w[0]! += 1
    assert.equal(allocate(total, w).reduce((a, b) => a + b, 0), total)
    const n = R.int(2, 300), a = R.int(0, n), b = R.int(a, n)
    assert.equal(slice(total, n, 0, a) + slice(total, n, a, b) + slice(total, n, b, n), total)
  }
  assert.equal(toUsd(100, 1_128_350), 113)
  for (const bad of ['1,234.50', '12.345', '', '1e3', '$5']) assert.throws(() => cents(bad), bad)
})

test('a reading is refused when its numbers are not on the page', () => {
  const w = build(3, WEEKS), e = w.events.find(e => e.type === 'document' && e.doc.kind === 'freight_bill')!
  if (e.type !== 'document') throw new Error()
  const at = e.doc.text.findIndex(l => l.startsWith('Terminal')) + 1
  const r = { number: 'BM-1', date: '2026-07-10', shipment: 'QMHU-000000-0', size: '2 pallets', total: '999999.00', charges: [{ at, label: 'Terminal handling', amount: '96.00' }] }
  assert.equal(proof('freight_bill', r, e.doc.text).length, 4)
})

test('a damaged number needs a second witness', () => {
  assert.equal(unblur('SURAHI 1G8  S,74  964,32'), 'SURAHI 168  5,74  964,32')
  assert.ok(looksLike('TR33-OOO6', 'TR33-0006')); assert.ok(!looksLike('TR33-0007', 'TR33-0006'))
  assert.ok(fits('total 1,0##.20', '105120')); assert.ok(fits('total 105.20', '105120')); assert.ok(!fits('total 1,061.20', '105120')); assert.ok(!fits('total ########', '105120'))
  assert.ok(near('Ocean freigh 2 pallets', 'Ocean freight 2 pallets')); assert.ok(!near('2 pallets', '4 pallets')); assert.ok(!near('Terminal handling', 'Export handling'))
  const page = ['Freight invoice BM-1', 'Container QMHU-000000-0  (2 pallets)', 'Ocean freight      4##.00', 'Terminal handling   95.00', 'Total due USD      505.00']
  const r = (freight: string, total = '505.00') => ({ number: 'BM-1', date: '2026-07-10', shipment: 'QMHU-000000-0', size: '2 pallets', total, charges: [{ at: 3, label: 'Ocean freight', amount: freight }, { at: 4, label: 'Terminal handling', amount: '95.00' }] })
  assert.deepEqual(proof('freight_bill', r('410.00'), page), [])
  assert.equal(proof('freight_bill', r('420.00'), page).length, 1, 'it fits the stain and the page does not add up')
  assert.equal(proof('freight_bill', r('510.00'), page).length, 1, 'it does not fit the stain')
})

test('an entry that does not balance is refused by the database, and saved lines are frozen', async () => {
  const db = await Db.open()
  await assert.rejects(db.tx(q => post(q, 'a', '2026-07-01T00:00', '', '', [['bank', 100], ['sales', -99]])), /does not balance/)
  await db.tx(q => post(q, 'b', '2026-07-01T00:00', '', '', [['bank', 100], ['sales', -100]]))
  await assert.rejects(db.query('update entry_lines set amount = 1'), /cannot be changed/)
  await log(db, 't', 'Ana', 'x', 'y'); await log(db, 't', 'Ana', 'z', 'y')
  assert.ok(await logIsIntact(db))
  await db.pg.exec('alter table audit disable trigger frozen'); await db.query(`update audit set actor = 'Eve' where n = 1`)
  assert.equal(await logIsIntact(db), false)
})

test('nobody can decide more than their role allows', async () => {
  const w = build(3, WEEKS), db = await Db.open(), now = '2026-07-01T00:00'
  await setup(db, w)
  const add = (id: string, risk: number, code: string) => db.query(`insert into exceptions(id, at, kind, ref, run, findings, at_risk) values($1, $2, 'invoice', $1, 'r', $3, $4)`, [id, now, JSON.stringify([{ code, text: '' }]), risk])
  await add('big', 900000, 'price'); await add('bank', 10, 'bank account')
  await assert.rejects(decide(db, now, 'big', 'Dana', { action: 'pay_billed' }), /can decide up to/)
  await assert.rejects(decide(db, now, 'bank', 'Marcus', { action: 'pay_matched' }), /Only the owner/)
  await decide(db, now, 'big', 'Marcus', { action: 'pay_billed' })
  await assert.rejects(decide(db, now, 'big', 'Ines', { action: 'reject' }), /already decided/)
})

test('the AI cannot talk us into paying more without a yes from our side', async () => {
  const db = await Db.open(), say = (id: string, from: string) => db.query('insert into messages values($1, $2, $3, $4, $5, $6)', [id, 'PO-1', 't', from, 'x', 'ok'])
  await say('ours', 'Dana Whitlock, Quillmoor Home'); await say('theirs', 'Export desk, Some Factory')
  const file = { ref: 'PO-1' } as any, idea = (proof: string[]) => ({ action: 'pay_billed' as const, why: '', proof })
  assert.equal((await guard(db, idea(['ours']), file)).proposal.action, 'pay_billed')
  for (const p of [[], ['theirs'], ['invented']]) assert.equal((await guard(db, idea(p), file)).proposal.action, 'pay_matched')
  assert.equal((await guard(db, idea(['ours']), { ref: 'PO-2' } as any)).proposal.action, 'pay_matched')
})

test('a strange product name is asked once and then remembered', async () => {
  const w = build(11), db = await Db.open(), known = standin(w)
  const strange = w.truth.filter(t => t.case === 'clean' && t.bill).map(t => t.bill!.lines[0]!).find((l, _, all) => all.filter(x => x.alias === l.alias).length > 1)!
  const ai: Ai = {
    async read(p, bad) { const r = await known.read(p, bad); if (p.kind === 'invoice') for (const l of (r as InvoiceReading).lines) if (l.sku === strange.sku) l.sku = null; return r },
    async investigate(f, look) { const l = f.kind === 'invoice' ? (f.reading as InvoiceReading).lines.find(x => x.sku === null) : undefined; return { ...(await known.investigate(f, look))!, names: l ? [{ at: l.at, sku: strange.sku! }] : [] } },
  }
  await setup(db, w); await drive({ world: w, db, out: await outsiders(), ai, desk: agreeable })
  const stops = (await db.query(`select * from exceptions where kind = 'invoice' order by at`)).filter(x => x.findings.some((f: any) => f.code === 'unknown item' && f.text.includes(strange.alias)))
  assert.ok(w.truth.filter(t => t.bill?.lines.some(l => l.sku === strange.sku)).length > 1)
  assert.equal(stops.length, 1, 'only the first bill stopped for its name')
  assert.equal((await db.query('select * from known_names')).length, 1)
})

test('two systems that people keep editing end up the same', async () => {
  const w = build(3, WEEKS), db = await Db.open(), out = await outsiders(), R = rng(4)
  await setup(db, w)
  const engine = new Engine(db, { now: () => '2026-07-01T00:00' }, flows(standin(w), out)), skus = ['MUG-SPK-350', 'LMP-TBL-ARC', 'GLS-CAR-1L']
  let clashes = 0
  for (let round = 0; round < 25; round++) {
    for (let i = R.int(0, 4); i > 0; i--) { const sku = R.pick(skus), price = R.int(10, 99) * 100; if (R.chance(0.5)) out.store.edit(sku, { price }); else await out.erp.edit(sku, 'price', String(price), '2026-07-01T00:00') }
    const want = new Map((await out.erp.list()).map(p => [p.sku, p.price]))
    await start(db, `sync/${round}`, 'sync', {}); await engine.drain()
    for (const x of await db.query(`select * from exceptions where status = 'open'`)) { clashes++; await decide(db, 't', x.id, 'Dana', { action: 'keep_erp' }); await engine.drain(); await start(db, `sync/${round}/again`, 'sync', {}); await engine.drain(); assert.equal(out.store.products.get(x.ref)!.price, want.get(x.ref)) }
    for (const p of await out.erp.list()) assert.equal(p.price, out.store.products.get(p.sku)!.price, `${p.sku} in round ${round}`)
  }
  assert.ok(clashes > 3, `${clashes} clashes`)
})
