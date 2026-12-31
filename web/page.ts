import type { Decision } from '../src/desk.ts'
import type { CaseStory, OrderStory, Story, Trail } from './story.ts'
import { asAgreed, pageOf, type Change } from './bill.ts'
import type { LabResult } from './lab.ts'
import { caller } from './call.ts'

const $ = (id: string) => document.getElementById(id)!
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => { const { class: c, ...rest } = props, e = document.createElement(tag); Object.assign(e, rest); if (c) e.className = c as string; e.append(...kids); return e }
const money = (c: number, ccy = 'USD') => `${c < 0 ? '-' : ''}${ccy === 'EUR' ? '€' : '$'}${(Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const whole = (c: number) => '$' + Math.round(c / 100).toLocaleString('en-US')
const SHEET: Record<string, string> = { goods: '--goods', invoice: '--goods', freight: '--freight', freight_bill: '--freight', duty: '--duty', customs_entry: '--duty' }

function paper(box: HTMLElement, lines: string[], hits: number[], kind: string) {
  box.style.setProperty('--sheetcolor', `var(${SHEET[kind]})`)
  box.replaceChildren(...lines.map((l, i) => el('div', hits.includes(i + 1) ? { class: 'hit' } : {}, l)))
  const hit = box.querySelector<HTMLElement>('.hit'); if (hit) box.scrollLeft = 0
}

// ---------- follow a dollar
function dollar(s: Story) {
  const pick = (o: OrderStory, first = 'goods') => {
    $('h-paid').textContent = money(o.paid)
    for (const b of $('orders').children) b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.id === o.id))
    const choose = (kind: string) => {
      for (const b of document.querySelectorAll<HTMLElement>('#bar button, #parts button')) b.setAttribute('aria-pressed', String(b.dataset.kind === kind))
      const p = o.pieces.find(p => p.kind === kind)!, t: Trail = p.trail!
      $('says').textContent = t.says; paper($('paper'), t.lines, t.at ? [t.at] : [], kind)
    }
    $('bar').replaceChildren(...o.pieces.filter(p => p.amount > 0).map(p => { const b = el('button', { class: p.kind, title: `${p.label}: ${money(p.amount)}`, disabled: !p.trail }, (p.amount / o.paid) * $('bar').clientWidth > 66 ? money(p.amount) : ''); b.style.flexGrow = String(p.amount); b.dataset.kind = p.kind; b.setAttribute('aria-label', `${p.label}, ${money(p.amount)}`); if (p.trail) b.onclick = () => choose(p.kind); return b }))
    $('parts').replaceChildren(...o.pieces.map(p => {
      const inside = [el('i', { class: p.kind }), el('span', {}, p.label), el('span', {}, money(p.amount))]
      if (!p.trail) return el('div', { class: p.kind === 'profit' ? 'sum' : 'none' }, ...inside)
      const b = el('button', { type: 'button' }, ...inside); b.dataset.kind = p.kind; b.onclick = () => choose(p.kind); return b
    }), ...(o.late ? [el('p', { class: 'late' }, `When it was sold we thought it earned ${money(o.late.before)}. On ${o.late.day} ${o.late.what} came in, and this order was corrected to ${money(o.late.after)}.`)] : []))
    choose(first)
  }
  $('orders').replaceChildren(...s.orders.map(o => { const b = el('button', { type: 'button' }, o.product); b.dataset.id = o.id; b.onclick = () => pick(o); return b }))
  pick(s.orders[0]!)
}

// ---------- change the invoice
function lab() {
  let call: ReturnType<typeof caller> | null = null, change: Change = { ...asAgreed }, sent: Change = change, answers: Record<string, Decision> = {}, turn = 0
  const form = $('bill'), out = $('out')
  const num = (id: string, value: string, step: string) => el('input', { id, type: 'number', value, step, min: '0', inputMode: 'decimal' })
  const price = num('f-price', '18.50', '0.01'), count = num('f-count', '48', '6'), bank = el('input', { id: 'f-bank', type: 'text', value: asAgreed.bank, spellcheck: false, maxLength: 30 }), twice = el('input', { type: 'checkbox', id: 'f-twice' })
  const total = el('span', { class: 'tot' }), send = el('button', { class: 'big', type: 'submit' }, 'Send it')
  const head = pageOf(asAgreed).slice(0, 3).map(l => el('p', {}, l.replace(/\s{2,}/g, ', ')))
  form.append(...head, el('hr'), el('p', {}, 'QW-88 DESK LIGHT CURVED BRASS'), el('div', { class: 'row' }, el('label', { htmlFor: 'f-count' }, 'Lamps billed'), count), el('div', { class: 'row' }, el('label', { htmlFor: 'f-price' }, 'Price each, USD'), price), el('hr'),
    el('div', { class: 'row' }, el('span', { class: 'tot' }, 'TOTAL USD'), total), el('div', { class: 'row' }, el('label', { htmlFor: 'f-bank' }, 'Pay to account'), bank), el('label', { class: 'check' }, twice, 'Send the same bill again nine days later'), send)
  const read = () => { change = { price: Math.max(1, Math.round(Number(price.value) * 100) || 1), count: Math.min(9999, Math.max(1, Math.round(Number(count.value) / 6) * 6 || 6)), bank: bank.value.trim() || '?', twice: twice.checked }; total.textContent = money(change.price * change.count) }
  form.addEventListener('input', read); read()
  const bar = (label: string, r: NonNullable<LabResult['one']>) => { const b = el('div', { class: 'bar' }); for (const k of ['goods', 'freight', 'duty', 'fee', 'parcel', 'profit'] as const) if (r[k] > 0) { const s = el('span', { class: k, title: `${k} ${money(r[k])}` }, k === 'goods' || k === 'profit' ? money(r[k]) : ''); s.style.flexGrow = String(r[k]); b.append(s) } return el('div', { class: 'mini' }, el('span', {}, label), b) }
  let clean: LabResult | null = null
  const run = async () => {
    const mine = ++turn
    send.disabled = true
    if (!call) { out.replaceChildren(el('p', {}, 'Bringing Postgres to your browser, about 5 MB. Only the first time.')); const w = new Worker('lab-worker.js', { type: 'module' }); call = caller(w as any); w.onerror = () => out.replaceChildren(el('p', {}, 'This browser could not start the engine. The recorded parts of the page still work.')) }
    try {
      clean ??= await call<LabResult>('run', asAgreed, {})
      const r = await call<LabResult>('run', sent, answers)
      if (mine === turn) draw(r, sent)
    } catch (e) { out.replaceChildren(el('p', {}, `The engine stopped: ${(e as Error).message}`)) } finally { send.disabled = false }
  }
  const draw = (r: LabResult, change: Change) => {
    const kids: Node[] = [], bills = r.bills.filter(b => b.doc.startsWith('INVOICE'))
    if (r.waiting) {
      const second = r.waiting.doc === 'INVOICE-2', newBank = r.waiting.findings.some(f => f.includes('account')), full = change.price * change.count
      kids.push(el('h3', {}, second ? 'Stopped again. The second bill has a problem.' : 'Stopped. Nobody gets paid yet.'), el('ul', {}, ...r.waiting.findings.map(f => el('li', {}, f))), el('p', {}, `${newBank ? 'The system never pays an account just because it is printed on a bill. ' : ''}You are the owner now. What do you want to do?`))
      const say = (d: Decision, t: string, sub: string) => { const b = el('button', { type: 'button' }, el('b', {}, t), el('span', {}, sub)); b.onclick = () => { answers = { ...answers, [r.waiting!.doc]: d }; void run() }; return b }
      kids.push(el('div', { class: 'choices' }, ...(second ? [] : [say({ action: 'pay_matched' }, `Pay ${money(asAgreed.price * asAgreed.count)}`, `What we ordered and counted${newBank ? ', to the account we already had' : ''}`)]),
        ...(newBank && !second && full === asAgreed.price * asAgreed.count ? [] : [say({ action: 'pay_billed' }, `Pay ${money(full)}`, `All they ask for${newBank ? ', to the account we already had' : ''}`)]), say({ action: 'hold' }, 'Hold it', 'We owe it, but someone calls the factory first'), say({ action: 'reject' }, 'Reject it', second ? 'We already have this bill' : 'We owe nothing for this')))
    } else {
      const words = bills.map(b => b.status === 'paid' ? `${money(b.payable!)} paid to ${b.bank}` : b.status === 'held' ? `${money(b.payable!)} booked, payment on hold` : 'rejected, nothing paid')
      kids.push(el('h3', {}, bills.length === 1 ? words[0]![0]!.toUpperCase() + words[0]!.slice(1) + '.' : `First bill: ${words[0]}. Second bill: ${words[1]}.`))
      if (!Object.keys(answers).length) kids.push(el('p', {}, 'Nothing to stop. The bill matches the order and the count, so no person had to look at it.'))
    }
    if (clean?.one && r.one) {
      const d = r.one.profit - clean.one.profit
      kids.push(...(r.waiting ? [] : [el('div', { class: 'minis' }, bar('As agreed', clean.one), bar('Now', r.one))]), el('p', {}, r.waiting ? `While you think, the books use the price we agreed: ${money(r.one.profit)} left from each $119.00 lamp.` : d === 0 ? `Each $119.00 lamp still leaves ${money(r.one.profit)}.` : `Each $119.00 lamp now leaves ${money(r.one.profit)}, ${money(Math.abs(d))} ${d < 0 ? 'less' : 'more'} than before. The 10 already sold were corrected one by one, and the stock on the shelf too.`))
      if (!r.waiting && bills.every(b => b.status === 'rejected')) kids.push(el('p', {}, 'The lamps are on the shelf, so the books still expect a right bill for them.'))
    }
    kids.push(el('p', { class: 'fact' }, `Your version ran ${r.waiting ? 'up to this question' : 'from the invoice to the last payment'} in ${(r.ms / 1000).toFixed(1)} s: ${r.entries} entries in the books, ${r.balanced ? 'balanced to the cent' : 'NOT balanced'}. The page itself is read by a saved answer with your changes put in.`))
    out.replaceChildren(...kids)
  }
  form.addEventListener('submit', e => { e.preventDefault(); read(); sent = change; answers = {}; void run() })
  out.append(el('h3', {}, 'Try this first'), el('p', {}, 'Raise the price to 21.00 and send it. Then try another bank account.'))
}

// ---------- pull the plug
function plug(s: Story) {
  const go = $('go') as HTMLButtonElement, feed = $('feed'), machine = $('machine')
  let store: Worker | null = null, ask: ReturnType<typeof caller> | null = null, engine: Worker | null = null, kills = 0, timer = 0, last = 'on' as string
  const line = (text: string, cls: string, now = '') => { feed.prepend(el('li', { class: `is-${cls}` }, ...(now ? [el('time', {}, now.slice(5).replace('T', ' '))] : []), text)); while (feed.children.length > 12) feed.lastChild!.remove() }
  const state = (c: 'on' | 'dead' | '', text: string) => { machine.className = `machine ${c}`; $('state').textContent = text; last = c }
  const counts = async () => {
    if (!ask) return
    const n = await ask<any>('counts')
    $('counts').replaceChildren(...([['Orders', n.orders], ['Papers read', n.papers], ['Stopped for a person', n.stopped], ['Bills paid', n.paid], ['Entries in the books', n.entries], ['Finished steps on record', n.steps], ['Times you killed it', kills]] as [string, number][]).flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v.toLocaleString('en-US'))]))
    return n
  }
  const boot = (from: string | null) => {
    const w = new Worker('engine-worker.js', { type: 'module' }), pipe = new MessageChannel()
    store!.postMessage({ engine: pipe.port1 }, [pipe.port1]); w.postMessage({ port: pipe.port2, from, pace: 45 }, [pipe.port2])
    w.onmessage = async e => {
      if (engine !== w) return
      if (e.data.text) { line(e.data.text, e.data.type, e.data.now); $('clock').textContent = new Date(e.data.now + ':00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' }) }
      if (e.data.failed) { state('dead', 'Error'); line(e.data.failed, 'crash') }
      if (e.data.finished) {
        clearInterval(timer); engine = null; w.terminate(); state('', 'Month finished'); $('note').textContent = ''; await counts()
        const end = await ask!<{ books: string }>('ending'), same = end.books === s.plug.books, v = $('verdict')
        v.hidden = false; v.className = same ? 'verdict' : 'verdict bad'
        v.textContent = same ? (kills ? `You killed it ${kills === 1 ? 'once' : `${kills} times`}. Every account and the profit of every order are the same, to the cent, as in a run that nobody touched.` : 'It ran without interruption and matches the recorded run, to the cent. Now do it again and kill it a few times.') : 'The books are different from the untouched run. That is a bug, please open an issue.'
        go.textContent = 'Play the month again'; go.className = 'big'; go.disabled = false; go.onclick = begin
      }
    }
    engine = w; state('on', 'Running'); go.textContent = 'Pull the plug'; go.className = 'big kill'; go.disabled = false; go.onclick = kill
    timer = window.setInterval(() => void counts(), 500)
  }
  const kill = async () => {
    clearInterval(timer); engine?.terminate(); engine = null; kills++; go.disabled = true
    state('dead', 'Dead'); line('The program was killed.', 'crash')
    const { held } = await ask!<{ held: boolean }>('died'), n = (await counts())!
    $('note').textContent = `${n.steps.toLocaleString('en-US')} finished steps are safe in the database. ${held ? 'It died in the middle of writing one, so that one was undone.' : n.half ? `It was waiting for another system, so nobody knows if that call arrived. The new program will ask.` : 'It died between two steps.'}`
    go.textContent = 'Start a new program'; go.className = 'big'; go.disabled = false
    go.onclick = async () => { const from = await ask!<string | null>('clock'); line('A new program starts and reads the record.', 'night'); $('note').textContent = 'It skips what is finished and goes on with the rest.'; boot(from) }
  }
  const begin = async () => {
    store?.terminate(); kills = 0; feed.replaceChildren(); $('verdict').hidden = true; go.disabled = true; go.textContent = 'Starting'
    store = new Worker('db-worker.js', { type: 'module' }); ask = caller(store as any)
    store.onerror = () => { $('note').textContent = 'This browser could not start the engine.' }
    try { await ask('ready') } catch (e) { $('note').textContent = `The database did not start: ${(e as Error).message}`; return }
    $('note').textContent = 'Kill it at the worst moment you can find.'
    boot(null)
  }
  go.onclick = begin; void last
}

// ---------- the exam
const ACT: Record<string, string> = { pay_matched: 'Pay what we agreed', pay_billed: 'Pay all of it', hold: 'Hold and call', reject: 'Reject' }
const KIND: Record<string, string> = { invoice: 'Invoice', freight_bill: 'Freight bill', customs_entry: 'Customs entry' }
function exam(s: Story) {
  const r = s.result, box = $('score')
  if (r) {
    const x = r.system, a = r.modelAlone
    $('exam-lead').textContent = `${x.orders} orders and ${x.papers} papers with ${x.mistakes} mistakes hidden in them, a quarter the system had never seen. The code was frozen first and the exam was run once, with ${r.model.replace('claude-opus-', 'Claude Opus ').replace(/-(?=\d+$)/, '.')}.`
    const tile = (n: string, t: string) => el('div', {}, el('b', {}, n), el('span', {}, t))
    box.append(tile(`${x.caught} of ${x.mistakes}`, 'wrong bills stopped before anyone paid'), tile(`${x.falseStops.length} of ${x.goodPapers}`, 'good bills stopped by mistake'), tile(`${x.right} of ${x.suggestions}`, 'times the AI suggested the right action'), tile(`${x.ordersExact} of ${x.orders}`, 'orders whose profit matches a second, separate calculation to the cent'))
    $('exam-note').textContent = `The bills asked for ${whole(x.billed)}. We owed ${whole(x.owed)}. If a person had accepted every suggestion, the company would have paid ${whole(x.overpaid)} too much and ${whole(x.underpaid)} too little. The same model with all the papers in one prompt and nobody checking got ${a.right} of ${a.papers} amounts right${a.right === a.papers ? '' : `, and was off by ${whole(a.overpaid + a.underpaid)} in total`}. ${a.right / a.papers > 0.95 ? 'So the amount is not the hard part. The rest of the system finds those papers, pays each bill once, keeps the books and corrects the old orders.' : 'That is why code works out the amounts here.'}`
  }
  const b = s.scans?.before?.system, f = s.scans?.fresh?.system
  if (b && f) $('scans').textContent = `Then we damaged every page the way a bad scan does: letters in place of digits, lost characters, stains. The first version paid nothing wrong, but it stopped ${b.falseStops.length} of ${b.goodPapers} good bills. Now a damaged number counts only when what is left of it fits and the page still adds up. On a new damaged quarter it stopped ${f.caught} of ${f.mistakes} wrong bills and ${f.falseStops.length} of ${f.goodPapers} good ones, and paid ${whole(f.overpaid)} too much and ${whole(f.underpaid)} too little.`
  $('cases').replaceChildren(...s.cases.map((c: CaseStory) => {
    const sheet = el('div', { class: 'paper' }); paper(sheet, c.lines, c.at, c.kind)
    return el('details', {}, el('summary', {}, el('span', {}, c.from), el('span', { class: 'f' }, c.findings[0]! + (c.findings.length > 1 ? ` And ${c.findings.length - 1} more.` : '')), el('span', { class: `act${c.ok ? '' : ' bad'}` }, c.said ? ACT[c.said]! : 'Not read')),
      el('div', { class: 'in' }, sheet, el('div', {}, el('small', {}, `${KIND[c.kind]} for ${c.ref}`), ...c.findings.map(f => el('p', {}, f)), ...(c.why ? [el('small', {}, 'What the AI wrote'), el('p', {}, c.why)] : []), ...(c.proof.length ? [el('small', {}, 'The message it points at'), ...c.proof.map(p => el('blockquote', {}, p.text, el('small', {}, p.from)))] : []),
        el('p', {}, el('b', {}, c.ok ? `Right. Billed ${money(c.billed, c.currency)}, ${c.said === 'hold' ? 'on hold' : 'paid'} ${money(c.paid, c.currency)}.` : `Wrong. The right action was: ${ACT[c.right]!.toLowerCase()}.`)))))
  }))
}

// ---------- the map
function map() {
  const box = (x: number, y: number, w: number, h: number, t: string, sub: string, fill: string, ink = '#17233a') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/><text x="${x + 14}" y="${y + 27}" fill="${ink}" font-weight="700" font-size="17">${t}</text><text fill="${ink}" font-size="14">${sub.split('|').map((l, i) => `<tspan x="${x + 14}" y="${y + 49 + i * 19}">${l}</tspan>`).join('')}</text>`
  const arrow = (d: string) => `<path d="${d}" fill="none" stroke="#53607a" stroke-width="2" marker-end="url(#a)"/>`, both = (d: string) => `<path d="${d}" fill="none" stroke="#53607a" stroke-width="2" marker-end="url(#a)" marker-start="url(#b)"/>`
  $('map').innerHTML = `<svg viewBox="0 0 1072 400" role="img" aria-label="Papers go to the AI reader, then to the checks, then to a person or straight to the books. The engine keeps a record in Postgres and talks to the store, the old ERP, the accounting app and the bank." font-family="Archivo, sans-serif"><defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="#53607a"/></marker><marker id="b" viewBox="0 0 10 10" refX="1" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M10 0L0 5L10 10z" fill="#53607a"/></marker></defs>
  ${box(0, 20, 180, 92, 'Papers', 'Invoices, freight|bills, customs', '#f3cf4e')}${box(230, 20, 180, 92, 'AI reader', 'Copies the page and|names each line', '#fff')}${box(460, 20, 180, 92, 'Checks', 'Order, count, quote,|agreed prices', '#fff')}${box(690, 20, 180, 92, 'Books', 'Cost per unit, profit|per order, payment', '#1f8a5b', '#fff')}
  ${box(460, 164, 180, 92, 'AI investigator', 'Looks around and|suggests an action', '#fff')}${box(690, 164, 180, 92, 'A person', 'Decides, within|their own limit', '#f0a3b4')}
  ${arrow('M180 66H226')}${arrow('M410 66H456')}${arrow('M640 66H686')}<text x="646" y="56" font-size="13" fill="#53607a">fine</text>${arrow('M550 112V160')}<text x="560" y="142" font-size="13" fill="#53607a">something is wrong</text>${arrow('M640 210H686')}${arrow('M780 164V116')}
  <rect x="0" y="300" width="870" height="84" fill="#17233a"/><text x="14" y="328" fill="#fff" font-weight="700" font-size="17">Postgres</text><text x="14" y="352" fill="#fff" font-size="14">Every finished step is saved together with what it changed. A new program reads the record and goes on.</text><text x="14" y="371" fill="#b9c4d8" font-size="14">Calls to other systems are written down before they are made, so nothing is paid or booked twice.</text>
  ${arrow('M90 112V296')}${arrow('M320 112V296')}
  ${['Store', 'Old ERP', 'Accounting app', 'Bank'].map((t, i) => `<rect x="922" y="${20 + i * 94}" width="150" height="82" fill="#8fc3e8"/><text x="936" y="${66 + i * 94}" font-weight="700" font-size="16" fill="#17233a">${t}</text>`).join('')}
  <path d="M896 61V343" stroke="#53607a" stroke-width="2"/>${[61, 155, 249, 343].map(y => `<path d="M896 ${y}H918" stroke="#53607a" stroke-width="2" marker-end="url(#a)"/>`).join('')}<path d="M896 155H874" stroke="#53607a" stroke-width="0"/><path d="M896 343H874" stroke="#53607a" stroke-width="2" marker-end="url(#a)"/></svg>`
}

lab(); map()
fetch('story.json').then(r => r.json()).then((s: Story) => { dollar(s); plug(s); exam(s) })
