import { assert, test } from 'orca/testing'
// @ts-ignore plain JS modules shared with the web dashboard
import { reefModel, reefEvents, cardOf, captionOf, hash01, sizeOfCores, outcomeOf, gpuHue, MAX_FISH, MAX_PLANKTON } from './panel/reef-model.js'
// @ts-ignore
import { layout, pose } from './panel/reef-sim.js'
// @ts-ignore
import { render } from './panel/render.js'
// @ts-ignore
import { dayness } from './panel/reef-art.js'

const NOW = 1_000_000_000_000
const node = (name: string, partitions: string, alloc: number, total: number, users: [string, number, number][] = [], extra: object = {}) =>
  ({ name, partitions, state: 'mixed', bad: false, cpuAlloc: alloc, cpuTotal: total, memAlloc: 1, memTotal: 2, load: 1, gpus: '', users, ...extra })
const job = (id: string, state: string, o: object = {}) => ({ id, name: 'job' + id, state, reason: '', partition: 'all', gpus: 0, startMs: state === 'RUNNING' ? NOW - 600_000 : null, usedPct: 10, limit: '4:00:00', qos: 'short', cpus: 4, mem: '8G', flash: false, estAt: null, ...o })
const qrow = (key: string, kind: string, wait: number) => ({ key, kind, unit: kind === 'cpu' ? 'cores' : 'GPUs', run: { n: 0, u: 0 }, wait: { n: 0, u: wait }, limit: { n: 0, u: 0 }, dep: { n: 0, u: 0 }, other: { n: 0, u: 0 }, held: { n: 0, u: 0 }, susp: { n: 0, u: 0 } })
function view(o: any = {}): any {
  return {
    user: 'me', jobs: [], recent: [], queue: null,
    gpus: [{ label: 'A100', free: 0, used: 4, total: 4, queue: 0, flash: false, holders: [{ u: 'me', g: 1, rem: 5000 }, { u: 'big', g: 3, rem: 9000 }] },
      { label: 'MIG 3g.20gb', free: 6, used: 2, total: 8, queue: 0, flash: false, holders: [{ u: 'mig', g: 2, rem: 700 }] }],
    nodeList: [node('adroit-13', 'all,class', 24, 32, [['ann', 20, 0], ['me', 4, 0]]), node('adroit-14', 'all', 0, 32), node('adroit-15', 'all', 32, 32, [['bob', 32, 0]]), node('adroit-16', 'all', 0, 32, [], { bad: true, state: 'down' }),
      node('adroit-09', 'class', 8, 32, [['cat', 8, 0]]), node('adroit-h11g1', 'gpu', 20, 48, [['me', 8, 1], ['big', 8, 3]], { gpus: 'A100 4/4' }), node('adroit-h11g2', 'gpu', 4, 48, [['mig', 4, 2]], { gpus: 'MIG 3g.20gb 2/8' })],
    ...o
  }
}

test('hash01 is stable and in [0, 1); sizeOfCores grows with cores and stays in 0..1', () => {
  assert.equal(hash01('abc'), hash01('abc')); assert.notEqual(hash01('abc'), hash01('abd'))
  for (const s of ['', 'x', '4120001', 'adroit-h11n2:jq3919']) { const h = hash01(s); assert.ok(h >= 0 && h < 1) }
  assert.equal(sizeOfCores(1), 0); assert.equal(sizeOfCores(64), 1); assert.equal(sizeOfCores(9999), 1)
  assert.ok(sizeOfCores(2) < sizeOfCores(8) && sizeOfCores(8) < sizeOfCores(32))
})

