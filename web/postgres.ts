import { PGlite } from '@electric-sql/pglite'
const get = async (name: string) => { const r = await fetch(new URL(`./pg/${name}.gz`, self.location.href)); if (!r.ok) throw new Error(`${name}: ${r.status}`); return new Response(r.body!.pipeThrough(new DecompressionStream('gzip'))) }
const parts = () => Promise.all([get('pglite.wasm').then(r => r.arrayBuffer()).then(b => WebAssembly.compile(b)), get('initdb.wasm').then(r => r.arrayBuffer()).then(b => WebAssembly.compile(b)), get('pglite.data').then(r => r.blob())])
let loaded: ReturnType<typeof parts> | null = null
/** Postgres itself, compiled for the browser. About 5 MB travel, and only when the visitor starts a demo. */
export async function postgres(): Promise<PGlite> {
  const [a, b, c] = await (loaded ??= parts())
  const pg = new PGlite({ pgliteWasmModule: a, initdbWasmModule: b, fsBundle: c })
  await pg.waitReady
  return pg
}
