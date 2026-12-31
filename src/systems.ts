// The other systems. They are stand-ins, but each one keeps its own data and misbehaves the way the real kind does.
// They live outside our process: when we crash, they don't.
import { PGlite } from '@electric-sql/pglite'
import { Busy } from './engine.ts'
import { day, plus } from './time.ts'

/** Decides when a call fails. `lost` means the work was done but the answer never came back. */
export interface Weather { before(call: string): boolean; lost(call: string): boolean }
export const sunny: Weather = { before: () => false, lost: () => false }
export const stormy = (next: () => number, rate = 0.06): Weather => ({ before: () => next() < rate, lost: () => next() < rate })

async function call<T>(w: Weather, name: string, work: () => T | Promise<T>): Promise<T> {
  if (w.before(name)) throw new Busy(`${name}: too many requests`)
  const r = await work()
  if (w.lost(name)) throw new Busy(`${name}: timed out`)
  return r
}

export interface StoreProduct { sku: string; title: string; price: number; stock: number; version: number }
export class Store {
  products = new Map<string, StoreProduct>(); weather: Weather = sunny; writes = 0
  list() { return call(this.weather, 'store.list', () => [...this.products.values()].map(p => ({ ...p }))) }
  /** Refuses the change if somebody edited the product after we looked. */
  update(sku: string, patch: Partial<Pick<StoreProduct, 'price' | 'stock'>>, version: number) {
    return call(this.weather, 'store.update', () => {
      const p = this.products.get(sku)!
      if (p.version !== version) return false
      Object.assign(p, patch); p.version++; this.writes++
      return true
    })
  }
  /** Somebody typing in the store's own admin page. */
  edit(sku: string, patch: Partial<Pick<StoreProduct, 'price' | 'title'>>) { const p = this.products.get(sku)!; Object.assign(p, patch); p.version++ }
}

export interface Accounting { create(requestId: string, entry: { id: string; at: string; memo: string; lines: [string, number][] }): Promise<string> }
export class BooksApp implements Accounting {
  entries = new Map<string, { id: string; at: string; memo: string; lines: [string, number][] }>(); weather: Weather = sunny; repeats = 0
  create(requestId: string, entry: { id: string; at: string; memo: string; lines: [string, number][] }) {
    return call(this.weather, 'accounting.create', () => { if (this.entries.has(requestId)) this.repeats++; else this.entries.set(requestId, entry); return requestId })
  }
  balances() {
    const b: Record<string, number> = {}
    for (const e of this.entries.values()) for (const [a, v] of e.lines) b[a] = (b[a] ?? 0) + v
    return Object.fromEntries(Object.entries(b).sort())
  }
}

export interface BankLine { id: string; at: string; amount: number; text: string }
export class Bank {
  lines: BankLine[] = []; weather: Weather = sunny; private keys = new Map<string, string>(); repeats = 0
  /** The same key never pays twice. */
  pay(key: string, at: string, p: { to: string; usd: number; memo: string }) {
    return call(this.weather, 'bank.pay', () => {
      const old = this.keys.get(key)
      if (old) { this.repeats++; return old }
      const ref = `BK-${String(this.keys.size + 1).padStart(5, '0')}`
      this.keys.set(key, ref)
      this.lines.push({ id: ref, at: plus(at, 0, 5), amount: -p.usd, text: `TRANSFER ${p.to} ${p.memo}` })
      return ref
    })
  }
  receive(id: string, at: string, amount: number, text: string) { this.lines.push({ id, at, amount, text }) }
  statement(from: string, to: string) { return call(this.weather, 'bank.statement', () => this.lines.filter(l => l.at >= from && l.at < to)) }
}

export interface ErpProduct { sku: string; name: string; price: number; stock: number }
/** What we need from any ERP. Changing the ERP means writing one of these and nothing else. */
export interface Erp {
  readonly label: string; weather: Weather
  list(): Promise<ErpProduct[]>
  /** Writes only if the old value is still there. */
  write(sku: string, field: 'price' | 'name' | 'stock', value: string, was: string): Promise<boolean>
  receipt(ref: string, sku: string, units: number, at: string): Promise<void>
  receipts(): Promise<{ ref: string; sku: string; units: number }[]>
  /** Somebody typing at the ERP's own screen. */
  edit(sku: string, field: 'price', value: string, at: string): Promise<void>
  nameFor(title: string): string
}

