import { assert, test } from 'orca/testing'
// @ts-ignore plain JS module shared with the web dashboard
import { askText, headroom, render, waiting } from './panel/render.js'
// @ts-ignore
import { agentAct } from './panel/agents-actions.js'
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
      node('adroit-h11g1', 'gpu', 40, 96, [['ann', 40, 2]]), node('adroit-c1', 'class', 2, 32), node('adroit-c2', 'class', 10, 32), node('adroit-h12n3', 'all', 0, 64, [], { bad: true, state: 'drain' })],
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
const gui = { ...ui, view: 'gpu' }
const ghtml = (v: ViewState = view()): string => render(v, gui, NOW)

test('headroom: each number is min(free, my limit left); one node bounds a CPU job', () => {
  const r = headroom(view())!
  assert.equal(r.cpu.qos, 'medium'); assert.equal(r.cpu.used, 52); assert.equal(r.cpu.free, 227)
  assert.equal(r.cpu.can, 12, 'min(limit left 12, best node 12 usable)')
  assert.equal(r.gpu.can, 3); assert.equal(r.gpu.used, 1)
})

test('the default view is pictures: no paragraphs, no headings written as sentences', () => {
  const h = html()
  assert.ok(!/<p[ >]/.test(h), 'no paragraphs')
  assert.ok(h.includes('<span class="hu">6</span><span class="hs"> / 64</span><small>cores (medium)</small>') && h.includes('+12 can start now'), 'CPU hero: in use / your cap, then +N can start now')
  assert.ok(h.includes('In use now: 6 cores') && h.includes('Your cap: 64 cores per user on medium') && h.includes('Can start now: 12 = the smaller of 227 free on the cluster and 12 left on your medium limit; left on your medium limit binds'), 'hover keeps the breakdown')
  for (const t of ['Cores', 'Your jobs', 'Your limits', 'Last hour']) assert.ok(new RegExp(`<span>${t}</span>`).test(h), t)
  assert.ok(!h.includes('<span>GPUs</span>') && !h.includes('class="wall"'), 'the GPU wall is on the GPU tab')
  const g = ghtml()
  assert.ok(g.includes('<span class="hu">1</span><span class="hs"> / 4</span><small>GPUs (gpu-short)</small>') && g.includes('+3 can start now') && g.includes('<span>GPUs</span>') && g.includes('<span>Your GPU jobs</span>') && !g.includes('class="nmap"'))
})

test('node map: one cell per core, mine in the accent, memory-starved nodes hatched, fitting node outlined', () => {
  const h = html()
  const block = (n: string) => h.split('<div class="nb').find((x) => x.includes(`>${n}<`))!
  const cells = (b: string, k: string) => (b.match(new RegExp(`class="c-${k}"`, 'g')) ?? []).length
  const n14 = block('14')
  assert.equal(cells(n14, 'm'), 6, 'my cores'); assert.equal(cells(n14, 'o1') + cells(n14, 'o2'), 10); assert.equal(cells(n14, 'f'), 16); assert.equal(n14.match(/<rect/g)!.length, 32)
  const n6 = block('h11n6')
  assert.equal(cells(n6, 'b'), 6, 'idle cores with no memory left are not "free"'); assert.equal(cells(n6, 'f'), 0)
  assert.ok(!/nb best|fits your job/.test(h), 'no single-node framing in the picture')
  assert.ok(n14.includes('16 of 32 cores free') && n14.includes('you 6 cores') && n14.includes('ann 10 cores') && n14.includes('One job here could use up to 16 cores'), 'tooltip: free cores, the largest single job, who is on the node')
  assert.ok(block('h12n3').includes('c-x'), 'drained nodes are drawn dimmed')
})

