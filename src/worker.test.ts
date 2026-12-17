import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as http from 'node:http'
import * as main from './worker'
import { job, snap } from './fixtures'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(f: () => boolean, ms = 3000) { const t = Date.now(); while (!f() && Date.now() - t < ms) await wait(10) }

/** A local stand-in for the dashboard: /events streams the given snapshots, token "secret". */
function dashboard(frames: () => unknown[]) {
  const srv = http.createServer((req, res) => {
    if (req.headers.authorization !== 'Bearer secret') { res.writeHead(401); res.end(); return }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    for (const f of frames()) res.write(`event: update\ndata: ${JSON.stringify({ sections: f, meta: { user: 'xs3425', now: 1, polled: { mine: 1, fast: 1 } } })}\n\n`)
  })
  return new Promise<{ url: string; close: () => void }>((ok) => srv.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${(srv.address() as any).port}`, close: () => { srv.closeAllConnections?.(); srv.close() } })))
}

test('http path: panel state with limits and my usage, status bar, trend', async () => {
  const s: any = snap([job('1', 'RUNNING', { cpus: 4, gpus: 1, qos: 'gpu-short' })])
  s.limits = { account: 'grad', qos: [], can: [], blocked: [], partitions: [], fairshare: { value: 0.44, account: 'grad' }, at: 1 }
  s.trend = { step: 30, t: [1, 31], free: [60, 62], wait: [5, 6], gpu: [13, 13], mine: [4, 4] }
  const d = await dashboard(() => [s])
  const host = mockHost({ settings: { transport: 'http', url: d.url }, results: { 'statusBar.update': { ok: true }, 'notifications.show': { delivered: true } } })
  const worker = await mountWorker(main, { host, commands: ['reconnect'] })
  await worker.request('token.set', { token: 'secret' })
  await until(() => worker.posts.some((p) => (p.payload as any)?.conn === 'live'))
  const v: any = await worker.request('state.get')
  assert.equal(v.conn, 'live')
  assert.equal(v.running, 1)
  assert.equal(v.myCpus, 4)
  assert.equal(v.limits.fairshare.value, 0.44)
  const bar: any = host.callsOf('statusBar.update').at(-1)
  assert.ok(String(bar.text).includes('1 running'), bar.text)
  assert.equal(v.trend.mine.at(-1), 4)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate(); d.close()
})