test('my running jobs are koi: size by cores, tail beat by sstat efficiency, a GPU job carries its type and node', () => {
  const m = reefModel(view({ jobs: [job('1', 'RUNNING', { cpus: 16, cpuBusy: 12 }), job('2', 'RUNNING', { cpus: 8, gpus: 1, cpuBusy: null }), job('3', 'PENDING', { cpus: 32, reason: 'Priority', estAt: NOW + 3600_000 })] }), NOW)
  assert.equal(m.koi.length, 2); assert.equal(m.eggs.length, 1)
  const [k1, k2] = m.koi
  assert.equal(k1.size, sizeOfCores(16)); assert.equal(k1.eff, 0.75); assert.equal(k1.gpuType, null); assert.equal(k1.elapsedS, 600); assert.equal(k1.limitS, 4 * 3600)
  assert.equal(k2.gpus, 1); assert.equal(k2.gpuType, 'A100', 'the type comes from my holder row'); assert.equal(k2.eff, null, 'no sstat sample yet'); assert.equal(k2.node, 'adroit-h11g1', 'matched to my 8-core, 1-GPU entry')
  assert.equal(k1.node, null, 'my 4 cores on adroit-13 do not fit a 16-core job')
  assert.equal(m.eggs[0].cores, 32); assert.equal(m.eggs[0].reason, 'Priority')
})

test('other people: one sprite per user and node, 4+ GPUs are whale sharks, MIG rays, 1-3 GPUs a lantern fish; I am never one of them', () => {
  const m = reefModel(view(), NOW), o = m.others
  const users = o.schools.map((s: any) => s.user)
  assert.ok(!users.includes('me') && !o.whales.concat(o.rays).some((x: any) => x.user === 'me'))
  assert.deepEqual(users.sort(), ['ann', 'big', 'bob', 'cat'])
  assert.equal(o.whales.length, 0, 'big holds 3 GPUs: not a whale yet'); assert.equal(o.schools.find((x: any) => x.user === 'big').members[0].kind, 'gpufish')
  assert.equal(o.rays.length, 1); assert.equal(o.rays[0].user, 'mig'); assert.equal(o.rays[0].remS, 700)
  const big = reefModel(view({ gpus: [{ label: 'A100', free: 0, used: 4, total: 4, queue: 0, flash: false, holders: [{ u: 'big', g: 4, rem: 9000 }] }], nodeList: [node('adroit-h11g1', 'gpu', 20, 48, [['big', 8, 4]], { gpus: 'A100 4/4' })] }), NOW)
  assert.equal(big.others.whales.length, 1); assert.equal(big.others.whales[0].gpus, 4)
  const one = reefModel(view({ gpus: [{ label: 'A100', free: 3, used: 1, total: 4, queue: 0, flash: false, holders: [{ u: 'big', g: 1, rem: 100 }] }], nodeList: [node('adroit-h11g1', 'gpu', 20, 48, [['big', 8, 1]], { gpus: 'A100 4/4' })] }), NOW)
  assert.equal(one.others.schools[0].members[0].kind, 'gpufish'); assert.equal(one.others.schools[0].members[0].gpuType, 'A100')
})

test('the sprite cap folds the smallest jobs into their school and keeps one fish for every user', () => {
  const users = Array.from({ length: 20 }, (_, i) => 'u' + i)
  const nodes = Array.from({ length: 12 }, (_, n) => node('adroit-n' + n, 'all', 64, 64, users.map((u, i) => [u, 1 + ((i + n) % 9), 0] as [string, number, number])))
  const m = reefModel(view({ nodeList: nodes }), NOW)
  const shown = m.others.schools.reduce((a: number, s: any) => a + s.members.length, 0), folded = m.others.schools.reduce((a: number, s: any) => a + s.folded, 0)
  assert.ok(shown <= MAX_FISH, `${shown} drawn`); assert.equal(shown + folded, 12 * 20, 'nothing is lost, only folded')
  assert.ok(m.others.schools.every((s: any) => s.members.length >= 1), 'every user keeps one fish')
  assert.equal(m.others.total, 240)
})

