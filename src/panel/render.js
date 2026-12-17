// Pure rendering for the Adroit panel and web page (v0.7): ViewState + HistoryData + UI state -> HTML string.
// No DOM access, so it is unit-tested in Node. panel.js / static/app.js morph the result into the page.
// Sections, top to bottom: Can start now, My jobs, Queue, By time limit, Cluster. See dev/design-0.6.md and design-0.7.md.

export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const clamp = (n, a = 0, b = 100) => Math.max(a, Math.min(b, n))
export const pct = (a, t) => (t > 0 ? clamp(Math.round((100 * a) / t)) : 0)
const NB = '\u00a0'  // non-breaking space between a number and its unit
const nf = new Intl.NumberFormat()
const plural = (n, one, many = one + 's') => `${n}${NB}${n === 1 ? one : many}`
export const gb = (mb) => (mb >= 1048576 ? (mb / 1048576).toFixed(1) + `${NB}TB` : Math.round(mb / 1024) + `${NB}GB`)
/** Adroit's DefMemPerCPU (scontrol show config). Memory has no per-user cap, so the memory bar is cores times this. */
export const DEF_MEM_PER_CPU_MB = 3200
const NEAR = 0.8

/** "1-00:00:00" / "4:00:00" / "30:00" -> seconds (null when unlimited/unknown). */
export function parseLimit(l) {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(l ?? '')
  return m ? ((Number(m[1] ?? 0) * 24 + Number(m[2] ?? 0)) * 3600 + Number(m[3]) * 60 + Number(m[4])) : null
}
/** "8G" / "3200M" / "1T" -> MB (0 when unknown). */
export function memMb(s) {
  const m = /^([\d.]+)\s*([KMGT]?)/i.exec(String(s ?? ''))
  if (!m) return 0
  return Number(m[1]) * ({ K: 1 / 1024, M: 1, G: 1024, T: 1048576 }[m[2].toUpperCase()] ?? 1)
}
export function ago(ms, now) {
  const s = Math.max(0, Math.round((now - ms) / 1000))
  return s < 60 ? `${s}${NB}s ago` : s < 3600 ? `${Math.floor(s / 60)}${NB}min ago` : `${Math.floor(s / 3600)}${NB}h ago`
}
export function dur(sec) {
  sec = Math.max(0, Math.round(sec))
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60
  return d ? `${d}d${NB}${h}h` : h ? `${h}h${NB}${String(m).padStart(2, '0')}m` : m ? `${m}m${NB}${String(s).padStart(2, '0')}s` : `${s}s`
}
/** A time limit in seconds as words: "15 min", "4 h", "7 d". */
export function span(s) {
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}${NB}min`
  if (s < 2 * 86400) return `${+(s / 3600).toFixed(1)}${NB}h`
  return `${+(s / 86400).toFixed(1)}${NB}d`
}

const I = {
  chevron: '<svg class="chev" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  refresh: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5v3h-3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  sun: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="2.8" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  moon: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M13 9.6A5.5 5.5 0 0 1 6.4 3 5.5 5.5 0 1 0 13 9.6Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>',
  sliders: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M2 5h7M12 5h2M2 11h2M7 11h7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="10.5" cy="5" r="1.6" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="5.5" cy="11" r="1.6" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>'
}

// ------------------------------------------------------------------ charts (one, inside Cluster)
/** Smooth path through points (Catmull-Rom -> cubic Bézier). `ys` are 0..1 (1 = top). */
export function linePath(ys, w = 300, h = 44) {
  const n = ys.length
  if (n < 2) return { line: '', area: '' }
  const pts = ys.map((y, i) => [(i / (n - 1)) * w, h - 2 - (h - 4) * clamp(y, 0, 1)])
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`
  for (let i = 0; i < n - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] ?? p2
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, clamp(p1[1] + (p2[1] - p0[1]) / 6, 0, h)]
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, clamp(p2[1] - (p3[1] - p1[1]) / 6, 0, h)]
    d += `C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`
  }
  return { line: d, area: `${d}L${w},${h}L0,${h}Z` }
}
/** Last `seconds` of a series (nulls dropped), averaged down to at most `max` points. */
export function windowed(vals, step, seconds, max = 100) {
  const n = Math.max(2, Math.round((seconds * 1000) / step))
  const v = (vals ?? []).slice(-n).filter((x) => x !== null && x !== undefined)
  if (v.length <= max) return v
  const k = Math.ceil(v.length / max), out = []
  for (let i = 0; i < v.length; i += k) { const c = v.slice(i, i + k); out.push(c.reduce((a, b) => a + b, 0) / c.length) }
  return out
}

// ------------------------------------------------------------------ the headroom model
const lo = (...xs) => Math.min(...xs.filter((x) => x !== null && x !== undefined))

/** Usable nodes of partition all with their free cores and memory: `usable` cores = min(idle, free memory / default per core). */
export function nodesOfAll(v) {
  return (v.nodeList ?? []).filter((n) => !n.bad && n.partitions.split(',').includes('all')).map((n) => {
    const idle = Math.max(0, n.cpuTotal - n.cpuAlloc), freeMem = Math.max(0, n.memTotal - n.memAlloc)
    return { name: n.name, total: n.cpuTotal, idle, freeMem, usable: Math.min(idle, Math.floor(freeMem / DEF_MEM_PER_CPU_MB)) }
  })
}

/**
 * One block per resource. Every number the page shows for a resource (big number, bar, the two facts, the zero-case sentence) is read
 * from the object built here, so text and bar cannot disagree:
 *   can = min(free on the cluster, what my limit still allows [, group cap left]), 0 when I am at my running-job limit.
 * Test-queue QOS (job limit under an hour) are recommended only when nothing longer can start.
 * Returns null while limits have not loaded.
 */
