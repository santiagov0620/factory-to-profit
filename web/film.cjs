// Films the three demos of the built page.   node web/film.cjs OUT_FOLDER [dollar|change|plug]
const { chromium } = require('playwright'), http = require('node:http'), fs = require('node:fs'), path = require('node:path'), { execFileSync } = require('node:child_process')
const root = path.join(__dirname, '../docs'), out = process.argv[2], only = process.argv[3], T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2' }
const server = http.createServer((q, r) => { const f = path.join(root, q.url === '/' ? 'index.html' : q.url.split('?')[0]); if (!fs.existsSync(f)) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': T[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r) }).listen(0)
const CURSOR = `(() => { const c = document.createElement('div'); c.id = 'cur'; c.style.cssText = 'position:fixed;left:0;top:0;width:26px;height:26px;margin:-13px;border-radius:50%;background:#c8321f55;border:2px solid #c8321f;z-index:99;pointer-events:none;transition:transform .45s cubic-bezier(.3,.7,.2,1)'; document.body.append(c); window.moveCur = (x, y) => { c.style.transform = 'translate(' + x + 'px,' + y + 'px)' } })()`
async function film(browser, name, act) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 })
  await page.goto(`http://localhost:${server.address().port}/`); await page.waitForSelector('#parts button'); await page.evaluate(CURSOR)
  const cdp = await page.context().newCDPSession(page), dir = `${out}/${name}`, frames = []
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true })
  cdp.on('Page.screencastFrame', f => { const file = `${dir}/${String(frames.length).padStart(5, '0')}.jpg`; fs.writeFileSync(file, Buffer.from(f.data, 'base64')); frames.push({ file, t: f.metadata.timestamp }); void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }) })
  const wait = ms => page.waitForTimeout(ms), look = async (sel, block = 'start', off = -24) => { await page.evaluate(([s, b, o]) => { const y = document.querySelector(s).getBoundingClientRect().top + scrollY + o; scrollTo({ top: y, behavior: 'smooth' }) }, [sel, block, off]); await wait(700) }
  const point = async sel => { const b = await page.locator(sel).first().boundingBox(); await page.evaluate(([x, y]) => window.moveCur(x, y), [b.x + Math.min(b.width / 2, 120), b.y + b.height / 2]); await wait(520) }
  const click = async sel => { await point(sel); await page.locator(sel).first().click() }
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 1920, maxHeight: 1080 })
  await act({ page, wait, look, click, point })
  await cdp.send('Page.stopScreencast'); await wait(200)
  fs.writeFileSync(`${dir}/list.txt`, frames.map((f, i) => `file '${f.file}'\nduration ${Math.max(0.01, (frames[i + 1]?.t ?? f.t + 4) - f.t).toFixed(3)}`).join('\n') + `\nfile '${frames.at(-1).file}'\n`)
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', `${dir}/list.txt`, '-vf', 'fps=30,scale=1920:1080:flags=lanczos', '-c:v', 'libx264', '-crf', '20', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${out}/${name}.mp4`])
  await page.close(); console.log(name, frames.length, 'frames')
}
const ACTS = {
  dollar: async ({ wait, look, click }) => { await wait(2200); await look('#orders', 'start', -20); await wait(900); for (const k of ['goods', 'freight', 'duty']) { await click(`#parts button[data-kind=${k}]`); await wait(3200) } await wait(500); await click('#orders button:nth-child(2)'); await wait(2600); await click('#parts button[data-kind=freight]'); await wait(2600) },
  change: async ({ page, wait, look, click }) => {
    await look('#change', 'start', 50); await wait(2400); await look('.lab', 'start', -40); await click('#f-price'); await page.keyboard.press('Control+A'); for (const c of '21.00') { await page.keyboard.type(c); await wait(140) } await wait(500); await click('#bill .big'); await page.waitForSelector('.choices', { timeout: 40000 }); await wait(2800)
    await click('.choices button:nth-child(2)'); await page.waitForSelector('.minis'); await wait(3600)
    await page.fill('#f-price', '18.50'); await click('#f-bank'); await page.keyboard.press('Control+A'); for (const c of 'CN-9920-4471-0038') { await page.keyboard.type(c); await wait(60) } await wait(400); await click('#bill .big'); await page.waitForSelector('.choices'); await wait(3400); await click('.choices button:nth-child(2)'); await page.waitForSelector('.minis'); await wait(2600)
  },
  plug: async ({ page, wait, look, click }) => {
    await look('#plug', 'start', 30); await wait(1000); await click('#go'); await page.waitForFunction(() => document.querySelector('#go').textContent === 'Pull the plug', null, { timeout: 40000 })
    for (const ms of [3200, 2600, 3000]) { await wait(ms); await click('#go'); await page.waitForFunction(() => document.querySelector('#go').textContent === 'Start a new program'); await wait(1900); await click('#go'); await page.waitForFunction(() => document.querySelector('#go').textContent === 'Pull the plug') }
    await page.waitForSelector('#verdict:not([hidden])', { timeout: 60000 }); await look('#plug', 'start', 110); await wait(3500)
  },
}
;(async () => { const browser = await chromium.launch(); for (const [n, a] of Object.entries(ACTS)) if (!only || only === n) await film(browser, n, a); await browser.close(); server.close() })()
