// The invoice of the "change the invoice" demo, with whatever the visitor typed.
import { factoryById, productBySku } from '../src/world/catalog.ts'
import { invoiceText, type Bill } from '../src/world/paper.ts'

export interface Change { price: number; count: number; bank: string; twice: boolean }
export const SKU = 'LMP-TBL-ARC', ORDERED = 48, factory = factoryById.get('F3')!, lamp = productBySku.get(SKU)!
export const asAgreed: Change = { price: lamp.cost, count: ORDERED, bank: factory.bank, twice: false }

export function billOf(c: Change): Bill {
  return { number: 'QW26-3318', date: '2026-06-12', po: 'PO-4107', currency: 'USD', bank: c.bank, charges: [], total: c.price * c.count, lines: [{ sku: SKU, alias: lamp.alias, code: lamp.code, qty: c.count, price: c.price, amount: c.price * c.count, pack: lamp.pack }] }
}
export const pageOf = (c: Change) => invoiceText(factory, billOf(c))