export function headroom(v) {
  const L = v.limits
  if (!L) return null
  const qmap = Object.fromEntries(L.qos.map((q) => [q.name, q]))
  const band = (name) => qmap[name]?.band ?? null
  const quick = (c) => (band(c.qos)?.max_s ?? Infinity) < 3600
  const pickBest = (list) => {
    const real = list.filter((c) => !quick(c) && c.can > 0)
    let best = null
    for (const c of real.length ? real : list) if (!best || c.can > best.can || (c.can === best.can && (band(c.qos)?.max_s ?? 0) > (band(best.qos)?.max_s ?? 0))) best = c
    // Nothing can start anywhere: explain the shortest ordinary queue, the one a new job would normally land in.
    if (!real.length) { const ord = list.filter((c) => !quick(c)); best = (ord.length ? ord : list).reduce((a, c) => ((band(c.qos)?.max_s ?? Infinity) < (band(a.qos)?.max_s ?? Infinity) ? c : a)) }
    return best
  }
  /** Same resource in the other QOS that take longer jobs: what a longer request would get. */
  const longer = (best, list) => list.filter((c) => c.qos !== best.qos && (band(c.qos)?.max_s ?? 0) > (band(best.qos)?.max_s ?? 0)).sort((a, b) => band(a.qos).max_s - band(b.qos).max_s).map((c) => ({ qos: c.qos, max_s: band(c.qos).max_s, can: c.can }))

  // Free cores are spread over nodes. A job on one node can use at most what one node has free, and a core is only usable with its memory:
  // at the default memory per core a node's usable cores are min(idle cores, free memory / default per core).
  const nodeRows = nodesOfAll(v)
  const top = (key) => { const m = Math.max(0, ...nodeRows.map((r) => r[key])); return { m, names: m > 0 ? nodeRows.filter((r) => r[key] === m).map((r) => r.name) : [] } }
  const node = nodeRows.length ? { best: top('usable').m, names: top('usable').names, idleTotal: nodeRows.reduce((a, r) => a + r.idle, 0), withIdle: nodeRows.filter((r) => r.idle > 0).length,
    memBound: nodeRows.filter((r) => r.idle > r.usable), maxMem: top('freeMem').m, maxMemNames: top('freeMem').names } : null
  // CPU
  const cpuAll = L.can.filter((c) => c.kind === 'cpu').map((c) => {
    const free = c.free ?? 0, head = c.head ?? null, grp = c.group_head ?? null
    const free1 = node ? node.best : free  // the number is for a job on one node when node data exists
    return { ...c, free, head, grp, multi: c.jobs_head === 0 ? 0 : Math.max(0, lo(free, head, grp)), can: c.jobs_head === 0 ? 0 : Math.max(0, lo(free1, head, grp)) }
  })
  const cb = pickBest(cpuAll)
  const cq = cb ? qmap[cb.qos] : null
  const cpu = cb && {
    qos: cb.qos, max_s: band(cb.qos)?.max_s ?? null, free: cb.free, head: cb.head, grp: cb.grp, jobsHead: cb.jobs_head, can: cb.can, multi: cb.multi, node,
    cap: cq?.caps.cpu_pu ?? null, used: cq?.use.cpus ?? 0, running: cq?.use.running ?? 0, jobsCap: cq?.caps.jobs_pu ?? null, longer: longer(cb, cpuAll)
  }
  if (cpu) cpu.scale = Math.max(1, cpu.cap ?? cpu.used + cpu.can, cpu.used + cpu.can)
  // GPU: one limit shared by all types, free GPUs counted per type
  const gpuAll = L.can.filter((c) => c.kind === 'gpu').map((c) => {
    const free = (c.items ?? []).reduce((a, i) => a + i.free, 0), head = c.head ?? null
    return { ...c, free, head, can: c.jobs_head === 0 ? 0 : Math.max(0, lo(free, head)) }
  })
  const gb_ = pickBest(gpuAll)
  const gq = gb_ ? qmap[gb_.qos] : null
  const gpu = gb_ && {
    qos: gb_.qos, max_s: band(gb_.qos)?.max_s ?? null, free: gb_.free, head: gb_.head, jobsHead: gb_.jobs_head, can: gb_.can, types: gb_.items ?? [],
    cap: gq?.caps.gpu_pu ?? null, used: gq?.use.gpus ?? 0, longer: longer(gb_, gpuAll)
  }
  if (gpu) gpu.scale = Math.max(1, gpu.cap ?? gpu.used + gpu.can, gpu.used + gpu.can)
  // Memory: no per-user cap on Adroit; cores at the default memory per core, capped by free memory on the cluster
  const freeMem = v.cluster ? Math.max(0, v.cluster.memTotal - v.cluster.memAlloc) : Infinity
  const mem = { cores: cpu?.can ?? 0, can: Math.min((cpu?.can ?? 0) * DEF_MEM_PER_CPU_MB, freeMem), multi: Math.min((cpu?.multi ?? 0) * DEF_MEM_PER_CPU_MB, freeMem), node }
  return { cpu, gpu, mem }
}

const queueRows = (v, kind) => (v.queue?.rows ?? []).filter((r) => r.kind === kind).reduce((a, r) => ({ waiting: a.waiting + r.waiting, held: a.held + r.held }), { waiting: 0, held: 0 })
const upTo = (s) => (s ? `jobs up to ${span(s)}` : '')
const sentence = (t) => t.charAt(0).toUpperCase() + t.slice(1)

/** Who is waiting, for the zero-case sentence: "79 GPU jobs are waiting, 38 of them on hold by their owners." */
function waitLine(v, kind, noun) {
  const q = queueRows(v, kind), n = q.waiting + q.held
  if (!n) return ''
  return `${plural(n, `${noun} job`)} ${n === 1 ? 'is' : 'are'} waiting${q.held ? `, ${q.held} of them on hold by their owners` : ''}.`
}

