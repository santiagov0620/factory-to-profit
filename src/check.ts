// Code decides. These checks compare what the AI read with what we ordered, received and agreed.
// No model is asked whether two numbers are the same.
import { fits, looksLike, near, unblur } from './blur.ts'
import { cents, show, toUsd } from './money.ts'
import { nameOf } from './world/paper.ts'

export interface InvoiceReading {
  number: string; date: string; order: string; currency: string; bank: string; total: string
  lines: { at: number; sku: string | null; text: string; count: number; unit: 'piece' | 'dozen' | 'carton'; per_carton: number | null; amount: string }[]
  charges: { at: number; label: string; amount: string }[]
}
export interface FreightReading { number: string; date: string; shipment: string; size: string; charges: { at: number; label: string; amount: string }[]; total: string }
export interface CustomsReading { number: string; date: string; shipment: string; lines: { at: number; code: string; value: string; rate: string; duty: string }[]; total: string }
export type Reading = InvoiceReading | FreightReading | CustomsReading

export type FindingCode = 'price' | 'quantity' | 'unknown item' | 'extra charge' | 'total' | 'currency' | 'bank account' | 'repeated' | 'not ours' | 'size' | 'duty rate' | 'declared value' | 'unreadable'
export interface Finding { code: FindingCode; text: string; at?: number }
export interface Checked {
  findings: Finding[]
  /** In the currency we agreed. `billed` is what the paper asks for, `matched` is what our own records support. */
  billed: number; matched: number; currency: string; date: string; atRisk: number
  /** How each amount would be shared: product or duty code, to cents. */
  parts: { billed: Record<string, number>; matched: Record<string, number> }
}

/** Letters and digits only, so a missing space or dash does not make a new name. */
export const clean = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
const digits = (s: string) => s.replace(/\D/g, '').replace(/^0+/, '')
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)

/**
 * The AI must point at the line it read. If the number is not on that line, the reading is refused.
 * On a damaged page a number may be hard to see. Then it needs a second witness: what is left of it must fit, and the page must add up.
 */
export function proof(kind: string, r: any, text: string[]): string[] {
  const bad: string[] = [], line = (n: number) => text[n - 1] ?? ''
  const numbers = (l: string) => (l.match(/\d[\d.,]*/g) ?? []).map(digits)
  const on = (l: string, amount: string) => { const d = digits(String(cents(amount))); return numbers(l).includes(d) || numbers(unblur(l)).includes(d) }
  const weak: string[] = [], blurred = (l: string, amount: string) => fits(l, digits(String(cents(amount))))
  const has = (n: number, amount: string, what: string) => { if (!on(line(n), amount)) (blurred(line(n), amount) ? weak : bad).push(`${what} ${amount} is not on line ${n}`) }
  /** The same letters and digits in the same order, as a whole word. Spaces and dashes may differ. */
  const anywhere = (v: string, what: string) => { const c = clean(v); if (!c || (!new RegExp(`(?<![a-z0-9])${[...c].join('[^a-z0-9]*')}(?![a-z0-9])`).test(text.join('\n').toLowerCase()) && !text.join(' ').split(/\s+/).some(t => looksLike(t, v)))) bad.push(`${what} ${v} is not on the page`) }
  try {
    anywhere(r.number, 'number'); anywhere(kind === 'invoice' ? r.order : r.shipment, 'reference')
    if (!text.some(t => on(t, r.total))) (text.some(t => blurred(t, r.total)) ? weak : bad).push(`total ${r.total} is not on the page`)
    if (!/^\d{4}-\d\d-\d\d$/.test(r.date)) bad.push(`date ${r.date}`)
    if (kind === 'invoice') {
      anywhere(r.bank, 'account')
      for (const x of r.lines) { has(x.at, x.amount, 'amount'); if (!numbers(line(x.at)).includes(String(x.count)) && !fits(line(x.at), String(x.count))) bad.push(`count ${x.count} is not on line ${x.at}`); if (x.unit === 'carton' && !x.per_carton) bad.push(`line ${x.at} has cartons without their size`) }
    }
    if (kind === 'customs_entry') for (const x of r.lines) { has(x.at, x.value, 'value'); has(x.at, x.duty, 'duty'); if (!line(x.at).includes(x.code) && !unblur(line(x.at)).includes(x.code)) bad.push(`code ${x.code} is not on line ${x.at}`) }
    else for (const x of r.charges) has(x.at, x.amount, 'charge')
    const parts = kind === 'customs_entry' ? r.lines.map((x: any) => x.duty) : [...(r.lines ?? []), ...r.charges].map((x: any) => x.amount)
    const follows = kind !== 'customs_entry' || r.lines.every((x: any) => Math.abs(cents(x.duty) - (cents(x.value) * Number(x.rate)) / 100) <= 1)
    if (weak.length && !(follows && sum(parts.map(cents)) === cents(r.total))) bad.push(...weak)
  } catch (e) { bad.push((e as Error).message) }
  return bad
}

