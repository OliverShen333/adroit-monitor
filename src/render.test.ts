import { assert, test } from 'orca/testing'
// @ts-ignore plain JS module shared with the web dashboard
import { askText, headroom, linePath, render, waiting, windowed } from './panel/render.js'
import type { ViewState } from './protocol'

const caps = { cpu_pu: null, gpu_pu: null, node_pu: null, jobs_pu: null, submit_pu: null, cpu_job: null, node_job: null, grp_cpu: null, grp_gpu: null }
const qos = (name: string, c: Record<string, number>, use: Record<string, number>) => ({ name, prio: 1, gpu: name.startsWith('gpu'), deny: false, caps: { ...caps, ...c }, use: { cpus: 0, gpus: 0, running: 0, submitted: 0, pending: 0, ...use }, group: { cpus: 0, gpus: 0, running: 0, pending: 0 }, band: null })
function view(): ViewState {
  return {
    conn: 'live', transport: 'tunnel', error: '', user: 'u', running: 1, pending: 0, jobs: [], gpus: [], parts: [], nodeList: [], cluster: null, checkedAt: 1000, lastChangeAt: null, notify: true, hasToken: true, tunnel: 'tunnel · Duo ok',
    myCpus: 52, myGpus: 0, queue: null,
    limits: { account: 'grad', at: 1, partitions: [], fairshare: { value: 0.44, account: 'grad' }, blocked: [{ id: '9', name: 'sweep', qos: 'gpu-short', kind: 'own', why: 'your QOS limit', reason: 'QOSMaxGRESPerUser' }],
      qos: [qos('medium', { cpu_pu: 64, jobs_pu: 8 }, { cpus: 52, running: 8 }), qos('gpu-short', { gpu_pu: 4 }, {})],
      can: [{ qos: 'medium', partition: 'all', kind: 'cpu', head: 12, jobs_head: 2, sub_head: 90, free: 227, can: 12, can_job: 12, limiting: 'qos' },
        { qos: 'gpu-short', partition: 'gpu', kind: 'gpu', head: 4, jobs_head: null, sub_head: 100, items: [{ label: 'MIG 3g.20gb', total: 8, free: 2, can: 2 }], can_total: 2 }] }
  } as ViewState
}

const ui = { web: false, isLight: false }

test('can start now: each number is min(free, my limit left), the binding input is named, one bar per resource', () => {
  const v = view()
  const r = headroom(v)!
  assert.equal(r.cpu.qos, 'medium')
  assert.equal(r.cpu.can, 12)
  assert.equal(r.cpu.used, 52)
  assert.equal(r.gpu.qos, 'gpu-short')
  assert.equal(r.gpu.can, 2)
  const html: string = render(v, null, ui, 2000)
  assert.ok(html.includes('Biggest job you could start right now') && html.includes('>12<small>cores') && html.includes('>2<small>GPUs'))
  assert.equal((html.match(/class="hbar"/g) ?? []).length, 2)
  assert.ok(html.includes('Free on the cluster') && html.includes('Left on your limit (medium'))
  assert.ok(!html.includes('k-used'), 'the three-swatch legend is gone')
  assert.ok(/class="f bind[^"]*"><dt>Left on your limit \(medium[^<]*<\/dt><dd class="num" data-t>12</.test(html), 'limit (12) is smaller than free (227), so it binds')
  assert.ok(/class="f  *"><dt>Free on the cluster<\/dt><dd class="num" data-t>227/.test(html.replace(/class="f ( )*"/g, 'class="f  "')) || html.includes('<dd class="num" data-t>227'))
})

test('copy and bar come from the same numbers: for every free/limit/used combination text, data and bar agree', () => {
  for (const free of [0, 1, 2, 5]) for (const head of [0, 1, 3]) for (const used of [0, 1, 3]) {
    const v = view()
    const g = v.limits!.can[1] as any
    g.items = [{ label: 'A100', total: 4, free, can: 0 }, { label: 'MIG 3g.20gb', total: 8, free: 0, can: 0 }]; g.head = head; g.can_total = 0
    ;(v.limits!.qos[1] as any).use.gpus = used
    const html: string = render(v, null, ui, 2000)
    const text = html.split('<div class="hrow" ').find((x) => x.startsWith('data-k="h-gpu"'))!
    const at = (k: string) => Number(new RegExp(`data-${k}="(\\d*)"`).exec(text)![1])
    const [can, fr, left] = [at('can'), at('free'), at('left')]
    assert.equal(can, Math.min(free, head), `can for free=${free} head=${head}`)
    assert.equal(fr, free); assert.equal(left, head)
    assert.ok(text.includes(`>${can}<small>`), 'big number is can')
    assert.ok(new RegExp(`<dt>Free on the cluster</dt><dd class="num" data-t>${free}<`).test(text) && new RegExp(`<dt>Left on your limit[^<]*</dt><dd class="num" data-t>${head}<`).test(text))
    const bar = /aria-label="GPUs: (\d+) in use, (\d+) can start now, out of (\d+)"/.exec(text)
    if (!bar) assert.ok(can === 0 && used === 0, 'a bar is only left out when it would be empty')
    else {
      assert.equal(Number(bar[2]), can, 'bar orange segment is can')
      assert.ok(Number(bar[1]) + can <= Number(bar[3]), 'segments fit in the bar')
    }
    // the old contradiction: "limit allows more, none free" next to a start-now segment
    if (can > 0) assert.ok(!/none free|are busy/.test(text), `no zero-case copy when ${can} can start`)
    else assert.ok(/<p class="why"/.test(text), 'zero case always explains itself')
  }
})