test('GPU-node cores are one line in the GPU section, not a waffle; class is a muted compact block on the CPU tab and is not counted', () => {
  const h = ghtml()
  assert.ok(!h.includes('GPU nodes <em>') && !h.includes('h11g1'), 'no map of the GPU nodes')
  assert.ok(h.includes('GPU nodes: 56 idle CPU cores, usable only with a GPU') && h.indexOf('GPU nodes:') > h.indexOf('<span>GPUs'))
  const c = html()
  assert.ok(c.includes('<em class="cl-n">Slurm accepts grad jobs here; Princeton policy not confirmed.</em>') && !c.includes('coursework') && c.includes('<b class="num">52 free</b>') && c.includes('14 belong to both all and class; they are counted once, under Cores') && !c.includes('GPU nodes:'), 'class strip counts only the class-only nodes (64 cores, 12 used), labelled coursework only')
  assert.ok(c.includes('class="hs"> / 64<'), 'hero unchanged by class cores')
})

test('GPU wall: my tile first in the accent, hover names the user and time left, waiting badge per type', () => {
  const h = ghtml()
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
  v.recent = [{ id: '3', name: 'old-done', state: 'COMPLETED', elapsedS: 4000, endMs: NOW - 7200e3, cpus: 2, gpus: 1 }, { id: '4', name: 'oops', state: 'FAILED', elapsedS: 60, endMs: NOW - 3600e3, cpus: 2, gpus: 1 }]
  const h = ghtml(v)
  assert.ok(h.includes('class="run"') && h.includes('class="el"') && h.includes('class="pend"'))
  assert.ok(h.includes('starts in 2h 15m') && h.includes('Slurm estimates'))
  const fin = h.split('finished in the last 24 h')[1].split('</section>')[0]
  assert.ok(fin.includes('old-done') && fin.includes('oops') && !fin.includes('train') && !fin.includes('eval'))
  assert.ok(fin.includes('class="done"') && fin.includes('class="bad"'))
  assert.ok(h.includes('2\u00a0jobs finished in the last 24 h') && fin.includes('completed, 2\u00a0h ago') && fin.includes('failed, 60\u00a0min ago'), 'each finished job is labelled with its name and state')
})

test('your jobs show what each job uses or asks for on the row: core cells, busy of allocated, GPUs, memory', () => {
  const v = view()
  const job = (id: string, state: string, o: object) => ({ id, name: 'job' + id, state, reason: '', partition: 'all', gpus: 0, startMs: state === 'RUNNING' ? NOW - 600e3 : null, usedPct: 10, limit: '4:00:00', qos: 'short', cpus: 2, mem: '8G', flash: false, estAt: null, ...o })
  v.jobs = [job('1', 'RUNNING', { cpus: 2, cpuBusy: 1.4, memUsedMb: 3174, gpus: 0 }), job('2', 'RUNNING', { cpus: 4, gpus: 1, mem: '32G' }), job('3', 'PENDING', { cpus: 20, gpus: 2, mem: '64G', estAt: NOW + 3600e3 })] as any
  const hc = html(v), h = ghtml(v)
  const row = (n: string) => (n === '1' ? hc : h).split('<div class="gr"').find((x) => x.includes('>job' + n + '<'))!
  assert.ok(!hc.includes('>job2<') && !hc.includes('>job3<') && !h.includes('>job1<'), 'jobs with a GPU are on the GPU tab, the others on the CPU tab')
  assert.ok(row('1').includes('1.4 of 2 cores busy') && row('1').includes('3.1 of 8 GB') && (row('1').match(/class="jc"/g) ?? []).length === 2, 'busy of allocated, memory used of requested, one cell per core')
  assert.ok(/class="jf" x="0" y="0\.0" width="6" height="6\.0"/.test(row('1')) && /class="jf" x="8" y="3\.6" width="6" height="2\.4"/.test(row('1')), 'cell 1 full, cell 2 filled 40 %')
  assert.ok(row('2').includes('4 cores · 1 GPU · 32 GB') && !row('2').includes('class="jf"'), 'no live figure: only what is allocated')
  assert.ok(row('3').includes('20 cores asked · 2 GPUs · 64 GB') && (row('3').match(/class="jc q"/g) ?? []).length === 16, 'pending: dashed cells (capped at 16), what it asks for')
})

