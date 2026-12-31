// Plays a quarter with the saved answers of the model and prints the score.
//   node exam/run.ts dev               the quarter we were allowed to look at while building
//   node exam/run.ts exam              the quarter nobody had seen. It was run once, after the code was frozen
//   node exam/run.ts scans             the exam quarter again, with every page damaged like a bad scan. results/scans-before.json is the first try
//   node exam/run.ts fresh             a third quarter, damaged too, run once after the system learned to read bad scans
//   add --live to ask the model for the answers that are missing (VIA=claude-code, VIA=relay or an API key)
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { Ai } from '../src/ai/ai.ts'
import { brain, keyOf, NoAnswer, remember, type Ask, type Question, type Saved } from '../src/ai/brain.ts'
import { MODEL, sideBySide } from '../src/ai/claude.ts'
import { agreeable } from '../src/ai/people.ts'
import { standin } from '../src/ai/standin.ts'
import { Db } from '../src/db.ts'
import { drive, outsiders, setup } from '../src/system.ts'
import { build } from '../src/world/build.ts'
import { alone, scoreAlone } from './alone.ts'
import { scanned } from './scan.ts'
import { score } from './score.ts'

export const SEEDS = { dev: 11, exam: 20261231, scans: 20261231, fresh: 20270101 } as const
const args = process.argv.slice(2), which = (['exam', 'scans', 'fresh'] as const).find(x => x === args[0]) ?? 'dev', live = args.includes('--live')
const file = new URL(`./answers/${which}.json`, import.meta.url)
const saved: Saved = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { model: MODEL, date: new Date().toISOString().slice(0, 10), answers: {} }

const sharp = build(SEEDS[which]), w = which === 'scans' ? scanned(sharp, 1) : which === 'fresh' ? scanned(sharp, 2) : sharp
const page = new Map(sharp.events.flatMap(e => (e.type === 'document' ? [[e.doc.id, e.doc.text] as const] : []))), db = await Db.open()
let missing = new Map<string, Question>()
const used = new Set<string>(), recall: Ask = async q => { const a = await remember(saved)(q); used.add(await keyOf(q)); return a }
/** While answers are missing we go on with the known ones, only to find out which questions come next. */
const later = <T>(first: Promise<T>, then: () => Promise<T>) => first.catch(async e => { if (!(e instanceof NoAnswer) || !live) throw e; missing.set(await keyOf(e.question), e.question); return then() })

async function play() {
  used.clear()
  const real = brain(recall), known = standin(w)
  const ai: Ai = { read: (p, x) => later(real.read(p, x), () => known.read({ ...p, text: page.get(p.id)! }, [])), investigate: (f, l) => later(real.investigate(f, l), () => known.investigate(f, l)) }
  await db.wipe(); await setup(db, w)
  await drive({ world: w, db, out: await outsiders(), ai, desk: agreeable })
  const direct = await alone(w, q => later(recall(q), async () => ({ pay: '0', hold: false, why: '' })))
  return { quarter: which, seed: SEEDS[which], model: saved.model, date: saved.date, system: await score(db, w), modelAlone: scoreAlone(w, direct) }
}

let result = await play()
while (missing.size) {
  console.error(`${missing.size} questions for ${MODEL}`)
  const todo = [...missing.values()], got = await sideBySide(todo)
  for (const [i, q] of todo.entries()) if (got[i] !== undefined) saved.answers[await keyOf(q)] = got[i]
  writeFileSync(new URL('./answers/part.tmp', import.meta.url), JSON.stringify(saved, null, 1) + '\n'); renameSync(new URL('./answers/part.tmp', import.meta.url), file)
  if (got.every(a => a === undefined)) throw new Error('the model did not answer')
  missing = new Map(); result = await play()
}
if (args.includes('--save')) {
  // Keep only the answers this version of the code really asks for.
  saved.answers = Object.fromEntries(Object.entries(saved.answers).filter(([k]) => used.has(k)))
  writeFileSync(file, JSON.stringify(saved, null, 1) + '\n')
  writeFileSync(new URL(`./results/${which}.json`, import.meta.url), JSON.stringify(result, null, 1) + '\n')
}
console.log(JSON.stringify(result, null, 1))
