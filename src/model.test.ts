import { assert, test } from 'orca/testing'
import { describe as describeEvent, JobWatch, Monitor, parseLimit, statusText } from './model'
import { job, snap } from './fixtures'

test('view: tiles, GPUs merged by type, elapsed start time', () => {
  const m = new Monitor()
  m.apply(snap([job('1', 'RUNNING'), job('2', 'PENDING')], { a100Used: 3 }), 1_000_000)
  const v = m.view({ conn: 'live', transport: 'http', error: '', notify: true, hasToken: true, tunnel: '' }, 1_000_000)
  assert.equal(v.running, 1)
  assert.equal(v.pending, 1)
  assert.deepEqual(v.gpus.map((g) => [g.label, g.free, g.total]), [['A100', 1, 4], ['MIG 3g.20gb', 1, 8], ['A40', 0, 2]])
  assert.equal(v.jobs[0].startMs, 1_000_000 - 600_000)
  assert.equal(v.jobs[1].reason, 'Priority')
  assert.equal(v.parts.length, 2)
  assert.equal(statusText(v).text, 'Adroit: 1 running · 1 pending')
})

test('changes flash and update lastChangeAt; ticking fields do not count', () => {
  const m = new Monitor()
  m.apply(snap([job('1', 'PENDING')]), 1000)
  const quiet = m.apply(snap([job('1', 'PENDING', { elapsed_s: 5 })]), 2000)
  assert.deepEqual(quiet.changed, [])
  assert.equal(m.lastChangeAt, 1000)
  const r = m.apply(snap([job('1', 'RUNNING')], { a100Used: 2 }), 3000)
  assert.deepEqual(r.changed.sort(), ['fast', 'mine'])
  const v = m.view({ conn: 'live', transport: 'http', error: '', notify: true, hasToken: false, tunnel: '' }, 3500)
  assert.equal(v.jobs[0].flash, true)
  assert.equal(v.gpus[0].flash, true)
  assert.equal(m.view({ conn: 'live', transport: 'http', error: '', notify: true, hasToken: false, tunnel: '' }, 9000).jobs[0].flash, false)
})

test('SSE update (sections + meta) merges into the snapshot', () => {
  const m = new Monitor()
  m.apply(snap([job('1', 'RUNNING')], { now: 1000 }), 5000)
  m.apply({ sections: { mine: { jobs: [] } }, meta: { user: 'xs3425', now: 1010, polled: { mine: 1009 } } }, 6000)
  assert.equal(m.jobs(6000).length, 0)
  assert.equal(m.gpus().length, 3)
  m.tick({ now: 1020, checked: { mine: 1018 } }, 7000)
  assert.equal(m.checkedAt, 7000 - 2000)
})

test('job events: pending->running, then completed via history; first snapshot is only a baseline', () => {
  const m = new Monitor(); const w = new JobWatch()
  m.apply(snap([job('1', 'PENDING')])); assert.deepEqual(w.update(m, 0), [])
  m.apply(snap([job('1', 'RUNNING')]))
  assert.deepEqual(w.update(m, 1), [{ id: '1', name: 'job1', from: 'PENDING', to: 'RUNNING' }])
  m.apply(snap([]))                       // left the queue, history not updated yet
  assert.deepEqual(w.update(m, 2), [])
  m.apply(snap([], { history: [{ id: '1', state: 'FAILED' }] }))
  assert.deepEqual(w.update(m, 3), [{ id: '1', name: 'job1', from: null, to: 'FAILED' }])
  assert.equal(w.pendingGone(), 0)
})

test('job leaves without history: finished after the grace period; restored state notifies', () => {
  const m = new Monitor(); const w = new JobWatch(1000)
  w.load([['9', { state: 'RUNNING', name: 'old' }]])
  m.apply(snap([]))
  assert.deepEqual(w.update(m, 0), [])
  assert.deepEqual(w.update(m, 1500), [{ id: '9', name: 'old', from: null, to: 'FINISHED' }])
  assert.equal(describeEvent({ id: '9', name: 'old', from: null, to: 'TIMEOUT' }).title, 'Adroit job timeout')
  assert.equal(describeEvent({ id: '9', name: 'old', from: 'PENDING', to: 'RUNNING' }).title, 'Adroit job started')
})

test('status text for offline and auth', () => {
  const base: any = { running: 0, pending: 0 }
  assert.equal(statusText({ ...base, conn: 'offline' }).text, 'Adroit offline')
  assert.equal(statusText({ ...base, conn: 'auth' }).tone, 'danger')
})

test('time-limit progress, trend pass-through, finished-in-24h list, GPU holders', () => {
  assert.equal(parseLimit('1-00:00:00'), 86400); assert.equal(parseLimit('4:00:00'), 14400); assert.equal(parseLimit('30:00'), 1800); assert.equal(parseLimit('UNLIMITED'), null)
  const m = new Monitor()
  const sn: any = snap([job('1', 'RUNNING', { limit: '0:20:00', elapsed_s: 600 })])
  sn.trend = { step: 30, t: [10, 40], free: [60, 61.5], wait: [3, 4], gpu: [13, 14], mine: [0, 4] }
  const now = 1_000_000_000_000
  sn.slow = { history: [
    { id: '1', name: 'still-running', state: 'RUNNING', elapsed: '00:10:00', end_at: null, cpus: 4, gpus: 0 },
    { id: '2', name: 'done', state: 'COMPLETED', elapsed: '1-02:03:04', end_at: now / 1000 - 3600, cpus: 8, gpus: 1 },
    { id: '3', name: 'old', state: 'FAILED', elapsed: '00:01:00', end_at: now / 1000 - 90000, cpus: 1, gpus: 0 },
    { id: '4', name: 'cancelled-with-state-suffix', state: 'CANCELLED', elapsed: '00:00:30', end_at: now / 1000 - 60, cpus: 1, gpus: 0 }] }
  m.apply(sn, now)
  const v = m.view({ conn: 'live', transport: 't', error: '', notify: true, hasToken: true, tunnel: '' }, now)
  assert.equal(v.jobs[0].usedPct, 50)
  assert.equal(v.cluster?.buckets.down, 1)
  assert.deepEqual(v.trend?.free, [60, 61.5])
  assert.deepEqual(v.recent.map((r) => r.id), ['2', '4'], 'running jobs and jobs older than 24 h are not listed as finished')
  assert.equal(v.recent[0].elapsedS, 93784)
  assert.ok(Array.isArray(v.gpus[0].holders))
})

test('cadence from the dashboard reaches the view (hello, tick and hb meta)', () => {
  const mon = new Monitor()
  mon.apply({ ...snap([]), cadence: { mode: 'fast', mine: 2, cluster: 5, hidden_every: 30 } } as any, 1000)
  assert.equal(mon.view({ conn: 'live', transport: 't', error: '', notify: true, hasToken: true, tunnel: '' }, 1000).cadence?.mode, 'fast')
  mon.tick({ now: 5, checked: {}, cadence: { mode: 'slow', mine: 30, cluster: 30, hidden_every: 30 } }, 2000)
  assert.deepEqual(mon.view({ conn: 'live', transport: 't', error: '', notify: true, hasToken: true, tunnel: '' }, 2000).cadence, { mode: 'slow', mine: 30, cluster: 30, hidden_every: 30 })
})
