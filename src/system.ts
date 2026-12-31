// Puts the parts together: what we know on day one, how news comes in, and the clock that moves the simulation.
import type { Ai } from './ai/ai.ts'
import { post } from './books.ts'
import type { Db, Q } from './db.ts'
import { calm, Crash, Engine, start, type Chaos } from './engine.ts'
import { flows, type Outsiders } from './flows.ts'
import { Bank, BooksApp, OldErp, Store, type Erp } from './systems.ts'
import { day, plus } from './time.ts'
import type { Event, World } from './world/build.ts'
import { duty, factories, products } from './world/catalog.ts'

export async function setup(db: Db, w: World) {
  await db.tx(async q => {
    for (const p of products) await q.query('insert into products(sku, name, factory, hs, volume, price) values($1, $2, $3, $4, $5, $6)', [p.sku, p.name, p.factory, p.hs, p.volume, p.price])
    for (const f of factories) await q.query('insert into suppliers values($1, $2, $3, $4, $5)', [f.id, f.name, f.currency, f.bank, f.terms])
    await q.query(`insert into suppliers values('FREIGHT', 'Blue Meridian Forwarding', 'USD', 'US-4471-2290-0083', 14), ('CUSTOMS', 'Dockside Customs Brokers', 'USD', 'US-9032-7716-0415', 10)`)
    for (const b of w.bookings) await q.query('insert into shipments(id, factory, sailed, quote, size) values($1, $2, $3, $4, $5)', [b.id, b.factory, b.sailed, JSON.stringify(b.quote), b.size])
    for (const o of w.pos) {
      await q.query('insert into purchase_orders values($1, $2, $3, $4, $5)', [o.id, o.factory, o.date, o.currency, o.container])
      for (const l of o.lines) await q.query('insert into po_lines values($1, $2, $3, $4)', [o.id, l.sku, l.qty, l.price])
    }
    for (const [hs, bps] of Object.entries(duty)) await q.query('insert into duty_rates values($1, $2)', [hs, bps])
    await q.query('insert into fx select * from unnest($1::text[], $2::int[])', [Object.keys(w.rates), Object.values(w.rates)])
    await q.query(`insert into people values('Dana', 'buyer', 200000), ('Marcus', 'finance', 2000000), ('Ines', 'owner', 2000000000)`)
    let worth = 0
    for (const o of w.opening) {
      await q.query('insert into lots values($1, $2, $3, null, $4, $5)', [`OPENING/${o.sku}`, o.sku, 'OPENING', o.units, '2026-01-01T00:00'])
      await q.query(`insert into lot_costs values($1, 'goods', $2, false, 'opening count')`, [`OPENING/${o.sku}`, o.cost])
      await q.query(`insert into holdings(lot, lo, hi, state) values($1, 0, $2, 'stock')`, [`OPENING/${o.sku}`, o.units])
      worth += o.cost
    }
    await post(q, 'opening', w.start, 'Stock on day one', 'OPENING', [['inventory', worth], ['opening equity', -worth]])
  })
}

export async function outsiders(erp?: Erp): Promise<Outsiders & { accounting: BooksApp }> {
  const store = new Store()
  for (const p of products) store.products.set(p.sku, { sku: p.sku, title: p.name, price: p.price, stock: 0, version: 1 })
  return { store, erp: erp ?? (await OldErp.open(products)), accounting: new BooksApp(), bank: new Bank() }
}

/** News from outside. The same news twice is saved once. */
export const receive = (db: Db, e: Event) => db.tx(async q => {
  if (!(await q.query('insert into inbox values($1, $2, $3) on conflict do nothing returning event', [e.id, e.at, e.type])).length) return false
  switch (e.type) {
    case 'document':
      await q.query('insert into documents(id, kind, sender, at, text) values($1, $2, $3, $4, $5)', [e.doc.id, e.doc.kind, e.doc.from, e.at, JSON.stringify(e.doc.text)])
      await start(q, `document/${e.doc.id}`, 'document', { doc: e.doc.id }); break
    case 'message': { const m = e.message; await q.query('insert into messages values($1, $2, $3, $4, $5, $6)', [m.id, m.about, m.at, m.from, m.to, m.text]); break }
    case 'scan': await start(q, `receipt/${e.container}`, 'receipt', { shipment: e.container, lines: e.lines }); break
    case 'order': await start(q, `order/${e.order.id}`, 'order', { order: e.order }); break
    case 'shipped': await start(q, `shipped/${e.order}`, 'shipped', { order: e.order, lines: e.lines, cost: e.cost }); break
    case 'refund': await start(q, `refund/${e.id}`, 'refund', e); break
    case 'payout': await start(q, `payout/${e.id}`, 'payout', { id: e.id, amount: e.amount }); break
  }
  return true
})

