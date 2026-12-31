// The work itself. Each function below is one piece of work from start to finish, even if it takes six weeks.
import { guard, looker, newNames, type Ai, type CaseFile, type Proposal } from './ai/ai.ts'
import { looksLike, tidy } from './blur.ts'
import { accrued, post, type Account } from './books.ts'
import { checkCustoms, checkFreight, checkInvoice, clean, proof, type Checked, type CustomsReading, type FreightReading, type InvoiceReading, type Reading } from './check.ts'
import type { Q, Row } from './db.ts'
import { log, type Decision } from './desk.ts'
import { Busy, signal, type Workflow } from './engine.ts'
import { allocate, cents, toUsd } from './money.ts'
import { addLot, giveBack, setCost, take, type CostKind } from './stock.ts'
import type { Accounting, Bank, Erp, Store } from './systems.ts'
import { day, plus } from './time.ts'
import type { DocKind } from './world/build.ts'

export interface Outsiders { store: Store; erp: Erp; accounting: Accounting; bank: Bank }
export const VENDOR = { freight_bill: 'FREIGHT', customs_entry: 'CUSTOMS' } as const
const KIND: Record<DocKind, CostKind> = { invoice: 'goods', freight_bill: 'freight', customs_entry: 'duty' }
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)

async function rate(q: Q, currency: string, on: string): Promise<number> {
  if (currency === 'USD') return 1_000_000
  const [r] = await q.query('select eur from fx where day <= $1 order by day desc limit 1', [day(on)])
  if (currency !== 'EUR' || !r) throw new Error(`no exchange rate for ${currency}`)
  return r.eur
}
/** A read or a guarded write that is safe to repeat. */
async function again<T>(fn: () => Promise<T>, times = 5): Promise<T> {
  for (;;) try { return await fn() } catch (e) { if (!(e instanceof Busy) || !--times) throw e }
}

// How a cost is shared between the products of a shipment. Goods follow the invoice, freight follows the space each product
// takes, and duty follows the customs code and then the agreed value.
async function lotsOf(q: Q, kind: DocKind, ref: string): Promise<Row[]> {
  return q.query(`select l.id, l.sku, l.units, l.units * p.volume as volume, l.units * o.price as value, p.hs from lots l join products p on p.sku = l.sku join po_lines o on o.po = l.po and o.sku = l.sku where ${kind === 'invoice' ? 'l.po' : 'l.shipment'} = $1 order by l.sku`, [ref])
}
function share(kind: DocKind, lots: Row[], usd: number, parts: Record<string, number>): number[] {
  if (kind === 'freight_bill') return allocate(usd, lots.map(l => l.volume))
  const key = (l: Row) => (kind === 'invoice' ? l.sku : l.hs), here = Object.keys(parts).filter(k => parts[k]! > 0 && lots.some(l => key(l) === k)).sort()
  if (!here.length) return allocate(usd, lots.map(l => l.value))
  const groups = allocate(usd, here.map(k => parts[k]!)), out = lots.map(() => 0)
  here.forEach((k, g) => { const mine = lots.map((l, i) => ({ l, i })).filter(x => key(x.l) === k); allocate(groups[g]!, mine.map(x => x.l.value)).forEach((v, j) => { out[mine[j]!.i] = v }) })
  return out
}

