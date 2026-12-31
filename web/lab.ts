// One lamp, one delivery, ten customers. The visitor changes the invoice and the real engine runs the whole story again.
import { balances } from '../src/books.ts'
import type { Db } from '../src/db.ts'
import { decide, type Decision } from '../src/desk.ts'
import { standin } from '../src/ai/standin.ts'
import { toUsd } from '../src/money.ts'
import { profits } from '../src/stock.ts'
import { drive, outsiders, setup } from '../src/system.ts'
import { NewErp } from '../src/systems.ts'
import { billOf, factory, lamp, ORDERED, SKU, type Change } from './bill.ts'
import type { Booking, Event, Po, Truth, World } from '../src/world/build.ts'
import { duty } from '../src/world/catalog.ts'
import { customsText, freightText, invoiceText, type Bill } from '../src/world/paper.ts'

export function labWorld(c: Change): World {
  const box = 'QMHU-318842-6', quote = [{ label: 'Ocean freight 2 pallets', amount: 41000 }, { label: 'Terminal handling', amount: 9500 }, { label: 'Delivery to warehouse', amount: 17500 }], freight = 68000
  const po: Po = { id: 'PO-4107', factory: 'F3', date: '2026-05-02', currency: 'USD', container: box, lines: [{ sku: SKU, qty: ORDERED, price: lamp.cost }] }
  const booking: Booking = { id: box, factory: 'F3', size: '2 pallets', sailed: '2026-06-12', arrives: '2026-07-03', quote, pos: [po.id] }
  const events: Event[] = [], truth: Truth[] = []
  const paper = (id: string, kind: Truth['kind'], from: string, at: string, text: string[], ref: string, amount: number, bill?: Bill) => {
    events.push({ id: `EV-${id}`, at, type: 'document', doc: { id, kind, from, text } })
    truth.push({ doc: id, kind, ref, case: 'clean', action: 'pay_billed', billed: amount, payable: amount, currency: 'USD', ...(bill ? { bill } : {}) })
  }
  const bill = billOf(c), value = ORDERED * lamp.cost, rate = duty[lamp.hs]!
  paper('INVOICE', 'invoice', factory.name, '2026-06-13T10:00', invoiceText(factory, bill), po.id, bill.total, bill)
  if (c.twice) { const b = { ...bill, number: 'QW26-3341', date: '2026-06-22' }; paper('INVOICE-2', 'invoice', factory.name, '2026-06-22T10:00', invoiceText(factory, b), po.id, b.total, b) }
  events.push({ id: 'SCAN', at: '2026-07-05T09:00', type: 'scan', container: box, lines: [{ sku: SKU, units: ORDERED }] })
  const d = Math.round((value * rate) / 10000)
  paper('CUSTOMS', 'customs_entry', 'Dockside Customs Brokers', '2026-07-06T11:00', customsText('E-440192', '2026-07-04', box, [{ hs: lamp.hs, value, rate, duty: d }], d), box, d)
  paper('FREIGHT', 'freight_bill', 'Blue Meridian Forwarding', '2026-07-19T12:00', freightText('BM-70215', '2026-07-19', box, '2 pallets', factory.port, quote, freight), box, freight)
  for (let i = 0; i < 10; i++) {
    const id = `S-${10021 + i * 7}`, day = String(7 + i * 2).padStart(2, '0'), fee = Math.round(lamp.price * 0.029) + 30
    events.push({ id: `EV-${id}`, at: `2026-07-${day}T10:00`, type: 'order', order: { id, at: `2026-07-${day}T10:00`, lines: [{ sku: SKU, units: 1, price: lamp.price }], shippingCharged: 0, fee, country: 'US' } })
    events.push({ id: `EV-${id}-SHIP`, at: `2026-07-${day}T10:40`, type: 'shipped', order: id, lines: [{ sku: SKU, units: 1 }], cost: 840 })
  }
  events.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1))
  const rates: Record<string, number> = { '2026-06-01': toUsd(1_128_000, 1_000_000) }
  return { seed: 0, start: '2026-06-01T00:00', end: '2026-08-10T00:00', rates, pos: [po], bookings: [booking], opening: [], events, truth }
}

export interface LabCase { id: string; doc: string; findings: string[]; atRisk: number }
export interface LabResult {
  /** Filled when the engine stops and waits for the visitor. */ waiting: LabCase | null
  bills: { doc: string; status: string; billed: number; payable: number | null; paidOn: string | null; bank: string | null }[]
  one: { revenue: number; goods: number; freight: number; duty: number; fee: number; parcel: number; profit: number } | null
  sold: number; inventory: number; balanced: boolean; entries: number; ms: number
}
/** `answers` holds what the visitor decided so far, one decision per stopped bill. */
export async function runLab(db: Db, c: Change, answers: Record<string, Decision>): Promise<LabResult> {
  const t = performance.now(), w = labWorld(c)
  await db.wipe(); await setup(db, w)
  const ai = standin(w)
  let waiting: LabCase | null = null
  await drive({
    world: w, db, out: await outsiders(new NewErp([lamp])), nights: false, ai: { read: ai.read, investigate: async () => null },
    desk: async (db, now) => {
      for (const x of await db.query(`select * from exceptions where status = 'open' order by at, id`)) {
        const a = answers[x.ref]
        if (a) await decide(db, now, x.id, 'Ines', a); else waiting ??= { id: x.id, doc: x.ref, findings: x.findings.map((f: any) => f.text), atRisk: x.at_risk }
      }
    },
  })
  const p = await profits(db), one = p.at(-1) ?? null, b = await balances(db)
  return {
    waiting, sold: p.length, one, inventory: b.inventory ?? 0, balanced: Object.values(b).reduce((a, x) => a + x, 0) === 0, entries: (await db.query('select count(*)::int as n from entries'))[0]!.n,
    bills: (await db.query(`select d.id, d.status, d.billed, d.payable, p.bank, (select at from entries where id = 'paid/' || d.id) as paid from documents d left join payments p on p.doc = d.id order by d.at`)).map(d => ({ doc: d.id, status: d.status, billed: d.billed, payable: d.payable, paidOn: d.paid, bank: d.bank })),
    ms: Math.round(performance.now() - t),
  }
}
