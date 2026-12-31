// Two doors to the same model. Neither gives it any tool of its own: it can only answer in the shape we ask for.
import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Ask } from './brain.ts'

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