test('limits and hero tooltips say the time bands are observed, not a published rule', () => {
  const h = html()
  assert.ok(h.includes('observed from jobs in the queue, not a published rule'))
  assert.ok(/medium: you use 52 of 64 cores; you can start 12 more now; 227 free on the cluster/.test(h))
  assert.ok(h.includes('class="u" style="width:81.25%"'), '52 of 64 as a bar')
})

test('queue: capacity (running + free = total) closed by a labelled tick, waiting as a hatched extension after it, a number per segment', () => {
  const v = view()
  v.gpus = [{ label: 'A100', free: 1, used: 3, total: 4, queue: 2, flash: false, holders: [] }, { label: 'MIG 3g.20gb', free: 0, used: 8, total: 8, queue: 0, flash: false, holders: [] }] as any
  const seg = (n = 0, u = 0) => ({ n, u })
  const row = (key: string, kind: 'cpu' | 'gpu', cap: any, o: Record<string, [number, number]>) => ({ key, kind, unit: kind === 'cpu' ? 'cores' : 'GPUs', cap, run: seg(), wait: seg(), limit: seg(), dep: seg(), other: seg(), held: seg(), susp: seg(), ...Object.fromEntries(Object.entries(o).map(([k, [n, u]]) => [k, seg(n, u)])) })
  v.queue = { rows: [row('CPU', 'cpu', { run: 347, free: 101, total: 448 }, { run: [75, 347], wait: [4, 40], limit: [12, 149], dep: [8, 157], held: [22, 269], susp: [3, 24] }), row('A100', 'gpu', { run: 3, free: 1, total: 4 }, { run: [3, 3], wait: [3, 3], held: [38, 38] }),
    row('MIG 3g.20gb', 'gpu', { run: 8, free: 0, total: 8 }, { run: [5, 8], wait: [7, 7] }), row('GPU', 'gpu', null, { wait: [2, 4] })], why: {} as any,
    users: [{ u: 'ez2798', jobs: 14, held: 0, gpus: 4, cpus: 16, limit_s: 1800, res: 'GPU' }, { u: 'me', jobs: 1, held: 2, gpus: 1, cpus: 4, limit_s: 14400, res: 'A100' }], ahead: { cpu: 0, gpu: 6 }, all_users: 4,
    cpu_users: [{ u: 'bob', cores: 90, jobs: 3 }, { u: 'me', cores: 6, jobs: 1 }], mine: [{ id: '7', kind: 'gpu', res: 'A100', why: 'priority', pos: 3, of: 6 }], running: 9, waiting: 5, held: 39 } as any
  const hc = html(v), hg = ghtml(v), h = hc + hg
  assert.ok(/<span class="vn num"[^>]*>40\u00a0cores ahead/.test(hc) && /<span class="vn num"[^>]*>14\u00a0GPUs ahead/.test(hg), 'header: cores ahead of a new CPU job')
  assert.ok(hc.includes('>CPU cores<') && !hc.includes('>A100 GPUs<') && hg.includes('>A100 GPUs<') && hg.includes('>MIG GPUs<') && hg.includes('>any GPU type<') && !hg.includes('>CPU cores<'), 'CPU row on the CPU tab, GPU rows on the GPU tab')
  assert.ok(!h.includes('class="qn'), 'no unlabelled number column')
  const rowOf = (l: string) => h.split('<div class="qr"').find((x) => x.includes(`>${l}<`))!
  const num = (s: string, cls: string) => Number(new RegExp(`class="${cls}"[^>]*><em class="num">(\\d+)<`).exec(s)?.[1] ?? 0)
  const cpu = rowOf('CPU cores')
  assert.equal(num(cpu, 'q-run') + num(cpu, 'q-free'), 448, 'running + free is the total, not the jobs')
  assert.ok(cpu.includes('<s class="num">448 total</s>') && cpu.indexOf('class="qt"') < cpu.indexOf('class="qe"'), 'the end tick is labelled and the waiting extension comes after it')
  assert.equal(num(cpu, 'q-wait'), 346, 'waiting 40 + 149 + 157 as one hatched extension'); assert.ok(cpu.includes('--ahead:12%') && !cpu.includes('class="q-wait"') === false)
  assert.ok(!/<b class="num"[^>]*>\+/.test(cpu), '346 waiting fits next to 448, no clip')
  assert.ok(cpu.includes('448 cores in all') && cpu.includes('347 cores running in 75\u00a0jobs, 101 free') && cpu.includes('346 cores waiting on top of that') && cpu.includes('40 ahead of a new job') && cpu.includes('149 by their own limit') && cpu.includes('269 cores more on hold') && cpu.includes('24 cores in 3\u00a0suspended jobs (not running)'))
  const a100 = rowOf('A100 GPUs')
  assert.equal(num(a100, 'q-run'), 3, 'a 1-GPU segment is too narrow for its number, it is in the tooltip'); assert.ok(a100.includes('3 GPUs running in 3\u00a0jobs, 1 free') && a100.includes('<s class="num">4 total</s>') && a100.includes('Your job is #3 of 6 in line') && a100.includes('plus 4 GPUs asking for any GPU type'))
  const mig = rowOf('MIG GPUs'); assert.ok(mig.includes('8 total') && /<b class="num"[^>]*>\+0?/.test(mig) === false, 'waiting 7 of 8 fits')
  const big = view(); big.gpus = v.gpus; big.queue = { ...(v.queue as any), rows: [row('A100', 'gpu', { run: 3, free: 1, total: 4 }, { wait: [9, 30] })] } as any
  assert.ok(/<b class="num"[^>]*>\+26<\/b>/.test(ghtml(big)), 'an extension longer than the capacity is clipped and the rest is a +N')
  const px = (s: string) => Number(/class="qb" style="width:([\d.]+)%/.exec(s)![1])
  assert.equal(px(cpu), 100, 'the longest CPU bar fills its row on its own scale'); assert.ok(px(a100) < 100 && px(mig) <= 100, 'GPU rows share a GPU scale')
  assert.ok(h.includes('class="sw q-run"') && h.includes('class="sw q-wait"') && h.includes('class="sw q-free"'))
  assert.ok(/class="ur me"[^>]*><span class="ul" translate="no">you<\/span>/.test(h))
  assert.ok(h.includes('ez2798: 14\u00a0jobs, 4\u00a0GPUs each, 30\u00a0min') && h.includes('bob: 90 cores in 3 jobs'))
  assert.equal(askText({ u: 'x', jobs: 1, held: 0, gpus: 1, cpus: 4, limit_s: 14400, res: 'MIG 3g.20gb' }), '1\u00a0job, 1\u00a0MIG GPU each, 4\u00a0h')
})

test('last hour: charts come from the server trend; too few points show an empty frame; gaps break the line', () => {
  const h = html()
  assert.equal((h.match(/<svg class="ar/g) ?? []).length, 2, 'CPU tab: free cores and your cores')
  const gt = view(); (gt.trend as any).gwait = Array(60).fill(4); (gt.trend as any).gpu = Array(60).fill(3)
  const gh = ghtml(gt)
  assert.ok((gh.match(/<svg class="ar/g) ?? []).length === 2 && gh.includes('4 GPU jobs waiting') && gh.includes('3 GPUs busy') && !gh.includes('cores free in partition all'), 'GPU tab: busy GPUs and waiting GPU jobs')
  assert.ok(h.includes('40 cores free in partition all'), 'hover bins carry values')
  const v = view(); v.trend = { step: 30, t: [NOW / 1000 - 60, NOW / 1000 - 30], free: [1, 2], wait: [1, 1], gwait: [1, 1], gpu: [1, 1], mine: [0, 0] }
  assert.equal((html(v).match(/class="ar empty"/g) ?? []).length, 2); assert.equal((ghtml(v).match(/class="ar empty"/g) ?? []).length, 2)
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
  assert.ok(h.indexOf('class="va-1"') < h.indexOf('<span>Cores') && h.indexOf('<span>Cores') < h.indexOf('class="va-2"'))
  assert.ok(!/data-act="viz"/.test(h) && !/layout [AB]/.test(h))
})

test('theme does not change the markup (colours come from CSS variables)', () => {
  assert.equal(html(view(), { web: false, isLight: true }), html(view(), { web: false, isLight: false }).replace(/(?:)/, ''))
})

test('sections fold: the header is a button with aria-expanded, a folded section draws no body and keeps a one-line summary, and the hero stays', async () => {
  const v = view()
  v.queue = { rows: [], why: {} as any, users: [], ahead: { cpu: 0, gpu: 0 }, all_users: 2, cpu_users: [{ u: 'jq3919', cores: 80, jobs: 3 }, { u: 'me', cores: 6, jobs: 1 }], mine: [], running: 0, waiting: 0, held: 0 } as any
  const open = html(v)
  assert.ok(/<button class="fold" data-act="fold" data-key="people" aria-expanded="true"[^>]*>.*?<span>People<\/span><\/button>/.test(open) && open.includes('<div class="us run">'))
  const folded = html(v, { ...ui, fold: { cpu: { people: true, lim: true, queue: true } } } as any)
  assert.ok(/data-key="people" aria-expanded="false"/.test(folded) && !folded.includes('<div class="us run">') && folded.includes('top jq3919 80 cores'), 'People folds to its biggest user')
  assert.ok(folded.includes('nothing near a limit') || folded.includes(' near<'), 'Your limits folds to a verdict') ; assert.ok(!folded.includes('class="lm"'))
  assert.ok(folded.includes('class="hs"> / 64<') && folded.includes('<span>Cores</span>') && folded.includes('class="nmap"'), 'the hero and the other sections stay')
  const u: any = { ...ui, view: 'cluster' }
  await agentAct(u, 'fold', { dataset: { key: 'people' } }, async () => ({}))
  assert.deepEqual(u.fold, { cpu: { people: true } }); assert.equal(u.foldChanged, true)
  await agentAct(u, 'fold', { dataset: { key: 'people' } }, async () => ({})); assert.deepEqual(u.fold.cpu, {})
  await agentAct(u, 'fold-all', {}, async () => ({})); assert.equal(Object.keys(u.fold.cpu).length, 7)
  await agentAct(u, 'unfold-all', {}, async () => ({})); assert.deepEqual(u.fold.cpu, {})
  const a: any = { ...ui, view: 'agents' }; await agentAct(a, 'fold-all', {}, async () => ({})); assert.deepEqual(Object.keys(a.fold.agents).sort(), ['bots', 'node', 'outside', 'projects'])
  assert.ok(html(v, { ...ui, settings: true } as any).includes('data-act="fold-all"') && html(v, { ...ui, settings: true } as any).includes('data-act="unfold-all"'), 'settings menu has Fold all / Unfold all')
  assert.ok(render(view(), { web: true, isLight: false, view: 'cluster' }, NOW).includes('data-act="unfold-all"'), 'so does the web footer')
})

test('v0.9.4: hero says +0 now with the reason; GrpTRES bar and submit badge in Your limits; storage amber at 80 %; maintenance banner only when a reservation exists', () => {
  const v = view()
  ;(v.limits!.qos[0] as any).caps.grp_cpu = 200; (v.limits!.qos[0] as any).group = { cpus: 126, gpus: 0, running: 5, pending: 0 }; (v.limits!.qos[0] as any).caps.submit_pu = 100; (v.limits!.qos[0] as any).use.submitted = 72
  const h = html(v)
  assert.ok(h.includes('group 126/200') && h.includes('QOS-wide group cap: everyone together may use 200 cores; 126 in use now, 74 left'), 'group cap and its use next to the per-user cap')
  assert.ok(h.includes('submit 72/100') && !html().includes('class="warn"'), 'submit badge from 70 %, not below')
  ;(v.limits!.qos[0] as any).use.submitted = 69; assert.ok(!html(v).includes('class="warn"'))
  const full = view(); ;(full.limits!.can[1] as any).items = [{ label: 'MIG 3g.20gb', total: 8, free: 0, can: 0 }]; (full.limits!.can[1] as any).can_total = 0
  assert.ok(ghtml(full).includes('+0 now: all GPUs busy'), 'reason when nothing can start')
  assert.ok(!html().includes('class="maint"') && !html().includes('<span>Storage</span>'), 'no banner and no storage section without data')
  v.reservations = [{ name: 'maint-dec', start: NOW / 1000 + 86400, end: NOW / 1000 + 90000, nodes: 'adroit-[1-9]', n: 9, flags: 'MAINT', users: 'root', accounts: '' }] as any
  v.storage = { at: 1, fs: [{ mount: '/home', name: 'Adroit home', used: 8.5 * 2 ** 30, limit: 9.3 * 2 ** 30, max: 10 * 2 ** 30, files_used: 39300, files_limit: 975000 }, { mount: '/scratch/network', name: 'scratch', used: 4 * 2 ** 30, limit: 488 * 2 ** 30, max: 500 * 2 ** 30 }] } as any
  const m = html(v)
  assert.ok(m.includes('class="maint"') && m.includes('Maintenance</b> maint-dec') && m.includes('Jobs whose time limit crosses this window will wait'))
  assert.ok(/class="stb hot"/.test(m) && (m.match(/class="stb /g) ?? []).length === 2 && m.includes('near a limit') && m.includes('Above 80 % of the limit'), 'only home (91 %) is amber')
  assert.ok(!ghtml(v).includes('<span>Storage</span>'), 'storage lives on the CPU tab')
})

test('header tooltip says how fast it is live: every 2 s / 5 s, or slowed to 30 s while hidden', () => {
  const v = view(); v.cadence = { mode: 'fast', mine: 2, cluster: 5, hidden_every: 30 }
  assert.ok(html(v).includes('title="live, jobs every 2 s, cluster every 5 s"'))
  v.cadence = { mode: 'slow', mine: 30, cluster: 30, hidden_every: 30 }; assert.ok(html(v).includes('title="slowed to 30 s while hidden"'))
  v.cadence = null; assert.ok(html(v).includes('aria-live="off" title=""'))
})

// ---- Class tab (0.9.6)
const NOTE = 'Slurm accepts grad jobs here; Princeton policy not confirmed.'
function classView(extra: Partial<ViewState> = {}): ViewState {
  const v = view()
  const j = (id: string, state: string, partition: string, qos: string, cpus: number) => ({ id, name: 'c' + id, state, reason: state === 'PENDING' ? 'Priority' : '', partition, gpus: 0, startMs: state === 'RUNNING' ? NOW - 600000 : null, usedPct: 5, limit: '4:00:00', qos, cpus, mem: '8G', flash: false, estAt: null })
  v.jobs = [j('1', 'RUNNING', 'class', 'short', 12), j('2', 'RUNNING', 'all', 'short', 8), j('3', 'PENDING', 'class', 'short', 4)] as any
  v.nodeList = [node('adroit-08', 'class', 12, 32, [['me', 12, 0]], { memTotal: 384000, memAlloc: 40000 }), node('adroit-13', 'all,class', 10, 32, [['me', 8, 0]], { memTotal: 384000, memAlloc: 30000 }),
    node('adroit-h11n1', 'class', 0, 128, [], { memTotal: 256000, memAlloc: 0 }), node('adroit-h11n7', 'class', 0, 96, [], { memTotal: 760000, memAlloc: 0 }), node('adroit-15', 'all', 5, 32)] as any
  v.limits = { ...v.limits!, account: 'grad', partitions: [{ name: 'class', maxtime: '4-00:01:00', maxtime_s: 345660, qos: 'class', nodes: 4, cpus: 288, gpus: 0, default: false, state: 'UP', allow_accounts: 'ALL', mine: true, caps: { cpu_pu: 32, jobs_pu: 2 } }],
    qos: [qos('short', { cpu_pu: 80, jobs_pu: 32 }, { cpus: 20, running: 2 }), qos('medium', { cpu_pu: 64, jobs_pu: 8 }, { cpus: 60, running: 3 }), qos('long', { cpu_pu: 48, jobs_pu: 4, grp_cpu: 130 }, { cpus: 0 })],
    can: [{ qos: 'short', partition: 'all', kind: 'cpu', head: 60, jobs_head: 30, sub_head: 90, free: 200, can: 60, can_job: 60, limiting: 'qos' }] } as any
  v.cls = { run: { n: 1, u: 12 }, wait: { n: 1, u: 4 }, blocked: { n: 0, u: 0 }, held: { n: 0, u: 0 }, users: [{ u: 'me', cores: 12, jobs: 1 }, { u: 'zed', cores: 20, jobs: 2 }] }
  v.class30 = { at: NOW / 1000 - 120, days: 30, by: [{ k: 'student', users: 152, jobs: 1155, core_h: 9000 }, { k: 'grad', users: 13, jobs: 558, core_h: 5000 }, { k: 'other', users: 3, jobs: 56, core_h: 90 }] }
  v.recent = [{ id: '9', name: 'old', state: 'COMPLETED', elapsedS: 600, endMs: NOW - 3600000, cpus: 4, gpus: 0, partition: 'class' }, { id: '8', name: 'allone', state: 'COMPLETED', elapsedS: 600, endMs: NOW - 3600000, cpus: 4, gpus: 0, partition: 'all' }] as any
  return Object.assign(v, extra)
}
const chtml = (v: ViewState = classView()): string => render(v, { web: false, isLight: false, view: 'class' }, NOW).replace(/\u00a0/g, ' ')

test('Class tab: four tabs, the plain note under the header, hero in use / cap and +N, jobs used / cap', () => {
  const h = chtml()
  assert.ok(/CPU<\/button>.*GPU<\/button>.*Class<\/button>.*Reef<\/button>.*Agents/s.test(h) && h.includes('data-v="class" aria-pressed="true"'), 'CPU | GPU | Class | Reef | Agents')
  assert.ok(h.indexOf(NOTE) > h.indexOf('</header>') && h.indexOf(NOTE) < h.indexOf('class="hero'), 'note sits under the header, above the hero')
  assert.ok(h.includes('<span class="hu">12</span><span class="hs"> / 32</span><small>cores (class)</small>'), 'caps are read from the partition data')
  // free usable on class nodes: 08 -> 20 idle, mem 344000/3200=107 -> 20; 13 -> 22; h11n1 -> 128 idle, 80 by memory; h11n7 -> 96 = 218; class cap left 20; short head 60
  assert.ok(h.includes('+20 can start now') && h.includes('<span class="hu">1</span><span class="hs"> / 2</span>'), h.match(/can start now[^<]*|\+0 now[^<]*/)?.[0])
  assert.ok(h.includes('the smaller of 218 free on class nodes and 20 left on the class cap and 60 left on your short limit; left on the class cap binds'))
})

test('Class tab: +N is 0 at the running-job limit and when the job QOS is full', () => {
  const full = classView(); full.jobs.push({ ...(full.jobs[0] as any), id: '5', cpus: 1 }); full.limits!.partitions[0].caps!.cpu_pu = 40
  assert.ok(chtml(full).includes('+0 now: you are at your running-job limit here'))
  const q = classView(); q.limits!.qos = q.limits!.qos.map((x) => ({ ...x, use: { ...x.use, cpus: x.caps.cpu_pu ?? 0 } }))
  assert.ok(chtml(q).includes('+0 now: at your'), 'no room in any band')
  const g = classView(); g.limits!.qos.find((x) => x.name === 'long')!.group = { cpus: 125, gpus: 0, running: 1, pending: 0 }
  assert.equal(headroomClass(g).bands.find((b: any) => b.name === 'long').head, 5, 'group cap 130 - 125 limits the long band')
})
// @ts-ignore
import { classHeadroom as headroomClass } from './panel/class-view.js'

test('Class tab: node map marks shared nodes and highlights the biggest-memory node with its memory, free memory on hover', () => {
  const h = chtml()
  const block = (n: string) => h.split('<div class="nb').find((x) => x.includes(`>${n}<`) || x.includes(`>${n}<i`))!
  assert.ok(block('13').includes('<i class="ntag" title="also in all">all</i>') && !block('08').includes('ntag'), 'only the shared node carries "all"')
  const big = block('h11n7')
  assert.ok(big.includes('760 GB node') && block('h11n7') && h.includes('big"') && big.includes('Largest memory of any Adroit node, and only in class'), '760 GB node')
  assert.ok(block('08').includes('344 GB of 384 GB memory free'), 'free memory per node on hover')
  assert.ok(h.includes('wide'), 'the 96 and 128 core nodes are drawn wide')
})

test('Class tab: queue bar capacity = running + free, who uses class, my class jobs only, QOS stack', () => {
  const h = chtml()
  assert.ok(h.includes('class cores: 288 in all') && h.includes('class cores: 288') && h.includes('22 running (12 in 1 class job, 10 by partition-all jobs on the shared nodes), 266 free'), 'running + free = capacity')
  assert.ok(h.includes('4 cores ahead'))
  assert.ok(h.includes('student accounts: 152 users ran 1155 jobs, 9,000 core-hours') && /class="ur me"[^>]*title="grad accounts/.test(h), 'by account kind; mine highlighted')
  assert.ok(/class="ur me"[^>]*title="You: 12 cores/.test(h) && h.includes('zed: 20 cores in 2 jobs'), 'running now by user, me highlighted')
  assert.ok(h.includes('<span>Your class jobs</span>') && h.includes('class="gn"'), 'jobs section') 
  assert.ok(h.includes('c1') && h.includes('c3') && !h.includes('>c2<'), 'only class jobs (partition class), not the job in all')
  assert.ok(h.includes('old') && !h.includes('allone'), 'finished in 24 h, class only')
  assert.ok(h.includes('short: you use 20 of 80 cores, 8 in all and 12 in class, together.\n60 left on your per-user cap'), 'stack row')
  assert.ok(h.includes('<span>Your use per QOS</span>') && h.includes('class="s-cls"'))
  assert.ok(!h.includes('coursework'))
})

test('Class tab: folds per view and keeps a one-line summary', () => {
  const v = classView(), ui = { web: false, isLight: false, view: 'class', fold: { class: { map: true, who: true, stack: true } } }
  const h = render(v, ui, NOW)
  assert.ok(!h.includes('class="nmap"') && !h.includes('jobs by account') && h.includes('student 152 users') && h.includes('short 60 left, medium 4 left, long 48 left'))
  const u: any = { view: 'cpu', fold: {} }
  void agentAct(u, 'view', { dataset: { v: 'class' } } as any, async () => ({}))
  void agentAct(u, 'fold', { dataset: { key: 'map' } } as any, async () => ({}))
  assert.equal(u.view, 'class'); assert.deepEqual(u.fold, { class: { map: true } }, 'fold state is per view')
})

