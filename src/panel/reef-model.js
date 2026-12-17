// Adroit Reef (v0.10): the data-to-creature mapping. Pure functions, no DOM, so the mapping is unit-tested in Node.
// ViewState -> a plain "scene" (who swims, who rests, what the water does); reef.js animates it and reef-art.js draws it.
//
// Mapping (the legend in the panel says the same in short):
//   water clarity       1 - share of partition `all` cores in use (busy cluster = murky, green-grey water)
//   current / sway      queue pressure: cores waiting ahead of a new job, as a share of the partition (calm = no queue)
//   my running job      a koi: size ~ log2(cores), tail beat ~ CPU efficiency (sstat), GPU jobs glow in the GPU type's colour
//   my waiting job      an egg on the sand (dim and wobbling); it hatches into a koi when the job starts
//   other running jobs  small blue fish, one per user-and-node (the dashboard has no per-job list for others); the schools are
//                       per user, capped at MAX_FISH sprites (the rest are folded into the school as a "+N"); 4+ GPU holders are
//                       whale sharks, MIG holders small rays, 1-3 GPU holders a bigger fish with a teal lantern tail
//   other waiting jobs  amber plankton drifting in from the right; held jobs are dim
//   nodes               one coral per node, brightness = free cores; GPU nodes are a separate reef with one lantern per GPU (lit = free)

export const MAX_FISH = 56      // individual sprites for other people's running jobs; the rest are folded into their school
export const MAX_PLANKTON = 70  // drifting specks for other people's waiting jobs

export const clamp = (n, a = 0, b = 1) => Math.max(a, Math.min(b, n))
/** Stable pseudo-random in [0, 1) from a string, so a creature keeps its look and swim path across refreshes. */
export function hash01(s) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13
  return ((h >>> 0) % 100000) / 100000
}
/** Body size 0..1 from a core count: 1 core is a minnow, 64 cores the biggest fish of its kind. */
export const sizeOfCores = (c) => clamp(Math.log2(Math.max(1, c)) / 6)

const FAIL = new Set(['FAILED', 'OUT_OF_MEMORY', 'TIMEOUT', 'NODE_FAIL', 'BOOT_FAIL', 'DEADLINE', 'PREEMPTED'])
/** What a finished job means for the tank: ok (swims up with a sparkle), fail (bursts into red bubbles), gone (cancelled or unknown: fades quietly). */
export const outcomeOf = (state) => (state === 'COMPLETED' ? 'ok' : FAIL.has(state) ? 'fail' : 'gone')

/** GPU type colour (hue in degrees) for the glow of a GPU koi: fixed per label so the same card is the same colour on every tab. */
export function gpuHue(label) {
  const l = String(label ?? '')
  if (/MIG/i.test(l)) return 175
  if (/A100/i.test(l)) return 290
  if (/A40/i.test(l)) return 330
  if (/H100/i.test(l)) return 205
  return 260
}

/** My cores, GPUs and node per running job: node entries of mine are matched to jobs by exact (cores, gpus) first, then the smallest that fits. */
function nodesOfMine(v, jobs) {
  const ents = []
  for (const n of v.nodeList ?? []) for (const [u, cores, gpus] of n.users ?? []) if (u === v.user) ents.push({ node: n.name, cores, gpus, used: false })
  const out = new Map()
  for (const j of [...jobs].sort((a, b) => b.cpus - a.cpus)) {
    const fit = (e) => !e.used && e.cores >= j.cpus && e.gpus >= j.gpus
    const e = ents.find((x) => fit(x) && x.cores === j.cpus && x.gpus === j.gpus) ?? ents.filter(fit).sort((a, b) => a.cores - b.cores)[0]
    if (e) { e.used = true; out.set(j.id, e.node) }
  }
  return out
}

