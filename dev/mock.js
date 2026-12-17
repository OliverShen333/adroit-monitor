// Mock ViewState / history for the panel harness (shapes from src/protocol.ts). Job names are invented.
const now = Date.now()
const QOS = (name, prio, caps, use, group, band, gpu = false, deny = false) => ({ name, prio, gpu, deny, caps: { cpu_pu: null, gpu_pu: null, node_pu: null, jobs_pu: null, submit_pu: null, cpu_job: null, node_job: null, grp_cpu: null, grp_gpu: null, ...caps }, use: { cpus: 0, gpus: 0, running: 0, submitted: 0, pending: 0, ...use }, group: { cpus: 0, gpus: 0, running: 0, pending: 0, ...group }, band })
const H = 3600
function limits(o = {}) {
  const gpuUse = o.gpuUse ?? { gpus: 1, cpus: 4, running: 1, submitted: 1 }
  const q = [
    QOS('test', 5000, { cpu_pu: 80, node_pu: 5, jobs_pu: 2, submit_pu: 10 }, {}, { pending: 2 }, { min_s: 60, max_s: 900, n: 1921 }),
    QOS('short', 100, { cpu_pu: 80, jobs_pu: 32, submit_pu: 100 }, {}, { cpus: 168, running: 45, pending: 23 }, { min_s: 120, max_s: 4 * H, n: 15959 }),
    QOS('medium', 10, { cpu_pu: 64, jobs_pu: 8, submit_pu: 100, cpu_job: 64, node_job: 5, grp_cpu: 200 }, o.mediumUse ?? { cpus: 52, running: 6, submitted: 6 }, { cpus: 35 + 52, running: 19, pending: 13 }, { min_s: 2.5 * H, max_s: 24 * H, n: 480 }),
    QOS('long', 0, { cpu_pu: 48, jobs_pu: 4, submit_pu: 100, cpu_job: 40, node_job: 4, grp_cpu: 130 }, {}, { cpus: 54, running: 12, pending: 6 }, { min_s: 86340, max_s: 168 * H, n: 19 }),
    QOS('gpu-test', 1000, { submit_pu: 10 }, {}, { pending: 1 }, { min_s: 900, max_s: 900, n: 1 }, true),
    QOS('gpu-short', 100, { gpu_pu: 4, submit_pu: 100 }, o.gpuShort ?? gpuUse, { cpus: 28, gpus: 7, running: 4, pending: 56 }, { min_s: 1800, max_s: 4 * H, n: 61 }, true, true),
    QOS('gpu-medium', 10, { gpu_pu: 2, submit_pu: 100 }, o.gpuMedium ?? {}, { cpus: 40, gpus: 6, running: 6, pending: 25 }, { min_s: 2 * H, max_s: 24 * H, n: 31 }, true, true),
    QOS('gpu-long', 0, { gpu_pu: 2, submit_pu: 100 }, {}, {}, null, true, true),
    QOS('cloud', 0, { jobs_pu: 2, submit_pu: 5 }, {}, {}, null)
  ]
  const items = (free) => [{ label: 'A100', total: 4, free: free[0], can: 0 }, { label: 'MIG 3g.20gb', total: 8, free: free[1], can: 0 }, { label: 'A40', total: 2, free: free[2], can: 0 }]
  const gcan = (name, cap, used, free) => { const head = cap == null ? null : Math.max(0, cap - used); const it = items(free).map((i) => ({ ...i, can: head == null ? i.free : Math.min(i.free, head) })); const tot = it.reduce((a, i) => a + i.can, 0); return { qos: name, partition: 'gpu', kind: 'gpu', head, jobs_head: null, sub_head: 100, items: it, can_total: head == null ? tot : Math.min(head, tot) } }
  const free = o.free ?? [0, 1, 0]
  const ccan = (name, cap, used, grp, cj, why = 'qos') => { const ch = Math.max(0, cap - used); const n = Math.min(68, ch, grp ?? 1e9); return { qos: name, partition: 'all', kind: 'cpu', free: 68, head: ch, group_head: grp, jobs_head: 5, sub_head: 99, can: n, can_job: cj ? Math.min(n, cj) : n, limiting: n === 68 ? 'cluster' : why } }
  return { account: 'grad', qos: q, at: now, partitions: [{ name: 'all', maxtime: '7-00:00:00', maxtime_s: 604800, qos: 'N/A', nodes: 9, cpus: 448, gpus: 0, default: true, state: 'UP', allow_accounts: 'ALL', mine: true, caps: null }, { name: 'gpu', maxtime: '7-00:01:00', maxtime_s: 604860, qos: 'N/A', nodes: 3, cpus: 192, gpus: 14, default: false, state: 'UP', allow_accounts: 'ALL', mine: true, caps: null }, { name: 'class', maxtime: '4-00:01:00', maxtime_s: 345660, qos: 'class', nodes: 11, cpus: 512, gpus: 0, default: false, state: 'UP', allow_accounts: 'ALL', mine: false, caps: { cpu_pu: 32, jobs_pu: 2 } }], fairshare: { value: 0.4427, account: 'grad' },
    can: [ccan('test', 80, 0, null), ccan('short', 80, 0, null), ccan('medium', 64, o.mediumUse ? o.mediumUse.cpus : 52, 113, 64), ccan('long', 48, 0, 76, 40),
      gcan('gpu-test', null, 0, free), gcan('gpu-short', 4, (o.gpuShort ?? gpuUse).gpus ?? 0, free), gcan('gpu-medium', 2, 0, free), gcan('gpu-long', 2, 0, free)],
    blocked: o.blocked ?? [] }
}
const seg = ([n, u] = [0, 0]) => ({ n, u })
const row = (key, kind, run, wait, limit, dep, other, held, susp) => ({ key, kind, unit: kind === 'cpu' ? 'cores' : 'GPUs', run: seg(run), wait: seg(wait), limit: seg(limit), dep: seg(dep), other: seg(other), held: seg(held), susp: seg(susp) })
const QUEUE = {
  rows: [row('CPU', 'cpu', [78, 350], [1, 1], [12, 149], [8, 157], [0, 0], [22, 269], [3, 24]), row('A100', 'gpu', [4, 4], [2, 2], [0, 0], [0, 0], [0, 0], [8, 8]), row('MIG 3g.20gb', 'gpu', [5, 5], [7, 7], [1, 1], [0, 0], [0, 0], [27, 27]), row('A40', 'gpu', [2, 2], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0]), row('GPU', 'gpu', [0, 0], [31, 41], [3, 3], [0, 0], [0, 0], [3, 3])],
  why: { priority: 25, nodes: 1, limit: 25, dependency: 19, other: 0, held: 60 }, running: 94, waiting: 70, held: 60, ahead: { cpu: 0, gpu: 26 }, all_users: 17, cpu_users: [['user03', 80, 10], ['user09', 80, 3], ['user04', 65, 44], ['user11', 32, 2], ['user12', 32, 1], ['user13', 32, 2], ['user14', 16, 1], ['user15', 8, 8], ['xs3425', 2, 1]].map(([u, cores, jobs]) => ({ u, cores, jobs })),
  users: [['user01', 14, 0, 4, 16, 1800, 'GPU'], ['user02', 7, 7, 1, 4, 14100, 'MIG 3g.20gb'], ['user03', 7, 0, 0, 1, 900, ''], ['user04', 7, 1, 0, 1, 14340, ''], ['user05', 5, 0, 1, 4, 14400, 'GPU'], ['user06', 4, 0, 1, 6, 43200, 'GPU'], ['user07', 4, 0, 0, 8, 1800, ''], ['user08', 3, 0, 1, 4, 86400, 'A100']].map(([u, jobs, held, gpus, cpus, limit_s, res]) => ({ u, jobs, held, gpus, cpus, limit_s, res })),
  mine: [{ id: '412077', kind: 'gpu', res: 'MIG 3g.20gb', why: 'priority', pos: 9, of: 26 }]
}
const J = (id, name, state, o = {}) => ({ id, name, state, reason: state === 'PENDING' ? 'Priority' : '', partition: 'gpu', gpus: 1, startMs: state === 'RUNNING' ? now - 52 * 60000 : null, usedPct: null, limit: '4:00:00', qos: 'gpu-short', cpus: 4, mem: '32G', flash: false, estAt: null, cpuBusy: state === 'RUNNING' ? 3.1 : undefined, memUsedMb: state === 'RUNNING' ? 9400 : undefined, ...o })
const GPUS = [{ label: 'A100', free: 0, used: 4, total: 4, queue: 3, flash: false, holders: [{ u: 'user01', g: 2, rem: 3240 }, { u: 'user06', g: 1, rem: 4920 }, { u: 'user05', g: 1, rem: 15360 }] },
  { label: 'MIG 3g.20gb', free: 1, used: 7, total: 8, queue: 2, flash: false, holders: [{ u: 'user02', g: 4, rem: 1620 }, { u: 'xs3425', g: 1, rem: 11100 }, { u: 'user07', g: 2, rem: 10020 }] },
  { label: 'A40', free: 0, used: 2, total: 2, queue: 0, flash: false, holders: [{ u: 'user08', g: 1, rem: 18780 }, { u: 'user03', g: 1, rem: 42180 }] }]
