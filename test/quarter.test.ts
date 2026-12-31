import { test } from 'node:test'
import { build, MONTH, QUARTER, WEEKS } from '../src/world/build.ts'
import { audit, play } from './lib.ts'

for (const [name, plan, seed] of [['three weeks', WEEKS, 3], ['a month', MONTH, 7], ['a quarter', QUARTER, 11]] as const)
  test(`${name}, to the cent`, async () => { const w = build(seed, plan), { db, out } = await play(w); await audit(db, out, w) })
