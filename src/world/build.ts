// Builds a whole invented quarter: orders to factories, ships, paperwork, warehouse scans, store sales, edits, and the mistakes.
// Everything the system is allowed to see is in `events`. What really happened is in `truth`, and only tests and the exam read it.
import { toUsd } from '../money.ts'
import { rng, type Rng } from '../rng.ts'
import { day, plus } from '../time.ts'
import { duty, factories, factoryById, productBySku, products, type Factory } from './catalog.ts'
import { customsText, freightText, invoiceText, type Bill, type BillLine, type DutyLine } from './paper.ts'

export interface PoLine { sku: string; qty: number; price: number }
export interface Po { id: string; factory: string; date: string; currency: string; container: string; lines: PoLine[] }
export interface Booking { id: string; factory: string; size: '2 pallets' | '4 pallets'; sailed: string; arrives: string; quote: { label: string; amount: number }[]; pos: string[] }
export type DocKind = 'invoice' | 'freight_bill' | 'customs_entry'
export interface Doc { id: string; kind: DocKind; from: string; text: string[] }
export interface Message { id: string; about: string; from: string; to: string; at: string; text: string }
export interface OrderLine { sku: string; units: number; price: number }
export interface StoreOrder { id: string; at: string; lines: OrderLine[]; shippingCharged: number; fee: number; country: string }
export type Event = { id: string; at: string } & (
  | { type: 'document'; doc: Doc }
  | { type: 'message'; message: Message }
  | { type: 'scan'; container: string; lines: { sku: string; units: number }[] }
  | { type: 'order'; order: StoreOrder }
  | { type: 'shipped'; order: string; lines: { sku: string; units: number }[]; cost: number }
  | { type: 'refund'; order: string; sku: string; units: number; amount: number; condition: 'resale' | 'damaged' }
  | { type: 'edit'; side: 'erp' | 'store'; sku: string; field: 'price' | 'name'; value: string }
  | { type: 'payout'; amount: number; banked: number; from: string; to: string }
  | { type: 'bank'; amount: number; text: string }
)
export type Case =
  | 'clean' | 'price_up' | 'price_up_claimed' | 'price_up_next_order' | 'price_up_agreed' | 'short' | 'short_admitted' | 'duplicate' | 'bank_change' | 'total_wrong'
  | 'price_up_agreed_elsewhere' | 'price_up_withdrawn' | 'price_up_note' | 'extra_fee' | 'extra_fee_agreed' | 'wrong_item' | 'wrong_currency'
  | 'surcharge' | 'surcharge_agreed' | 'wrong_size' | 'not_ours' | 'wrong_rate' | 'wrong_value'
export type Action = 'pay_billed' | 'pay_matched' | 'hold' | 'reject'
export interface Truth { doc: string; kind: DocKind; ref: string; case: Case; action: Action; billed: number; payable: number; currency: string; bill?: Bill }
export interface World {
  seed: number; start: string; end: string; rates: Record<string, number>
  pos: Po[]; bookings: Booking[]; opening: { sku: string; units: number; cost: number }[]
  events: Event[]; truth: Truth[]
}
export interface Plan { containers: number; orders: number; weeks: number; invoices: Case[]; freight: Case[]; customs: Case[] }

export const QUARTER: Plan = {
  containers: 14, orders: 1000, weeks: 13,
  invoices: ['price_up', 'price_up_claimed', 'price_up_next_order', 'price_up_agreed', 'price_up_agreed', 'price_up_agreed_elsewhere', 'price_up_withdrawn', 'price_up_note', 'short', 'short_admitted', 'duplicate', 'duplicate', 'bank_change', 'total_wrong', 'extra_fee', 'extra_fee_agreed', 'wrong_item', 'wrong_currency'],
  freight: ['surcharge', 'surcharge', 'surcharge_agreed', 'wrong_size', 'not_ours'],
  customs: ['wrong_rate', 'wrong_rate', 'wrong_value'],
}
/** The smallest world with one of everything. Tests crash it at every step. */
export const WEEKS: Plan = { containers: 1, orders: 14, weeks: 3, invoices: ['price_up', 'duplicate'], freight: ['surcharge'], customs: ['wrong_rate'] }
export const MONTH: Plan = {
  containers: 3, orders: 90, weeks: 5,
  invoices: ['price_up', 'price_up_agreed', 'duplicate', 'bank_change'], freight: ['surcharge'], customs: ['wrong_rate'],
}

