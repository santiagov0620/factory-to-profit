// What the "pull the plug" demo plays, and how we know that it ended right.
import { balances } from '../src/books.ts'
import type { Q } from '../src/db.ts'
import { sha256 } from '../src/desk.ts'
import { profits } from '../src/stock.ts'
import { MONTH } from '../src/world/build.ts'

export const PLUG = { seed: 7, plan: MONTH }
/** A fingerprint of every account and of the profit of every order. */
export async function ending(q: Q): Promise<{ books: string; steps: number }> {
  return { books: await sha256(JSON.stringify([await balances(q), await profits(q)])), steps: (await q.query(`select count(*)::int as n from steps where status = 'done'`))[0]!.n }
}
