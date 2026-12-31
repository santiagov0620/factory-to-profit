// The doors to the model. None of them gives it any tool of its own: it can only answer in the shape we ask for.
import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { keyOf, type Ask, type Question } from './brain.ts'

export const MODEL = process.env.MODEL ?? 'claude-opus-5-6'

/** With an API key or an `ant auth login`. */
export async function api(): Promise<Ask> {
  const { default: Anthropic } = await import('@anthropic-ai/sdk')
  const client = new Anthropic()
  return async q => {
    const r = await client.messages.create({ model: MODEL, max_tokens: 16_000, system: q.system, messages: [{ role: 'user', content: q.input }], output_config: { effort: 'medium', format: { type: 'json_schema', schema: q.schema as Record<string, unknown> } } })
    const out = r.content.find(b => b.type === 'text')
    if (r.stop_reason !== 'end_turn' || out?.type !== 'text') throw new Error(`no usable answer: ${r.stop_reason}`)
    return JSON.parse(out.text)
  }
}

/** With the Claude Code command, for people who are signed in there. It runs in an empty folder, without tools or settings. */
export const claudeCode: Ask = async q => {
  const cwd = mkdtempSync(join(tmpdir(), 'factory-'))
  const args = ['-p', '--model', MODEL, '--effort', 'medium', '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence', '--system-prompt', q.system, '--output-format', 'json', '--json-schema', JSON.stringify(q.schema)]
  try {
    const out = await new Promise<string>((ok, no) => {
      const child = execFile('claude', args, { cwd, timeout: 240_000, maxBuffer: 1e7 }, (e, stdout, stderr) => (e && !stdout.trimStart().startsWith('{') ? no(new Error(stderr.trim() || e.message)) : ok(stdout)))
      child.stdin?.on('error', () => {}); child.stdin?.end(q.input)
    })
    const a = JSON.parse(out)
    if (a.is_error || a.structured_output === undefined) throw new Error(`no usable answer: ${String(a.result).slice(0, 200)}`)
    return a.structured_output
  } finally { rmSync(cwd, { recursive: true, force: true }) }
}

/** Asks many questions at once. A question that fails three times comes back empty. */
export async function sideBySide(questions: Question[], width = 6): Promise<unknown[]> {
  if (process.env.VIA === 'relay') return relay(questions)
  const ask = process.env.VIA === 'claude-code' ? claudeCode : await api(), out: unknown[] = Array(questions.length).fill(undefined)
  let next = 0
  await Promise.all(Array.from({ length: width }, async () => {
    for (let i; (i = next++) < questions.length; ) for (let t = 1; t <= 3 && out[i] === undefined; t++) try { out[i] = await ask(questions[i]!) } catch (e) { console.error((e as Error).message); await new Promise(r => setTimeout(r, t * 10_000)) }
  }))
  return out
}

/** The questions travel through a git branch to another computer, where exam/relay.py answers them. Nothing is asked twice. */
async function relay(questions: Question[]): Promise<unknown[]> {
  const root = process.env.RELAY!, git = (...a: string[]) => execFileSync('git', ['-C', root, ...a], { stdio: 'pipe' })
  const keyed = await Promise.all(questions.map(async q => ({ key: await keyOf(q), model: MODEL, ...q })))
  const files = (d: string) => (existsSync(`${root}/${d}`) ? readdirSync(`${root}/${d}`) : []), read = (f: string) => JSON.parse(readFileSync(`${root}/${f}`, 'utf8'))
  const known = () => Object.assign({}, ...files('answers').map(f => read(`answers/${f}`).answers)) as Record<string, unknown>
  const waiting = () => files('questions').filter(f => !files('answers').includes(f))
  const asked = new Set(waiting().flatMap(f => read(`questions/${f}`).map((q: { key: string }) => q.key))), have = known(), fresh = keyed.filter(q => !(q.key in have) && !asked.has(q.key))
  if (fresh.length) {
    const name = `${Date.now()}.json`
    mkdirSync(`${root}/questions`, { recursive: true }); writeFileSync(`${root}/questions/${name}`, JSON.stringify(fresh, null, 1))
    git('add', 'questions'); git('commit', '-qm', `questions ${name}`); git('pull', '-q', '--rebase'); git('push', '-q')
  }
  while (waiting().length) { await new Promise(r => setTimeout(r, 6000)); try { git('pull', '-q', '--rebase') } catch { /* try again */ } }
  const all = known()
  return keyed.map(q => all[q.key])
}
