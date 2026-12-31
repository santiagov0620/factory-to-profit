// Plays both quarters with their saved answers and keeps what the page needs: a few orders with every paper behind them,
// all the bills that were stopped, and the numbers a clean run of the plug demo must end with.
import { existsSync, readFileSync } from 'node:fs'
import { brain, remember } from '../src/ai/brain.ts'
import { agreeable } from '../src/ai/people.ts'
import { standin } from '../src/ai/standin.ts'
import { balances } from '../src/books.ts'
import type { CustomsReading, InvoiceReading } from '../src/check.ts'
import { Db } from '../src/db.ts'
import { show, slice } from '../src/money.ts'
import { profits } from '../src/stock.ts'
import { drive, outsiders, setup } from '../src/system.ts'
import { build } from '../src/world/build.ts'
import { nameOf } from '../src/world/paper.ts'
import { ending, PLUG } from './plug.ts'

export interface Trail { title: string; from: string; lines: string[]; at: number | null; says: string }
export interface Piece { kind: 'goods' | 'freight' | 'duty' | 'fee' | 'parcel' | 'profit'; label: string; amount: number; trail: Trail | null }
export interface OrderStory { id: string; product: string; day: string; paid: number; pieces: Piece[]; late: { day: string; before: number; after: number; what: string } | null }
export interface CaseStory { doc: string; kind: string; from: string; ref: string; lines: string[]; at: number[]; findings: string[]; said: string | null; why: string | null; proof: { from: string; text: string }[]; right: string; ok: boolean; billed: number; paid: number; currency: string }
export interface Story { quarter: string; orders: OrderStory[]; cases: CaseStory[]; result: any; scans: any; books: Record<string, number>; plug: { books: string; steps: number }; units: number }

const long = (t: string) => new Date(t.slice(0, 10) + 'T00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' })

