// Plays a quarter with the real model, or with its saved answers, and prints the score.
//   node exam/run.ts dev               the quarter we were allowed to look at while building
//   node exam/run.ts exam              the quarter nobody had seen. It was run once, after the code was frozen
//   add --live to ask the model for the answers that are not saved (VIA=claude-code or an API key)
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { brain, remember, type Ask, type Saved } from '../src/ai/brain.ts'
import { MODEL } from '../src/ai/claude.ts'
import { agreeable } from '../src/ai/people.ts'
import { Db } from '../src/db.ts'
import { drive, outsiders, setup } from '../src/system.ts'
import { build } from '../src/world/build.ts'
import { alone, scoreAlone } from './alone.ts'
import { score } from './score.ts'

export const SEEDS = { dev: 11, exam: 20261231 } as const
const args = process.argv.slice(2), which = args[0] === 'exam' ? 'exam' : 'dev', live = args.includes('--live')
const file = new URL(`./answers/${which}.json`, import.meta.url)
const saved: Saved = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { model: MODEL, date: new Date().toISOString().slice(0, 10), answers: {} }
const save = () => { writeFileSync(new URL('./answers/part.tmp', import.meta.url), JSON.stringify(saved, null, 1)); renameSync(new URL('./answers/part.tmp', import.meta.url), file) }

let asked = 0
const model = async (): Promise<Ask> => {
  const door = await import('../src/ai/claude.ts'), one = process.env.VIA === 'claude-code' ? door.claudeCode : await door.api()
  return async q => {
    for (let t = 1; ; t++) try { const a = await one(q); console.error(`answer ${++asked}`); return a } catch (e) { console.error((e as Error).message); if (t === 3) throw e; await new Promise(r => setTimeout(r, t * 15_000)) }
  }
}
const ask = remember(saved, live ? await model() : undefined, save), ai = brain(ask)
const w = build(SEEDS[which])

if (live) {
  // Reading a page depends on nothing else, so the pages can be read side by side.
  const pages = w.events.flatMap(e => (e.type === 'document' ? [e.doc] : []))
  await Promise.all(Array.from({ length: 6 }, async () => { for (let d; (d = pages.shift()); ) await ai.read({ id: d.id, kind: d.kind, sender: d.from, text: d.text }, []) }))
}
const db = await Db.open(), out = await outsiders()
await setup(db, w)
await drive({ world: w, db, out, ai, desk: agreeable })
const s = await score(db, w), one = args.includes('--alone') || existsSync(new URL(`./results/${which}.json`, import.meta.url)) ? scoreAlone(w, await alone(w, ask, live)) : null
const result = { quarter: which, seed: SEEDS[which], model: saved.model, date: saved.date, system: s, modelAlone: one }
if (args.includes('--save')) writeFileSync(new URL(`./results/${which}.json`, import.meta.url), JSON.stringify(result, null, 1) + '\n')
console.log(JSON.stringify(result, null, 1))
