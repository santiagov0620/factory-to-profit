// Money is always whole cents. Nothing in this project multiplies a price by a float.

/** Splits a total over weights so that the parts add up to the total, to the cent. */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0)
  if (!Number.isSafeInteger(total) || sum <= 0) throw new Error(`cannot split ${total} over ${sum}`)
  const t = BigInt(Math.abs(total)), s = BigInt(sum)
  const parts = weights.map((w, i) => ({ i, whole: Number((t * BigInt(w)) / s), rest: (t * BigInt(w)) % s }))
  let left = Math.abs(total) - parts.reduce((a, p) => a + p.whole, 0)
  for (const p of [...parts].sort((a, b) => (a.rest === b.rest ? a.i - b.i : a.rest < b.rest ? 1 : -1))) {
    if (left-- <= 0) break
    p.whole += 1
  }
  return parts.map(p => (total < 0 ? -p.whole : p.whole))
}

/** Cost of units lo..hi of a lot that cost `total` for `n` units. Neighbouring slices never lose or invent a cent. */
export function slice(total: number, n: number, lo: number, hi: number): number {
  const at = (k: number) => Number((BigInt(total) * BigInt(k)) / BigInt(n))
  return at(hi) - at(lo)
}

/** Foreign cents to US cents. `rate` is US dollars per unit, times one million. */
export function toUsd(cents: number, rate: number): number {
  const v = BigInt(cents) * BigInt(rate), half = 500_000n
  return Number((v >= 0n ? v + half : v - half) / 1_000_000n)
}

/** "1234.50" to 123450. Anything else is refused: a guess about money is worse than a stop. */
export function cents(text: string): number {
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim())
  if (!m) throw new Error(`not an amount: ${text}`)
  const v = Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0'))
  return m[1] ? -v : v
}

export const show = (c: number, currency = 'USD'): string => {
  const s = (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `${c < 0 ? '-' : ''}${currency === 'USD' ? '$' : currency === 'EUR' ? '€' : currency + ' '}${s}`
}
