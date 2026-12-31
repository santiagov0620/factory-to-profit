// Draws the paperwork the way each factory would: its own words, units, columns and number format.
import type { Factory } from './catalog.ts'
import { COMPANY, productBySku } from './catalog.ts'

export interface BillLine { sku: string | null; alias: string; code: string | null; qty: number; price: number; amount: number; pack: number }
export interface Bill { number: string; date: string; po: string; currency: string; bank: string; lines: BillLine[]; charges: { label: string; amount: number }[]; total: number }

const en = (c: number) => (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const eu = (c: number) => (c / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const l = (s: string, n: number) => s.slice(0, n).padEnd(n)
const r = (s: string, n: number) => s.padStart(n)
const dmy = (d: string, sep: string) => d.split('-').reverse().join(sep)
const RULE = '-'.repeat(72)

export function invoiceText(f: Factory, b: Bill): string[] {
  const out: string[] = []
  switch (f.style) {
    case 'plain':
      out.push(f.name.toUpperCase(), `${f.port}, ${f.country}`, '', 'COMMERCIAL INVOICE', `No. ${b.number}`, `Date: ${b.date}`, `Buyer: ${COMPANY}`, `Your order: ${b.po}`, RULE,
        `${l('Item', 9)}${l('Description', 34)}${r('Pcs', 6)}${r('Price', 9)}${r('Amount', 13)}`, RULE)
      for (const x of b.lines) out.push(`${l(x.code ?? '', 9)}${l(x.alias, 34)}${r(String(x.qty), 6)}${r(en(x.price), 9)}${r(en(x.amount), 13)}`)
      for (const c of b.charges) out.push(`${l('', 9)}${l(c.label, 49)}${r(en(c.amount), 13)}`)
      out.push(RULE, `${l('TOTAL ' + b.currency, 58)}${r(en(b.total), 13)}`, '', `Bank account: ${b.bank}`, 'Payment 30 days after invoice date')
      break
    case 'portuguese':
      out.push(f.name, `${f.port} - Portugal`, '', `FACTURA ${b.number}`, `Data ${dmy(b.date, '-')}`, `Cliente ${COMPANY}`, `V/ encomenda n. ${b.po}`, RULE,
        `${l('Qtd', 6)}${l('Designacao', 36)}${r('P. unit.', 12)}${r('Total', 14)}`, RULE)
      for (const x of b.lines) out.push(`${l(String(x.qty), 6)}${l(x.alias, 36)}${r(eu(x.price), 12)}${r(eu(x.amount), 14)}`)
      for (const c of b.charges) out.push(`${l('', 6)}${l(c.label, 48)}${r(eu(c.amount), 14)}`)
      out.push(RULE, `${l('Total a pagar (' + b.currency + ')', 54)}${r(eu(b.total), 14)}`, '', `IBAN ${b.bank}`, 'Isento de IVA - exportacao. Pagamento a 30 dias.')
      break
    case 'cartons':
      out.push(`${f.name}   ${f.port}, ${f.country}`, `INVOICE ${b.number}   ${b.date}`, `SOLD TO ${COMPANY}   PO# ${b.po}`, RULE,
        `${l('MODEL / DESCRIPTION', 34)}${r('CTNS', 6)}${r('PCS/CTN', 9)}${r('USD/PC', 10)}${r('AMOUNT', 13)}`.replace('USD', b.currency), RULE)
      for (const x of b.lines) out.push(`${l(x.alias, 34)}${r(String(x.qty / x.pack), 6)}${r(String(x.pack), 9)}${r(en(x.price), 10)}${r(en(x.amount), 13)}`)
      for (const c of b.charges) out.push(`${l(c.label, 59)}${r(en(c.amount), 13)}`)
      out.push(RULE, `${l('TOTAL ' + b.currency, 59)}${r(en(b.total), 13)}`, `T/T TO ACCOUNT ${b.bank}`, '14 DAYS FROM INVOICE DATE')
      break
    case 'dozens':
      out.push(f.name, 'Handloom exporters since 1974', `${f.port}, ${f.country}`, '', `Tax invoice no.: ${b.number}`, `Dated: ${dmy(b.date, '/')}`, `Consignee: ${COMPANY}`, `Buyer's order no.: ${b.po}`, RULE,
        `${l('Art. no.', 11)}${l('Particulars', 30)}${r('Qty', 8)}${r('Rate/dz', 11)}${r('Value', 12)}`, RULE)
      for (const x of b.lines) out.push(`${l(x.code ?? '', 11)}${l(x.alias, 30)}${r(`${x.qty / 12} dz`, 8)}${r(en(x.price * 12), 11)}${r(en(x.amount), 12)}`)
      for (const c of b.charges) out.push(`${l('', 11)}${l(c.label, 49)}${r(en(c.amount), 12)}`)
      out.push(RULE, `${l(`Invoice value (${b.currency})`, 60)}${r(en(b.total), 12)}`, '', `Remit to A/c ${b.bank}`)
      break
    case 'turkish':
      out.push(f.name.toUpperCase(), `${f.port} / TURKIYE`, '', `FATURA NO: ${b.number}      TARIH: ${dmy(b.date, '.')}`, `ALICI: ${COMPANY.toUpperCase()}`, `SIPARIS: ${b.po}`, RULE,
        `${l('MAL CINSI', 34)}${r('ADET', 7)}${r('FIYAT', 12)}${r('TUTAR', 14)}`, RULE)
      for (const x of b.lines) out.push(`${l(x.alias, 34)}${r(String(x.qty), 7)}${r(eu(x.price), 12)}${r(eu(x.amount), 14)}`)
      for (const c of b.charges) out.push(`${l(c.label, 53)}${r(eu(c.amount), 14)}`)
      out.push(RULE, `${l('GENEL TOPLAM ' + b.currency, 53)}${r(eu(b.total), 14)}`, '', `BANKA HESAP: ${b.bank}`)
      break
    case 'stacked':
      out.push(f.name, `${f.port}, ${f.country}`, `Invoice ${b.number} of ${b.date} for order ${b.po}`, `Bill to ${COMPANY}`, '')
      for (const x of b.lines) out.push(`${x.code ? x.code + '  ' : ''}${x.alias}`, `     ${x.qty} pieces at ${b.currency} ${en(x.price)} each ........ ${en(x.amount)}`)
      for (const c of b.charges) out.push(c.label, `     ........ ${en(c.amount)}`)
      out.push('', `Amount due ${b.currency} ${en(b.total)}`, `Please pay to ${b.bank} within 30 days.`)
  }
  return out
}

export interface FreightCharge { label: string; amount: number }
export function freightText(n: string, date: string, container: string, size: string, from: string, charges: FreightCharge[], total: number): string[] {
  return ['BLUE MERIDIAN FORWARDING', 'Freight invoice ' + n, `Issued ${date}`, `Customer ${COMPANY}`, `Container ${container}  (${size})  ex ${from}`, RULE,
    ...charges.map(c => `${l(c.label, 56)}${r(en(c.amount), 14)}`), RULE, `${l('Total due USD', 56)}${r(en(total), 14)}`, 'Pay to US-4471-2290-0083 within 14 days']
}

export interface DutyLine { hs: string; value: number; rate: number; duty: number }
export function customsText(n: string, date: string, container: string, lines: DutyLine[], total: number): string[] {
  return ['DOCKSIDE CUSTOMS BROKERS', `Entry summary ${n}`, `Entry date ${date}`, `Importer ${COMPANY}`, `Container ${container}`, RULE,
    `${l('Tariff code', 16)}${r('Entered value USD', 20)}${r('Rate', 10)}${r('Duty USD', 14)}`, RULE,
    ...lines.map(x => `${l(x.hs, 16)}${r(en(x.value), 20)}${r((x.rate / 100).toFixed(2) + '%', 10)}${r(en(x.duty), 14)}`), RULE,
    `${l('Duty paid on your behalf, now due', 46)}${r(en(total), 14)}`, 'Pay to US-9032-7716-0415 within 10 days']
}

export const nameOf = (sku: string) => productBySku.get(sku)!.name