/** The type label of each of my GPU jobs, from the GPU holders of mine (v.gpus[].holders with u === me): a job holding g GPUs takes a holder with g. */
function gpuTypesOfMine(v, jobs) {
  const held = []
  for (const g of v.gpus ?? []) for (const h of g.holders ?? []) if (h.u === v.user) held.push({ label: g.label, g: h.g, rem: h.rem, used: false })
  const out = new Map()
  for (const j of jobs.filter((x) => x.gpus > 0).sort((a, b) => b.gpus - a.gpus)) {
    const h = held.find((x) => !x.used && x.g === j.gpus) ?? held.find((x) => !x.used)
    if (h) { h.used = true; out.set(j.id, h.label) }
  }
  return out
}

/** Elapsed and limit in seconds of a running job (client clock), the numbers on the card. */
function times(j, now, parseLimit) {
  return { elapsedS: j.startMs ? Math.max(0, Math.round((now - j.startMs) / 1000)) : 0, limitS: parseLimit ? parseLimit(j.limit) : null }
}
const LIM = (l) => { const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(l ?? ''); return m ? ((Number(m[1] ?? 0) * 24 + Number(m[2] ?? 0)) * 3600 + Number(m[3]) * 60 + Number(m[4])) : null }

/** The whole scene for one ViewState. `now` is the client clock in ms. */
export function reefModel(v, now = Date.now()) {
  const me = v.user
  const nodes = (v.nodeList ?? [])
  // ---- water
  const all = nodes.filter((n) => !n.bad && n.partitions.split(',').includes('all'))
  const total = all.reduce((a, n) => a + n.cpuTotal, 0), used = all.reduce((a, n) => a + n.cpuAlloc, 0)
  const busy = total ? clamp(used / total) : 0
  const rows = v.queue?.rows ?? []
  const ahead = rows.reduce((a, r) => a + (r.kind === 'cpu' ? r.wait.u : r.wait.u * 8), 0)  // a waiting GPU weighs as 8 cores: it blocks a whole slot
  const pressure = total ? clamp(1 - Math.exp(-ahead / (0.4 * total))) : 0
  const water = { busy, clarity: 1 - busy, pressure, freeCores: Math.max(0, total - used), totalCores: total, ahead }

  // ---- mine
  const running = (v.jobs ?? []).filter((j) => j.state === 'RUNNING' || j.state === 'COMPLETING')
  const pending = (v.jobs ?? []).filter((j) => j.state === 'PENDING')
  const nodeOf = nodesOfMine(v, running), typeOf = gpuTypesOfMine(v, running)
  const koi = running.map((j) => ({
    id: j.id, name: j.name, cores: j.cpus, gpus: j.gpus, gpuType: j.gpus > 0 ? typeOf.get(j.id) ?? 'GPU' : null, size: sizeOfCores(j.cpus),
    eff: j.cpuBusy != null && j.cpus > 0 ? clamp(j.cpuBusy / j.cpus) : null, node: nodeOf.get(j.id) ?? null, qos: j.qos, mem: j.mem, ...times(j, now, LIM)
  }))
  const eggs = pending.map((j) => ({ id: j.id, name: j.name, cores: j.cpus, gpus: j.gpus, reason: j.reason, qos: j.qos, estAt: j.estAt ?? null, limitS: LIM(j.limit) }))

  // ---- others running: one candidate per (node, user)
  const holders = {}
  for (const g of v.gpus ?? []) for (const h of g.holders ?? []) if (h.u !== me) (holders[h.u] ??= []).push({ label: g.label, g: h.g, rem: h.rem, used: false })
  const cand = []
  for (const n of nodes) {
    for (const [u, cores, gpus] of n.users ?? []) {
      if (u === me) continue
      let kind = 'fish', label = null, remS = null
      if (gpus > 0) {
        const list = holders[u] ?? []
        const h = list.find((x) => !x.used && x.g === gpus) ?? list.find((x) => !x.used)
        if (h) { h.used = true; label = h.label; remS = h.rem }
        kind = /MIG/i.test(label ?? n.gpus ?? '') ? 'ray' : gpus >= 4 ? 'whale' : 'gpufish'
      }
      cand.push({ key: `${n.name}:${u}`, user: u, node: n.name, cores, gpus, kind, gpuType: label, remS, size: sizeOfCores(cores || 1) })
    }
  }
  // cap: whales and rays are always kept (few, they are the big ones); the fish are trimmed to the biggest per user, each user keeping one
  const special = cand.filter((c) => c.kind === 'whale' || c.kind === 'ray')
  const fishAll = cand.filter((c) => c.kind === 'fish' || c.kind === 'gpufish').sort((a, b) => b.cores - a.cores)
  const room = Math.max(0, MAX_FISH - special.length), keep = new Set(), seen = new Set()
  for (const c of fishAll) if (!seen.has(c.user) && keep.size < room) { seen.add(c.user); keep.add(c) }
  for (const c of fishAll) if (keep.size < room) keep.add(c)
  const schools = new Map()
  for (const c of fishAll) {
    const s = schools.get(c.user) ?? { user: c.user, members: [], folded: 0, foldedCores: 0 }
    if (keep.has(c)) s.members.push(c); else { s.folded++; s.foldedCores += c.cores }
    schools.set(c.user, s)
  }
  const others = { schools: [...schools.values()].sort((a, b) => b.members.length - a.members.length || a.user.localeCompare(b.user)), whales: special.filter((c) => c.kind === 'whale'), rays: special.filter((c) => c.kind === 'ray'), total: cand.length }

  // ---- others waiting: plankton, scaled down to MAX_PLANKTON overall, held ones dim
  const wq = (v.queue?.users ?? []).filter((x) => x.u !== me)
  const want = wq.map((x) => ({ user: x.u, wait: Math.max(0, x.jobs - (x.held ?? 0)), held: x.held ?? 0, gpu: x.gpus > 0, cores: x.cpus, gpus: x.gpus, limitS: x.limit_s, res: x.res }))
  const sum = want.reduce((a, x) => a + x.wait + x.held, 0), k = sum > MAX_PLANKTON ? MAX_PLANKTON / sum : 1
  const plankton = want.map((x) => ({ ...x, nWait: x.wait ? Math.max(1, Math.round(x.wait * k)) : 0, nHeld: x.held ? Math.max(1, Math.round(x.held * k)) : 0 }))

  // ---- seabed: one coral per node of partition all (rocks of class-only nodes sit behind), GPU reef = one lantern per GPU
  const coral = (n, cls) => ({ name: n.name, total: n.cpuTotal, free: n.bad ? 0 : Math.max(0, n.cpuTotal - n.cpuAlloc), bright: n.bad || !n.cpuTotal ? 0 : clamp((n.cpuTotal - n.cpuAlloc) / n.cpuTotal), bad: !!n.bad, mine: (n.users ?? []).filter((u) => u[0] === me).reduce((a, u) => a + u[1], 0), cls })
  const sorted = (xs) => [...xs].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  const corals = sorted(nodes.filter((n) => n.partitions.split(',').includes('all'))).map((n) => coral(n, false))
  const classRocks = sorted(nodes.filter((n) => { const p = n.partitions.split(','); return p.includes('class') && !p.includes('all') })).map((n) => coral(n, true))
  const lanterns = []
  for (const g of v.gpus ?? []) {
    const mine = Math.min(g.used, (g.holders ?? []).filter((h) => h.u === me).reduce((a, h) => a + h.g, 0))
    for (let i = 0; i < g.total; i++) lanterns.push({ type: g.label, lit: i >= g.used, mine: i < mine, i })
  }
  return { user: me, water, koi, eggs, others, plankton, corals, classRocks, lanterns }
}