/** Things that happen in the other systems, whether we are running or not. */
export async function elsewhere(out: Outsiders, e: Event) {
  if (e.type === 'edit') { if (e.side === 'erp') await out.erp.edit(e.sku, 'price', e.value, e.at); else await out.store.edit(e.sku, e.field === 'price' ? { price: Number(e.value) } : { title: e.value }) }
  if (e.type === 'payout') await out.bank.receive(`IN-${e.id}`, e.at, e.banked, `STORE PAYOUT ${e.id}`)
  if (e.type === 'bank') await out.bank.receive(`IN-${e.id}`, e.at, e.amount, e.text)
}

export function once(out: Outsiders) {
  const seen = new Set<string>()
  return async (e: Event) => { if (seen.has(e.id)) return; seen.add(e.id); await elsewhere(out, e) }
}

export type Desk = (db: Db, now: string) => Promise<void>
export interface Drive {
  /** Lets something happen in the other systems. It must happen once, even if a new program asks for it again. */ happen?: (e: Event) => Promise<void>
  world: World; db: Db; out: Outsiders; ai: Ai; desk: Desk; chaos?: Chaos; /** Called after a crash, before the restart. */ onCrash?: () => void; until?: string
  /** Where the clock was when an earlier program died. */ from?: string
  /** False leaves out the nightly work with the bank, the ERP and the accounting app. */ nights?: boolean
  onMove?: (now: string, e: Event | null) => Promise<void> | void }

/** Plays the quarter from start to end. If the program dies, a new one starts and continues from the log. */
export async function drive({ world, db, out, ai, desk, chaos = calm, onCrash, until, from, nights = true, onMove, happen = once(out) }: Drive): Promise<{ crashes: number }> {
  let now = from ?? world.events[0]!.at, crashes = 0
  const clock = { now: () => now }, boot = () => new Engine(db, clock, flows(ai, out), chaos)
  let engine = boot()
  /** Repeats the work until it is done, however many times the program dies in the middle. */
  const survive = async (fn: () => Promise<unknown>) => {
    for (;;) try { return await fn() } catch (e) { if (!(e instanceof Crash)) throw e; crashes++; onCrash?.(); engine = boot() }
  }
  const settle = () => survive(async () => { do { await engine.drain(); await desk(db, now) } while (await engine.drain()) })
  // It stops after the last night's work, so nothing is left halfway to the accounting app.
  const end = until ?? day([plus(world.end, 1), plus(world.events.at(-1)!.at, 2)].sort()[1]!) + 'T23:30'
  const night = async () => { if (nights) for (const kind of ['bank', 'sync', 'push']) await start(db, `${kind}/${day(now)}`, kind, {}); await settle() }
  let tick = day(now) + 'T23:00'
  /** Moves the clock, stopping for every appointment on the way. */
  const goto = async (t: string) => {
    for (;;) {
      const wake = await engine.nextWake(), next = [tick, wake ?? '9'].sort()[0]!
      if (next > t) break
      now = next > now ? next : now
      if (next === tick) { tick = plus(tick, 1); await night() } else await settle()
      await onMove?.(now, null)
    }
    now = t
  }
  if (from) await settle()
  for (const e of world.events) {
    if (e.at > end) break
    if (from && e.at < from) continue
    await goto(e.at)
    // Things happen once. The news about them can arrive any number of times.
    await happen(e)
    await survive(() => { chaos.point(`before receiving ${e.id}`); return receive(db, e).then(() => chaos.point(`received ${e.id}, not confirmed`)) })
    await settle()
    await onMove?.(now, e)
  }
  await goto(end)
  return { crashes }
}
