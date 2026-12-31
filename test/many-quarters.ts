// Invents many quarters, plays each one and checks everything against the second calculation.
//   node test/many-quarters.ts 100 140        seeds 100 to 139
import { Db } from '../src/db.ts'
import { build } from '../src/world/build.ts'
import { audit, play } from './lib.ts'

const [from = 100, to = 110] = process.argv.slice(2).map(Number), db = await Db.open()
let bad = 0
for (let seed = from; seed < to; seed++) {
  const w = build(seed)
  try { const r = await play(w, {}, db); await audit(r.db, r.out, w); console.log(seed, 'ok') } catch (e) { bad++; console.log(seed, 'FAILED', (e as Error).message.split('\n').slice(0, 8).join(' ')) }
}
console.log(`${to - from - bad} of ${to - from} quarters right`)
process.exitCode = bad ? 1 : 0
