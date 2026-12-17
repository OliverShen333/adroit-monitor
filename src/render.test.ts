import { assert, test } from 'orca/testing'
// @ts-ignore plain JS module shared with the web dashboard
import { askText, headroom, render, waiting } from './panel/render.js'
import type { ViewState } from './protocol'

const caps = { cpu_pu: null, gpu_pu: null, node_pu: null, jobs_pu: null, submit_pu: null, cpu_job: null, node_job: null, grp_cpu: null, grp_gpu: null }
const qos = (name: string, c: Record<string, number>, use: Record<string, number>) => ({ name, prio: 1, gpu: name.startsWith('gpu'), deny: false, caps: { ...caps, ...c }, use: { cpus: 0, gpus: 0, running: 0, submitted: 0, pending: 0, ...use }, group: { cpus: 0, gpus: 0, running: 0, pending: 0 }, band: null })
const NOW = 1_000_000_000_000
const node = (name: string, partitions: string, alloc: number, total: number, users: [string, number, number][] = [], extra: object = {}) =>
  ({ name, partitions, state: 'mixed', bad: false, cpuAlloc: alloc, cpuTotal: total, memAlloc: 100000, memTotal: 400000, load: 1, gpus: '', users, ...extra })
function view(): ViewState {
  return {
    conn: 'live', transport: 'tunnel', error: '', user: 'me', running: 1, pending: 0, jobs: [], parts: [{ name: 'class', cpuIdle: 30, cpuTotal: 64, cpuAlloc: 34, nodes: 2 }] as any,
    gpus: [{ label: 'A100', free: 1, used: 3, total: 4, queue: 2, flash: false, holders: [{ u: 'me', g: 1, rem: 5400 }, { u: 'ann', g: 2, rem: 1800 }] },
      { label: 'MIG 3g.20gb', free: 8, used: 0, total: 8, queue: 0, flash: false, holders: [] }],
    nodeList: [node('adroit-14', 'all,class', 16, 32, [['ann', 10, 0], ['me', 6, 0]]), node('adroit-15', 'all', 32, 32, [['bob', 32, 0]]), node('adroit-h11n6', 'all', 58, 64, [['bob', 58, 0]], { memAlloc: 499000, memTotal: 500000 }),
      node('adroit-h11g1', 'gpu', 40, 96, [['ann', 40, 2]]), node('adroit-h12n3', 'all', 0, 64, [], { bad: true, state: 'drain' })],
    cluster: { nodes: 5, down: 1, cpuAlloc: 146, cpuTotal: 288, memAlloc: 1, memTotal: 2, gpuUsed: 3, gpuTotal: 12, load: 1, buckets: {} },
    checkedAt: NOW - 1000, lastChangeAt: null, notify: true, hasToken: true, tunnel: 'tunnel · Duo ok', myCpus: 6, myGpus: 1, queue: null,
    trend: { step: 30, t: Array.from({ length: 60 }, (_, i) => NOW / 1000 - (59 - i) * 30), free: Array(60).fill(40), wait: Array(60).fill(7), gpu: Array(60).fill(3), mine: Array(60).fill(6) }, recent: [],
    limits: { account: 'grad', at: 1, partitions: [], fairshare: { value: 0.44, account: 'grad' }, blocked: [{ id: '9', name: 'sweep', qos: 'gpu-short', kind: 'own', why: 'your QOS limit', reason: 'QOSMaxGRESPerUser' }],
      qos: [{ ...qos('medium', { cpu_pu: 64, jobs_pu: 8, cpu_job: 64 }, { cpus: 52, running: 8 }), band: { min_s: 9000, max_s: 86400, n: 480 } }, qos('gpu-short', { gpu_pu: 4 }, { gpus: 1 })],
      can: [{ qos: 'medium', partition: 'all', kind: 'cpu', head: 12, jobs_head: 2, sub_head: 90, free: 227, can: 12, can_job: 12, limiting: 'qos' },
        { qos: 'gpu-short', partition: 'gpu', kind: 'gpu', head: 3, jobs_head: null, sub_head: 100, items: [{ label: 'A100', total: 4, free: 1, can: 1 }, { label: 'MIG 3g.20gb', total: 8, free: 8, can: 3 }], can_total: 3 }] }
  } as unknown as ViewState
}
const ui = { web: false, isLight: false }
const html = (v: ViewState = view(), u = ui): string => render(v, u, NOW)

test('headroom: each number is min(free, my limit left); one node bounds a CPU job', () => {
  const r = headroom(view())!
  assert.equal(r.cpu.qos, 'medium'); assert.equal(r.cpu.used, 52); assert.equal(r.cpu.free, 227)
  assert.equal(r.cpu.can, 12, 'min(limit left 12, best node 12 usable)')
  assert.equal(r.gpu.can, 3); assert.equal(r.gpu.used, 1)
})

