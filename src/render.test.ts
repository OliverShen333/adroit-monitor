import { assert, test } from 'orca/testing'
// @ts-ignore plain JS module shared with the web dashboard
import { capFor, linePath, render, windowed } from './panel/render.js'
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

test('limits tab: caps vs use, bars amber at 80 % and red at 100 %, what I can start, blocked jobs', () => {
  const html: string = render(view(), null, { range: '15m', tab: 'limits', scope: 'mine' }, 2000)
  assert.ok(html.includes('What I can start now') && html.includes('12</b> CPUs') && html.includes('2</b> GPUs now'))
  assert.ok(/class="bar lim warn"[^>]*aria-valuenow="81"/.test(html), 'CPUs 52/64 is amber')
  assert.ok(/class="bar lim bad"[^>]*aria-valuenow="100"/.test(html), 'jobs 8/8 is red')
  assert.ok(html.includes('Your limit') && html.includes('sweep'))
  assert.ok(html.includes('Fairshare'))
})

test('top cards draw my CPUs against the cap of the QOS I use most', () => {
  assert.deepEqual(capFor(view(), 'cpu_pu', 'cpus'), { cap: 64, qos: 'medium', used: 52 })
  assert.equal(capFor(view(), 'gpu_pu', 'gpus')?.qos, 'gpu-short')
  const html: string = render(view(), { step: 10000, cpu: [], mem: [], gpu: [], mine: [], myCpu: [0, 52, 52], myGpu: [], types: {} }, { range: '15m', tab: 'jobs', scope: 'mine' }, 2000)
  assert.ok(html.includes('capline') && html.includes('of 64'))
})

test('chart helpers: window by range, smooth path stays in bounds', () => {
  assert.deepEqual(windowed([1, 2, 3, null, 5], 10000, 40), [2, 3, 5])
  const { line, area } = linePath([0, 1, 0.5, 0.2])
  assert.ok(line.startsWith('M') && area.endsWith('Z') && !/NaN/.test(line))
})

test('connection states render a notice; web mode has no settings button', () => {
  const v = view(); v.conn = 'duo'
  assert.ok((render(v, null, { range: '15m', tab: 'limits', scope: 'mine' }, 0) as string).includes('Approve the Duo push on your phone'))
  assert.ok(!(render(view(), null, { range: '15m', tab: 'limits', scope: 'mine', web: true }, 0) as string).includes('data-act="settings"'))
})
