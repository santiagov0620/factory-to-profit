// Everything that survives when the program dies: the database, and the store, the ERP, the bank and the accounting app.
import { Db } from '../src/db.ts'
import { once, outsiders, setup } from '../src/system.ts'
import { OldErp } from '../src/systems.ts'
import { products } from '../src/world/catalog.ts'
import { build } from '../src/world/build.ts'
import { ending, PLUG } from './plug.ts'
import { postgres } from './postgres.ts'
import { serve, type Port } from './call.ts'

const ready = (async () => { const pg = await postgres(), db = await Db.open(pg), out = await outsiders(await OldErp.open(products, await postgres())); await setup(db, build(PLUG.seed, PLUG.plan)); return { pg, db, out, happen: once(out) } })()
let clock: string | null = null, busy: Promise<void> = Promise.resolve(), open: { port: Port; free: () => void } | null = null
/** One at a time. A transaction keeps its turn until it ends or its owner dies. */
const turn = async () => { const before = busy; let free!: () => void; busy = new Promise(r => { free = r }); await before; return free }
let owner: Port | null = null

function engineOn(port: Port) {
  owner = port
  serve(port, async (name, a) => {
    const { pg, db, out, happen } = await ready
    if (owner !== port) throw new Error('this program was replaced')
    switch (name) {
      case 'begin': { const free = await turn(); if (owner !== port) { free(); throw new Error('dead') } open = { port, free }; await pg.exec('begin'); return }
      case 'commit': case 'rollback': { await pg.exec(name); const o = open; open = null; o?.free(); return }
      case 'query': { if (open?.port === port) return (await pg.query(a[0], a[1])).rows; const free = await turn(); try { return await db.query(a[0], a[1]) } finally { free() } }
      case 'exec': return void (await pg.exec(a[0]))
      case 'outside': return (out as any)[a[0]][a[1]](...a[2])
      case 'happen': return happen(a[0])
      case 'clock': clock = a[0]; return
    }
  })
}
serve(self as any, async name => {
  const { pg, db } = await ready
  if (name === 'ready') return true
  if (name === 'died') { const held = !!open; owner = null; if (open) { const o = open; open = null; await pg.exec('rollback'); o.free() } return { held } }
  if (name === 'clock') return clock
  const free = await turn()
  try {
    if (name === 'ending') return await ending(db)
    const [n] = await db.query(`select (select count(*)::int from steps where status = 'done') as steps, (select count(*)::int from steps where status = 'started') as half, (select count(*)::int from runs where status in ('waiting', 'ready')) as open, (select count(*)::int from orders) as orders, (select count(*)::int from documents) as papers,
      (select count(*)::int from exceptions) as stopped, (select count(*)::int from payments where status = 'paid') as paid, (select count(*)::int from entries) as entries, (select coalesce(sum(amount), 0)::int from entry_lines) as gap`)
    return n
  } finally { free() }
})
self.addEventListener('message', e => { if (e.data?.engine) engineOn(e.data.engine) })