const RECENT = [{ id: '411800', name: 'preprocess-shards', state: 'COMPLETED', elapsedS: 4360, endMs: now - 3 * 3600e3, cpus: 8, gpus: 0 }, { id: '411790', name: 'train-baseline', state: 'FAILED', elapsedS: 252, endMs: now - 5.5 * 3600e3, cpus: 4, gpus: 1 }, { id: '411700', name: 'eval-sweep-0', state: 'COMPLETED', elapsedS: 21000, endMs: now - 15 * 3600e3, cpus: 4, gpus: 1 }]
const PARTS = [{ name: 'gpu', idleNodes: 0, nodes: 3, cpuIdle: 112, cpuAlloc: 80, cpuTotal: 192, memAlloc: 688128, memTotal: 3000000, gpuUsed: 13, gpuTotal: 14, running: 13, pending: 33, flash: false },
  { name: 'all', idleNodes: 9, nodes: 9, cpuIdle: 68, cpuAlloc: 380, cpuTotal: 448, memAlloc: 1400000, memTotal: 4000000, gpuUsed: 0, gpuTotal: 0, running: 69, pending: 1, flash: false },
  { name: 'class', idleNodes: 11, nodes: 11, cpuIdle: 500, cpuAlloc: 12, cpuTotal: 512, memAlloc: 100000, memTotal: 4000000, gpuUsed: 0, gpuTotal: 0, running: 1, pending: 0, flash: false }]