test('waiting jobs of others are plankton, held ones dim, scaled to the cap, mine excluded', () => {
  const q = { rows: [], users: [{ u: 'me', jobs: 5, held: 0, gpus: 0, cpus: 4, limit_s: 100, res: '' }, { u: 'ann', jobs: 6, held: 2, gpus: 0, cpus: 8, limit_s: 100, res: '' }, { u: 'bob', jobs: 3, held: 0, gpus: 2, cpus: 4, limit_s: 100, res: 'A100' }] }
  const m = reefModel(view({ queue: q }), NOW)
  assert.deepEqual(m.plankton.map((p: any) => p.user), ['ann', 'bob'])
  const ann = m.plankton[0]; assert.equal(ann.nWait, 4); assert.equal(ann.nHeld, 2); assert.equal(m.plankton[1].gpu, true)
  const crowd = reefModel(view({ queue: { rows: [], users: Array.from({ length: 30 }, (_, i) => ({ u: 'w' + i, jobs: 20, held: 5, gpus: 0, cpus: 2, limit_s: 1, res: '' })) } }), NOW)
  const n = crowd.plankton.reduce((a: number, p: any) => a + p.nWait + p.nHeld, 0)
  assert.ok(n <= MAX_PLANKTON + crowd.plankton.length * 2, `${n} specks`); assert.ok(crowd.plankton.every((p: any) => p.nWait >= 1 && p.nHeld >= 1))
})

test('water: clarity = free share of partition all (down nodes ignored), current = queue pressure, calm with no queue', () => {
  const m = reefModel(view(), NOW)
  assert.equal(m.water.totalCores, 96, 'adroit-13, 14, 15; the down node and class/gpu-only nodes are not partition all'); assert.equal(m.water.freeCores, 40)
  assert.ok(Math.abs(m.water.busy - 56 / 96) < 1e-9); assert.ok(Math.abs(m.water.clarity - 40 / 96) < 1e-9); assert.equal(m.water.pressure, 0)
  const q = (c: number, g: number) => ({ rows: [qrow('CPU', 'cpu', c), qrow('A100', 'gpu', g)], users: [] })
  const lo = reefModel(view({ queue: q(10, 0) }), NOW).water.pressure, mid = reefModel(view({ queue: q(60, 0) }), NOW).water.pressure, gpu = reefModel(view({ queue: q(0, 4) }), NOW).water.pressure
  assert.ok(0 < lo && lo < mid && mid < 1, 'more cores waiting ahead, stronger current'); assert.ok(gpu > 0, 'waiting GPUs count too'); assert.equal(reefModel(view({ queue: q(60, 0) }), NOW).water.ahead, 60)
  assert.equal(reefModel(view({ nodeList: [] }), NOW).water.busy, 0, 'no data: calm, clear')
})

test('seabed: coral brightness = free cores per node, down nodes dark, class-only nodes are rocks, 14 lanterns in the GPU reef', () => {
  const m = reefModel(view(), NOW)
  assert.deepEqual(m.corals.map((c: any) => c.name), ['adroit-13', 'adroit-14', 'adroit-15', 'adroit-16'])
  assert.deepEqual(m.corals.map((c: any) => +c.bright.toFixed(3)), [0.25, 1, 0, 0]); assert.equal(m.corals[3].bad, true); assert.equal(m.corals[0].mine, 4)
  assert.deepEqual(m.classRocks.map((c: any) => c.name), ['adroit-09'])
  const g = reefModel(view({ gpus: [{ label: 'A100', free: 1, used: 3, total: 4, holders: [{ u: 'me', g: 2, rem: 1 }] }, { label: 'MIG 3g.20gb', free: 8, used: 0, total: 8, holders: [] }, { label: 'A40', free: 0, used: 2, total: 2, holders: [] }] }), NOW)
  assert.equal(g.lanterns.length, 14); assert.equal(g.lanterns.filter((l: any) => l.lit).length, 9); assert.equal(g.lanterns.filter((l: any) => l.mine).length, 2)
  assert.ok(g.lanterns.filter((l: any) => l.mine).every((l: any) => !l.lit), 'a GPU of mine is in use, not free')
})

