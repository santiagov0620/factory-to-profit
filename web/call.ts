// Questions and answers between the page and its workers.
export class BusyFar extends Error {}
export type Handler = (name: string, args: any[]) => Promise<unknown>
export interface Port { postMessage(m: any, t?: any): void; addEventListener(t: 'message', f: (e: MessageEvent) => void): void; start?(): void }
export function serve(port: Port, handle: Handler) {
  port.addEventListener('message', async e => {
    if (e.data?.ask === undefined) return
    const { ask, name, args } = e.data
    try { port.postMessage({ reply: ask, value: await handle(name, args) }) } catch (x) { port.postMessage({ reply: ask, error: (x as Error).message, busy: (x as Error).name === 'Busy' }) }
  })
  port.start?.()
}
export function caller(port: Port) {
  let n = 0; const open = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>()
  port.addEventListener('message', e => {
    const o = open.get(e.data?.reply); if (!o) return
    open.delete(e.data.reply)
    if ('error' in e.data) o.no(e.data.busy ? new BusyFar(e.data.error) : new Error(e.data.error)); else o.ok(e.data.value)
  })
  port.start?.()
  return <T = any>(name: string, ...args: unknown[]) => new Promise<T>((ok, no) => { open.set(++n, { ok, no }); port.postMessage({ ask: n, name, args }) })
}