export function flows(ai: Ai, out: Outsiders): Record<string, Workflow> {
  return {
    /** An invoice, a freight bill or a customs entry: from the page to the payment. */
    async document(ctx, { doc }: { doc: string }) {
      const [d] = await ctx.look('select * from documents where id = $1', [doc]) as [Row]
      const kind = d.kind as DocKind, page = { id: d.id, kind, sender: d.sender, text: d.text as string[] }
      let reading = tidy(await ctx.outside<Reading>('read the page', { send: () => ai.read(page, []) }), d.at)
      let bad = proof(kind, reading, page.text)
      if (bad.length) { reading = tidy(await ctx.outside<Reading>('read it again', { send: () => ai.read(page, bad) }), d.at); bad = proof(kind, reading, page.text) }
      const said = kind === 'invoice' ? (reading as InvoiceReading).order : (reading as FreightReading).shipment
      const ref = ((await ctx.look(`select id from ${kind === 'invoice' ? 'purchase_orders' : 'shipments'} order by id`)).find(x => looksLike(x.id, String(said)))?.id ?? said) as string

      const filed = await ctx.step('file it', async q => {
        if (!bad.length) await q.query('update documents set reading = $2, ref = $3, billed = $4, currency = $5 where id = $1', [doc, reading, ref, cents(reading.total), (reading as InvoiceReading).currency ?? 'USD'])
        const [s] = await q.query(kind === 'invoice' ? 'select s.received_at from purchase_orders p join shipments s on s.id = p.shipment where p.id = $1' : 'select received_at from shipments where id = $1', [ref])
        await log(q, ctx.now(), 'AI', bad.length ? 'could not read' : 'read', doc, bad.length ? { problems: bad } : { reading })
        return { wait: !!s && !s.received_at }
      })
      if (filed.wait && !bad.length) await ctx.wait('goods received')

      const checked = await ctx.step<Checked>('compare', async q => bad.length
        ? { findings: bad.map(text => ({ code: 'unreadable', text })), billed: 0, matched: 0, currency: 'USD', date: day(d.at), atRisk: 0, parts: { billed: {}, matched: {} } } : compare(q, kind, doc, ref, reading))

      let action: Decision['action'] = 'pay_billed', by = 'rules'
      if (checked.findings.length) {
        const file: CaseFile = { doc, kind, ref, at: ctx.now(), page: page.text, reading, findings: checked.findings }
        const idea = bad.length ? null : await ctx.outside<Proposal | null>('investigate', { send: () => ai.investigate(file, looker(ctx.db, ctx.now())) })
        await ctx.step('ask a person', async q => {
          const g = idea ? await guard(q, idea, file) : null
          await q.query(`insert into exceptions(id, at, kind, ref, run, findings, at_risk, proposal) values($1, $2, $3, $4, $5, $6, $7, $8)`,
            [`CASE-${doc}`, ctx.now(), kind, doc, ctx.run, JSON.stringify(checked.findings), checked.atRisk, g && { ...g.proposal, raw: idea!.action, note: g.note, names: await newNames(q, idea!, file) }])
          await q.query(`update documents set status = 'waiting for a person' where id = $1`, [doc])
          await log(q, ctx.now(), 'rules', 'stopped', doc, { findings: checked.findings.map(f => f.text) })
        })
        const d = (await ctx.wait<Decision & { by: string }>('decision'))!
        action = d.action; by = d.by
        if (kind === 'invoice' && action !== 'reject' && idea?.names?.length) await ctx.step('remember names', async q => {
          const names = await newNames(q, idea, file)
          for (const n of names) await q.query('insert into known_names(supplier, name, sku, doc) select factory, $2, $3, $4 from purchase_orders where id = $1 on conflict do nothing', [ref, clean(n.text), n.sku, doc])
          if (names.length) await log(q, ctx.now(), by, 'taught a name', doc, { names })
        })
      }
      // When none of what we ordered came, our records support paying nothing.
      if (action === 'reject' || bad.length || (action !== 'pay_billed' && !checked.matched)) { await ctx.step('reject', async q => { await q.query(`update documents set status = 'rejected', payable = 0 where id = $1`, [doc]); await log(q, ctx.now(), by, 'rejected', doc) }); return }

      const pay = await ctx.step('book it', async q => {
        const full = action === 'pay_billed', amount = full ? checked.billed : checked.matched, currency = full ? ((reading as InvoiceReading).currency ?? 'USD') : checked.currency
        const usd = toUsd(amount, await rate(q, currency, checked.date)), lots = await lotsOf(q, kind, ref), part = KIND[kind]
        const [v] = kind === 'invoice' ? await q.query('select s.* from suppliers s join purchase_orders p on p.factory = s.id where p.id = $1', [ref]) : await q.query('select * from suppliers where id = $1', [VENDOR[kind]])
        const shares = !lots.length ? [] : share(kind, lots, usd, full ? checked.parts.billed : checked.parts.matched)
        for (const [i, l] of lots.entries()) await setCost(q, `bill/${doc}`, ctx.now(), l.id, part, shares[i]!, false, doc)
        await post(q, `bill/${doc}`, ctx.now(), `Bill from ${d.sender}`, doc, [[lots.length ? accrued[part] : 'paid without goods', usd], ['owed to suppliers', -usd]])
        const held = action === 'hold', due = plus(checked.date, v!.terms, 600)
        await q.query(`insert into payments(id, doc, payee, bank, currency, amount, usd, due, status) values($1, $2, $3, $4, $5, $6, $7, $8, $9)`, [`PAY-${doc}`, doc, v!.name, v!.bank, currency, amount, usd, due, held ? 'held' : 'planned'])
        await q.query('update documents set status = $2, payable = $3 where id = $1', [doc, held ? 'held' : 'approved', amount])
        await log(q, ctx.now(), by, held ? 'held' : 'approved', doc, { amount, currency })
        return { held, due, amount, currency, usd, to: v!.name, bank: v!.bank, ref: (reading as InvoiceReading).number }
      })
      if (pay.held) await ctx.wait('release')
      await ctx.sleep(pay.due)
      const today = await ctx.step('fix the exchange rate', async q => toUsd(pay.amount, await rate(q, pay.currency, ctx.now())))
      const bankRef = await ctx.outside('pay', { send: key => out.bank.pay(key, ctx.now(), { to: `${pay.to} ${pay.bank}`, usd: today, memo: pay.ref }) })
      await ctx.step('book the payment', async q => {
        await q.query(`update payments set status = 'paid', bank_ref = $2 where doc = $1`, [doc, bankRef])
        await q.query(`update documents set status = 'paid' where id = $1`, [doc])
        await post(q, `paid/${doc}`, ctx.now(), `Paid ${pay.to}`, doc, [['owed to suppliers', pay.usd], ['bank', -today], ['exchange difference', today - pay.usd]])
        await log(q, ctx.now(), 'rules', 'paid', doc, { usd: today, bank: bankRef })
      })
    },

    /** The warehouse counts what came in. The goods are worth what we expect until the real bills arrive. */
    async receipt(ctx, { shipment, lines }: { shipment: string; lines: { sku: string; units: number }[] }) {
      await ctx.step('put on the shelf', async q => {
        const real = lines.filter(l => l.units > 0), [s] = await q.query('select * from shipments where id = $1', [shipment]) as [Row]
        for (const l of real) {
          const [o] = await q.query('select l.po, l.price, p.currency from po_lines l join purchase_orders p on p.id = l.po where p.shipment = $1 and l.sku = $2', [shipment, l.sku]) as [Row]
          await addLot(q, { id: `${shipment}/${l.sku}`, sku: l.sku, shipment, po: o.po, units: l.units, at: ctx.now() })
          await setCost(q, 'expected', ctx.now(), `${shipment}/${l.sku}`, 'goods', toUsd(o.price * l.units, await rate(q, o.currency, s.sailed)), true, null)
        }
        const lots = await lotsOf(q, 'freight_bill', shipment), freight = allocate(sum(s.quote.map((c: any) => c.amount)), lots.map(l => l.volume))
        for (const [i, l] of lots.entries()) {
          const [g] = await q.query(`select c.total, d.bps from lot_costs c, duty_rates d where c.lot = $1 and c.kind = 'goods' and d.hs = $2`, [l.id, l.hs]) as [Row]
          await setCost(q, 'expected', ctx.now(), l.id, 'freight', freight[i]!, true, null)
          await setCost(q, 'expected', ctx.now(), l.id, 'duty', Math.round((g.total * g.bps) / 10000), true, null)
        }
        await q.query('update shipments set received_at = $2 where id = $1', [shipment, ctx.now()])
        for (const d of await q.query('select id from documents where ref = $1 or ref in (select id from purchase_orders where shipment = $1)', [shipment])) await signal(q, `document/${d.id}`, 'goods received')
        await log(q, ctx.now(), 'warehouse', 'counted', shipment, { units: sum(real.map(l => l.units)) })
      })
      for (const l of lines.filter(l => l.units > 0)) await ctx.outside(`tell the ERP about ${l.sku}`, {
        find: async () => ((await out.erp.receipts()).some(r => r.ref === shipment && r.sku === l.sku) ? true : null),
        send: async () => { await out.erp.receipt(shipment, l.sku, l.units, ctx.now()); return true },
      })
    },

    async order(ctx, { order: o }) {
      await ctx.step('take the money', async q => {
        const revenue = sum(o.lines.map((l: any) => l.units * l.price)) + o.shippingCharged
        await q.query('insert into orders(id, at, revenue, fee) values($1, $2, $3, $4)', [o.id, o.at, revenue, o.fee])
        for (const l of o.lines) await q.query('insert into order_lines values($1, $2, $3, $4)', [o.id, l.sku, l.units, l.price])
        await post(q, `order/${o.id}`, ctx.now(), `Order ${o.id}`, o.id, [['store balance', revenue - o.fee], ['store fees', o.fee], ['paid by customers, not shipped', -revenue]])
        await signal(q, `shipped/${o.id}`, 'order known')
      })
    },
    /** The parcel can be reported before the order itself, so the goods leave now and the sale waits for its order. */
    async shipped(ctx, { order, lines, cost }: { order: string; lines: { sku: string; units: number }[]; cost: number }) {
      await ctx.step('take from the shelf', async q => {
        let goods = 0
        for (const l of lines) goods += await take(q, order, l.sku, l.units)
        await post(q, `goods/${order}`, ctx.now(), `Goods for ${order}`, order, [['cost of goods sold', goods], ['inventory', -goods], ['parcel cost', cost], ['owed for parcels', -cost]])
      })
      await ctx.wait('order known')
      await ctx.step('book the sale', async q => {
        const [o] = await q.query('update orders set shipped_at = $2, shipping_cost = $3 where id = $1 returning revenue', [order, ctx.now(), cost]) as [Row]
        await post(q, `sale/${order}`, ctx.now(), `Sale ${order}`, order, [['paid by customers, not shipped', o.revenue], ['sales', -o.revenue]])
      })
    },
    async refund(ctx, { order, sku, amount, condition }: { order: string; sku: string; amount: number; condition: 'resale' | 'damaged' }) {
      await ctx.step('refund', async q => {
        const cost = await giveBack(q, order, sku, condition)
        await q.query('update orders set refunded = refunded + $2 where id = $1', [order, amount])
        await post(q, ctx.run, ctx.now(), `Return from ${order}`, order, [['returns', amount], ['store balance', -amount], [condition === 'resale' ? 'inventory' : 'damaged goods', cost], ['cost of goods sold', -cost]])
      })
    },
    async payout(ctx, { id, amount }: { id: string; amount: number }) {
      await ctx.step('expect it', q => q.query('insert into payouts(id, at, amount) values($1, $2, $3)', [id, ctx.now(), amount]))
    },

    /** Reads the bank's own list and finds a reason for every line. What has no reason goes to a person. */
    async bank(ctx) {
      const lines = await again(() => out.bank.statement(plus(ctx.now(), -3), ctx.now()))
      await ctx.step('match', async q => {
        for (const l of lines) {
          const fresh = await q.query('insert into bank_lines(id, at, amount, text) values($1, $2, $3, $4) on conflict do nothing returning id', [l.id, l.at, l.amount, l.text])
          if (!fresh.length) continue
          const [p] = await q.query('select doc, usd from payments where bank_ref = $1', [l.id])
          if (p) { await q.query('update bank_lines set matched = $2 where id = $1', [l.id, p.doc]); continue }
          const [y] = l.text.startsWith('STORE PAYOUT') ? await q.query('select * from payouts where id = $1 and not matched', [l.text.slice(13)]) : []
          if (y) {
            await q.query('update payouts set matched = true where id = $1', [y.id]); await q.query('update bank_lines set matched = $2 where id = $1', [l.id, y.id])
            await post(q, `payout/${y.id}`, ctx.now(), `Payout ${y.id}`, y.id, [['bank', l.amount], ['store balance', -l.amount]])
            if (y.amount === l.amount) continue
          }
          const gap = y ? y.amount - l.amount : -l.amount
          await q.query('insert into runs(id, kind, input) values($1, $2, $3)', [`line/${l.id}`, 'line', { line: l.id, gap, account: y ? 'store balance' : 'bank', text: y ? `The store said it sent ${y.amount / 100} dollars and ${l.amount / 100} arrived.` : `The bank took ${gap / 100} dollars for "${l.text}" and nothing explains it.` }])
        }
      })
    },
    async line(ctx, x: { line: string; gap: number; account: Account; text: string }) {
      await ctx.step('ask a person', q => q.query(`insert into exceptions(id, at, kind, ref, run, findings, at_risk) values($1, $2, 'bank', $3, $4, $5, $6)`, [`CASE-${x.line}`, ctx.now(), x.line, ctx.run, JSON.stringify([{ code: 'bank', text: x.text }]), Math.abs(x.gap)]))
      const d = (await ctx.wait<Decision>('decision'))!
      if (d.action !== 'book_fee') return
      await ctx.step('book the fee', async q => { await post(q, ctx.run, ctx.now(), 'Bank or store fee', x.line, [['bank fees', x.gap], [x.account, -x.gap]]); await q.query(`update bank_lines set matched = coalesce(matched, 'fee') where id = $1`, [x.line]) })
    },

    /** Sends every new entry to the accounting app. The entry's own id is the key, so sending it twice changes nothing. */
    async push(ctx) {
      for (const e of await ctx.look(`select e.id, e.at, e.memo, json_agg(json_build_array(l.account, l.amount) order by l.account) as lines from entries e join entry_lines l on l.entry = e.id where e.pushed_at is null group by e.id order by e.at, e.id`)) {
        await again(() => out.accounting.create(e.id, { id: e.id, at: e.at, memo: e.memo, lines: e.lines }))
        ctx.bomb('sent an entry')
        await ctx.db.query('update entries set pushed_at = $2 where id = $1', [e.id, ctx.now()])
      }
    },

    /**
     * Keeps the store and the ERP the same. We remember what each value was the last time both agreed, so we can tell who
     * changed it. This work keeps no journal: it can stop anywhere, and the next round finishes the job.
     */
    async sync(ctx) {
      const erp = new Map((await again(() => out.erp.list())).map(p => [p.sku, p])), store = await again(() => out.store.list())
      const base = new Map((await ctx.look(`select sku, value from sync_base where field = 'price'`)).map(r => [r.sku, r.value]))
      const stock = new Map((await ctx.look(`select l.sku, sum(h.hi - h.lo)::int as n from holdings h join lots l on l.id = h.lot where h.state = 'stock' group by l.sku`)).map(r => [r.sku, r.n]))
      for (const s of store) {
        const e = erp.get(s.sku)!, was = Number(base.get(s.sku) ?? e.price), units = stock.get(s.sku) ?? 0
        // Stock is ours. The store's name wins, and the ERP gets it in the form the ERP can hold.
        if (e.stock !== units) await again(() => out.erp.write(s.sku, 'stock', String(units), String(e.stock)))
        const name = out.erp.nameFor(s.title)
        if (e.name !== name) await again(() => out.erp.write(s.sku, 'name', name, e.name))
        if (e.stock !== units || e.name !== name) ctx.bomb(`wrote ${s.sku} to the ERP only`)
        const patch: { stock?: number; price?: number } = {}
        if (s.stock !== units) patch.stock = units
        let agreed: number | null = null
        if (s.price === e.price) agreed = s.price
        else if (e.price === was) { if (await again(() => out.erp.write(s.sku, 'price', String(s.price), String(e.price)))) agreed = s.price }
        else if (s.price === was) patch.price = e.price
        // One open question for each product. The same three prices can clash again months later, so the name of the question carries this round.
        else await ctx.db.query(`insert into runs(id, kind, input) select $1, 'price', $2 where not exists(select 1 from runs where kind = 'price' and input->>'sku' = $3 and status <> 'done') on conflict do nothing`, [`price/${s.sku}/${ctx.run}`, { sku: s.sku, erp: e.price, store: s.price, was }, s.sku])
        if (Object.keys(patch).length && (await again(() => out.store.update(s.sku, patch, s.version))) && patch.price) agreed = patch.price
        if (agreed !== null && s.price !== e.price) ctx.bomb(`copied the price of ${s.sku}, not remembered`)
        if (agreed !== null && String(agreed) !== base.get(s.sku)) await ctx.db.tx(async q => {
          await q.query(`insert into sync_base values($1, 'price', $2) on conflict(sku, field) do update set value = excluded.value`, [s.sku, String(agreed)])
          await q.query('update products set price = $2 where sku = $1', [s.sku, agreed])
        })
      }
    },
    /** Two people changed the same price since the last round. Neither is wrong, so a person picks. */
    async price(ctx, x: { sku: string; erp: number; store: number; was: number }) {
      await ctx.step('ask a person', q => q.query(`insert into exceptions(id, at, kind, ref, run, findings) values($1, $2, 'price', $3, $4, $5)`, [`CASE-${ctx.run}`, ctx.now(), x.sku, ctx.run, JSON.stringify([{ code: 'two prices', text: `The price was ${x.was / 100}. The ERP now says ${x.erp / 100} and the store says ${x.store / 100}.` }])]))
      const d = (await ctx.wait<Decision>('decision'))!
      // Moving the remembered value makes the losing side look unchanged, and the next round copies the winner over it.
      await ctx.step('pick', q => q.query(`insert into sync_base values($1, 'price', $2) on conflict(sku, field) do update set value = excluded.value`, [x.sku, String(d.action === 'keep_erp' ? x.store : x.erp)]))
    },
  }
}

