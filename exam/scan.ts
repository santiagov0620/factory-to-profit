// Makes a page look like the text that comes out of a bad scan: some characters read as others, a few lost,
// and now and then a stain. The numbers here were chosen before the first run and never adjusted.
import { rng } from '../src/rng.ts'
import type { World } from '../src/world/build.ts'

const LOOKS: Record<string, string> = { '0': 'O', '1': 'l', '5': 'S', '8': 'B', '6': 'G', '2': 'Z', O: '0', I: '1', l: '1', S: '5', B: '8' }
const WRONG = 0.016, LOST = 0.002, STAINED = 0.25

export function scanned(w: World, seed: number): World {
  const R = rng(seed)
  const page = (text: string[]) => {
    const rows = text.map(l => [...l].map(c => (c !== ' ' && c !== '-' && c !== '.' ? (R.chance(WRONG) && LOOKS[c]) || (R.chance(LOST) ? '' : c) : c)).join(''))
    if (R.chance(STAINED)) { const full = rows.map((l, i) => (l.trim().length > 12 && !/^[-=]+$/.test(l) ? i : -1)).filter(i => i >= 0), i = R.pick(full), l = rows[i]!, n = R.int(4, 9), at = R.int(0, Math.max(0, l.length - n)); rows[i] = l.slice(0, at) + l.slice(at, at + n).replace(/\S/g, '#') + l.slice(at + n) }
    return rows
  }
  return { ...w, events: w.events.map(e => (e.type === 'document' ? { ...e, doc: { ...e.doc, text: page(e.doc.text) } } : e)) }
}