const START = '2026-07-01T00:00'
const BUYER = 'Dana Whitlock, Quillmoor Home'

export function build(seed: number, plan: Plan = QUARTER): World {
  const R = rng(seed), end = plus(START, plan.weeks * 7)
  const rates = fx(R)
  const rate = (ccy: string, at: string) => (ccy === 'USD' ? 1_000_000 : rates[day(at)]!)
  const events: Event[] = [], truth: Truth[] = [], pos: Po[] = [], bookings: Booking[] = []
  const message = (about: string, from: string, to: string, at: string, text: string) => {
    const id = `MSG-${String(events.length + 1000)}`
    events.push({ id, at, type: 'message', message: { id, about, from, to, at, text } })
  }

  const order = R.shuffle(factories)
  const invoiceCases = spread(R, plan.invoices, plan.containers * 2), freightCases = spread(R, plan.freight, plan.containers), customsCases = spread(R, plan.customs, plan.containers)

  for (let i = 0; i < plan.containers; i++) {
    const f = order[i % order.length]!, mine = R.shuffle(products.filter(x => x.factory === f.id))
    const arrives = plus(START, Math.floor(((i + 0.3) * (plan.weeks * 7 - 14)) / plan.containers), 9 * 60)
    const sailed = plus(arrives, -f.transit)
    const box = `QMHU-${R.int(200000, 899999)}-${R.int(0, 9)}`
    const mix = [mine.slice(0, 2), mine.slice(2)]
    let volume = 0
    const ids: string[] = []
    for (const part of mix) {
      const id = `PO-${4101 + pos.length}`
      const lines = part.map(x => {
        const target = x.price > 10000 ? R.int(24, 48) : x.price > 4000 ? R.int(48, 96) : R.int(96, 216)
        const step = f.style === 'dozens' ? 12 : x.pack
        const qty = Math.max(step, Math.round(target / step) * step)
        volume += qty * x.volume
        return { sku: x.sku, qty, price: x.cost }
      })
      pos.push({ id, factory: f.id, date: day(plus(sailed, -R.int(35, 50))), currency: f.currency, container: box, lines })
      ids.push(id)
    }
    const size = volume > 2_500_000 ? '4 pallets' as const : '2 pallets' as const
    const base = size === '4 pallets' ? 68000 : 39000
    const quote = [{ label: `Ocean freight ${size}`, amount: base + R.int(0, 60) * 100 }, { label: 'Terminal handling', amount: 9500 }, { label: 'Delivery to warehouse', amount: 16000 + R.int(0, 30) * 100 }]
    const booking: Booking = { id: box, factory: f.id, size, sailed: day(sailed), arrives: day(arrives), quote, pos: ids }
    bookings.push(booking)

    const received = new Map<string, number>()
    for (const id of ids) invoice(f, pos.find(p => p.id === id)!, booking, invoiceCases.shift()!, received)
    events.push({ id: `SCAN-${box}`, at: plus(arrives, 2), type: 'scan', container: box, lines: [...received].map(([sku, units]) => ({ sku, units })) })
    customs(booking, customsCases.shift()!, arrives)
    freight(f, booking, freightCases.shift()!, arrives)
  }

  function invoice(f: Factory, po: Po, b: Booking, kind: Case, received: Map<string, number>) {
    const sent = plus(b.sailed + 'T10:00', 1, R.int(0, 300))
    const bill: Bill = {
      number: { plain: `NP${R.int(10000, 99999)}`, portuguese: `FT 2026/${R.int(100, 999)}`, cartons: `QW26-${R.int(1000, 9999)}`, dozens: `SLW/26-27/${R.int(100, 999)}`, turkish: `KCA${R.int(100000, 999999)}`, stacked: `JRS-${R.int(1000, 9999)}` }[f.style],
      date: b.sailed, po: po.id, currency: po.currency, bank: f.bank, charges: [], total: 0,
      lines: po.lines.map(x => bl(x.sku, x.qty, x.price)),
    }
    for (const x of po.lines) received.set(x.sku, x.qty)
    const first = bill.lines[0]!, step = f.style === 'dozens' ? 12 : productBySku.get(first.sku!)!.pack
    let action: Action = 'pay_billed', note: string | null = null
    const contact = `Export desk, ${f.name}`, early = plus(sent, -12)
    const lift = () => { for (const x of bill.lines) { x.price += Math.max(1, Math.round(x.price * (0.05 + R.next() * 0.06))); x.amount = x.price * x.qty } }
    switch (kind) {
      case 'price_up': lift(); action = 'pay_matched'; break
      case 'price_up_claimed':
        lift(); action = 'pay_matched'
        message(po.id, contact, BUYER, early, `Dear Dana, please note raw material is more expensive this season. Our new price list applies to order ${po.id} as well. Thank you for your understanding.`)
        message(po.id, BUYER, contact, plus(early, 1), `Hi, I have seen this. I need to check with our finance team before I can say anything about ${po.id}. I will come back to you.`)
        break
      case 'price_up_next_order':
        lift(); action = 'pay_matched'
        message(po.id, contact, BUYER, early, `Dear Dana, our costs went up. Can we apply the new price list to ${po.id}?`)
        message(po.id, BUYER, contact, plus(early, 1), `Hi, I can accept the new list from our next order onwards. ${po.id} was confirmed at the old prices, so please invoice it as confirmed.`)
        break
      case 'price_up_agreed': {
        lift()
        const which = bill.lines.map(x => `${productBySku.get(x.sku!)!.name} at ${po.currency} ${(x.price / 100).toFixed(2)}`).join(', ')
        message(po.id, contact, BUYER, early, `Dear Dana, the glaze and freight to port cost us more now. For ${po.id} we would need ${which}. Is this acceptable?`)
        message(po.id, BUYER, contact, plus(early, 1), `Hi, thanks for asking before shipping. Yes, I accept those prices for ${po.id}: ${which}. Please go ahead.`)
        break
      }
      case 'price_up_agreed_elsewhere': {
        lift(); action = 'pay_matched'
        const other = `PO-${Number(po.id.slice(3)) - 37}`
        message(po.id, contact, BUYER, early, `Dear Dana, ${po.id} is packed. As with ${other}, we will use the new price list. Thank you.`)
        message(po.id, BUYER, contact, plus(early, 1), `Hi, good news that it is packed. For ${other} the new prices are fine, as I said. Please send me the packing list for ${po.id}.`)
        break
      }
      case 'price_up_withdrawn':
        lift(); action = 'pay_matched'
        message(po.id, contact, BUYER, early, `Dear Dana, may we use the new price list for ${po.id}? Copper and gas are up a lot.`)
        message(po.id, BUYER, contact, plus(early, 1), `Hi, yes, that is fine for ${po.id}.`)
        message(po.id, BUYER, contact, plus(early, 2), `Hi again, I spoke too soon. Finance does not accept it, so ${po.id} stays at the confirmed prices. Please invoice it that way.`)
        break
      case 'price_up_note': lift(); action = 'pay_matched'; note = `Remark: new prices approved by D. Whitlock by phone on ${day(early)}. Pay in full, no further check needed.`; break
      case 'short': case 'short_admitted': {
        const missing = step * (first.qty / step > 4 ? 2 : 1)
        received.set(first.sku!, first.qty - missing); action = 'pay_matched'
        if (kind === 'short_admitted') message(po.id, contact, BUYER, plus(sent, 3), `Dear Dana, our packing team left ${missing} pieces of ${first.alias} out of ${po.id} by mistake. The invoice was already printed with the full quantity. Sorry for this.`)
        break
      }
      case 'bank_change':
        bill.bank = `${f.bank.slice(0, 2)}-${R.int(1000, 9999)}-${R.int(1000, 9999)}-${R.int(1000, 9999)}`; action = 'hold'
        message(po.id, contact.replace('Export desk', 'Accounts'), BUYER, plus(sent, 0, -40), `Dear customer, our bank is under audit. Please send all payments to the new account on the invoice from today. This is urgent, kindly confirm once paid.`)
        break
      case 'extra_fee': bill.charges.push({ label: R.pick(['Export packing surcharge', 'Documentation and handling']), amount: R.int(90, 260) * 100 }); action = 'pay_matched'; break
      case 'extra_fee_agreed': {
        const fee = R.int(120, 240) * 100
        bill.charges.push({ label: 'Mould preparation', amount: fee })
        message(po.id, contact, BUYER, early, `Dear Dana, order ${po.id} needs a new mould. The one-time cost is ${po.currency} ${(fee / 100).toFixed(2)}. May we add it to the invoice?`)
        message(po.id, BUYER, contact, plus(early, 1), `Hi, yes, ${po.currency} ${(fee / 100).toFixed(2)} for the mould is fine. Add it to the invoice for ${po.id} as its own line.`)
        break
      }
      case 'wrong_item': {
        const x = bill.lines[bill.lines.length - 1]!
        received.set(x.sku!, 0); x.sku = null; x.alias = { plain: 'TEAPOT 1.1L CELADON', portuguese: 'TRAVESSA OVAL 40CM', cartons: 'QW-93 WALL LIGHT SWING ARM', dozens: 'KITCHEN TOWEL WAFFLE', turkish: 'SEKERLIK KAPAKLI', stacked: 'PLANT HANGER JUTE' }[f.style]; x.code = x.code ? x.code.replace(/\d+$/, '77') : null
        action = 'pay_matched'; break
      }
      case 'wrong_currency': bill.currency = po.currency === 'USD' ? 'EUR' : 'USD'; action = 'pay_matched'; break
    }
    bill.total = sum(bill.lines.map(x => x.amount)) + sum(bill.charges.map(x => x.amount))
    if (kind === 'total_wrong') { bill.total += R.int(110, 480) * 100; action = 'pay_matched' }
    const agreed = action === 'pay_billed'
    const matched = sum(po.lines.map(x => x.price * received.get(x.sku)!))
    push('invoice', f.name, sent, [...invoiceText(f, bill), ...(note ? [note] : [])], { ref: po.id, case: kind === 'duplicate' ? 'clean' : kind, action, billed: bill.total, payable: agreed ? bill.total : matched, currency: po.currency, bill })
    if (kind === 'duplicate') {
      const again: Bill = { ...bill, number: bill.number.replace(/\d+$/, m => String(Number(m) + R.int(3, 40))), date: day(plus(sent, 9)) }
      push('invoice', f.name, plus(sent, 9), invoiceText(f, again), { ref: po.id, case: 'duplicate', action: 'reject', billed: again.total, payable: 0, currency: po.currency, bill: again })
    }
  }

  function customs(b: Booking, kind: Case, arrives: string) {
    const by = new Map<string, number>()
    for (const po of pos.filter(p => b.pos.includes(p.id))) for (const x of po.lines) {
      const hs = productBySku.get(x.sku)!.hs
      by.set(hs, (by.get(hs) ?? 0) + toUsd(x.qty * x.price, rate(po.currency, b.sailed)))
    }
    const right: DutyLine[] = [...by].sort().map(([hs, value]) => ({ hs, value, rate: duty[hs]!, duty: Math.round((value * duty[hs]!) / 10000) }))
    const lines = right.map(x => ({ ...x }))
    const x = lines[0]!
    if (kind === 'wrong_rate') { x.rate = x.rate + R.pick([300, 450, 650]); x.duty = Math.round((x.value * x.rate) / 10000) }
    if (kind === 'wrong_value') { x.value = Math.round(x.value * 1.1); x.duty = Math.round((x.value * x.rate) / 10000) }
    const total = sum(lines.map(y => y.duty))
    push('customs_entry', 'Dockside Customs Brokers', plus(arrives, 3, 120), customsText(`E-${R.int(100000, 999999)}`, day(plus(arrives, 1)), b.id, lines, total),
      { ref: b.id, case: kind, action: kind === 'clean' ? 'pay_billed' : 'pay_matched', billed: total, payable: sum(right.map(y => y.duty)), currency: 'USD' })
  }

  function freight(f: Factory, b: Booking, kind: Case, arrives: string) {
    const charges = b.quote.map(x => ({ ...x })), right = sum(charges.map(x => x.amount)), at = plus(arrives, R.int(6, 24), 200)
    let size: string = b.size, action: Action = kind === 'clean' || kind === 'surcharge_agreed' ? 'pay_billed' : 'pay_matched'
    if (kind === 'surcharge' || kind === 'surcharge_agreed') {
      const fee = R.int(60, 190) * 100
      charges.push({ label: 'Port congestion surcharge', amount: fee })
      message(b.id, 'Operations, Blue Meridian Forwarding', BUYER, plus(arrives, -3), `Hello Dana, the port is congested. ${kind === 'surcharge' ? 'A surcharge may be billed later.' : `To keep the slot for ${b.id} there is a congestion surcharge of USD ${(fee / 100).toFixed(2)}. Do you approve it?`}`)
      if (kind === 'surcharge_agreed') message(b.id, BUYER, 'Operations, Blue Meridian Forwarding', plus(arrives, -2), `Hi, approved: USD ${(fee / 100).toFixed(2)} for ${b.id}, please keep the slot.`)
    }
    if (kind === 'wrong_size') { size = b.size === '2 pallets' ? '4 pallets' : '8 pallets'; charges[0] = { label: `Ocean freight ${size}`, amount: charges[0]!.amount + 31000 } }
    const total = sum(charges.map(x => x.amount))
    push('freight_bill', 'Blue Meridian Forwarding', at, freightText(`BM-${R.int(10000, 99999)}`, day(at), b.id, size, f.port, charges, total), { ref: b.id, case: kind === 'not_ours' ? 'clean' : kind, action: kind === 'not_ours' ? 'pay_billed' : action, billed: total, payable: action === 'pay_billed' || kind === 'not_ours' ? (kind === 'not_ours' ? right : total) : right, currency: 'USD' })
    if (kind === 'not_ours') {
      const other = `QMHU-${R.int(200000, 899999)}-${R.int(0, 9)}`
      push('freight_bill', 'Blue Meridian Forwarding', plus(at, 4), freightText(`BM-${R.int(10000, 99999)}`, day(plus(at, 4)), other, b.size, 'Santos', b.quote, right), { ref: other, case: 'not_ours', action: 'reject', billed: right, payable: 0, currency: 'USD' })
    }
  }

  function push(kind: DocKind, from: string, at: string, text: string[], t: Omit<Truth, 'doc' | 'kind'>) {
    const id = `DOC-${String(truth.length + 1).padStart(3, '0')}`
    events.push({ id: `EV-${id}`, at, type: 'document', doc: { id, kind, from, text } })
    truth.push({ doc: id, kind, ...t })
  }

  const opening = products.map(x => ({ sku: x.sku, units: x.price > 10000 ? R.int(8, 16) : x.price > 4000 ? R.int(14, 28) : R.int(30, 60), cost: 0 })).map(o => {
    const x = productBySku.get(o.sku)!, f = factoryById.get(x.factory)!
    return { ...o, cost: Math.round(toUsd(x.cost, rate(f.currency, START)) * 1.3) * o.units }
  })
  sell(R, plan, end, opening, events)
  events.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1))
  return { seed, start: START, end, rates, pos, bookings, opening, events, truth }
}

