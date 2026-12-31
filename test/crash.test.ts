import assert from 'node:assert/strict'
import { test } from 'node:test'
import { agreeable } from '../src/ai/people.ts'
import { standin } from '../src/ai/standin.ts'
import { Db } from '../src/db.ts'
import { Crash, Engine, start } from '../src/engine.ts'
import { products } from '../src/world/catalog.ts'
import { rng } from '../src/rng.ts'
import { NewErp, stormy } from '../src/systems.ts'
import { drive, outsiders, setup } from '../src/system.ts'
import { build, MONTH, WEEKS } from '../src/world/build.ts'
import { audit, play } from './lib.ts'

test('one month in which the program dies at every single step', async () => {
  const w = build(7, MONTH), seen = new Set<string>()
  const { db, out, crashes } = await play(w, { chaos: { point(x) { if (!seen.has(x)) { seen.add(x); throw new Crash(x) } } } })
  assert.equal(crashes, seen.size); assert.ok(crashes > 1500, `${crashes} crashes`)
  await audit(db, out, w)
})

test('calls that fail, and calls that work but never answer', async () => {
  const w = build(8, MONTH), db = await Db.open(), out = await outsiders(), R = rng(5)
  await setup(db, w)
  for (const s of [out.store, out.erp, out.accounting, out.bank]) s.weather = stormy(R.next, 0.05)
  await drive({ world: w, db, out, ai: standin(w), desk: agreeable })
  for (const s of [out.store, out.erp, out.accounting, out.bank]) s.weather = { before: () => false, lost: () => false }
  assert.ok(out.accounting.repeats > 0, 'some entries were sent twice')
  await audit(db, out, w)
})

test('news that arrives twice, and parcels reported before their order', async () => {
  const w = build(9, MONTH), R = rng(2)
  const events = w.events.flatMap(e => (R.chance(0.2) ? [e, e] : [e]))
  for (let i = 1; i < events.length; i++) { const a = events[i - 1]!, b = events[i]!; if (a.type === 'order' && b.type === 'shipped' && b.order === a.order.id && R.chance(0.5)) { events[i - 1] = { ...b, at: a.at }; events[i] = { ...a, at: b.at } } }
  const { db, out } = await play({ ...w, events })
  await audit(db, out, w)
})

test('a new ERP, with nothing else changed', async () => {
  const w = build(3, WEEKS), db = await Db.open(), out = await outsiders(new NewErp(products))
  await setup(db, w); await drive({ world: w, db, out, ai: standin(w), desk: agreeable })
  await audit(db, out, w)
})

test('a slow worker cannot finish work that another one took over', async () => {
  const db = await Db.open(); let done = 0, freeze: () => void = () => {}, frozen: () => void
  const waiting = new Promise<void>(r => { frozen = r }), clock = { now: () => '2026-07-01T00:00' }
  const flow = (slow: boolean) => ({ job: async (ctx: any) => { if (slow) await new Promise<void>(r => { freeze = r; frozen() }); await ctx.step('pay', async (q: any) => { done++; await q.query(`insert into inbox values('paid', 'x', 'x')`) }) } })
  await start(db, 'job/1', 'job', {})
  const slow = new Engine(db, clock, flow(true)).drain()
  await waiting
  await new Engine(db, clock, flow(false)).drain()
  freeze(); await slow
  assert.equal(done, 1); assert.equal((await db.query(`select status from runs`))[0]!.status, 'done')
})