const NODES = [['adroit-h11g1', 'gpu', 'mixed', 40, 96, 0, 'A100 4/4'], ['adroit-h11g2', 'gpu', 'mixed', 28, 96, 0, 'MIG 3g.20gb 7/8'], ['adroit-h11g3', 'gpu', 'mixed', 12, 96, 0, 'A40 2/2'],
  ['adroit-13', 'all', 'mixed', 25, 32, 299008, ''], ['adroit-14', 'all', 'mixed', 16, 32, 196608, ''], ['adroit-15', 'all', 'allocated', 32, 32, 131072, ''], ['adroit-16', 'all', 'mixed', 16, 32, 49152, ''],
  ['adroit-h11n2', 'all', 'mixed', 57, 64, 446464, ''], ['adroit-h11n3', 'all', 'mixed', 59, 64, 391168, ''], ['adroit-h11n4', 'all', 'mixed', 59, 64, 309248, ''], ['adroit-h11n5', 'all', 'mixed', 58, 64, 458752, ''], ['adroit-h11n6', 'all', 'mixed', 58, 64, 499712, ''], ['adroit-h12n3', 'all', 'drain', 0, 64, 0, '']]
  .map(([name, p, state, a, t, mem, g]) => ({ name, partitions: p, state, bad: state === 'drain', cpuAlloc: a, cpuTotal: t, memAlloc: mem, memTotal: t >= 64 ? 500000 : t === 32 ? 384000 : 1000000, load: 3, gpus: g, users: mockUsers(name, a) }))
