// Runs a small world once and counts every place where the program could die. Then it runs that world again for each place,
// kills the program exactly there, lets a new one continue, and checks the final books to the cent.
//   node test/crash-everywhere.ts            every place, split over the processors
//   node test/crash-everywhere.ts 25         every 25th place
import { spawn } from 'node:child_process'
import { availableParallelism } from 'node:os'
import { Db } from '../src/db.ts'
import { Crash, type Chaos } from '../src/engine.ts'
import { build, WEEKS } from '../src/world/build.ts'
import { audit, play } from './lib.ts'

export function counter() { let n = 0; const where: string[] = []; return { point(w: string) { n++; where.push(w) }, get n() { return n }, where } }
/** Dies the first time the given place is reached. */
export function bombAt(k: number): Chaos & { went: string | null } { let n = 0; return { went: null, point(w) { if (++n === k) { this.went = w; throw new Crash(w) } } } }

export async function crashAt(places: number[], onOne?: (k: number, where: string) => void) {
  const w = build(3, WEEKS), db = await Db.open()
  for (const k of places) {
    const chaos = bombAt(k), r = await play(w, { chaos }, db)
    if (r.crashes !== 1) throw new Error(`place ${k} was never reached`)
    try { await audit(r.db, r.out, w) } catch (e) { throw new Error(`crash at place ${k} (${chaos.went}): ${(e as Error).message}`) }
    onOne?.(k, chaos.went!)
  }
}
export async function countPlaces() { const c = counter(), w = build(3, WEEKS); await play(w, { chaos: c }); return c }

if (import.meta.main) {
  const [every = '1', part, parts] = process.argv.slice(2)
  if (part === undefined) {
    const n = availableParallelism(), t = Date.now(), total = (await countPlaces()).n
    const codes = await Promise.all(Array.from({ length: n }, (_, i) => new Promise<number>(done => spawn(process.execPath, [import.meta.filename, every, String(i), String(n)], { stdio: 'inherit' }).on('close', c => done(c ?? 1)))))
    if (codes.some(c => c)) process.exit(1)
    console.log(`Killed the program in ${Math.ceil(total / Number(every))} of ${total} places. Every time the books ended the same, to the cent. ${Math.round((Date.now() - t) / 1000)} s`)
  } else {
    const total = (await countPlaces()).n
    await crashAt(Array.from({ length: Math.ceil(total / Number(every)) }, (_, i) => 1 + i * Number(every)).filter((_, i) => i % Number(parts) === Number(part)))
  }
}
