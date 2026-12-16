import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import type { ViewState } from './protocol'

const base: ViewState = {
  conn: 'live', transport: 'terminal', error: '', user: 'xs3425', running: 1, pending: 1, notify: true, hasToken: false,
  jobs: [
    { id: '11', name: 'train', state: 'RUNNING', reason: '', partition: 'gpu', gpus: 1, startMs: Date.now() - 90_000, flash: false },
    { id: '12', name: 'eval', state: 'PENDING', reason: 'Priority', partition: 'gpu', gpus: 1, startMs: null, flash: true }
  ],
  gpus: [{ label: 'A100', free: 0, used: 4, total: 4, queue: 0, flash: false }, { label: 'MIG 3g.20gb', free: 1, used: 7, total: 8, queue: 2, flash: true }, { label: 'A40', free: 0, used: 2, total: 2, queue: 0, flash: false }],
  parts: [{ name: 'gpu', idleNodes: 3, nodes: 3, cpuIdle: 112, cpuTotal: 192, running: 13, pending: 33, flash: false }],
  checkedAt: Date.now() - 2000, lastChangeAt: Date.now() - 60_000
}
const requests = (state: () => ViewState) => ({
  'state.get': () => state(), retry: () => state(), 'token.set': () => ({ ok: true }), 'notify.set': () => ({ ok: true })
})

test('renders tiles, jobs, GPUs and partitions from the worker state', async () => {
  const view = await mount(panel, { host: mockHost({ requests: requests(() => base) }) })
  const text = JSON.stringify(view.tree())
  for (const s of ['My running', 'Free A100', '1/8', 'train', 'RUNNING', 'Priority', 'queue 2', 'checked', 'last change', 'Partitions']) assert.ok(text.includes(s), s)
  assert.deepEqual(view.errors, [])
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
  await view.press({ text: 'Retry' })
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