function mockUsers(name, alloc) {
  if (name === 'adroit-h11g1') return [['user01', 16, 4]]
  if (name === 'adroit-h11g2') return [['xs3425', 4, 1], ['user02', 20, 6]]
  if (name === 'adroit-h11g3') return [['user05', 8, 2]]
  if (!alloc) return []
  const me = name === 'adroit-13' ? 2 : 0, a = alloc - me, l = [['user03', Math.ceil(a * 0.55), 0], ['user09', Math.ceil(a * 0.3), 0], ['user04', a - Math.ceil(a * 0.55) - Math.ceil(a * 0.3), 0]].filter((x) => x[1] > 0)
  return me ? [['xs3425', me, 0], ...l] : l
}
const CLUSTER = { nodes: 19, down: 1, cpuAlloc: 313, cpuTotal: 1152, memAlloc: 2200000, memTotal: 10000000, gpuUsed: 13, gpuTotal: 14, load: 204, buckets: { idle: 10, mixed: 8, down: 1 } }

// ---- Agents view mock (invented names; shapes from src/protocol.ts AgentsView / BotsView)
const MB = 1048576, GB = 1073741824
const S = (id, o) => ({ kind: 'chat', state: 'done', vs: 'done', since: now - 600e3, wt: 'x', ws: '', title: '', last: '', home: false, ram: 0, cpu: 0, pid: null, spark: [], ...o, id })
const spark = (base, amp) => Array.from({ length: 40 }, (_, i) => Math.round(base + amp * Math.sin(i / 5) + i * (amp / 30)))
function agentsMock(over = {}) {
  const sessions = [
    S('s-quant', { agent: 'claude', state: 'waiting', vs: 'needs', since: now - 14 * 60e3, ws: 'Quant partner', home: true, title: 'Spread study', last: 'Which of the two cost models should I use for the funding-rate leg?', ram: 262 * MB, cpu: 0.01, pid: 11, age: 7800, procs: 3, spark: spark(240, 20), tokens: { i: 7.8e6, c: 8.4e8, o: 2.2e6, ctx: 101e3 }, msgs: 3867, top: [{ pid: 12, name: 'claude', cmd: 'claude --resume', ram: 260 * MB, cpu: 0 }] }),
    S('s-study', { agent: 'claude', state: 'working', vs: 'working', since: now - 4 * 60e3, ws: 'Study helper', home: true, title: 'Lecture 4 notes', last: 'Reading the slides and building the summary table.', ram: 482 * MB, cpu: 0.31, pid: 21, age: 4200, procs: 5, spark: spark(300, 120), tokens: { i: 7.6e5, c: 4.3e7, o: 1.5e5, ctx: 155e3 }, msgs: 323, tool: 'Bash python3 clean.py lecture4.pptx', subs: [{ name: 'Extract figures from slides 12-30', since: now / 1000 - 90 }], model: 'claude-opus-5-5', top: [{ pid: 22, name: 'python3', cmd: 'python3 clean.py lecture4.pptx', ram: 180 * MB, cpu: 0.28 }, { pid: 23, name: 'claude', cmd: 'claude --resume', ram: 300 * MB, cpu: 0.03 }] }),
    S('s-study2', { agent: 'claude', vs: 'done', since: now - 50 * 60e3, ws: 'Study helper', home: true, title: 'Exam review', ram: 0 }),
    S('s-adv', { agent: 'antigravity', vs: 'idle', since: now - 30 * 3600e3, ws: 'Advisor', home: true, title: 'Advisor' }),
    S('s-w1', { agent: 'claude', state: 'working', vs: 'working', since: now - 2 * 60e3, ws: 'Slurm dashboard', repo: 'adroit-monitor', title: 'v0.9: Agents view', last: 'Building the login node block.', ram: 521 * MB, cpu: 0.22, pid: 31, age: 1160, procs: 5, spark: spark(420, 80), tokens: { i: 3.9e5, c: 3.2e7, o: 1.9e5, ctx: 418e3 }, msgs: 138, tool: 'Edit viz.js', model: 'claude-sonnet-5-5', top: [{ pid: 32, name: 'node', cmd: 'node --test', ram: 120 * MB, cpu: 0.2 }] }),
    S('s-p1', { agent: 'codex', vs: 'needs', state: 'blocked', since: now - 25 * 60e3, ws: 'Appendix check', repo: 'paper', title: 'Check appendix consistency', last: 'Waiting for approval to edit the tables.', ram: 300 * MB, cpu: 0, spark: spark(280, 15) }),
    ...Array.from({ length: 5 }, (_, i) => S('s-pd' + i, { agent: i % 2 ? 'codex' : 'claude', vs: i > 2 ? 'idle' : 'done', since: now - (3 + i * 9) * 3600e3, ws: 'Paper review', repo: 'paper', title: ['Reference list check', 'Fix copies', 'Audit scripts', 'Diag compare', 'Data verify'][i] }))
  ]
  const outside = [{ pid: 4242, start: Math.floor(now / 1000) - 28 * 86400, name: 'codex', cmd: '/home/user/.codex/packages/app-server-daemon/bin/codex app-server daemon', age: 28 * 86400, ram: 274 * MB, cpu: 0, procs: 2, spark: spark(270, 4) }]
  const ram_by = { needs: 262 * MB, working: 1003 * MB, sessions: 0, outside: 274 * MB }
  return { at: now / 1000, error: '', idle_hours: 2, host: { mem_total: 376 * GB, mem_avail: 338 * GB, cores: 32, load1: 1.4 }, cg: { mem_max: 188 * GB, mem_cur: 20 * GB, ws: 11.8 * GB, anon: 1.9 * GB, file: 9.6 * GB, cpu_cap: 16, cpu_used: 1.4 },
    sessions, outside, ram_by, cpu_by: { needs: 0.01, working: 0.53, sessions: 0, outside: 0, other: 0.86 }, total: { ram: 1539 * MB, cpu: 0.54 }, ...over }
}
const BOTS = { at: now / 1000, errors: [], bots: [
  { id: 'b1', name: 'Quant partner', agent: 'claude', paused: false, chats_n: 29, chats: [{ id: 's-quant', title: 'Spread study', at: now - 14 * 60e3, asked: 'ok', said: 'Which of the two cost models?', home: true }, { id: 'c-old', title: 'Funding-rate data', at: now - 20 * 3600e3, asked: 'pull the data', said: 'done', home: false }], work: [], work_done: 99, items: [], item_counts: { done: 138 }, automations: [{ id: 'a1', name: 'Home quota monitor', next: now + 3 * 60e3, on: true, rrule: '*/5 * * * *' }] },
  { id: 'b2', name: 'Study helper', agent: 'claude', paused: false, chats_n: 5, chats: [{ id: 's-study', title: 'Lecture 4 notes', at: now - 4 * 60e3, asked: 'summarise', said: 'reading', home: true }, { id: 's-study2', title: 'Exam review', at: now - 50 * 60e3, asked: 'quiz me', said: 'here', home: false }], work: [{ id: 'w1', title: 'v0.9: Agents view and bot homes', state: 'working', at: now - 20 * 60e3, agent: 'claude', ws: 'Slurm dashboard' }], work_done: 5, items: [{ n: 187, title: 'Adroit monitor sidebar plugin', status: 'in_progress' }, { n: 190, title: 'Pick a layout for the Agents tab', status: 'needs_you' }], item_counts: { needs_you: 1, in_progress: 1, done: 5 }, automations: [] },
  { id: 'b3', name: 'Advisor', agent: 'antigravity', paused: false, chats_n: 1, chats: [{ id: 's-adv', title: 'Advisor', at: now - 30 * 3600e3, asked: '', said: '', home: true }], work: [], work_done: 0, items: [], item_counts: {}, automations: [] }] }