test('the default view is pictures: no paragraphs, no headings written as sentences', () => {
  const h = html()
  assert.ok(!/<p[ >]/.test(h), 'no paragraphs')
  assert.ok(h.includes('class="big num go">12<') && h.includes('cores · one job'))
  for (const t of ['Cores', 'GPUs', 'Your jobs', 'Your limits', 'Last hour']) assert.ok(new RegExp(`<h2>${t}`).test(h), t)
})

test('node map: one cell per core, mine in the accent, memory-starved nodes hatched, fitting node outlined', () => {
  const h = html()
  const block = (n: string) => h.split('<div class="nb').find((x) => x.includes(`>${n}<`))!
  const cells = (b: string, k: string) => (b.match(new RegExp(`class="c-${k}"`, 'g')) ?? []).length
  const n14 = block('14')
  assert.equal(cells(n14, 'm'), 6, 'my cores'); assert.equal(cells(n14, 'o1') + cells(n14, 'o2'), 10); assert.equal(cells(n14, 'f'), 16); assert.equal(n14.match(/<rect/g)!.length, 32)
  const n6 = block('h11n6')
  assert.equal(cells(n6, 'b'), 6, 'idle cores with no memory left are not "free"'); assert.equal(cells(n6, 'f'), 0)
  assert.ok(/class="nb best /.test(h) && h.split('class="nb best').length === 2, 'only the node that fits the biggest job is outlined')
  assert.ok(n14.includes('16 of 32 cores free') && n14.includes('you 6 cores') && n14.includes('ann 10 cores'), 'tooltip: free cores and who is on the node')
  assert.ok(block('h12n3').includes('c-x'), 'drained nodes are drawn dimmed')
})

test('GPU nodes are their own labelled block, class is a muted compact block and is not counted', () => {
  const h = html()
  assert.ok(h.includes('GPU nodes <em>(GPU jobs only)</em>') && h.indexOf('h11g1') > h.indexOf('GPU nodes'))
  assert.equal((h.split('<div class="nmap">')[1].split('</div></div>')[0].match(/h11g1/g) ?? []).length, 0, 'not in the partition-all map')
  assert.ok(h.includes('class <em>(rules unconfirmed)</em>') && h.includes('30 free'))
  assert.ok(h.includes('class="big num go">12<'), 'hero unchanged by class cores')
  assert.ok(h.includes('<b class="num">3 free</b>') === false && h.includes('Idle cores in partition all'))
})

test('GPU wall: my tile first in the accent, hover names the user and time left, waiting badge per type', () => {
  const h = html()
  const a100 = h.split('<div class="gg"').find((x) => x.includes('>A100<'))!
  assert.ok(/class="t-m" role="img" aria-label="A100: You: 1h\u00a030m left of the time limit" title=/.test(a100), a100.slice(0, 600))
  assert.ok(a100.includes('ann: 30m') && a100.includes('class="t-fc"'), 'ann holds 2, free tile is orange outline when my limits allow it')
  assert.equal((a100.match(/class="t-/g) ?? []).length, 4)
  assert.ok(a100.includes('2 jobs waiting for A100'))
  const mig = h.split('<div class="gg"').find((x) => x.includes('MIG 3g.20gb'))!
  assert.equal((mig.match(/class="t-fc"/g) ?? []).length, 3, 'only as many outlined as my limit allows')
})

test('your jobs: running and waiting on the timeline (dashed with the estimate); finished list never contains running jobs', () => {
  const v = view()
  v.jobs = [{ id: '1', name: 'train', state: 'RUNNING', reason: '', partition: 'gpu', gpus: 1, startMs: NOW - 3600e3, usedPct: 25, limit: '4:00:00', qos: 'gpu-short', cpus: 4, mem: '8G', flash: false, estAt: null },
    { id: '2', name: 'eval', state: 'PENDING', reason: 'Priority', partition: 'gpu', gpus: 1, startMs: null, usedPct: null, limit: '12:00:00', qos: 'gpu-medium', cpus: 4, mem: '8G', flash: false, estAt: NOW + 135 * 60e3 }]
  v.recent = [{ id: '3', name: 'old-done', state: 'COMPLETED', elapsedS: 4000, endMs: NOW - 7200e3, cpus: 2, gpus: 0 }, { id: '4', name: 'oops', state: 'FAILED', elapsedS: 60, endMs: NOW - 3600e3, cpus: 2, gpus: 0 }]
  const h = html(v)
  assert.ok(h.includes('class="run"') && h.includes('class="el"') && h.includes('class="pend"'))
  assert.ok(h.includes('starts in 2h 15m') && h.includes('Slurm estimates'))
  const fin = h.split('finished, last 24 h')[1].split('</section>')[0]
  assert.ok(fin.includes('old-done') && fin.includes('oops') && !fin.includes('train') && !fin.includes('eval'))
  assert.ok(fin.includes('class="done"') && fin.includes('class="bad"'))
})

test('limits and hero tooltips say the time bands are observed, not a published rule', () => {
  const h = html()
  assert.ok(h.includes('observed from jobs in the queue, not a published rule'))
  assert.ok(/medium: you use 52 of 64 cores; you can start 12 more now; 227 free on the cluster/.test(h))
  assert.ok(h.includes('class="u" style="width:81.25%"'), '52 of 64 as a bar')
})

test('queue: stacked running/waiting/on hold per resource, my place in line in the tooltip, people bars with me highlighted', () => {
  const v = view()
  v.queue = { rows: [{ key: 'CPU', kind: 'cpu', running: 5, waiting: 2, held: 1 }, { key: 'A100', kind: 'gpu', running: 4, waiting: 3, held: 38 }], why: {} as any,
    users: [{ u: 'ez2798', jobs: 14, held: 0, gpus: 4, cpus: 16, limit_s: 1800, res: 'GPU' }, { u: 'me', jobs: 1, held: 2, gpus: 1, cpus: 4, limit_s: 14400, res: 'A100' }], ahead: { cpu: 0, gpu: 6 }, all_users: 4,
    cpu_users: [{ u: 'bob', cores: 90, jobs: 3 }, { u: 'me', cores: 6, jobs: 1 }], mine: [{ id: '7', kind: 'gpu', res: 'A100', why: 'priority', pos: 3, of: 6 }], running: 9, waiting: 5, held: 39 }
  const h = html(v)
  assert.ok(h.includes('Your job is #3 of 6 in line') && h.includes('class="q-held"'))
  assert.ok(/class="ur me"[^>]*><span class="ul" translate="no">you<\/span>/.test(h))
  assert.ok(h.includes('ez2798: 14 jobs, 4 GPUs each, 30 min') && h.includes('bob: 90 cores in 3 jobs'))
  assert.equal(askText({ u: 'x', jobs: 1, held: 0, gpus: 1, cpus: 4, limit_s: 14400, res: 'MIG 3g.20gb' }), '1 job, 1 MIG GPU each, 4 h')
})

test('last hour: charts come from the server trend; too few points show an empty frame; gaps break the line', () => {
  const h = html()
  assert.equal((h.match(/<svg class="ar/g) ?? []).length, 4)
  assert.ok(h.includes('40 cores free in partition all'), 'hover bins carry values')
  const v = view(); v.trend = { step: 30, t: [NOW / 1000 - 60, NOW / 1000 - 30], free: [1, 2], wait: [1, 1], gpu: [1, 1], mine: [0, 0] }
  assert.equal((html(v).match(/class="ar empty"/g) ?? []).length, 4)
  const g = view(); g.trend!.t = g.trend!.t.map((t: number, i: number) => (i < 30 ? t - 600 : t))   // a 10 minute hole in the middle
  assert.ok(((html(g).split('<path class="al" d="')[1] ?? '').split('"')[0].match(/M/g) ?? []).length >= 2, 'two segments, not a line across the hole')
})

test('waiting reasons are plain words and name the limit that blocks', () => {
  const j = { id: '9', reason: 'QOSMaxGRESPerUser' } as any
  assert.equal(waiting(j, view().limits!.blocked), 'Waiting on your gpu-short limit')
  assert.equal(waiting({ id: '1', reason: 'Priority' } as any, []), 'Queued behind jobs with higher priority')
})

test('connection states render a notice with the next step; web mode has no settings button; stale data is dimmed', () => {
  const v = view(); v.conn = 'duo'
  assert.ok((render(v, ui, 0) as string).includes('Approve the Duo push on your phone'))
  const o = view(); o.conn = 'offline'; o.error = 'connect ECONNREFUSED'
  const oh: string = render(o, ui, 0)
  assert.ok(oh.includes('Reconnect now') && oh.includes('class="wrap stale"'))
  assert.ok(!(render(view(), { ...ui, web: true }, 0) as string).includes('data-act="settings"'))
})

test('web layout: three columns, node map first; no layout switcher anywhere', () => {
  const h: string = render(view(), { web: true, isLight: false }, NOW)
  assert.equal((h.match(/class="va-[123]"/g) ?? []).length, 3)
  assert.ok(h.indexOf('class="va-1"') < h.indexOf('<h2>Cores') && h.indexOf('<h2>Cores') < h.indexOf('class="va-2"'))
  assert.ok(!/data-act="viz"/.test(h) && !/layout [AB]/.test(h))
})

test('theme does not change the markup (colours come from CSS variables)', () => {
  assert.equal(html(view(), { web: false, isLight: true }), html(view(), { web: false, isLight: false }).replace(/(?:)/, ''))
})