test('time-limit rows with an observed band show the band and a grouped job count', () => {
  const v = view()
  v.limits!.qos[0].band = { min_s: 120, max_s: 14400, n: 15959 }
  const html: string = render(v, null, ui, 2000)
  assert.ok(html.includes('up to 4\u00a0h') && html.includes('15,959'))
})

test('GPU: the big number is capped by the limit even when more are free', () => {
  const v = view()
  const g = v.limits!.can[1] as any
  g.items = [{ label: 'A100', total: 4, free: 4, can: 4 }, { label: 'MIG 3g.20gb', total: 8, free: 8, can: 4 }]; g.can_total = 4; g.head = 4
  const html: string = render(v, null, ui, 2000)
  assert.ok(html.includes('>4<small>GPUs') && /<dt>Left on your limit[^<]*<\/dt><dd class="num" data-t>4</.test(html))
})

test('memory bar is cores at the default memory per core', () => {
  const r = headroom(view())!
  assert.equal(r.mem.can, 12 * 3200)
  assert.ok((render(view(), null, ui, 2000) as string).includes('Memory, estimated'))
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

test('zero case says why and what to do; longer jobs get their own line', () => {
  const v = view()
  const g = v.limits!.can[1] as any
  g.items = [{ label: 'A100', total: 4, free: 0, can: 0 }]; g.head = 4; g.can_total = 0
  v.cluster = { gpuTotal: 14, cpuTotal: 448, cpuAlloc: 0, memAlloc: 0, memTotal: 1 } as any
  v.queue = { rows: [{ key: 'GPU', kind: 'gpu', running: 0, waiting: 41, held: 38 }], why: {} as any, users: [], ahead: { cpu: 0, gpu: 3 }, all_users: 4, cpu_users: [], mine: [], running: 0, waiting: 41, held: 38 }
  const html: string = render(v, null, ui, 2000)
  assert.ok(html.includes('All 14\u00a0GPUs are busy. 79\u00a0GPU jobs are waiting, 38 of them on hold by their owners.'), /class="why"[^<]*/.exec(html)?.[0])
  const w = view(); w.limits!.qos[0].band = { min_s: 120, max_s: 14400, n: 5 }
  w.limits!.qos.push(qos('long', { cpu_pu: 48 }, {}) as any); (w.limits!.qos[2] as any).band = { min_s: 86400, max_s: 604800, n: 3 }
  w.limits!.can.push({ qos: 'long', partition: 'all', kind: 'cpu', head: 5, jobs_head: 3, sub_head: 9, free: 227, can: 5, can_job: 5 } as any)
  assert.ok((render(w, null, ui, 2000) as string).includes('Longer jobs:'))
})

test('queue section: totals split held from waiting, where I stand, who is waiting', () => {
  const v = view()
  v.user = 'me'
  v.jobs = [{ id: '7', name: 'eval', state: 'PENDING', reason: 'Priority', partition: 'gpu', gpus: 1, startMs: null, usedPct: null, limit: '4:00:00', qos: 'gpu-short', cpus: 4, mem: '8G', flash: false, estAt: 2000 + 135 * 60000 }]
  v.queue = { rows: [{ key: 'CPU', kind: 'cpu', running: 5, waiting: 2, held: 1 }, { key: 'A100', kind: 'gpu', running: 4, waiting: 3, held: 38 }], why: { priority: 4, nodes: 1, limit: 0, dependency: 2, other: 0, held: 39 },
    users: [{ u: 'ez2798', jobs: 14, held: 0, gpus: 4, cpus: 16, limit_s: 1800, res: 'GPU' }, { u: 'me', jobs: 1, held: 2, gpus: 1, cpus: 4, limit_s: 14400, res: 'A100' }], ahead: { cpu: 0, gpu: 6 }, all_users: 4, cpu_users: [],
    mine: [{ id: '7', kind: 'gpu', res: 'A100', why: 'priority', pos: 3, of: 6 }], running: 9, waiting: 5, held: 39 }
  const html: string = render(v, null, ui, 2000)
  assert.ok(html.includes('<h2>Queue</h2>') && html.indexOf('<h2>My jobs</h2>') < html.indexOf('<h2>Queue</h2>') && html.indexOf('<h2>Queue</h2>') < html.indexOf('<h2>By time limit</h2>'))
  assert.ok(/data-k="qt-A100"><span translate="no">A100<\/span><span class="num  " data-t>4<\/span><span class="num  " data-t>3<\/span><span class="num mut " data-t>38</.test(html), 'held is its own muted column ' + /data-k="qt-A100".{0,200}/.exec(html)?.[0])
  assert.ok(html.includes('3 of 6') && html.includes('Slurm estimates a start in 2h\u00a015m'))
  assert.ok(html.includes('Behind jobs with higher priority') && html.includes('On hold by their owners'))
  assert.ok(html.includes('14\u00a0jobs, 4\u00a0GPUs each, 30\u00a0min') && html.includes('me (you)'))
  assert.equal(askText({ u: 'x', jobs: 1, held: 0, gpus: 1, cpus: 4, limit_s: 14400, res: 'MIG 3g.20gb' }), '1\u00a0job, 1\u00a0MIG GPU each, 4\u00a0h')
  v.jobs = []
  assert.ok((render(v, null, ui, 2000) as string).includes('If you submit a 1-GPU job now, up to 6\u00a0jobs would be ahead of it in line.'))
})

test('the web layout puts the queue first in the right column', () => {
  const html: string = render(view(), null, { web: true, isLight: false }, 2000)
  const right = html.indexOf('<div class="col">', html.indexOf('<div class="col">') + 1)
  assert.ok(right > 0 && html.indexOf('<h2>Queue</h2>') > right && html.indexOf('<h2>Queue</h2>') < html.indexOf('<h2>By time limit</h2>'))
})
