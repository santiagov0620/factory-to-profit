// Builds the page into docs/. Everything it needs is inside that folder.
import { build } from 'esbuild'
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { story } from './story.ts'

const here = (p: string) => new URL(p, import.meta.url).pathname, out = here('../docs')
if (!process.argv.includes('--fast')) {
  rmSync(out, { recursive: true, force: true }); mkdirSync(`${out}/pg`, { recursive: true }); mkdirSync(`${out}/fonts`)
  for (const f of ['pglite.wasm', 'initdb.wasm', 'pglite.data']) writeFileSync(`${out}/pg/${f}.gz`, gzipSync(readFileSync(here(`../node_modules/@electric-sql/pglite/dist/${f}`)), { level: 9 }))
  cpSync(here('../node_modules/@fontsource-variable/archivo/files/archivo-latin-standard-normal.woff2'), `${out}/fonts/archivo.woff2`)
  cpSync(here('../node_modules/@fontsource/courier-prime/files/courier-prime-latin-400-normal.woff2'), `${out}/fonts/courier.woff2`)
  cpSync(here('../node_modules/@fontsource/courier-prime/files/courier-prime-latin-700-normal.woff2'), `${out}/fonts/courier-bold.woff2`)
  writeFileSync(`${out}/story.json`, JSON.stringify(await story())); writeFileSync(`${out}/.nojekyll`, '')
}
await build({ entryPoints: ['page', 'lab-worker', 'db-worker', 'engine-worker'].map(f => here(`${f}.ts`)), outdir: out, bundle: true, format: 'esm', target: 'es2022', minify: true, platform: 'browser', external: ['node:*', 'module', 'util', 'os', 'worker_threads'], logLevel: 'warning', define: { 'process.env.NODE_ENV': '"production"' } })
for (const f of ['index.html', 'style.css']) cpSync(here(f), `${out}/${f}`)
