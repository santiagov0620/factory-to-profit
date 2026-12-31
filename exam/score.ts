// Compares what the system did with what really happened, in counts and in dollars.
import type { InvoiceReading } from '../src/check.ts'
import type { Db } from '../src/db.ts'
import { cents } from '../src/money.ts'
import { profits } from '../src/stock.ts'
import type { Truth, World } from '../src/world/build.ts'
import { oracle } from './oracle.ts'

const agreed = new Set(['clean', 'price_up_agreed', 'extra_fee_agreed', 'surcharge_agreed'])
export const isMistake = (t: Truth) => !agreed.has(t.case)

/** Two actions are the same answer when they come to the same money and none of them is a call to the supplier. */
export const goodCall = (t: Truth, action: string, payable: number | null) => action === t.action || (action !== 'hold' && t.action !== 'hold' && payable === t.payable)

export interface Score {
  papers: number; readRight: number; readWrong: string[]; readAgain: number; unreadable: number
  mistakes: number; caught: number; missed: string[]; goodPapers: number; agreedChanges: number; falseStops: string[]
  suggestions: number; right: number; wrong: string[]; lowered: number
  billed: number; owed: number; overpaid: number; underpaid: number
  orders: number; ordersExact: number; profitTrue: number; profitError: number
}

export async function score(db: Db, w: World): Promise<Score> {
  const docs = new Map((await db.query('select d.*, x.proposal, x.id as case_id from documents d left join exceptions x on x.ref = d.id')).map(d => [d.id, d]))
  const again = new Set((await db.query(`select run from steps where name = 'read it again'`)).map(r => r.run.slice(9)))
  const rate = (t: Truth) => (t.currency === 'USD' ? 1 : w.rates[t.bill!.date]! / 1e6)
  const s: Score = { papers: 0, readRight: 0, readWrong: [], readAgain: again.size, unreadable: 0, mistakes: 0, caught: 0, missed: [], goodPapers: 0, agreedChanges: 0, falseStops: [], suggestions: 0, right: 0, wrong: [], lowered: 0, billed: 0, owed: 0, overpaid: 0, underpaid: 0, orders: 0, ordersExact: 0, profitTrue: 0, profitError: 0 }
  for (const t of w.truth) {
    const d = docs.get(t.doc)!
    s.papers++
    if (!d.reading) s.unreadable++
    else if (readRight(t, d.reading)) s.readRight++
    else s.readWrong.push(t.doc)
    if (isMistake(t)) { s.mistakes++; if (d.case_id) s.caught++; else s.missed.push(`${t.doc} ${t.case}`) }
    else if (t.case === 'clean') { s.goodPapers++; if (d.case_id) s.falseStops.push(t.doc) }
    else s.agreedChanges++
    if (d.proposal) { s.suggestions++; if (d.proposal.note) s.lowered++; if (goodCall(t, d.proposal.action, d.payable)) s.right++; else s.wrong.push(`${t.doc} ${t.case}: said ${d.proposal.action}, right was ${t.action}`) }
    const usd = (v: number) => Math.round(v * rate(t)), diff = usd((d.payable ?? 0) - t.payable)
    s.billed += usd(t.billed); s.owed += usd(t.payable)
    if (diff > 0) s.overpaid += diff; else s.underpaid -= diff
  }
  const o = oracle(w), mine = new Map((await profits(db)).map(p => [p.order, p.profit]))
  for (const [id, v] of o.profit) { s.orders++; const e = Math.abs((mine.get(id) ?? 0) - v); if (!e) s.ordersExact++; s.profitError += e; s.profitTrue += v }
  return s
}

/** A product left blank is an honest question for a person, so it does not count as read wrong. */
function readRight(t: Truth, r: any): boolean {
  if (cents(r.total) !== t.billed) return false
  if (t.kind !== 'invoice') return r.shipment === t.ref
  const b = t.bill!, x = r as InvoiceReading, units = (l: InvoiceReading['lines'][number]) => l.count * (l.unit === 'dozen' ? 12 : l.unit === 'carton' ? l.per_carton! : 1)
  return x.order === t.ref && x.currency === b.currency && x.date === b.date && x.bank === b.bank && x.lines.length === b.lines.length && x.charges.length === b.charges.length
    && x.lines.every((l, i) => (l.sku === null || l.sku === b.lines[i]!.sku) && units(l) === b.lines[i]!.qty && cents(l.amount) === b.lines[i]!.amount)
}
