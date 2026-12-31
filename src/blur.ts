// Reading a damaged page. A bad scan turns 0 into O, loses a letter or hides part of a number under a stain.
// Nothing here guesses. It only says whether the marks that are left on the paper can be a given value.

const TWIN: Record<string, string> = { O: '0', o: '0', l: '1', I: '1', S: '5', B: '8', G: '6', Z: '2' }
const twins = (s: string) => s.replace(/[OolISBGZ]/g, c => TWIN[c]!)
/** The words of a line that have a digit in them, with the letters that look like digits turned into digits. */
export const unblur = (line: string) => line.replace(/\S*\d\S*/g, twins)
export const looksLike = (a: string, b: string) => { const k = (s: string) => twins(s).replace(/[^a-z0-9]/gi, '').toLowerCase(); return k(a) === k(b) }

/** Can this value be what was printed here, if one character is missing or some are under a stain? */
export function fits(line: string, digits: string): boolean {
  const same = (t: string, v: string) => t.length === v.length && [...t].every((c, i) => c === '#' || c === v[i])
  return unblur(line).split(/\s+/).map(t => t.replace(/[^\d#]/g, '')).some(t => /\d/.test(t) && (same(t, digits) || [...digits].some((_, i) => same(t, digits.slice(0, i) + digits.slice(i + 1)))))
}

/** Two names that differ in at most one letter, or two when they are long. A different digit is always a different name. */
export function near(a: string, b: string): boolean {
  const [x, y] = [a, b].map(s => s.toLowerCase().replace(/[^a-z0-9]/g, '')) as [string, string], most = Math.min(x.length, y.length) >= 12 ? 2 : 1
  if (x.replace(/\D/g, '') !== y.replace(/\D/g, '')) return false
  if (Math.min(x.length, y.length) < 6 || Math.abs(x.length - y.length) > most) return x === y
  let row = Array.from({ length: y.length + 1 }, (_, j) => j)
  for (let i = 1; i <= x.length; i++) row = row.reduce<number[]>((next, up, j) => { next.push(j ? Math.min(up + 1, next[j - 1]! + 1, row[j - 1]! + (x[i - 1] === y[j - 1] ? 0 : 1)) : i); return next }, [])
  return row[y.length]! <= most
}

/** Turns look-alike letters into digits in the fields that can only hold digits. A clean reading comes back as it was. */
export function tidy<T extends object>(reading: T, arrived: string): T {
  const r = structuredClone(reading) as any, number = (o: any, ...keys: string[]) => { for (const k of keys) if (typeof o?.[k] === 'string') o[k] = twins(o[k]) }
  number(r, 'total', 'date'); for (const x of [...(r.lines ?? []), ...(r.charges ?? [])]) number(x, 'amount', 'value', 'duty', 'rate', 'code')
  // The date of a paper in dollars only decides which day we pay, so the day it arrived is good enough. In euros it also sets the rate.
  if (!/^\d{4}-\d\d-\d\d$/.test(r.date) && (r.currency ?? 'USD') === 'USD') r.date = arrived.slice(0, 10)
  return r
}