test('events: a new job splashes, waiting -> running hatches, a vanished job ends ok / fail / gone by how sacct says it finished', () => {
  assert.deepEqual(reefEvents(null, [{ id: '1', state: 'RUNNING' }]), [], 'the first snapshot fills the tank without events')
  const prev = [{ id: '1', state: 'RUNNING' }, { id: '2', state: 'PENDING' }, { id: '3', state: 'RUNNING' }, { id: '4', state: 'RUNNING' }, { id: '5', state: 'RUNNING' }, { id: '6', state: 'PENDING' }]
  const next = [{ id: '1', state: 'RUNNING' }, { id: '2', state: 'RUNNING' }, { id: '7', state: 'PENDING' }]
  const recent = [{ id: '3', state: 'COMPLETED' }, { id: '4', state: 'OUT_OF_MEMORY' }, { id: '5', state: 'CANCELLED' }]
  const ev = reefEvents(prev, next, recent), by = (t: string) => ev.filter((e: any) => e.type === t).map((e: any) => e.id).sort()
  assert.deepEqual(by('splash'), ['7']); assert.deepEqual(by('hatch'), ['2']); assert.deepEqual(by('ok'), ['3']); assert.deepEqual(by('fail'), ['4'])
  assert.deepEqual(by('gone'), ['5', '6'], 'cancelled and a waiting job that vanished fade quietly')
  assert.equal(reefEvents([{ id: '9', state: 'RUNNING' }], [], []).map((e: any) => e.type).join(), 'gone', 'not in the 24 h list (yet): never claim success')
  assert.deepEqual(reefEvents(prev, prev, recent), [], 'nothing changed, nothing happens')
  for (const s of ['FAILED', 'TIMEOUT', 'NODE_FAIL', 'OUT_OF_MEMORY']) assert.equal(outcomeOf(s), 'fail')
  assert.equal(outcomeOf('COMPLETED'), 'ok'); assert.equal(outcomeOf('CANCELLED'), 'gone')
})

test('cards and caption: job id, name, user, cores and GPUs, elapsed of limit, node', () => {
  const m = reefModel(view({ jobs: [job('11', 'RUNNING', { cpus: 8, gpus: 1, cpuBusy: 2 })] }), NOW)
  const koi = cardOf('koi', m.koi[0], NOW)
  assert.equal(koi.title, 'Job 11'); assert.deepEqual(koi.lines, ['job11', 'you', '8 cores, 1 A100', '10 min of 4 h 00 min', 'on adroit-h11g1', '25 % of its cores busy'])
  const egg = cardOf('egg', { id: '12', name: 'sweep', cores: 1, gpus: 0, reason: 'Resources', estAt: NOW + 7200_000 }, NOW)
  assert.deepEqual(egg.lines, ['sweep', 'you, waiting', '1 core', 'reason: Resources', 'Slurm expects a start in 2 h 00 min'])
  assert.deepEqual(cardOf('whale', { user: 'big', cores: 8, gpus: 4, gpuType: 'A100', node: 'adroit-h11g1', remS: 5400 }, NOW), { title: 'big', lines: ['8 cores, 4 A100s running', 'on adroit-h11g1', '1 h 30 min left'] })
  assert.deepEqual(cardOf('coral', { name: 'adroit-14', free: 32, total: 32, bad: false, mine: 0 }).lines, ['32 of 32 cores free'])
  assert.equal(cardOf('lantern', { type: 'A100', lit: true, mine: false }).lines[0], 'free: lit')
  const c = captionOf(reefModel(view({ jobs: [job('1', 'RUNNING'), job('2', 'PENDING')], queue: { rows: [qrow('CPU', 'cpu', 20)], users: [] } }), NOW))
  assert.ok(c.startsWith('Water hazy, a steady current. 40 of 96 cores free, 20 waiting ahead.') && c.endsWith('You: 1 running, 1 waiting.'), c)
  assert.equal(gpuHue('MIG 3g.20gb'), 175); assert.notEqual(gpuHue('A100'), gpuHue('A40'))
})

