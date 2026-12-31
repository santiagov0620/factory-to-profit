// What the AI may do here: read a page, and look around before it suggests what to do. It never says how much to pay.
import type { Finding, InvoiceReading, Reading } from '../check.ts'
import type { Q } from '../db.ts'
import type { Action, DocKind } from '../world/build.ts'

export interface Page { id: string; kind: DocKind; sender: string; text: string[] }
export interface Proposal { action: Action; why: string; /** Ids of the messages that support it. */ proof: string[]; /** Lines that are one of our products under a name we did not know. */ names?: { at: number; sku: string }[] }
export interface CaseFile { doc: string; kind: DocKind; ref: string; at: string; page: string[]; reading: Reading; findings: Finding[] }
export type Tool = (name: string, about: string) => Promise<string>
export interface Ai {
  read(page: Page, problems: string[]): Promise<Reading>
  investigate(file: CaseFile, look: Tool): Promise<Proposal | null>
}

/** The rooms the investigator may enter. All of them are read only. */
export const looker = (q: Q, now: string): Tool => async (name, about) => {
  const list = (rows: unknown[]) => (rows.length ? rows.map(r => JSON.stringify(r)).join('\n') : 'nothing found')
  switch (name) {
    case 'messages': return list(await q.query(`select id, at, sender as "from", recipient as "to", text from messages where about = $1 and at <= $2 order by at`, [about, now]))
    case 'order': return list(await q.query(`select l.sku, p.name, l.qty as ordered, l.price as agreed_price_cents, o.currency from po_lines l join products p on p.sku = l.sku join purchase_orders o on o.id = l.po where l.po = $1 order by l.sku`, [about]))
    case 'receipt': return list(await q.query(`select sku, units as counted, at from lots where po = $1 or shipment = $1 order by sku`, [about]))
    case 'supplier': return list(await q.query(`select s.name, s.bank as account_on_file, s.currency, s.terms as days_to_pay from suppliers s join purchase_orders o on o.factory = s.id where o.id = $1`, [about]))
    case 'papers': return list(await q.query(`select id, kind, at, status, reading->>'number' as number, billed as billed_cents from documents where ref = $1 and at <= $2 order by at`, [about, now]))
    default: return `there is no tool called ${name}`
  }
}
export const TOOLS = ['messages', 'order', 'receipt', 'supplier', 'papers'] as const

/** A new name counts only for a line nobody could place, and for a product of that order that no other line bills. */
export async function newNames(q: Q, p: Proposal, file: CaseFile): Promise<{ text: string; sku: string }[]> {
  if (file.kind !== 'invoice' || !p.names?.length) return []
  const lines = (file.reading as InvoiceReading).lines, free = new Set((await q.query('select sku from po_lines where po = $1', [file.ref])).map(r => r.sku as string).filter(s => !lines.some(l => l.sku === s)))
  return p.names.flatMap(n => { const l = lines.find(x => x.at === n.at && x.sku === null); return l && free.delete(n.sku) ? [{ text: l.text, sku: n.sku }] : [] })
}

/** Paying more than we agreed needs a yes from our own side, written down, in a message the AI can point at. */
export async function guard(q: Q, p: Proposal, file: CaseFile): Promise<{ proposal: Proposal; note: string | null }> {
  if (p.action !== 'pay_billed') return { proposal: p, note: null }
  const ours = p.proof.length ? await q.query(`select id from messages where id = any($1) and about = $2 and sender like '%, Quillmoor Home'`, [p.proof, file.ref]) : []
  if (ours.length) return { proposal: p, note: null }
  return { proposal: { ...p, action: 'pay_matched' }, note: 'The AI suggested paying the full bill without a message where our side says yes, so the suggestion was lowered.' }
}
