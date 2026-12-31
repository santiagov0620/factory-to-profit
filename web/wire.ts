// The engine, the database and the page live in separate workers, so killing one leaves the others alive.
import type { Db, Row } from '../src/db.ts'
import { Db as Database } from '../src/db.ts'
import { Busy } from '../src/engine.ts'
import { BusyFar, caller } from './call.ts'
import type { Outsiders } from '../src/flows.ts'
import type { Event } from '../src/world/build.ts'

/** The same database class as everywhere else, with the real Postgres on the other side of a wire. */
export function farDb(call: ReturnType<typeof caller>): Db {
  const query = async (sql: string, params: unknown[] = []) => ({ rows: await call<Row[]>('query', sql, params) })
  return new Database({ query, exec: (sql: string) => call('exec', sql), transaction: async (fn: (t: any) => Promise<unknown>) => {
    await call('begin')
    try { const r = await fn({ query }); await call('commit'); return r } catch (e) { await call('rollback'); throw e }
  } } as any)
}
export function farOutsiders(call: ReturnType<typeof caller>): Outsiders {
  const far = (who: string, own: object = {}) => new Proxy(own, { get: (o: any, k: string) => (k in o ? o[k] : k === 'then' ? undefined : (...a: unknown[]) => call('outside', who, k, a).catch(e => { throw e instanceof BusyFar ? new Busy(e.message) : e })) })
  return { store: far('store'), bank: far('bank'), accounting: far('accounting'), erp: far('erp', { nameFor: (t: string) => t.toUpperCase().slice(0, 30).trim() }) } as any
}
export const farHappen = (call: ReturnType<typeof caller>) => (e: Event) => call<void>('happen', e)
