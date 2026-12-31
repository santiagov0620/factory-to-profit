import { PGlite } from '@electric-sql/pglite'
import { SCHEMA, TABLES } from './schema.ts'

export type Row = Record<string, any>
export interface Q { query(sql: string, params?: unknown[]): Promise<Row[]> }

/** A thin cover over Postgres. The same SQL runs in Node, in the tests and inside the visitor's browser. */
export class Db implements Q {
  readonly pg: PGlite
  constructor(pg: PGlite) { this.pg = pg }
  static async open(pg = new PGlite()): Promise<Db> { await pg.waitReady; const db = new Db(pg); await pg.exec(SCHEMA); return db }
  async query(sql: string, params: unknown[] = []) { return (await this.pg.query<Row>(sql, params as any[])).rows }
  async tx<T>(fn: (q: Q) => Promise<T>): Promise<T> {
    return (await this.pg.transaction(async t => fn({ query: async (sql, params = []) => (await t.query<Row>(sql, params as any[])).rows }))) as T
  }
  async wipe() { await this.pg.exec(`truncate ${TABLES.join(', ')} restart identity cascade`) }
}
