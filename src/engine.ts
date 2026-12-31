// The log that survives a crash.
//
// Work is written as an ordinary function made of named steps. Each finished step is saved in the same transaction as the
// changes it made. After a crash the function starts again from the top, and finished steps return what they saved.
//
// Steps that touch another system cannot share our transaction, so they are written down before the call. If we crash without
// knowing whether the call arrived, the next attempt asks the other system first, or repeats the call with the same key.
import type { Db, Q, Row } from './db.ts'
import { plus } from './time.ts'

export class Crash extends Error {}
export class Busy extends Error { override name = 'Busy' }
class Suspend extends Error {
  until: string | null; signal: string | null
  constructor(until: string | null, signal: string | null) { super('waiting'); this.until = until; this.signal = signal }
}
class LostRun extends Error {}

/** Tests put a bomb here. In normal use nothing ever goes off. */
export interface Chaos { point(where: string): void }
export const calm: Chaos = { point() {} }

export interface Clock { now(): string }
export interface Outside<T> { find?: (key: string) => Promise<T | null>; send: (key: string) => Promise<T> }

export interface Ctx {
  run: string
  db: Db
  /** Reads without saving anything. */
  look(sql: string, params?: unknown[]): Promise<Row[]>
  /** A place where a test may crash us. */
  bomb(where: string): void
  now(): string
  /** Changes in our own database. Happens once. */
  step<T>(name: string, fn: (q: Q) => Promise<T>): Promise<T>
  /** A call to another system. Its effect happens once, even if we crash around it. */
  outside<T>(name: string, call: Outside<T>): Promise<T>
  /** Waits for something to happen, or until a date. Returns null if the date came first. */
  wait<T>(signal: string, until?: string): Promise<T | null>
  sleep(until: string): Promise<void>
}
export type Workflow = (ctx: Ctx, input: any) => Promise<void>

export const start = (q: Q, id: string, kind: string, input: unknown) =>
  q.query('insert into runs(id, kind, input) values($1, $2, $3) on conflict do nothing', [id, kind, input])

export async function signal(q: Q, run: string, name: string, payload: unknown = {}) {
  await q.query('insert into signals(run, name, payload) values($1, $2, $3) on conflict do nothing', [run, name, payload])
  await q.query(`update runs set status = 'ready' where id = $1 and status = 'waiting'`, [run])
}

const RETRIES = 8

export class Engine {
  db: Db; clock: Clock; flows: Record<string, Workflow>; chaos: Chaos
  constructor(db: Db, clock: Clock, flows: Record<string, Workflow>, chaos: Chaos = calm) { this.db = db; this.clock = clock; this.flows = flows; this.chaos = chaos }

  /** Runs everything that can run now. Returns how many runs moved. */
  async drain(): Promise<number> {
    let moved = 0
    for (;;) {
      const [run] = await this.db.query(
        `update runs set epoch = epoch + 1 where id = (select id from runs where status = 'ready' or (status = 'waiting' and wake_at <= $1) order by seq limit 1 for update skip locked) returning *`, [this.clock.now()])
      if (!run) return moved
      await this.advance(run)
      moved++
    }
  }

  async nextWake(): Promise<string | null> {
    return (await this.db.query(`select min(wake_at) as at from runs where status = 'waiting'`))[0]?.at ?? null
  }

  private async advance(run: any) {
    const done = new Map((await this.db.query('select name, status, result from steps where run = $1', [run.id])).map(s => [s.name as string, s]))
    const { db, clock, chaos } = this
    // Another worker may have taken this run over while we were slow. Its number is then higher than ours and we must stop.
    const mine = async (q: Q) => { if (!(await q.query('select 1 from runs where id = $1 and epoch = $2 for update', [run.id, run.epoch])).length) throw new LostRun(run.id) }
    const save = (q: Q, name: string, status: string, result: unknown) =>
      q.query(`insert into steps(run, name, status, result, at) values($1, $2, $3, $4, $5) on conflict(run, name) do update set status = excluded.status, result = excluded.result`, [run.id, name, status, JSON.stringify(result ?? null), clock.now()])
    const ctx: Ctx = {
      run: run.id, db, now: () => clock.now(), look: (sql, params) => db.query(sql, params), bomb: where => chaos.point(`${run.id} ${where}`),
      async step(name, fn) {
        const old = done.get(name)
        if (old) return old.result
        chaos.point(`${run.id} before ${name}`)
        const result = await db.tx(async q => { await mine(q); const r = await fn(q); await save(q, name, 'done', r); chaos.point(`${run.id} inside ${name}`); return r })
        chaos.point(`${run.id} after ${name}`)
        return result
      },
      async outside(name, call) {
        const old = done.get(name), key = `${run.id}/${name}`
        if (old?.status === 'done') return old.result
        if (!old) await db.tx(async q => { await mine(q); await save(q, name, 'started', null) })
        chaos.point(`${run.id} about to call ${name}`)
        const known = old && call.find ? await call.find(key) : null
        const result = known ?? (await call.send(key))
        chaos.point(`${run.id} called ${name}, answer not saved`)
        await db.tx(async q => { await mine(q); await save(q, name, 'done', result) })
        chaos.point(`${run.id} saved ${name}`)
        return result
      },
      async wait(name, until) {
        const old = done.get(`wait ${name}`)
        if (old) return old.result
        const [s] = await db.query('select payload from signals where run = $1 and name = $2', [run.id, name])
        if (!s && !(until && until <= clock.now())) throw new Suspend(until ?? null, name)
        await db.tx(async q => { await mine(q); await save(q, `wait ${name}`, 'done', s?.payload ?? null) })
        return s?.payload ?? null
      },
      async sleep(until) { if (until > clock.now()) throw new Suspend(until, null) },
    }
    try {
      await this.flows[run.kind]!(ctx, run.input)
      await db.query(`update runs set status = 'done', wake_at = null, error = null where id = $1 and epoch = $2`, [run.id, run.epoch])
    } catch (e) {
      if (e instanceof Suspend) {
        // A signal may have arrived between our look and this line. The check inside the update closes that gap.
        await db.query(`update runs set status = 'waiting', wake_at = $3, attempts = 0 where id = $1 and epoch = $2`, [run.id, run.epoch, e.until])
        if (e.signal) await db.query(`update runs set status = 'ready' where id = $1 and status = 'waiting' and exists(select 1 from signals where run = $1 and name = $2)`, [run.id, e.signal])
      } else if (e instanceof LostRun) { /* the other worker has it */
      } else if (e instanceof Busy) {
        const stuck = run.attempts + 1 >= RETRIES
        await db.query(`update runs set status = $3, wake_at = $4, attempts = attempts + 1, error = $5 where id = $1 and epoch = $2`, [run.id, run.epoch, stuck ? 'stuck' : 'waiting', plus(clock.now(), 0, 2 ** run.attempts), e.message])
      } else if (e instanceof Crash) throw e
      else await db.query(`update runs set status = 'stuck', wake_at = null, error = $3 where id = $1 and epoch = $2`, [run.id, run.epoch, String((e as Error).message)])
    }
  }
}
