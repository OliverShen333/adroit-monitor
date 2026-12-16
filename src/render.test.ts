import { assert, test } from 'orca/testing'
// @ts-ignore plain JS module shared with the web dashboard
import { headroom, linePath, render, waiting, windowed } from './panel/render.js'
import type { ViewState } from './protocol'

const caps = { cpu_pu: null, gpu_pu: null, node_pu: null, jobs_pu: null, submit_pu: null, cpu_job: null, node_job: null, grp_cpu: null, grp_gpu: null }
const qos = (name: string, c: Record<string, number>, use: Record<string, number>) => ({ name, prio: 1, gpu: name.startsWith('gpu'), deny: false, caps: { ...caps, ...c }, use: { cpus: 0, gpus: 0, running: 0, submitted: 0, pending: 0, ...use }, group: { cpus: 0, gpus: 0, running: 0, pending: 0 }, band: null })
function view(): ViewState {
  return {
    conn: 'live', transport: 'tunnel', error: '', user: 'u', running: 1, pending: 0, jobs: [], gpus: [], parts: [], nodeList: [], cluster: null, checkedAt: 1000, lastChangeAt: null, notify: true, hasToken: true, tunnel: 'tunnel · Duo ok',
    myCpus: 52, myGpus: 0,
    limits: { account: 'grad', at: 1, partitions: [], fairshare: { value: 0.44, account: 'grad' }, blocked: [{ id: '9', name: 'sweep', qos: 'gpu-short', kind: 'own', why: 'your QOS limit', reason: 'QOSMaxGRESPerUser' }],
      qos: [qos('medium', { cpu_pu: 64, jobs_pu: 8 }, { cpus: 52, running: 8 }), qos('gpu-short', { gpu_pu: 4 }, {})],
      can: [{ qos: 'medium', partition: 'all', kind: 'cpu', head: 12, jobs_head: 0, sub_head: 90, free: 227, can: 12, can_job: 12, limiting: 'qos' },
        { qos: 'gpu-short', partition: 'gpu', kind: 'gpu', head: 4, jobs_head: null, sub_head: 100, items: [{ label: 'MIG 3g.20gb', total: 8, free: 2, can: 2 }], can_total: 2 }] }
  } as ViewState
}

const ui = { web: false, isLight: false }

test('can start now: one bar per resource, orange numbers are min(free, my headroom), best QOS named', () => {
  const v = view()
  const r = headroom(v)!
  assert.equal(r.cpu.best.qos, 'medium')
  assert.equal(r.cpu.can, 12)
  assert.equal(r.cpu.used, 52)
  assert.equal(r.gpu.best.qos, 'gpu-short')
  assert.equal(r.gpu.can, 2)
  const html: string = render(v, null, ui, 2000)
  assert.ok(html.includes('Can start now') && html.includes('>12<small>cores') && html.includes('>2<small>GPUs'))
  assert.equal((html.match(/class="hbar"/g) ?? []).length, 3)
  assert.ok(html.includes('on medium'))
})

test('time-limit rows with an observed band show the band and a grouped job count', () => {
  const v = view()
  v.limits!.qos[0].band = { min_s: 120, max_s: 14400, n: 15959 }
  const html: string = render(v, null, ui, 2000)
  assert.ok(html.includes('up to 4\u00a0h') && html.includes('15,959'))
})

test('GPU breakdown never adds up to more than the limit-capped number', () => {
  const v = view()
  const g = v.limits!.can[1] as any
  g.items = [{ label: 'A100', total: 4, free: 4, can: 4 }, { label: 'MIG 3g.20gb', total: 8, free: 8, can: 4 }]; g.can_total = 4; g.head = 4
  const html: string = render(v, null, ui, 2000)
  assert.ok(html.includes('4\u00a0A100 on gpu-short') && !html.includes('MIG on gpu-short'))
})

test('memory bar is cores at the default memory per core', () => {
  const r = headroom(view())!
  assert.equal(r.mem.can, 12 * 3200)
})

test('waiting reasons are plain words and name the limit that blocks', () => {
  const j = { id: '9', reason: 'QOSMaxGRESPerUser' } as any
  assert.equal(waiting(j, view().limits!.blocked), 'Waiting on your gpu-short limit')
  assert.equal(waiting({ id: '1', reason: 'Priority' } as any, []), 'Queued behind jobs with higher priority')
})

test('empty jobs say what would start now; near-limit rows turn amber in By time limit', () => {
  const html: string = render(view(), null, ui, 2000)
  assert.ok(html.includes('No jobs. A 1-GPU job would start now on gpu-short.'))
  assert.ok(/qu num near[^>]*>52 of 64 CPUs/.test(html), 'medium 52/64 is within 20% of its cap')
  assert.ok(!/ALL|text-transform/.test(html))
})

test('only the headroom bar carries the accent; no tab bar or range pills remain', () => {
  const html: string = render(view(), null, ui, 2000)
  assert.ok(!html.includes('data-act="tab"') && !html.includes('data-act="range"'))
  assert.ok(html.includes('class="s can"'))
})

test('chart helpers: window by range, smooth path stays in bounds', () => {
  assert.deepEqual(windowed([1, 2, 3, null, 5], 10000, 40), [2, 3, 5])
  const { line, area } = linePath([0, 1, 0.5, 0.2])
  assert.ok(line.startsWith('M') && area.endsWith('Z') && !/NaN/.test(line))
})

test('connection states render a notice with the next step; web mode has no settings button', () => {
  const v = view(); v.conn = 'duo'
  assert.ok((render(v, null, ui, 0) as string).includes('Approve the Duo push on your phone'))
  const o = view(); o.conn = 'offline'; o.error = 'connect ECONNREFUSED'
  assert.ok((render(o, null, ui, 0) as string).includes('Reconnect now'))
  assert.ok(!(render(view(), null, { ...ui, web: true }, 0) as string).includes('data-act="settings"'))
})
