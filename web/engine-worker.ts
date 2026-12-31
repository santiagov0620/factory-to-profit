// The program itself. The page can kill it at any moment.
import { agreeable } from '../src/ai/people.ts'
import { standin } from '../src/ai/standin.ts'
import { drive } from '../src/system.ts'
import { build, type Event } from '../src/world/build.ts'
import { nameOf } from '../src/world/paper.ts'
import { PLUG } from './plug.ts'
import { caller } from './call.ts'
import { farDb, farHappen, farOutsiders } from './wire.ts'

const say = (now: string, e: Event | null): string | null => {
  switch (e?.type) {
    case 'document': return `${{ invoice: 'Invoice', freight_bill: 'Freight bill', customs_entry: 'Customs entry' }[e.doc.kind]} from ${e.doc.from}`
    case 'scan': return `Warehouse counted ${e.lines.reduce((a, l) => a + l.units, 0)} pieces`
    case 'order': return `Order ${e.order.id}: ${e.order.lines.map(l => nameOf(l.sku)).join(', ')}`
    case 'shipped': return `Parcel for ${e.order} left`
    case 'refund': return `${e.order} came back`
    case 'edit': return `Somebody changed a ${e.field} in the ${e.side === 'erp' ? 'ERP' : 'store'}`
    case 'payout': return 'The store sent its weekly payout'
    default: return now.endsWith('23:00') ? 'Night: bank, ERP and accounting brought up to date' : null
  }
}
self.addEventListener('message', async e => {
  if (!e.data?.port) return
  const call = caller(e.data.port), world = build(PLUG.seed, PLUG.plan), pace = e.data.pace as number
  try {
    await drive({
      world, db: farDb(call), out: farOutsiders(call), happen: farHappen(call), ai: standin(world), desk: agreeable, ...(e.data.from ? { from: e.data.from } : {}),
      onMove: async (now, ev) => { await call('clock', now); const text = !ev && now < world.start ? null : say(now, ev); if (text) { self.postMessage({ now, text, type: ev?.type ?? 'night' }); if (pace) await new Promise(r => setTimeout(r, pace)) } },
    })
    self.postMessage({ finished: true })
  } catch (x) { self.postMessage({ failed: (x as Error).message }) }
})