async function compare(q: Q, kind: DocKind, doc: string, ref: string, reading: Reading): Promise<Checked> {
  const [twin] = await q.query(`select d.id, d.reading->>'number' as number from documents d, documents me where me.id = $1 and d.id <> me.id and d.kind = me.kind and d.ref = me.ref and d.status <> 'rejected' and exists(select 1 from steps where run = 'document/' || d.id and name = 'compare') order by d.at limit 1`, [doc])
  const earlier = twin ? `${kind === 'invoice' ? 'Invoice' : 'Bill'} ${twin.number}` : null
  if (kind === 'invoice') {
    const r = reading as InvoiceReading, [po] = await q.query('select o.*, s.bank from purchase_orders o join suppliers s on s.id = o.factory where o.id = $1', [ref])
    if (po) for (const x of r.lines) if (x.sku === null) x.sku = (await q.query('select sku from known_names where supplier = $1 and name = $2', [po.factory, clean(x.text)]))[0]?.sku ?? null
    const lines = po ? await q.query(`select l.sku, l.qty, l.price, coalesce((select sum(units)::int from lots where po = l.po and sku = l.sku), 0) as received from po_lines l where l.po = $1 order by l.sku`, [ref]) : []
    return checkInvoice(r, { po: po ? { id: po.id, currency: po.currency, bank: po.bank, lines: lines as any } : null, earlier, rate: await rate(q, r.currency, r.date) })
  }
  const [s] = await q.query('select * from shipments where id = $1', [ref])
  if (kind === 'freight_bill') return checkFreight(reading as FreightReading, { shipment: s ? { id: s.id, size: s.size, quote: s.quote } : null, earlier })
  const goods: Record<string, number> = {}
  for (const l of await q.query('select p.hs, o.currency, l.qty * l.price as v from po_lines l join purchase_orders o on o.id = l.po join products p on p.sku = l.sku where o.shipment = $1 order by p.hs', [ref])) goods[l.hs] = (goods[l.hs] ?? 0) + toUsd(l.v, await rate(q, l.currency, s!.sailed))
  return checkCustoms(reading as CustomsReading, { shipment: s ? { id: s.id } : null, goods, rates: Object.fromEntries((await q.query('select * from duty_rates')).map(r => [r.hs, r.bps])), earlier })
}