test('layout and pose: deterministic, finite, inside the tank, plankton drifts in from the right, fish keep their place across rebuilds', () => {
  const v = view({ jobs: [job('1', 'RUNNING', { cpus: 16 }), job('2', 'PENDING')], queue: { rows: [], users: [{ u: 'ann', jobs: 5, held: 1, gpus: 0, cpus: 4, limit_s: 1, res: '' }] } })
  const m = reefModel(v, NOW)
  for (const [W, H] of [[308, 360], [900, 560]]) {
    const L = layout(m, W, H), L2 = layout(m, W, H)
    assert.ok(L.sprites.length > 5); assert.deepEqual(L.sprites.map((s: any) => s.key), L2.sprites.map((s: any) => s.key))
    for (const sp of L.sprites) for (const t of [0, 7.3, 1234.5]) {
      const p = pose(sp, t, L), q = pose(sp, t, L2)
      assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y), sp.key); assert.deepEqual(p, q)
      if (sp.kind === 'koi' || sp.kind === 'fish' || sp.kind === 'egg') assert.ok(p.x > -W * 0.2 && p.x < W * 1.2 && p.y > 0 && p.y < H, `${sp.key} ${p.x} ${p.y}`)
    }
    const pl = L.sprites.find((s: any) => s.kind === 'plankton'), a = pose(pl, 100, L).x, b = pose(pl, 101, L).x
    assert.ok(b < a || a - b < -W, 'drifts left (or wraps round)')
  }
  const kA = layout(m, 308, 360).sprites.find((s: any) => s.key === 'k1'), kB = layout(reefModel(view({ jobs: [job('1', 'RUNNING', { cpus: 16 }), job('9', 'RUNNING')] }), NOW), 308, 360).sprites.find((s: any) => s.key === 'k1')
  assert.deepEqual(pose(kA, 55, layout(m, 308, 360)), pose(kB, 55, layout(m, 308, 360)), 'adding another job does not move this koi')
})

test('day/night: dark at midnight, bright at noon, smooth', () => {
  const d = (h: number) => dayness(new Date(2026, 0, 1, h, 0))
  assert.equal(d(0), 0); assert.equal(d(12), 1); assert.ok(d(6.5) > 0 && d(6.5) < 1); assert.equal(d(23), 0)
})

test('the Reef tab: header button, a keep-alive canvas host, caption and one button per job of mine', () => {
  const v = view({ jobs: [job('1', 'RUNNING'), job('2', 'PENDING')], conn: 'live', transport: 't', error: '', parts: [], cluster: null, limits: null, trend: null, agents: null, bots: null, storage: null, reservations: [], cadence: null, version: '0.10.0', alerts: {}, class30: null, cls: null, myCpus: 0, myGpus: 0, running: 1, pending: 1, checkedAt: NOW, lastChangeAt: null, notify: true, hasToken: true, tunnel: '' })
  const h = render(v, { web: false, isLight: false, view: 'reef' }, NOW)
  assert.ok(h.includes('data-v="reef" aria-pressed="true">Reef'), 'tab is selected')
  assert.ok(/<div class="reef " data-k="reefhost" data-reef data-keep role="group" aria-label="Cluster as a fish tank\./.test(h), 'canvas host that the morph leaves alone')
  assert.equal((h.match(/data-reef-pick=/g) ?? []).length, 2); assert.ok(h.includes('Water ') && h.includes('cores free'))
  assert.ok(!h.includes('<canvas'), 'the canvas is made by reef.js, not by markup')
})