/** A database from another age. No API, no idempotency keys, names cut at 30 letters, prices as padded text, dates without a time. */
export class OldErp implements Erp {
  readonly label = 'Old ERP'; weather: Weather = sunny; readonly pg: PGlite
  constructor(pg: PGlite) { this.pg = pg }
  static async open(products: { sku: string; name: string; price: number }[], pg = new PGlite()) {
    const erp = new OldErp(pg)
    await pg.exec(`drop table if exists artikel; drop table if exists webuch;
      create table artikel(artnr char(18) primary key, bez char(30), vkpr char(10), lager int, aenddat char(8));
      create table webuch(lfdnr serial, belnr char(40), artnr char(18), menge int, buchdat char(8))`)
    for (const p of products) await pg.query('insert into artikel values($1, $2, $3, 0, $4)', [p.sku, erp.nameFor(p.name), pad(p.price), '20260101'])
    return erp
  }
  nameFor(title: string) { return title.toUpperCase().slice(0, 30).trim() }
  list() {
    return call(this.weather, 'erp.select', async () => (await this.pg.query<any>('select artnr, bez, vkpr, lager from artikel order by artnr')).rows
      .map(r => ({ sku: r.artnr.trim(), name: r.bez.trim(), price: Number(r.vkpr), stock: r.lager })))
  }
  write(sku: string, field: 'price' | 'name' | 'stock', value: string, was: string) {
    const col = { price: 'vkpr', name: 'bez', stock: 'lager' }[field], v = (x: string) => (field === 'price' ? pad(Number(x)) : x)
    return call(this.weather, 'erp.update', async () => ((await this.pg.query(`update artikel set ${col} = $2 where artnr = $1 and ${col} = $3`, [sku, v(value), v(was)])).affectedRows ?? 0) > 0)
  }
  /** The old system has no way to say "I already have this one", so the check and the insert are a single statement. */
  receipt(ref: string, sku: string, units: number, at: string) {
    return call(this.weather, 'erp.insert', async () => { await this.pg.query('insert into webuch(belnr, artnr, menge, buchdat) select $1, $2, $3, $4 where not exists(select 1 from webuch where belnr = $1 and artnr = $2)', [ref, sku, units, day(at).replaceAll('-', '')]) })
  }
  async receipts() { return (await this.pg.query<any>('select belnr, artnr, menge from webuch order by belnr, artnr')).rows.map(r => ({ ref: r.belnr.trim(), sku: r.artnr.trim(), units: r.menge })) }
  async edit(sku: string, _: 'price', value: string, at: string) { await this.pg.query('update artikel set vkpr = $2, aenddat = $3 where artnr = $1', [sku, pad(Number(value)), day(at).replaceAll('-', '')]) }
}
const pad = (n: number) => String(n).padStart(10, '0')

/** The modern replacement: records with ids, revisions and idempotency keys, and prices as decimals. */
export class NewErp implements Erp {
  readonly label = 'New ERP'; weather: Weather = sunny
  private items = new Map<string, { itemId: string; displayName: string; basePrice: string; quantityOnHand: number; revision: number }>()
  private inbound = new Map<string, { ref: string; sku: string; units: number }>()
  constructor(products: { sku: string; name: string; price: number }[]) { for (const p of products) this.items.set(p.sku, { itemId: p.sku, displayName: p.name, basePrice: (p.price / 100).toFixed(2), quantityOnHand: 0, revision: 1 }) }
  nameFor(title: string) { return title }
  list() { return call(this.weather, 'erp.get', () => [...this.items.values()].map(i => ({ sku: i.itemId, name: i.displayName, price: Math.round(Number(i.basePrice) * 100), stock: i.quantityOnHand })).sort((a, b) => (a.sku < b.sku ? -1 : 1))) }
  write(sku: string, field: 'price' | 'name' | 'stock', value: string, was: string) {
    return call(this.weather, 'erp.patch', () => {
      const i = this.items.get(sku)!, now = field === 'price' ? String(Math.round(Number(i.basePrice) * 100)) : field === 'name' ? i.displayName : String(i.quantityOnHand)
      if (now !== was) return false
      if (field === 'price') i.basePrice = (Number(value) / 100).toFixed(2); else if (field === 'name') i.displayName = value; else i.quantityOnHand = Number(value)
      i.revision++
      return true
    })
  }
  receipt(ref: string, sku: string, units: number) { return call(this.weather, 'erp.post', () => { this.inbound.set(`${ref}/${sku}`, { ref, sku, units }) }) }
  async receipts() { return [...this.inbound.values()].sort((a, b) => (a.ref + a.sku < b.ref + b.sku ? -1 : 1)) }
  async edit(sku: string, _: 'price', value: string) { this.items.get(sku)!.basePrice = (Number(value) / 100).toFixed(2) }
}