/** Facts for a block: [{ label, value, bind, sub }]. The smaller of free / limit is `bind` (foreground), the other is muted. */
const nodeNames = (names) => (names.length > 2 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(', '))
function cpuFacts(c) {
  const one = c.node ? c.node.best : c.free
  const m = lo(one, c.head, c.grp)
  const f = [c.node
    ? { label: `Free on one node${c.node.names.length ? ` (${nodeNames(c.node.names)})` : ''}`, value: one, bind: one === m }
    : { label: 'Free on the cluster', value: c.free, bind: c.free === m }]
  f.push(c.head === null ? { label: `Your ${c.qos} limit`, value: 'none', bind: false } : { label: `Left on your limit (${[c.qos, upTo(c.max_s)].filter(Boolean).join(', ')})`, value: c.head, bind: c.head === m })
  if (c.grp !== null && (c.head === null || c.grp < c.head)) f.push({ label: `Left on the ${c.qos} group cap, shared`, value: c.grp, bind: c.grp === m })
  return f
}
/** Muted line under the CPU facts: the rest of the free cores, which only a job spread over several nodes can use. */
function cpuSpread(c) {
  if (!c.node) return ''
  const out = []
  if (c.node.idleTotal > c.node.best) out.push(`${plural(c.node.idleTotal, 'core')} ${c.node.idleTotal === 1 ? 'is' : 'are'} free across ${plural(c.node.withIdle, 'node')}, but only a job that spans nodes (MPI) can use more than ${c.node.best} of them.`)
  const mb = c.node.memBound.filter((r) => r.idle - r.usable >= 1)
  if (mb.length) out.push(`${mb.slice(0, 2).map((r) => r.name).join(' and ')} ${mb.length === 1 ? 'has' : 'have'} free cores but little free memory, so they are not counted.`)
  return out.join(' ')
}
function gpuFacts(g) {
  const m = lo(g.free, g.head)
  const f = [g.head === null ? { label: `Your ${g.qos} limit`, value: 'none', bind: false } : { label: `Left on your limit (${[g.qos, upTo(g.max_s)].filter(Boolean).join(', ')})`, value: g.head, bind: g.head === m },
    { label: 'Free on the cluster', value: g.free, bind: g.free === m }]
  for (const t of g.types) f.push({ label: t.label, value: t.free, bind: false, sub: true, zero: t.free === 0 })
  return f
}
function zeroCpu(c, v) {
  if (c.can > 0) return ''
  if (c.jobsHead === 0) return `You already run ${c.running} ${c.qos} ${c.running === 1 ? 'job' : 'jobs'}, the most your limit allows at once. A new job waits until one finishes.`
  if (c.head === 0) return `Your ${c.qos} limit of ${plural(c.cap ?? 0, 'core')} is fully in use. A new job waits until one of yours finishes.`
  if (c.grp === 0) return `The ${c.qos} group cap is fully used by all users together. A new job waits for others to finish.`
  if (c.free > 0 && c.node && c.node.best === 0) return 'Free cores exist, but only on nodes with no free memory. A new job would wait in the queue.'
  const total = v.parts?.find((p) => p.name === 'all')?.cpuTotal ?? v.cluster?.cpuTotal ?? 0
  return [`All ${total ? total + NB : ''}cores are busy.`, waitLine(v, 'cpu', 'CPU'), 'A new job would queue behind them.'].filter(Boolean).join(' ')
}
function zeroGpu(g, v) {
  if (g.can > 0) return ''
  if (g.jobsHead === 0) return 'You are at your running-job limit. A new job waits until one finishes.'
  if (g.head === 0) return `Your ${g.qos} limit of ${plural(g.cap ?? 0, 'GPU')} is fully in use. A new GPU job waits until one of yours finishes.`
  const total = v.cluster?.gpuTotal ?? 0
  return [`All ${total ? total + NB : ''}GPUs are busy.`, waitLine(v, 'gpu', 'GPU'), 'A new GPU job would queue behind them.'].filter(Boolean).join(' ')
}
function longerLine(list, can, plain) {
  if (!list.length || (can === 0 && list.every((x) => x.can === 0))) return ''
  return `Longer jobs: ${list.map((x) => `up to ${span(x.max_s)} gets ${plain(x.can)}`).join(', ')}.`
}

function hbar(label, scale, used, can) {
  const f = (x) => `${(100 * x / scale).toFixed(2)}%`
  const txt = `${label}: ${used} in use, ${can} can start now, out of ${scale}`
  return `<div class="hbar" role="img" aria-label="${esc(txt)}" style="--u:${f(used)};--c:${f(can)}"><i class="s used"></i><i class="s can"></i></div>`
}
/** Nothing in use and nothing to start: an empty track says nothing, so the sentence above carries it. */
const bar0 = (m, label) => (m.can === 0 && m.used === 0 ? '' : hbar(label, m.scale, m.used, m.can))
function factsHtml(list) {
  return `<dl class="facts">${list.map((f) => `<div class="f ${f.bind ? 'bind' : ''} ${f.sub ? 'sub' : ''} ${f.zero ? 'zero' : ''}"><dt>${esc(f.label)}</dt><dd class="num" data-t>${esc(f.value)}</dd></div>`).join('')}</dl>`
}
function hrow(k, label, big, unit, bar, facts, zero, extra, data) {
  const attrs = Object.entries(data ?? {}).map(([a, b]) => ` data-${a}="${esc(b)}"`).join('')
  return `<div class="hrow" data-k="h-${k}"${attrs}><div class="hrow-h"><h3 class="lbl">${esc(label)}</h3><span class="big" data-t>${esc(big)}<small>${esc(unit)}</small></span></div>${zero ? `<p class="why" data-t>${esc(zero)}</p>` : ''}${bar}${facts}${extra ? `<p class="note" data-t>${esc(extra)}</p>` : ''}</div>`
}

