import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import type { ViewState } from './protocol'

const base: ViewState = {
  conn: 'live', transport: 'terminal', error: '', user: 'xs3425', running: 1, pending: 1, notify: true, hasToken: false, tunnel: 'connected via tunnel', history: { cpu: [10, 30, 60, 30], gpu: [80, 85, 90, 85] },
  jobs: [
    { id: '11', name: 'train', state: 'RUNNING', reason: '', partition: 'gpu', gpus: 1, startMs: Date.now() - 90_000, usedPct: 12, limit: '1-00:00:00', cpus: 4, mem: '16G', flash: false },
    { id: '12', name: 'eval', state: 'PENDING', reason: 'Priority', partition: 'gpu', gpus: 1, startMs: null, usedPct: null, limit: '4:00:00', cpus: 2, mem: '8G', flash: true }
  ],
  gpus: [{ label: 'A100', free: 0, used: 4, total: 4, queue: 0, flash: false }, { label: 'MIG 3g.20gb', free: 1, used: 7, total: 8, queue: 2, flash: true }, { label: 'A40', free: 0, used: 2, total: 2, queue: 0, flash: false }],
  parts: [{ name: 'gpu', idleNodes: 3, nodes: 3, cpuIdle: 112, cpuAlloc: 80, cpuTotal: 192, memAlloc: 688128, memTotal: 3000000, gpuUsed: 12, gpuTotal: 14, running: 13, pending: 33, flash: false }],
  nodeList: [{ name: 'adroit-h11g3', partitions: 'gpu', state: 'mixed', bad: false, cpuAlloc: 12, cpuTotal: 96, memAlloc: 98304, memTotal: 1000000, load: 3, gpus: 'A40 2/2' }],
  cluster: { nodes: 19, down: 1, cpuAlloc: 312, cpuTotal: 1024, memAlloc: 2103552, memTotal: 9972000, gpuUsed: 12, gpuTotal: 14, load: 204, buckets: { idle: 10, mixed: 8, down: 1 } },
  checkedAt: Date.now() - 2000, lastChangeAt: Date.now() - 60_000
}
const requests = (state: () => ViewState) => ({
  'state.get': () => state(), retry: () => state(), 'token.set': () => ({ ok: true }), 'notify.set': () => ({ ok: true })
})

test('renders tiles, jobs, GPUs and partitions from the worker state', async () => {
  const view = await mount(panel, { host: mockHost({ requests: requests(() => base) }) })
  const text = JSON.stringify(view.tree())
  for (const s of ['My running', 'A100', 'full', '1 free', 'train', 'RUNNING', 'Waiting: Priority', 'queue 2', '4 CPU', '16G', 'of 1-00:00:00', 'checked', 'last change', 'Partitions', 'Cluster', '19 nodes', '10 idle', '1 down', 'CPU, last 30 min', 'Nodes (1)', 'adroit-h11g3', 'connected via tunnel']) assert.ok(text.includes(s), s)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  await view.unmount()
})

test('worker posts update the panel; offline shows a callout and Retry asks the worker', async () => {
  let state: ViewState = base
  const host = mockHost({ requests: requests(() => state) })
  const view = await mount(panel, { host })
  state = { ...base, conn: 'offline', error: 'Cannot reach http://127.0.0.1:8620: ECONNREFUSED' }
  await view.post('state.changed', state)
  const t = JSON.stringify(view.tree())
  assert.ok(t.includes('offline') && t.includes('ECONNREFUSED'))
  state = base
  await view.press({ text: 'Reconnect' })
  assert.ok(JSON.stringify(view.tree()).includes('live'))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('empty queue and auth error render', async () => {
  const s: ViewState = { ...base, conn: 'auth', error: 'Token rejected (HTTP 401).', jobs: [], running: 0, pending: 0, checkedAt: null, lastChangeAt: null }
  const view = await mount(panel, { host: mockHost({ requests: requests(() => s) }) })
  const t = JSON.stringify(view.tree())
  assert.ok(t.includes('No jobs in the queue') && t.includes('Authentication problem') && t.includes('Token rejected'))
  await view.unmount()
})

test('Duo states: waiting card, paused card with the push button, key card; reconnecting countdown', async () => {
  let s: ViewState = { ...base, conn: 'duo', tunnel: 'waiting for Duo approval on your phone…', error: 'Waiting for Duo approval on your phone…\nA Duo push was sent.' }
  const requested: string[] = []
  const host = mockHost({ requests: { ...requests(() => s), retry: () => { requested.push('retry'); return base } } })
  const view = await mount(panel, { host })
  let t = JSON.stringify(view.tree())
  assert.ok(t.includes('Waiting for Duo approval on your phone') && t.includes('approve Duo on your phone'))
  s = { ...base, conn: 'duostop', tunnel: 'paused: press Reconnect', error: 'Duo push was not approved (twice in a row).' }
  await view.post('state.changed', s)
  t = JSON.stringify(view.tree())
  assert.ok(t.includes('Reconnect paused') && t.includes('Reconnect (send Duo push)'))
  await view.press({ text: 'Reconnect (send Duo push)' })
  assert.deepEqual(requested, ['retry'])
  s = { ...base, conn: 'sshkey', tunnel: 'needs SSH key', error: 'The server did not accept your SSH key.\n1. ssh-keygen -t ed25519\nThen press Reconnect.' }
  await view.post('state.changed', s)
  t = JSON.stringify(view.tree())
  assert.ok(t.includes('SSH key not accepted') && t.includes('ssh-keygen -t ed25519') && t.includes('Duo approval'))
  s = { ...base, conn: 'offline', tunnel: 'reconnecting in 8s', error: 'network/VPN? ssh: Could not resolve hostname' }
  await view.post('state.changed', s)
  t = JSON.stringify(view.tree())
  assert.ok(t.includes('reconnecting in 8s') && t.includes('network/VPN?'))
  await view.unmount()
})

test('sparkline squeezes 360 points into 36 characters', () => {
  const pts = Array.from({ length: 360 }, (_, i) => (i < 180 ? 0 : 100))
  const sp = panel.spark(pts)
  assert.equal(sp.length, 36)
  assert.equal(sp[0], '▁'); assert.equal(sp[35], '█')
})
