import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { deflateSync } from 'node:zlib'
import * as main from './worker'
import { job, snap } from './fixtures'

function lines(sess: string, seq: number, msg: unknown): string[] {
  const b = deflateSync(Buffer.from(JSON.stringify(msg))).toString('base64')
  const parts = b.match(/.{1,72}/g) ?? ['']
  return parts.map((c, i) => `ADM|${sess}|${seq}|${i}|${parts.length}|${c}`)
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(f: () => boolean, ms = 3000) { const t = Date.now(); while (!f() && Date.now() - t < ms) await wait(10) }

function setup(readLines: () => string[], extra: Record<string, unknown> = {}) {
  return mockHost({
    settings: { transport: 'terminal' },
    results: {
      'workspace.list': { workspaces: [{ id: 'w1', kind: 'worktree', name: 'isonade', path: '/h/orca/adroit-monitor/isonade', branch: 'x', hostId: 'runtime:r1' }], truncated: false },
      'terminal.list': { terminals: [] },
      'terminal.create': { terminalId: 't1' },
      'terminal.read': { lines: [], truncated: false },
      'statusBar.update': { ok: true }, 'notifications.show': { delivered: true }, ...extra
    }
  })
}

test('terminal path: status bar, panel state, notifications on job transitions', async () => {
  let feed: string[] = lines('a', 1, { k: 'S', d: snap([job('1', 'PENDING')]) })
  const host = setup(() => feed)
  // mockHost answers terminal.read with a fixed result; swap it as the "feed" advances.
  const worker = await mountWorker(main, { host, commands: ['open', 'reconnect'] })
  host.respond('terminal.read', { lines: feed, truncated: false })
  await until(() => host.callsOf('terminal.create').length > 0)
  await until(() => worker.posts.some((p) => (p.payload as any)?.conn === 'live'))
  let v: any = await worker.request('state.get')
  assert.equal(v.conn, 'live')
  assert.equal(v.transport, 'terminal')
  assert.equal(v.pending, 1)
  assert.equal(host.callsOf('notifications.show').length, 0) // baseline only

  feed = [...feed, ...lines('a', 2, { k: 'S', d: snap([job('1', 'RUNNING')]) })]
  host.respond('terminal.read', { lines: feed, truncated: false })
  await until(() => host.callsOf('notifications.show').length > 0)
  const n: any = host.callsOf('notifications.show')[0]
  assert.ok(n.body.includes('now running'))
  const bar: any = host.callsOf('statusBar.update').at(-1)
  assert.ok(String(bar.text).includes('1 running · 0 pending'), bar.text)

  // notifications can be switched off from the panel
  await worker.request('notify.set', { on: false })
  feed = [...feed, ...lines('a', 3, { k: 'S', d: snap([]) }), ...lines('a', 4, { k: 'S', d: snap([], { history: [{ id: '1', state: 'COMPLETED' }] }) })]
  host.respond('terminal.read', { lines: feed, truncated: false })
  await until(() => worker.posts.some((p) => (p.payload as any)?.jobs?.length === 0))
  await wait(50)
  assert.equal(host.callsOf('notifications.show').length, 1)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('terminal path: error from the feed shows as auth error; token.set stores a secret', async () => {
  const host = setup(() => [])
  const worker = await mountWorker(main, { host })
  host.respond('terminal.read', { lines: lines('b', 1, { k: 'E', code: 401, msg: 'HTTP Error 401' }), truncated: false })
  await until(() => worker.posts.some((p) => (p.payload as any)?.conn === 'auth'))
  const v: any = await worker.request('state.get')
  assert.equal(v.conn, 'auth')
  assert.ok(v.error.includes('401'))
  await worker.request('token.set', { token: ' secret ' })
  assert.equal((host.data() as any).secrets['dashboard-token'], 'secret')
  await worker.deactivate()
})
