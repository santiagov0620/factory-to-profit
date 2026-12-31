// Takes the picture of the first screen for the readme.   node web/cover.cjs
const { chromium } = require('playwright'), http = require('node:http'), fs = require('node:fs'), path = require('node:path')
const root = path.join(__dirname, '../docs'), T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2' }
const server = http.createServer((q, r) => { const f = path.join(root, q.url === '/' ? 'index.html' : q.url.split('?')[0]); if (!fs.existsSync(f)) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': T[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r) }).listen(0)
;(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 2 })
  await p.goto(`http://localhost:${server.address().port}/`); await p.waitForSelector('#parts button'); await p.click('#parts button[data-kind=freight]'); await p.waitForTimeout(900)
  await p.evaluate(() => scrollTo(0, 0)); await p.screenshot({ path: `${root}/cover.png` }); await b.close(); server.close()
})()