/**
 * What changed between two snapshots of MY jobs, as animation events. `prev` is the previous list of {id, state} (null before the first snapshot:
 * no events then, the tank just fills), `next` the current jobs, `recent` the finished-in-24h list that tells how a vanished job ended.
 *   splash  a job I just submitted (waiting or already running)       hatch  waiting -> running
 *   ok      finished COMPLETED: the koi swims up and out with a sparkle   fail  bursts into red bubbles   gone  cancelled or not known (yet): fades out
 */
export function reefEvents(prev, next, recent = []) {
  if (!prev) return []
  const before = new Map(prev.map((j) => [j.id, j.state]))
  const now = new Map(next.map((j) => [j.id, j.state]))
  const out = []
  for (const [id, st] of now) {
    const was = before.get(id)
    if (was === undefined) out.push({ type: 'splash', id, state: st })
    else if (was === 'PENDING' && (st === 'RUNNING' || st === 'COMPLETING')) out.push({ type: 'hatch', id })
  }
  for (const [id, was] of before) {
    if (now.has(id)) continue
    const r = recent.find((x) => x.id === id)
    const o = r ? outcomeOf(r.state) : 'gone'
    out.push({ type: was === 'PENDING' ? 'gone' : o, id, state: r?.state ?? null, wasPending: was === 'PENDING' })
  }
  return out
}