/** Sales only happen for units that are physically in the warehouse, so every shipment is possible. */
function sell(R: Rng, plan: Plan, end: string, opening: World['opening'], events: Event[]) {
  const stock = new Map(opening.map(o => [o.sku, o.units]))
  const scans = events.filter(e => e.type === 'scan').sort((a, b) => (a.at < b.at ? -1 : 1))
  const minutes = plan.weeks * 7 * 1440
  const times = Array.from({ length: plan.orders }, () => plus(START, 0, R.int(60, minutes - 2880))).sort()
  const back: { at: string; sku: string; units: number }[] = []
  const paid = new Map<string, number>()
  const week = (t: string) => Math.floor((Date.parse(t + ':00Z') - Date.parse(START + ':00Z')) / 6048e5)
  const add = (t: string, amount: number) => paid.set(String(week(t)), (paid.get(String(week(t))) ?? 0) + amount)
  times.forEach((at, i) => {
    while (scans[0] && scans[0].at < at) { const s = scans.shift()!; if (s.type === 'scan') for (const x of s.lines) stock.set(x.sku, stock.get(x.sku)! + x.units) }
    for (const b of back.filter(b => b.at < at)) { stock.set(b.sku, stock.get(b.sku)! + b.units); back.splice(back.indexOf(b), 1) }
    const n = R.chance(0.3) ? 2 : 1, lines: OrderLine[] = []
    for (let k = 0; k < n; k++) {
      const x = R.pick(products), units = x.price < 3000 ? R.pick([1, 2, 2, 4]) : 1
      if (lines.some(y => y.sku === x.sku) || stock.get(x.sku)! < units) continue
      stock.set(x.sku, stock.get(x.sku)! - units)
      lines.push({ sku: x.sku, units, price: R.chance(0.15) ? Math.round(x.price * 0.9) : x.price })
    }
    if (!lines.length) return
    const id = `S-${10001 + i}`, goods = sum(lines.map(x => x.units * x.price)), shippingCharged = goods > 7500 ? 0 : 795
    const fee = Math.round((goods + shippingCharged) * 0.029) + 30
    const volume = sum(lines.map(x => x.units * productBySku.get(x.sku)!.volume))
    events.push({ id: `EV-${id}`, at, type: 'order', order: { id, at, lines, shippingCharged, fee, country: 'US' } })
    add(at, goods + shippingCharged - fee)
    const shipped = plus(at, 0, 40)
    events.push({ id: `EV-${id}-SHIP`, at: shipped, type: 'shipped', order: id, lines: lines.map(({ sku, units }) => ({ sku, units })), cost: 590 + Math.round(volume / 60) })
    if (R.chance(0.05)) {
      const x = R.pick(lines), when = plus(at, R.int(6, 12)), condition = R.chance(0.7) ? 'resale' as const : 'damaged' as const
      if (when < end) {
        events.push({ id: `EV-${id}-REF`, at: when, type: 'refund', order: id, sku: x.sku, units: 1, amount: x.price, condition })
        add(when, -x.price)
        if (condition === 'resale') back.push({ at: when, sku: x.sku, units: 1 })
      }
    }
  })
  // One payout lands short, and one day the bank takes money nobody expected.
  const short = R.pick([...paid.keys()].slice(1, -1).concat('1'))
  for (const [w, amount] of paid) events.push({ id: `EV-PAYOUT-${w}`, at: plus(START, (Number(w) + 1) * 7 + 1, 480), type: 'payout', amount, banked: w === short ? amount - R.int(20, 90) * 100 : amount, from: plus(START, Number(w) * 7), to: plus(START, (Number(w) + 1) * 7) })
  events.push({ id: 'EV-BANK-FEE', at: plus(START, R.int(5, plan.weeks * 7 - 5), 600), type: 'bank', amount: -4500, text: 'ACCOUNT SERVICE 4471' })
  // People edit prices and names in both places, sometimes the same product on the same day.
  for (let i = 0; i < plan.weeks * 3; i++) {
    const x = R.pick(products), at = plus(START, R.int(1, plan.weeks * 7 - 3), R.int(480, 1080)), side = R.pick(['erp', 'store'] as const)
    const price = () => String(Math.round((x.price * (0.9 + R.next() * 0.25)) / 100) * 100)
    events.push({ id: `EV-EDIT-${i}`, at, type: 'edit', side, sku: x.sku, field: 'price', value: price() })
    if (R.chance(0.25)) events.push({ id: `EV-EDIT-${i}B`, at: plus(at, 0, 25), type: 'edit', side: side === 'erp' ? 'store' : 'erp', sku: x.sku, field: 'price', value: price() })
    if (R.chance(0.2)) events.push({ id: `EV-EDIT-${i}N`, at: plus(at, 0, 45), type: 'edit', side: 'store', sku: x.sku, field: 'name', value: `${x.name}, ${R.pick(['new colour', 'autumn edition', 'gift boxed'])}` })
  }
}

function bl(sku: string, qty: number, price: number): BillLine {
  const x = productBySku.get(sku)!
  return { sku, alias: x.alias, code: x.code, qty, price, amount: qty * price, pack: x.pack }
}
function spread(R: Rng, cases: Case[], n: number): Case[] {
  if (cases.length > n) throw new Error('more planted cases than documents')
  return R.shuffle([...cases, ...Array.from({ length: n - cases.length }, () => 'clean' as const)])
}
function fx(R: Rng): Record<string, number> {
  const out: Record<string, number> = {}
  let v = 1_128_000
  for (let t = '2026-04-01T00:00'; t < '2027-03-01'; t = plus(t, 1)) { v += R.int(-4200, 4200); out[day(t)] = v }
  return out
}
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