export async function story(): Promise<Story> {
  const read = (f: string) => { const u = new URL(`../exam/${f}.json`, import.meta.url); return existsSync(u) ? JSON.parse(readFileSync(u, 'utf8')) : null }
  /** A quarter as it went with the saved answers of the model. */
  const quarter = async (which: 'dev' | 'exam') => {
    const result = read(`results/${which}`), w = build(result.seed), db = await Db.open()
    await setup(db, w); await drive({ world: w, db, out: await outsiders(), ai: brain(remember(read(`answers/${which}`))), desk: agreeable })
    return { result, w, db, docs: new Map((await db.query('select * from documents')).map(d => [d.id, d])) }
  }
  // The orders come from the practice quarter, where a freight bill arrived late and changed some of them. The bills come from the exam.
  const { db, docs } = await quarter('dev'), sat = await quarter('exam')

  const all = await profits(db), orders: OrderStory[] = []
  const taken = new Set<string>()
  const changes = await db.query('select order_id, doc, sum(amount)::int as v, max(at) as at from cost_changes group by order_id, doc order by order_id')
  const rows = await db.query(`select o.id, o.at, l.sku, h.lot, h.lo, h.hi, t.units, t.shipment, t.po from orders o join order_lines l on l.order_id = o.id join holdings h on h.order_id = o.id join lots t on t.id = h.lot and t.sku = l.sku
    where o.id in (select order_id from order_lines group by order_id having count(*) = 1 and sum(units) = 1) and h.state = 'sold' and t.shipment <> 'OPENING' and o.refunded = 0 order by o.id`)
  const good = rows.filter(r => { const c = changes.filter(c => c.order_id === r.id); return c.length && Math.max(...c.map(c => Math.abs(c.v))) >= 5 })
  for (const r of [...good, ...rows]) {
    if (orders.length === 6) break
    const product = nameOf(r.sku)
    if (taken.has(r.sku) || (orders.length < 3 && taken.has(r.shipment))) continue
    const p = all.find(p => p.order === r.id)!
    if (p.profit < 0) continue
    const costs = new Map((await db.query('select * from lot_costs where lot = $1', [r.lot])).map(c => [c.kind, c]))
    if ([...costs.values()].some(c => !docs.has(c.doc))) continue
    taken.add(r.sku); taken.add(r.shipment)
    const trail = (kind: 'goods' | 'freight' | 'duty'): Trail => {
      const c = costs.get(kind)!, d = docs.get(c.doc)!, unit = slice(c.total, r.units, r.lo, r.hi), name = product.toLowerCase()
      const share = `${show(c.total)} for the ${r.units} we counted. This customer got number ${r.lo + 1}, which carries ${show(unit)}.`
      if (kind === 'goods') { const l = (d.reading as InvoiceReading).lines.find(x => x.sku === r.sku); return { title: `Invoice ${d.reading.number}`, from: d.sender, lines: d.text, at: l?.at ?? null, says: `The factory calls it "${l?.text}". ${d.currency === 'EUR' ? 'In dollars that day it comes to' : 'It comes to'} ${share}` } }
      if (kind === 'freight') return { title: `Freight bill ${d.reading.number}`, from: d.sender, lines: d.text, at: d.text.findIndex((l: string) => l.startsWith('Total due')) + 1, says: `We owe ${show(d.payable)} for the whole delivery. Each product pays for the space it took: ${share}` }
      const l = (d.reading as CustomsReading).lines.find(x => x.code === hsOf(r.sku))
      return { title: `Customs entry ${d.reading.number}`, from: d.sender, lines: d.text, at: l?.at ?? null, says: `Code ${l?.code} is the one for this ${name}. Its share of the duty is ${share}` }
    }
    const last = changes.filter(c => c.order_id === r.id).sort((a, b) => Math.abs(b.v) - Math.abs(a.v))[0]
    orders.push({
      id: r.id, product, day: long(r.at), paid: p.revenue,
      pieces: [
        { kind: 'goods', label: 'The factory', amount: p.goods, trail: trail('goods') }, { kind: 'freight', label: 'The trip to us', amount: p.freight, trail: trail('freight') }, { kind: 'duty', label: 'Customs duty', amount: p.duty, trail: trail('duty') },
        { kind: 'fee', label: 'Store fee', amount: p.fee, trail: null }, { kind: 'parcel', label: 'The parcel', amount: p.parcel, trail: null }, { kind: 'profit', label: 'What is left', amount: p.profit, trail: null },
      ],
      late: last ? { day: long(last.at), before: p.profit + last.v, after: p.profit, what: { invoice: 'the invoice', freight_bill: 'the freight bill', customs_entry: 'the customs entry' }[docs.get(last.doc)!.kind as string]! } : null,
    })
  }

  const cases: CaseStory[] = [], said = new Map(sat.w.events.flatMap(e => (e.type === 'message' ? [[e.message.id, e.message] as const] : [])))
  for (const x of await sat.db.query(`select * from exceptions where kind in ('invoice', 'freight_bill', 'customs_entry') order by at, id`)) {
    const d = sat.docs.get(x.ref)!, t = sat.w.truth.find(t => t.doc === x.ref)!
    cases.push({ doc: d.id, kind: d.kind, from: d.sender, ref: d.ref ?? t.ref, lines: d.text, at: x.findings.flatMap((f: any) => (f.at ? [f.at] : [])), findings: x.findings.map((f: any) => f.text), said: x.proposal?.action ?? null, why: x.proposal?.why ?? null,
      proof: (x.proposal?.proof ?? []).flatMap((id: string) => (said.has(id) ? [{ from: said.get(id)!.from, text: said.get(id)!.text }] : [])), right: t.action, ok: !!x.proposal && goodCall(t, x.proposal.action, d.payable), billed: d.billed ?? t.billed, paid: d.payable ?? 0, currency: t.currency })
  }
  const pw = build(PLUG.seed, PLUG.plan), pdb = await Db.open(), pout = await outsiders()
  await setup(pdb, pw); await drive({ world: pw, db: pdb, out: pout, ai: standin(pw), desk: agreeable })
  return { quarter: 'exam', orders, cases, result: sat.result, scans: { before: read('results/scans-before'), after: read('results/scans'), fresh: read('results/fresh') }, books: await balances(db), plug: await ending(pdb), units: (await db.query('select sum(units)::int as n from lots'))[0]!.n }
}
import { goodCall } from '../exam/score.ts'
import { productBySku } from '../src/world/catalog.ts'
const hsOf = (sku: string) => productBySku.get(sku)!.hs
