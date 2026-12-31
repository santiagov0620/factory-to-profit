// Not an AI. It knows the answers, so the tests can check everything around the AI without calling one.
import type { CustomsReading, FreightReading, InvoiceReading } from '../check.ts'
import type { World } from '../world/build.ts'
import type { Ai } from './ai.ts'

const money = (c: number) => (c / 100).toFixed(2)
const plain = (s: string) => s.replace(/,/g, '')

export function standin(w: World): Ai {
  const truth = new Map(w.truth.map(t => [t.doc, t]))
  const messages = w.events.flatMap(e => (e.type === 'message' ? [e.message] : []))
  return {
    async read(page) {
      const t = truth.get(page.id)!, text = page.text
      const after = (re: RegExp) => { for (const l of text) { const m = re.exec(l); if (m) return m[1]! } throw new Error(`stand-in cannot read ${page.id} ${re}`) }
      if (page.kind === 'invoice') {
        const b = t.bill!, same = (a: number, c: number) => a === c
        const at = (label: string, amount: number) => { const i = text.findIndex(l => l.includes(label.slice(0, 28))); const d = (l?: string) => (l ?? '').replace(/\D/g, '').includes(String(amount)); return d(text[i]) ? i + 1 : i + 2 }
        const r: InvoiceReading = {
          number: b.number, date: b.date, order: b.po, currency: b.currency, bank: b.bank, total: money(b.total),
          lines: b.lines.map(x => ({ at: at(x.alias, x.amount), sku: x.sku, text: x.alias, amount: money(x.amount), per_carton: null, unit: 'piece' as const, count: x.qty })),
          charges: b.charges.map(c => ({ at: at(c.label, c.amount), label: c.label, amount: money(c.amount) })),
        }
        for (const [i, x] of r.lines.entries()) {
          const l = text[x.at - 1]!, q = b.lines[i]!
          if (/ dz /.test(l)) { x.unit = 'dozen'; x.count = q.qty / 12 } else if (text.some(y => y.includes('PCS/CTN'))) { x.unit = 'carton'; x.count = q.qty / q.pack; x.per_carton = q.pack }
          if (!same(x.count * (x.unit === 'dozen' ? 12 : x.per_carton ?? 1), q.qty)) throw new Error('stand-in is wrong')
        }
        return r
      }
      const head = { date: after(/(?:Issued|Entry date) (\S+)/), shipment: after(/^Container (\S+)/) }
      if (page.kind === 'freight_bill') {
        const from = text.findIndex(l => l.startsWith('---')), to = text.findLastIndex(l => l.startsWith('---'))
        return { ...head, number: after(/^Freight invoice (\S+)/), size: after(/\((.+?)\)/), total: plain(after(/^Total due USD\s+(\S+)/)), charges: text.slice(from + 1, to).map((l, i) => { const m = /^(.*?)\s{2,}(\S+)$/.exec(l)!; return { at: from + 2 + i, label: m[1]!, amount: plain(m[2]!) } }) } satisfies FreightReading
      }
      return { ...head, number: after(/^Entry summary (\S+)/), total: plain(after(/now due\s+(\S+)/)), lines: text.flatMap((l, i) => { const m = /^(\d{4}\.\d\d)\s+(\S+)\s+(\S+)%\s+(\S+)$/.exec(l); return m ? [{ at: i + 1, code: m[1]!, value: plain(m[2]!), rate: m[3]!, duty: plain(m[4]!) }] : [] }) } satisfies CustomsReading
    },
    async investigate(file) {
      const t = truth.get(file.doc)!
      return { action: t.action, why: 'known answer', proof: messages.filter(m => m.about === file.ref && m.from.includes('Quillmoor')).map(m => m.id) }
    },
  }
}
