// Where people decide, and the record of what they decided.
import type { Db, Q } from './db.ts'
import { signal } from './engine.ts'
import type { Action } from './world/build.ts'

export async function sha256(text: string): Promise<string> {
  const b = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('')
}

/** Each line carries a fingerprint of the line before it, so an old line cannot be changed without breaking all later ones. */
export async function log(q: Q, at: string, actor: string, what: string, ref: string, detail: unknown = {}) {
  const [last] = await q.query('select chain from audit order by n desc limit 1'), text = JSON.stringify(detail)
  await q.query('insert into audit(at, actor, what, ref, detail, chain) values($1, $2, $3, $4, $5, $6)', [at, actor, what, ref, { text }, await sha256([last?.chain ?? '', at, actor, what, ref, text].join('|'))])
}
export async function logIsIntact(q: Q): Promise<boolean> {
  let chain = ''
  for (const r of await q.query('select * from audit order by n')) {
    chain = await sha256([chain, r.at, r.actor, r.what, r.ref, r.detail.text].join('|'))
    if (chain !== r.chain) return false
  }
  return true
}

export interface Decision { action: Action | 'book_fee' | 'wait' | 'keep_erp' | 'keep_store' | 'release'; note?: string }

/** Saves a person's decision and wakes the work that waits for it. Refuses people who are not allowed to take it. */
export const decide = (db: Db, at: string, id: string, person: string, d: Decision) => db.tx(async q => {
  const [x] = await q.query('select * from exceptions where id = $1 for update', [id]), [who] = await q.query('select * from people where name = $1', [person])
  if (!x || !who) throw new Error('unknown case or person')
  // A bill on hold is the one case that is decided twice: first hold it, later let it go.
  const bill = x.run.startsWith('document/'), release = d.action === 'release'
  if (release ? x.status !== 'decided' || x.decision.action !== 'hold' : x.status !== 'open') throw new Error(release ? `${id} is not on hold` : `${id} was already decided`)
  if (bill && !['pay_billed', 'pay_matched', 'hold', 'reject', 'release'].includes(d.action)) throw new Error(`"${d.action}" is not an answer for a bill`)
  const pays = d.action === 'pay_billed' || d.action === 'pay_matched' || release
  if (pays && x.at_risk > who.pay_limit) throw new Error(`${person} can decide up to ${who.pay_limit / 100} dollars and this case has ${x.at_risk / 100}`)
  const bank = x.findings.some((f: any) => f.code === 'bank account')
  if (bank && pays && who.role !== 'owner') throw new Error('Only the owner can pay when the bank account changed')
  await q.query(`update exceptions set status = 'decided', decision = $2 where id = $1`, [id, { ...d, by: person, at }])
  await log(q, at, person, `decided: ${d.action.replace('_', ' ')}`, x.ref, { case: id, note: d.note ?? null })
  await signal(q, x.run, release ? 'release' : 'decision', { ...d, by: person })
})
