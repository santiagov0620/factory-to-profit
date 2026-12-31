import { Db } from '../src/db.ts'
import { runLab } from './lab.ts'
import { postgres } from './postgres.ts'
import { serve } from './call.ts'
const db = postgres().then(pg => Db.open(pg))
serve(self as any, async (name, [change, answers]) => { const d = await db; return name === 'run' ? runLab(d, change, answers) : true })