function canStart(v) {
  const head = '<h2>Biggest job you could start right now</h2>'
  const r = headroom(v)
  if (!r || (!r.cpu && !r.gpu)) return `<section data-k="can">${head}<p class="empty">Your limits load on the first poll. This takes a few seconds.</p></section>`
  const intro = '<p class="note">Each number is the smaller of what the cluster has free and what your limit still allows.</p>'
  const out = []
  if (r.cpu) {
    const c = r.cpu
    out.push(hrow('cpu', c.node ? 'CPU, on one node' : 'CPU', String(c.can), c.can === 1 ? 'core' : 'cores', bar0(c, 'CPU cores'), factsHtml(cpuFacts(c)), zeroCpu(c, v),
      [cpuSpread(c), longerLine(c.longer, c.can, (n) => plural(n, 'core'))].filter(Boolean).join(' '), { can: c.can, free: c.node ? c.node.best : c.free, left: c.head ?? '', qos: c.qos }))
  }
  if (r.gpu) {
    const g = r.gpu
    out.push(hrow('gpu', 'GPU', String(g.can), g.can === 1 ? 'GPU' : 'GPUs', bar0(g, 'GPUs'), factsHtml(gpuFacts(g)), zeroGpu(g, v),
      longerLine(g.longer, g.can, (n) => plural(n, 'GPU')), { can: g.can, free: g.free, left: g.head ?? '', qos: g.qos }))
  }
  const mem = r.mem.can / 1024
  const memBig = mem >= 1000 ? (mem / 1024).toFixed(1) : String(Math.round(mem)), memUnit = mem >= 1000 ? 'TB' : 'GB'
  const mn = r.mem.node
  const memFacts = [{ label: mn ? 'Cores on one node' : 'Cores you could start', value: r.mem.cores, bind: false }, { label: 'Default memory per core', value: `${(DEF_MEM_PER_CPU_MB / 1024).toFixed(1)}${NB}GB`, bind: false }]
  if (mn?.maxMem) memFacts.push({ label: `Most free memory on one node (${nodeNames(mn.maxMemNames)})`, value: gb(mn.maxMem), bind: false })
  out.push(hrow('mem', 'Memory, estimated', memBig, memUnit, '', factsHtml(memFacts), '',
    `Adroit has no per-user memory limit, so this is cores times the default per core. Ask for more per core in your job script if you need it.`))
  return `<section data-k="can">${head}${intro}${out.join('\n')}</section>`
}