function agtrendMock() {
  const n = 120, w = (a, b, p) => Array.from({ length: n }, (_, i) => Math.max(0, Math.round((a + b * Math.sin(i / p)) * 10) / 10))
  return { step: 30, t: Array.from({ length: n }, (_, i) => Math.floor(now / 1000) - (n - 1 - i) * 30), ag_ram: w(1400, 260, 13), cg_ws: w(11500, 800, 17), ag_cpu: w(0.5, 0.4, 9), cg_cpu: w(1.4, 0.5, 11) }
}
export function scenario(name) {
  const base = { conn: 'live', transport: 'tunnel', error: '', user: 'xs3425', running: 1, pending: 1, jobs: [J('412001', 'train-resnet-ablation', 'RUNNING', { usedPct: 22 }), J('412077', 'eval-sweep', 'PENDING', { qos: 'gpu-medium', limit: '12:00:00', reason: 'Priority', estAt: now + 135 * 60000 })], gpus: GPUS, parts: PARTS, nodeList: NODES, cluster: CLUSTER,
    checkedAt: now - 2000, lastChangeAt: now - 30000, notify: true, hasToken: true, tunnel: 'tunnel · Duo ok', myCpus: 4, myGpus: 1,
    queue: QUEUE, limits: limits({ blocked: [] }), trend: trend(), recent: RECENT, agents: agentsMock(), bots: BOTS, agtrend: agtrendMock(), version: '0.9.0', alerts: { ramMb: 2048, waitMin: 10 } }
  if (name === 'gpufull') return { ...base, cluster: { ...CLUSTER, gpuUsed: 14 }, gpus: GPUS.map((g) => ({ ...g, free: 0, used: g.total, holders: g.holders.filter((h) => h.u !== 'xs3425').concat(g.label === 'MIG 3g.20gb' ? [{ u: 'user09', g: 1, rem: 600 }] : []) })), nodeList: NODES.map((n) => ({ ...n, users: n.users.filter((u) => u[0] !== 'xs3425'), gpus: n.gpus.replace(/ \d+\/(\d+)$/, ' $1/$1') })), parts: PARTS.map((p) => (p.name === 'gpu' ? { ...p, gpuUsed: 14 } : p)), jobs: [], running: 0, pending: 0, myCpus: 0, myGpus: 0, queue: { ...QUEUE, mine: [] }, limits: limits({ gpuUse: {}, mediumUse: { cpus: 0 }, free: [0, 0, 0] }) }
  if (name === 'nojobs') return { ...base, running: 0, pending: 0, jobs: [], myCpus: 0, myGpus: 0, queue: { ...QUEUE, mine: [] }, limits: limits({ gpuUse: {}, mediumUse: { cpus: 0 }, blocked: [], free: [2, 3, 0] }) }
  if (name === 'duo') return { ...base, conn: 'duo', error: 'Waiting for Duo approval…', tunnel: 'waiting for Duo', checkedAt: null, jobs: [], running: 0, pending: 0, cluster: null, limits: null, parts: [], gpus: [], nodeList: [], myCpus: 0, myGpus: 0 }
  if (name === 'offline') return { ...base, conn: 'offline', error: 'connect ECONNREFUSED 127.0.0.1:8620\nretrying in 12 s', tunnel: 'reconnecting in 12 s', checkedAt: now - 95000 }
  if (name === 'busy' || name === 'near') return { ...base, running: 3, pending: 4, myCpus: 52 + 8, myGpus: 4, limits: limits({ gpuShort: { gpus: 4, cpus: 16, running: 4, submitted: 7, pending: 3 }, mediumUse: { cpus: 56, running: 8, submitted: 8 }, free: [0, 0, 0], blocked: [{ id: '1', name: 'big-sweep', qos: 'gpu-short', kind: 'own', why: 'your QOS limit', reason: 'QOSMaxGRESPerUser' }, { id: '2', name: 'preprocess', qos: 'medium', kind: 'group', why: 'QOS group cap (shared with others)', reason: 'QOSGrpCpuLimit' }, { id: '3', name: 'finetune-llm', qos: 'gpu-medium', kind: 'cluster', why: 'waiting for free resources / priority', reason: 'Resources' }] }) }
  return base
}
/** Mock of the server's trend section: one point per 30 s for the last hour (the real one comes from server.py). */
export function trend() {
  const n = 120, wave = (a, b, p) => Array.from({ length: n }, (_, i) => Math.max(0, Math.round((a + b * Math.sin(i / p) + 0.4 * b * Math.sin(i / (p / 3.1))) * 10) / 10))
  return { step: 30, t: Array.from({ length: n }, (_, i) => Math.floor(now / 1000) - (n - 1 - i) * 30), free: wave(62, 20, 14), wait: wave(60, 14, 12).map(Math.round), gwait: wave(30, 8, 10).map(Math.round), gpu: wave(12.5, 1.2, 9).map((x) => Math.min(14, Math.round(x))), mine: Array.from({ length: n }, (_, i) => (i < 40 ? 0 : i < 90 ? 4 : 2)) }
}
