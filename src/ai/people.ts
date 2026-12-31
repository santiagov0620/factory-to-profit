// The people in the simulation. They accept what the system suggests, each within their own limit.
import { decide, type Decision } from '../desk.ts'
import type { Desk } from '../system.ts'

export const agreeable: Desk = async (db, now) => {
  for (const x of await db.query(`select * from exceptions where status = 'open' order by at, id`)) {
    const d: Decision = x.kind === 'price' ? { action: 'keep_store' } : x.kind === 'bank' ? { action: x.findings[0].text.startsWith('The bank') ? 'book_fee' : 'wait' } : { action: x.proposal?.action ?? 'reject' }
    const pays = d.action.startsWith('pay')
    const who = pays && x.findings.some((f: any) => f.code === 'bank account') ? 'Ines' : pays && x.at_risk > 2000000 ? 'Ines' : pays && x.at_risk > 200000 ? 'Marcus' : 'Dana'
    await decide(db, now, x.id, who, d)
  }
}