// ------------------------------------------------------------------ my jobs
const STATE = { RUNNING: 'Running', PENDING: 'Waiting', COMPLETING: 'Finishing', COMPLETED: 'Completed', FAILED: 'Failed', TIMEOUT: 'Timed out', CANCELLED: 'Cancelled', OUT_OF_MEMORY: 'Out of memory', SUSPENDED: 'Suspended' }
const stateWord = (s) => STATE[s] ?? (s ? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ') : '')
const REASONS = {
  Priority: 'Queued behind jobs with higher priority', Resources: 'Waiting for free nodes', Dependency: 'Waiting for another job to finish', JobHeldUser: 'On hold. Release it with scontrol release',
  JobHeldAdmin: 'Held by an administrator', BeginTime: 'Waiting for its start time', ReqNodeNotAvail: 'The nodes you asked for are not available', PartitionDown: 'The partition is down',
  QOSMaxGRESPerUser: 'Waiting on your GPU limit', QOSMaxCpuPerUserLimit: 'Waiting on your CPU limit', QOSMaxJobsPerUserLimit: 'Waiting on your running-job limit', QOSMaxSubmitJobPerUserLimit: 'Over your submit limit'
}
/** Plain-words reason a job is waiting, using the server's classification of my own / group / cluster blockers when it has one. */
export function waiting(j, blocked) {
  const b = (blocked ?? []).find((x) => x.id === j.id)
  if (b?.kind === 'own') return `Waiting on your ${b.qos} limit`
  if (b?.kind === 'group') return `Waiting on the ${b.qos} group cap, shared with other users`
  if (b?.kind === 'held') return 'On hold'
  if (b?.kind === 'cluster' && /Resources/.test(b.reason)) return 'Waiting for free nodes'
  if (REASONS[j.reason]) return REASONS[j.reason]
  return j.reason ? `Waiting: ${j.reason}` : 'Waiting in the queue'
}

function startHint(v) {
  const r = headroom(v)
  if (!r) return 'Nothing is queued.'
  if (r.gpu?.can > 0) return `A 1-GPU job would start now on ${r.gpu.qos}.`
  if (r.cpu?.can > 0) return `A job with up to ${plural(r.cpu.can, 'core')} would start now on ${r.cpu.qos}.`
  return 'The cluster is full, so a new job would wait in the queue.'
}

function jobRow(j, v, now) {
  const run = j.state === 'RUNNING'
  const lim = parseLimit(j.limit)
  const el = run && j.startMs ? (now - j.startMs) / 1000 : null
  const res = [j.cpus ? plural(j.cpus, 'CPU') : '', j.gpus ? plural(j.gpus, 'GPU') : '', j.mem && j.mem !== 'N/A' ? j.mem.replace(/(\d)([A-Za-z])$/, `$1${NB}$2B`) : ''].filter(Boolean).join(', ')
  const title = `${j.name} (job ${j.id}) on ${j.qos || j.partition}`
  if (run) {
    const p = el !== null && lim ? pct(el, lim) : null
    const near = p !== null && p >= 90
    return `<article class="job" data-k="job-${esc(j.id)}" title="${esc(title)}"><div class="job-h"><span class="job-n" translate="no">${esc(j.name || '(unnamed)')}</span><span class="job-s">${stateWord(j.state)}</span></div>
${p !== null ? `<div class="line ${near ? 'near' : ''}" role="img" aria-label="${esc(`${j.name}: ${p}% of its time limit used`)}"><i style="--w:${p}%"></i></div>` : ''}
<div class="job-t note"><span data-t class="${near ? 'near' : ''}">${el !== null ? `${esc(dur(el))} of ${esc(lim ? span(lim) : j.limit)}` : esc(j.limit ? `Limit ${j.limit}` : '')}</span><span>${esc(res)}</span></div></article>`
  }
  return `<article class="job" data-k="job-${esc(j.id)}" title="${esc(title)}"><div class="job-h"><span class="job-n" translate="no">${esc(j.name || '(unnamed)')}</span><span class="job-s">${stateWord(j.state)}</span></div>
<div class="job-t note"><span data-t>${esc(waiting(j, v.limits?.blocked))}</span><span>${esc(res)}</span></div></article>`
}

function recentRows(v) {
  if (!v.recent?.length) return ''
  const eff = (x) => (x === null || x === undefined ? '' : `, ${Math.round(x)}% of CPU time used`)
  return `<div class="jobs recent">${v.recent.slice(0, 8).map((r) => `<article class="job" data-k="r-${esc(r.id)}"><div class="job-h"><span class="job-n" translate="no" title="${esc(r.name)}">${esc(r.name)}</span><span class="job-s">${stateWord(r.state)}</span></div><div class="job-t note"><span>${esc(r.elapsed)}${esc(eff(r.cpuEff))}</span></div></article>`).join('')}</div>`
}

function myJobs(v, ui, now) {
  const order = (j) => (j.state === 'RUNNING' ? 0 : 1)
  const jobs = [...v.jobs].sort((a, b) => order(a) - order(b))
  const body = jobs.length ? `<div class="jobs">${jobs.map((j) => jobRow(j, v, now)).join('')}</div>` : `<p class="empty">No jobs. ${esc(startHint(v))}</p>`
  return `<section data-k="jobs"><h2>My jobs</h2>${body}${ui.web && v.recent?.length ? `<h2 class="gq">Finished in the last 24 hours</h2>${recentRows(v)}` : ''}</section>`
}

// ------------------------------------------------------------------ queue (everyone)
const WHY_TEXT = { priority: 'Behind jobs with higher priority', nodes: 'Waiting for free nodes', limit: 'At a user or group limit', dependency: 'Waiting for another job to finish', other: 'Other reasons', held: 'On hold by their owners' }
const RES_LABEL = { GPU: 'GPU, any type' }
const needWord = (m) => (m.kind === 'gpu' ? 'a GPU' : 'CPU cores')
const when = (ms, now) => { const s = (ms - now) / 1000; return s <= 90 ? 'any moment' : `in ${dur(s)}` }

/** What a user asks for, for the "who is waiting" list: "14 jobs, 4 GPUs each, 30 min". */
export function askText(u) {
  const what = u.gpus ? `${u.gpus}${NB}${u.res && u.res !== 'GPU' ? u.res.replace(/^MIG .*/, 'MIG') + (u.gpus > 1 ? ' GPUs' : ' GPU') : u.gpus > 1 ? 'GPUs' : 'GPU'} each` : `${plural(u.cpus, 'core')} each`
  return `${plural(u.jobs, 'job')}, ${what}, ${u.limit_s ? span(u.limit_s) : 'no time limit'}`
}

function whereYouAre(v, now) {
  const Q = v.queue
  const pend = v.jobs.filter((j) => j.state === 'PENDING')
  const place = new Map((Q.mine ?? []).map((m) => [m.id, m]))
  if (!pend.length) {
    const g = Q.ahead?.gpu ?? 0, c = Q.ahead?.cpu ?? 0
    const fs = v.limits?.fairshare ? ' Where it lands depends on its time limit and your fairshare.' : ''
    return `<p class="note">${esc(`If you submit a 1-GPU job now, up to ${plural(g, 'job')} would be ahead of it in line.${fs}${c ? '' : ' Nothing is waiting for CPU cores, so a CPU job starts as soon as cores are free.'}`)}</p>`
  }
  const rows = pend.map((j) => {
    const m = place.get(j.id)
    if (!m || m.pos === null) return ''
    const est = j.estAt ? `Slurm estimates a start ${when(j.estAt, now)}.` : 'Slurm has no start estimate yet.'
    return `<div class="who" data-k="pos-${esc(j.id)}"><span class="job-n" translate="no">${esc(j.name || '(unnamed)')}</span><span class="num" data-t>${m.pos} of ${m.of}</span><span class="note span2" data-t>${esc(`Waiting for ${needWord(m)}, ordered by priority. ${est}`)}</span></div>`
  }).filter(Boolean)
  const out = pend.filter((j) => { const m = place.get(j.id); return m && m.pos === null }).length
  return `${rows.join('')}${out ? `<p class="note">${esc(`${plural(out, 'job')} of yours ${out === 1 ? 'is' : 'are'} not in line: on hold, on a dependency or at your limit.`)}</p>` : ''}`
}

function queueSection(v, ui, now) {
  const Q = v.queue
  if (!Q) return `<section data-k="queue"><h2>Queue</h2><p class="empty">The queue loads on the first poll.</p></section>`
  const num = (n, held) => `<span class="num ${held ? 'mut' : ''} ${!n ? 'zero' : ''}" data-t>${n}</span>`
  const totals = `<div class="qt"><div class="qt-r qt-h"><span></span><span>Running</span><span>Waiting</span><span>On hold</span></div>
${Q.rows.map((r) => `<div class="qt-r" data-k="qt-${esc(r.key)}"><span translate="no">${esc(RES_LABEL[r.key] ?? r.key)}</span>${num(r.running)}${num(r.waiting)}${num(r.held, true)}</div>`).join('')}
<div class="qt-r qt-all"><span>All jobs</span>${num(Q.running)}${num(Q.waiting)}${num(Q.held, true)}</div></div>`
  const why = WHY_ORDER_UI.filter((k) => Q.why[k]).map((k) => `<div class="who why-r ${k === 'held' ? 'mut' : ''}"><span>${WHY_TEXT[k]}</span><span class="num" data-t>${Q.why[k]}</span></div>`).join('')
  const nUsers = ui.web ? 8 : 5
  const users = (Q.users ?? []).slice(0, nUsers).map((u) => `<div class="who" data-k="u-${esc(u.u)}"><span class="job-n" translate="no">${esc(u.u)}${u.u === v.user ? ' (you)' : ''}</span><span class="note num" data-t>${esc(askText(u))}</span>${u.held ? `<span class="note span2 mut">${plural(u.held, 'more job')} on hold</span>` : ''}</div>`).join('')
  return `<section data-k="queue"><h2>Queue</h2><p class="note">Every user’s jobs on Adroit right now. Jobs on hold wait for their owners, not for the cluster.</p>
${totals}
<h3 class="sub">Where you are</h3>${whereYouAre(v, now)}
<h3 class="sub">Why jobs wait</h3><div class="qwhy">${why}</div>
<h3 class="sub">Who is waiting</h3><div class="qwho">${users || '<p class="note">Nobody is waiting.</p>'}</div></section>`
}
const WHY_ORDER_UI = ['priority', 'nodes', 'limit', 'dependency', 'other', 'held']

// ------------------------------------------------------------------ where the cores are
/** Partitions you can use, one line each, from live scontrol/sinfo data (limits.partitions + the cluster poll). */
function partLine(p, live, v) {
  const free = live ? live.cpuIdle : null
  const sizes = `${nf.format(p.cpus)}${NB}cores${free !== null ? ` (${nf.format(free)}${NB}free)` : ''}${p.gpus ? `, ${plural(p.gpus, 'GPU')}${live ? ` (${live.gpuTotal - live.gpuUsed}${NB}free)` : ''}` : ''}`
  const days = p.maxtime_s ? `Jobs can run up to ${span(Math.floor(p.maxtime_s / 3600) * 3600)}.` : ''
  let what
  if (!p.mine) {
    const c = p.caps ? ` (${[p.caps.cpu_pu ? `${plural(p.caps.cpu_pu, 'core')} per user` : '', p.caps.jobs_pu ? `${p.caps.jobs_pu} running jobs` : ''].filter(Boolean).join(', ')})` : ''
    what = `Its QOS ${p.qos}${c} is not one of yours. Slurm accepts jobs from any account, but it looks meant for courses (not confirmed). Not counted in your numbers. ${days}`
  } else if (p.gpus) what = `Only for jobs that ask for a GPU (--gres=gpu). A CPU-only job sent here is moved to all. ${days}`
  else what = `${p.default ? 'Default partition, for CPU jobs.' : 'For CPU jobs.'} ${days}`
  return `<div class="part" data-k="part-${esc(p.name)}"><span class="job-n" translate="no">${esc(p.name)}</span><span class="note num" data-t>${esc(sizes)}</span><span class="note span2" data-t>${esc(what.trim())}</span></div>`
}

function coresSection(v, ui) {
  const P = v.limits?.partitions ?? []
  const live = (n) => v.parts?.find((x) => x.name === n)
  const all = live('all')
  if (!P.length && !all) return ''
  const sorted = [...P].sort((a, b) => Number(b.mine && b.default) - Number(a.mine && a.default) || Number(b.mine) - Number(a.mine))
  const users = v.queue?.cpu_users ?? []
  const n = ui.web ? 8 : 5
  const shown = users.slice(0, n)
  const me = users.find((u) => u.u === v.user)
  if (me && !shown.includes(me)) shown.push(me)
  const nodes = nodesOfAll(v).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  const best = Math.max(0, ...nodes.map((x) => x.usable))
  const summary = all ? `${nf.format(all.cpuAlloc)} of ${nf.format(all.cpuTotal)} cores in use${v.queue?.all_users ? ` by ${plural(v.queue.all_users, 'user')}` : ''}, ${nf.format(all.cpuIdle)} free.` : ''
  return `<section data-k="cores"><h2>Where the cores are</h2><p class="note">Your CPU numbers come from partition all. Free cores are counted per node, because one job on one node cannot use cores from another.</p>
<h3 class="sub">Partitions you can use</h3><div class="parts">${sorted.map((p) => partLine(p, live(p.name), v)).join('')}</div>
${all ? `<h3 class="sub">Partition all now</h3><p data-t>${esc(summary)}</p>
<div class="qwho plain">${shown.map((u) => `<div class="who ${u.u === v.user ? 'me' : ''}" data-k="cu-${esc(u.u)}"><span class="job-n" translate="no">${esc(u.u)}${u.u === v.user ? ' (you)' : ''}</span><span class="note num" data-t>${plural(u.cores, 'core')}, ${plural(u.jobs, 'job')}</span></div>`).join('')}</div>` : ''}
${nodes.length ? `<h3 class="sub">Free cores per node</h3><div class="nfree">${nodes.map((x) => `<div class="who ${x.usable === best && best > 0 ? 'bestn' : ''}" data-k="nf-${esc(x.name)}"><span translate="no">${esc(x.name)}</span><span class="num" data-t>${x.idle} of ${x.total}${x.idle > x.usable ? `, ${x.usable ? 'memory limits it to ' + x.usable : 'no free memory'}` : ''}</span></div>`).join('')}</div>` : ''}</section>`
}

// ------------------------------------------------------------------ by time limit
/** One usage line: label, "x of cap", thin line; amber from 80 %. */
function lrow(label, used, cap, title) {
  if (cap == null) return `<div class="lrow" title="${esc(title)}"><span class="note">${esc(label)}</span><span class="v note num" data-t>${used}, no limit</span></div>`
  const p = pct(used, cap), near = used / cap >= NEAR
  return `<div class="lrow" title="${esc(title)}"><span class="note">${esc(label)}</span><span class="v ${near ? 'near' : ''} num" data-t>${used} of ${cap}</span><div class="line ${near ? 'near' : ''}" role="img" aria-label="${esc(`${label}: ${used} of ${cap}`)}"><i style="--w:${p}%"></i></div></div>`
}
/** The tightest of my usage/cap ratios in a QOS (jobs, submit, CPUs, GPUs). */
function tightest(q) {
  const c = q.caps, u = q.use
  const rs = [['CPUs', u.cpus, c.cpu_pu], ['GPUs', u.gpus, c.gpu_pu], ['running jobs', u.running, c.jobs_pu], ['submitted jobs', u.submitted, c.submit_pu]].filter(([, , k]) => k != null)
  const fo = (list) => list.reduce((a, b) => (b[1] / b[2] > a[1] / a[2] ? b : a), list[0])
  return rs.length ? fo(rs) : null
}
function qosRow(q) {
  const c = q.caps, u = q.use
  const t = tightest(q)
  const lead = q.gpu ? ['GPUs', u.gpus, c.gpu_pu] : ['CPUs', u.cpus, c.cpu_pu]
  const show = lead[2] != null ? lead : t
  const near = show ? show[2] > 0 && show[1] / show[2] >= NEAR : false
  const sum = show ? `${show[1]} of ${show[2]} ${show[0]}` : `${u.running} running`
  const band = q.band ? `up to ${span(q.band.max_s)}` : 'no jobs seen'
  const rows = [
    c.cpu_pu != null || !q.gpu ? lrow('CPUs', u.cpus, c.cpu_pu, 'CPUs held by my running jobs vs my per-user limit') : '',
    q.gpu || c.gpu_pu != null ? lrow('GPUs', u.gpus, c.gpu_pu, 'GPUs held by my running jobs vs my per-user limit') : '',
    lrow('Running jobs', u.running, c.jobs_pu, 'Jobs of mine running in this QOS'),
    lrow('Submitted jobs', u.submitted, c.submit_pu, 'Running plus waiting'),
    c.grp_cpu != null ? lrow('Everyone’s CPUs', q.group.cpus, c.grp_cpu, 'All users’ running CPUs in this QOS vs the shared group cap') : ''
  ].join('')
  const notes = [c.cpu_job != null ? `At most ${plural(c.cpu_job, 'core')} per job.` : '', c.node_job != null ? `Up to ${plural(c.node_job, 'node')} per job.` : '', q.deny ? 'Submits over a limit are rejected.' : '', q.band ? `Seen on ${nf.format(q.band.n)}${NB}${q.band.n === 1 ? 'job' : 'jobs'} from ${span(q.band.min_s)} to ${span(q.band.max_s)}.` : ''].filter(Boolean)
  return `<details class="q" data-k="q-${esc(q.name)}"><summary><span class="qn" translate="no">${esc(q.name)}</span><span class="qb">${esc(band)}</span><span class="qu num ${near ? 'near' : ''}" data-t>${esc(sum)}</span>${I.chevron}</summary>
<div class="qbody">${rows}<div class="qnotes note">${notes.map((x) => `<span>${esc(x)}</span>`).join('')}</div></div></details>`
}
function byLimit(v) {
  const L = v.limits
  if (!L) return `<section data-k="qos"><h2>By time limit</h2><p class="empty">Limits load on the first poll.</p></section>`
  const bandMax = (q) => q.band?.max_s ?? Infinity
  const cpuQ = L.qos.filter((q) => !q.gpu && (q.band || q.caps.cpu_pu != null)).sort((a, b) => bandMax(a) - bandMax(b) || b.prio - a.prio)
  const gpuQ = L.qos.filter((q) => q.gpu).sort((a, b) => bandMax(a) - bandMax(b) || b.prio - a.prio)
  const fs = L.fairshare
  return `<section data-k="qos"><h2>By time limit</h2><p class="note">The scheduler picks the QOS from the time limit you ask for. The time ranges are observed from jobs in the queue, not a published rule. Rows show what you have used against each limit.</p>
<div class="qlist">${cpuQ.map(qosRow).join('')}</div>${gpuQ.length ? `<div class="qlist gq">${gpuQ.map(qosRow).join('')}</div>` : ''}
${fs ? `<p class="note">Fairshare ${fs.value.toFixed(2)} for account ${esc(fs.account)}. Higher means your waiting jobs start sooner.</p>` : ''}</section>`
}

// ------------------------------------------------------------------ cluster
function urow(label, a, t, text) {
  const p = pct(a, t)
  return `<div class="urow"><span>${esc(label)}</span><span class="note num" data-t>${esc(text)}</span><div class="line" role="img" aria-label="${esc(`${label}: ${text}`)}"><i style="--w:${p}%"></i></div></div>`
}
function trend(h) {
  const vals = windowed(h?.cpu, h?.step ?? 10000, 3600)
  if (vals.length < 12) return ''
  const { line } = linePath(vals.map((x) => x / 100), 300, 40)
  return `<div><p class="note">CPU busy over the last hour</p><svg class="trend" viewBox="0 0 300 40" preserveAspectRatio="none" role="img" aria-label="Cluster CPU use over the last hour, now ${Math.round(vals[vals.length - 1])} percent"><path d="${line}" vector-effect="non-scaling-stroke"/></svg></div>`
}
function cluster(v, h, ui) {
  const c = v.cluster
  if (!c) return ''
  const rows = [urow('CPU', c.cpuAlloc, c.cpuTotal, `${c.cpuAlloc} of ${c.cpuTotal} cores`), urow('Memory', c.memAlloc, c.memTotal, `${gb(c.memAlloc)} of ${gb(c.memTotal)}`), c.gpuTotal ? urow('GPU', c.gpuUsed, c.gpuTotal, `${c.gpuUsed} of ${c.gpuTotal}`) : ''].join('')
  const types = v.gpus.length ? `<div>${v.gpus.map((g) => `<div class="prow"><span>${esc(g.label)}</span><span class="note num" data-t>${g.free > 0 ? `${g.free} of ${g.total} free` : `none free${g.queue ? `, ${g.queue} waiting` : ''}`}</span></div>`).join('')}</div>` : ''
  const parts = v.parts.length ? `<div>${v.parts.map((p) => `<div class="prow"><span>${esc(p.name)}</span><span class="note num" data-t>${p.running} running, ${p.pending} waiting</span></div>`).join('')}</div>` : ''
  const nodes = ui.web && v.nodeList.length ? `<div class="nodes"><div class="nrow head-r"><span>Nodes</span><span>CPU</span><span>Memory</span><span>GPUs</span></div>${v.nodeList.map((n) => `<div class="nrow ${n.bad ? 'bad' : ''}" data-k="n-${esc(n.name)}"><span class="nn" translate="no" title="${esc(`${n.name}, ${n.state}`)}">${esc(n.name)}</span><div class="line" role="img" aria-label="${esc(`${n.name} CPU ${n.cpuAlloc} of ${n.cpuTotal}`)}"><i style="--w:${pct(n.cpuAlloc, n.cpuTotal)}%"></i></div><div class="line" role="img" aria-label="${esc(`${n.name} memory`)}"><i style="--w:${pct(n.memAlloc, n.memTotal)}%"></i></div><span class="num">${esc(n.bad ? n.state.replace(/\W+$/, '') : n.gpus.replace(/MIG 3g\.20gb/, 'MIG') || 'no GPU')}</span></div>`).join('')}</div>` : ''
  const sum = `${pct(c.cpuAlloc, c.cpuTotal)}% of cores busy`
  return `<section data-k="cluster"><details class="cl" ${ui.web ? 'open' : ''}><summary><h2>Cluster</h2><span class="note num" data-t>${esc(sum)}</span>${I.chevron}</summary>
<div class="clbody">${rows}${trend(h)}${types}${parts}${c.down ? `<p class="note near">${plural(c.down, 'node')} down or draining.</p>` : ''}${nodes}</div></details></section>`
}

// ------------------------------------------------------------------ chrome and states
function header(v, ui, now) {
  const stamp = v.conn === 'live' && v.checkedAt ? ago(v.checkedAt, now) : v.conn === 'live' ? '' : v.conn === 'connecting' ? 'Connecting…' : v.checkedAt ? `Last data ${ago(v.checkedAt, now)}` : 'No data yet'
  return `<header class="head"><h1>Adroit</h1><span class="ago num" data-t aria-live="off">${esc(stamp)}</span>
<button class="icon" data-act="retry" aria-label="${ui.web ? 'Refresh' : 'Reconnect (sends a Duo push)'}" title="${ui.web ? 'Refresh' : 'Reconnect (sends a Duo push)'}">${I.refresh}</button>
${ui.web ? `<button class="icon" data-act="theme" aria-label="Switch to ${ui.isLight ? 'dark' : 'light'} theme" title="Switch theme">${ui.isLight ? I.moon : I.sun}</button>` : `<button class="icon" data-act="settings" aria-label="Settings" aria-pressed="${!!ui.settings}" title="Settings">${I.sliders}</button>`}</header>`
}

function notice(v) {
  const [head, ...rest] = String(v.error || '').split('\n')
  const btn = (txt) => `<button class="btn" data-act="retry">${I.refresh}<span>${esc(txt)}</span></button>`
  const box = (cls, role, title, body, extra = '') => `<section class="msg ${cls}" data-k="note" role="${role}"><h2>${esc(title)}</h2>${body}${extra}</section>`
  if (v.conn === 'duo') return box('wait', 'status', 'Waiting for Duo approval', '<p class="note">Approve the Duo push on your phone. The tunnel connects by itself, which can take up to a minute.</p>')
  if (v.conn === 'duostop') return box('warn', 'alert', 'Reconnect paused', '<p class="note">Duo was not approved twice in a row, so automatic reconnects stopped to avoid flooding your phone. Reconnect when you are ready to approve.</p>', btn('Reconnect and send a Duo push'))
  if (v.conn === 'sshkey') return box('warn', 'alert', 'SSH key not accepted', `<p class="note">The plugin answers Duo for you, but the server must accept your key first.</p><pre>${esc(rest.filter((l) => !/^Then press/.test(l)).join('\n'))}</pre>`, btn('I have set it up, reconnect'))
  if (v.conn === 'auth') return box('warn', 'alert', 'Authentication problem', `<p class="note">${esc(v.error)}</p>`, btn('Reconnect'))
  if (v.conn === 'offline') return box('warn', 'status', 'Cannot reach the dashboard', `<p class="note">${esc(head)}. Showing the last data. It reconnects by itself; reconnect now if you want it sooner.</p>`, btn('Reconnect now'))
  return ''
}

function settings(v, ui) {
  if (!ui.settings || ui.web) return ''
  return `<section class="set" data-k="set"><h2>Settings</h2><label><input type="checkbox" data-act="notify" ${v.notify ? 'checked' : ''}> Notify me when a job changes state</label>
<div class="tok"><input type="password" id="tok" name="dashboard-token" placeholder="${v.hasToken ? 'Token saved. Paste to replace…' : 'Dashboard token…'}" aria-label="Dashboard token" autocomplete="off" spellcheck="false"><button class="btn" data-act="token">Save token</button></div>
<p class="note">SSH host, user, port, key file and Duo options are in Settings, Adroit Monitor.</p></section>`
}

function footer(v, ui) {
  if (!ui.web) return ''
  return `<footer class="foot"><span class="note">${esc(v.tunnel || '')}</span><a class="note" href="classic">Classic view with finished-job stats</a></footer>`
}

export function render(v, h, ui, now = Date.now()) {
  if (!v) return `<div class="boot">Connecting…</div>`
  const hasData = !!(v.limits || v.cluster || v.jobs.length)
  const stale = v.conn !== 'live' && v.conn !== 'connecting'
  const sections = hasData || v.conn === 'live' ? { can: canStart(v), jobs: myJobs(v, ui, now), queue: queueSection(v, ui, now), cores: coresSection(v, ui), qos: byLimit(v), cluster: cluster(v, h, ui) } : null
  const wrap = (html) => `<div class="wrap ${stale ? 'stale' : ''}" data-k="wrap">${html}</div>`
  const body = sections
    ? ui.web
      ? `<div class="cols"><div class="col">${sections.can}${sections.jobs}</div><div class="col">${sections.queue}${sections.cores}${sections.qos}${sections.cluster}</div></div>`
      : `${sections.can}${sections.jobs}${sections.queue}${sections.cores}${sections.qos}${sections.cluster}`
    : ''
  return `${header(v, ui, now)}${settings(v, ui)}${notice(v)}${body ? wrap(body) : ''}${footer(v, ui)}`
}