export interface InvoiceFacts {
  po: { id: string; currency: string; bank: string; lines: { sku: string; qty: number; price: number; received: number }[] } | null
  earlier: string | null; rate: number
}
export function checkInvoice(r: InvoiceReading, f: InvoiceFacts): Checked {
  const findings: Finding[] = [], add = (code: FindingCode, text: string, at?: number) => { findings.push(at ? { code, text, at } : { code, text }) }
  const billed = cents(r.total), c = r.currency
  if (!f.po) return { findings: [{ code: 'not ours', text: `We have no order ${r.order}.` }], billed, matched: 0, currency: c, date: r.date, atRisk: toUsd(billed, f.rate), parts: { billed: {}, matched: {} } }
  const po = f.po, parts = { billed: {} as Record<string, number>, matched: {} as Record<string, number> }
  if (f.earlier) add('repeated', `${f.earlier} already bills order ${po.id}.`)
  if (c !== po.currency) add('currency', `The order is in ${po.currency} and the invoice is in ${c}.`)
  if (!looksLike(r.bank, po.bank)) add('bank account', `The invoice asks for payment to ${r.bank}. The account we have on file is ${po.bank}.`)
  for (const [i, x] of r.lines.entries()) {
    if (x.sku && r.lines.findIndex(y => y.sku === x.sku) < i) add('repeated', `${nameOf(x.sku)} is billed on more than one line.`, x.at)
    const amount = cents(x.amount), units = x.count * (x.unit === 'dozen' ? 12 : x.unit === 'carton' ? x.per_carton! : 1), o = po.lines.find(l => l.sku === x.sku)
    if (!o) { add('unknown item', `"${x.text}" is not on order ${po.id}. It costs ${show(amount, c)}.`, x.at); parts.billed['?'] = (parts.billed['?'] ?? 0) + amount; continue }
    parts.billed[o.sku] = (parts.billed[o.sku] ?? 0) + amount
    if (amount !== o.price * units) add('price', `${nameOf(o.sku)}: ordered at ${show(o.price, po.currency)}, billed at ${show(Math.round(amount / units), c)}.`, x.at)
    if (units !== o.received) add('quantity', `${nameOf(o.sku)}: ${units} billed, ${o.received} received.`, x.at)
  }
  for (const o of po.lines) { parts.matched[o.sku] = o.price * o.received; if (o.received && !r.lines.some(x => x.sku === o.sku)) add('quantity', `${nameOf(o.sku)}: ${o.received} received, none billed.`) }
  for (const x of r.charges) add('extra charge', `"${x.label}" for ${show(cents(x.amount), c)} is not on the order.`, x.at)
  const lines = sum(r.lines.map(x => cents(x.amount))) + sum(r.charges.map(x => cents(x.amount)))
  if (lines !== billed) add('total', `The lines add up to ${show(lines, c)} and the total says ${show(billed, c)}.`)
  const extra = billed - sum(Object.values(parts.billed)), known = Object.keys(parts.billed).filter(k => k !== '?')
  if (extra && known.length) parts.billed[known[0]!]! += extra
  const matched = f.earlier ? 0 : sum(Object.values(parts.matched))
  return { findings, billed, matched, currency: po.currency, date: r.date, atRisk: Math.max(0, toUsd(billed - matched, f.rate)), parts }
}