/** Text for the click card, one object per creature kind: [title, lines]. Pure, so the card wording is tested too. */
export function cardOf(kind, c, now = Date.now()) {
  const dur = (s) => (s == null ? '?' : s >= 86400 ? `${Math.floor(s / 86400)} d ${Math.floor((s % 86400) / 3600)} h` : s >= 3600 ? `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')} min` : `${Math.max(0, Math.floor(s / 60))} min`)
  const res = (x) => `${x.cores} core${x.cores === 1 ? '' : 's'}${x.gpus ? `, ${x.gpus} ${x.gpuType ?? 'GPU'}${x.gpus === 1 ? '' : 's'}` : ''}`
  if (kind === 'koi') return { title: `Job ${c.id}`, lines: [c.name, 'you', res(c), `${dur(c.elapsedS)} of ${c.limitS ? dur(c.limitS) : 'no limit'}`, c.node ? `on ${c.node}` : 'node not known', c.eff != null ? `${Math.round(c.eff * 100)} % of its cores busy` : ''].filter(Boolean) }
  if (kind === 'egg') return { title: `Job ${c.id}`, lines: [c.name, 'you, waiting', res(c), c.reason ? `reason: ${c.reason}` : '', c.estAt ? `Slurm expects a start in ${dur(Math.max(0, (c.estAt - now) / 1000))}` : ''].filter(Boolean) }
  if (kind === 'fish' || kind === 'gpufish' || kind === 'whale' || kind === 'ray') return { title: c.user, lines: [`${res(c)} running`, `on ${c.node}`, c.remS != null ? `${dur(c.remS)} left` : ''].filter(Boolean) }
  if (kind === 'plankton') return { title: c.user, lines: [`${c.wait + c.held} job${c.wait + c.held === 1 ? '' : 's'} waiting${c.held ? `, ${c.held} on hold` : ''}`, c.gpu ? `${c.gpus} GPU${c.gpus === 1 ? '' : 's'} each` : `${c.cores} core${c.cores === 1 ? '' : 's'} each`] }
  if (kind === 'coral') return { title: c.name, lines: [c.bad ? 'node is down' : `${c.free} of ${c.total} cores free`, c.mine ? `${c.mine} of them yours` : ''].filter(Boolean) }
  if (kind === 'lantern') return { title: c.type, lines: [c.mine ? 'a GPU of yours' : c.lit ? 'free: lit' : 'busy'] }
  return { title: '', lines: [] }
}

/** One sentence that says what the tank says (also the picture's text alternative): water, current, free cores, me. */
export function captionOf(scene) {
  const w = scene.water
  const clear = w.busy < 0.35 ? 'clear' : w.busy < 0.7 ? 'hazy' : 'murky'
  const cur = w.pressure < 0.12 ? 'calm' : w.pressure < 0.5 ? 'a steady current' : 'a strong current'
  const koi = scene.koi.length, eggs = scene.eggs.length
  const me = koi + eggs ? `You: ${koi} running, ${eggs} waiting.` : 'You have no jobs in the tank.'
  return `Water ${clear}, ${cur}. ${w.freeCores} of ${w.totalCores} cores free${w.ahead ? `, ${w.ahead} waiting ahead` : ''}. ${me}`
}