export interface FreightFacts { shipment: { id: string; size: string; quote: { label: string; amount: number }[] } | null; earlier: string | null }
export function checkFreight(r: FreightReading, f: FreightFacts): Checked {
  const billed = cents(r.total), findings: Finding[] = []
  if (!f.shipment) return { findings: [{ code: 'not ours', text: `We never booked shipment ${r.shipment}.` }], billed, matched: 0, currency: 'USD', date: r.date, atRisk: billed, parts: { billed: {}, matched: {} } }
  const used = new Set<object>(), quote = f.shipment.quote, size = new RegExp(`\\s*${clean(r.size)}$`)
  const name = (s: string) => clean(s).replace(size, '').replace(new RegExp(`${clean(f.shipment!.size)}$`), '')
  if (f.earlier) findings.push({ code: 'repeated', text: `${f.earlier} already bills shipment ${r.shipment}.` })
  if (!near(r.size, f.shipment.size)) findings.push({ code: 'size', text: `We booked ${f.shipment.size} and the bill says ${r.size}.` })
  for (const x of r.charges) {
    const q = (quote.find(y => name(y.label) === name(x.label)) ?? quote.find(y => near(name(y.label), name(x.label)) || near(y.label, x.label))), amount = cents(x.amount)
    if (!q) findings.push({ code: 'extra charge', text: `"${x.label}" for ${show(amount)} was not in the quote.`, at: x.at })
    else if (used.has(q)) findings.push({ code: 'repeated', text: `${q.label} is billed on more than one line.`, at: x.at })
    else if (q.amount !== amount) findings.push({ code: 'price', text: `${q.label}: quoted ${show(q.amount)}, billed ${show(amount)}.`, at: x.at })
    if (q) used.add(q)
  }
  const lines = sum(r.charges.map(x => cents(x.amount)))
  if (lines !== billed) findings.push({ code: 'total', text: `The lines add up to ${show(lines)} and the total says ${show(billed)}.` })
  const matched = f.earlier ? 0 : sum(quote.map(q => q.amount))
  return { findings, billed, matched, currency: 'USD', date: r.date, atRisk: Math.max(0, billed - matched), parts: { billed: { all: billed }, matched: { all: matched } } }
}

export interface CustomsFacts { shipment: { id: string } | null; goods: Record<string, number>; rates: Record<string, number>; earlier: string | null }
export function checkCustoms(r: CustomsReading, f: CustomsFacts): Checked {
  const billed = cents(r.total), findings: Finding[] = [], parts = { billed: {} as Record<string, number>, matched: {} as Record<string, number> }
  if (!f.shipment) return { findings: [{ code: 'not ours', text: `We have no shipment ${r.shipment}.` }], billed, matched: 0, currency: 'USD', date: r.date, atRisk: billed, parts }
  if (f.earlier) findings.push({ code: 'repeated', text: `${f.earlier} already covers shipment ${r.shipment}.` })
  for (const [hs, value] of Object.entries(f.goods)) parts.matched[hs] = Math.round((value * f.rates[hs]!) / 10000)
  for (const [i, x] of r.lines.entries()) {
    if (r.lines.findIndex(y => y.code === x.code) < i) findings.push({ code: 'repeated', text: `Code ${x.code} is billed on more than one line.`, at: x.at })
    const bps = Math.round(Number(x.rate) * 100), value = cents(x.value)
    parts.billed[x.code] = cents(x.duty)
    if (!(x.code in f.goods)) { findings.push({ code: 'unknown item', text: `Nothing in this shipment has code ${x.code}.`, at: x.at }); continue }
    if (bps !== f.rates[x.code]) findings.push({ code: 'duty rate', text: `Code ${x.code} pays ${f.rates[x.code]! / 100}% and was charged ${bps / 100}%.`, at: x.at })
    if (Math.abs(value - f.goods[x.code]!) > 100) findings.push({ code: 'declared value', text: `Code ${x.code}: our goods are worth ${show(f.goods[x.code]!)} and ${show(value)} was declared.`, at: x.at })
    if (Math.abs(cents(x.duty) - Math.round((value * bps) / 10000)) > 1) findings.push({ code: 'total', text: `Code ${x.code}: the duty does not follow from its value and rate.`, at: x.at })
  }
  if (sum(r.lines.map(x => cents(x.duty))) !== billed) findings.push({ code: 'total', text: 'The duty lines do not add up to the total.' })
  const matched = f.earlier ? 0 : sum(Object.values(parts.matched))
  return { findings, billed, matched, currency: 'USD', date: r.date, atRisk: Math.max(0, billed - matched), parts }
}
