// Pure rendering for the Adroit panel and web page (v0.6 "allocation ledger"): ViewState + HistoryData + UI state -> HTML string.
// No DOM access, so it is unit-tested in Node. panel.js / static/app.js morph the result into the page.
// Sections, top to bottom: Can start now (three headroom bars), My jobs, By time limit, Cluster. See dev/design-0.6.md.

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
/** Of equal "can start" counts, name the QOS that allows the longest job. */
const longest = (a, b) => ((b.band?.max_s ?? 0) > (a.band?.max_s ?? 0) ? b : a)

/**
 * One row per resource: what I use, what I can start right now, what my limit allows but the cluster cannot give (or the reverse).
 * can = min(free on the nodes, my remaining QOS headroom), already computed by the server per QOS; here we pick the best QOS.
 * Returns null per resource when limits have not loaded.
 */
export function headroom(v) {
  const L = v.limits
  if (!L) return null
  const qmap = Object.fromEntries(L.qos.map((q) => [q.name, q]))
  const withBand = (c) => ({ c, band: qmap[c.qos]?.band })
  const pickBest = (list, key) => {
    let best = null
    // Test queues (a job limit under an hour) are for debugging: recommend one only when nothing longer can start.
    const quick = (c) => (qmap[c.qos]?.band?.max_s ?? Infinity) < 3600
    const real = list.filter((c) => !quick(c) && c[key] > 0)
    for (const c of real.length ? real : list) { const w = withBand(c); if (!best || w.c[key] > best.c[key] || (w.c[key] === best.c[key] && longest(best, w) === w)) best = w }
    return best?.c ?? null
  }
  // CPU
  const cpuList = L.can.filter((c) => c.kind === 'cpu')
  const cpuBest = pickBest(cpuList, 'can')
  const cpuCaps = L.qos.filter((q) => !q.gpu && q.caps.cpu_pu != null).map((q) => q.caps.cpu_pu)
  const cpuScale = Math.max(1, ...cpuCaps, v.myCpus + (cpuBest?.can ?? 0))
  const cpuUsed = clamp(v.myCpus, 0, cpuScale)
  const cpuCan = cpuBest ? clamp(cpuBest.can, 0, cpuScale - cpuUsed) : 0
  const cpuHead = cpuBest?.head ?? cpuBest?.free ?? 0
  const cpuBlk = clamp(Math.min(cpuHead, cpuScale - cpuUsed) - cpuCan, 0, cpuScale - cpuUsed - cpuCan)
  // GPU
  const gList = L.can.filter((c) => c.kind === 'gpu')
  const gBest = pickBest(gList.map((c) => ({ ...c, canN: c.can_total })), 'canN')
  const gCaps = L.qos.filter((q) => q.gpu && q.caps.gpu_pu != null).map((q) => q.caps.gpu_pu)
  const gTotal = v.cluster?.gpuTotal ?? 0
  const gScale = Math.max(1, ...gCaps, v.myGpus + (gBest?.can_total ?? 0), gCaps.length ? 0 : gTotal)
  const gUsed = clamp(v.myGpus, 0, gScale)
  const gCan = gBest ? clamp(gBest.can_total, 0, gScale - gUsed) : 0
  const gHead = gBest ? (gBest.head ?? gTotal) : 0
  const gBlk = clamp(Math.min(gHead, gScale - gUsed) - gCan, 0, gScale - gUsed - gCan)
  // Memory: no per-user cap exists; cores at the default memory per core, capped by free memory on the cluster
  const memUsedMb = v.jobs.filter((j) => j.state === 'RUNNING').reduce((a, j) => a + memMb(j.mem), 0)
  const memScale = Math.max(1, cpuScale * DEF_MEM_PER_CPU_MB)
  const freeMem = v.cluster ? Math.max(0, v.cluster.memTotal - v.cluster.memAlloc) : memScale
  const mUsed = clamp(memUsedMb, 0, memScale)
  const mCan = clamp(Math.min(cpuCan * DEF_MEM_PER_CPU_MB, freeMem), 0, memScale - mUsed)
  const mBlk = clamp(Math.min(cpuHead * DEF_MEM_PER_CPU_MB, memScale - mUsed) - mCan, 0, memScale - mUsed - mCan)
  return {
    cpu: { scale: cpuScale, used: cpuUsed, can: cpuCan, blk: cpuBlk, best: cpuBest, qos: cpuBest ? qmap[cpuBest.qos] : null },
    gpu: { scale: gScale, used: gUsed, can: gCan, blk: gBlk, best: gBest, qos: gBest ? qmap[gBest.qos] : null },
    mem: { scale: memScale, used: mUsed, can: mCan, blk: mBlk, cores: cpuCan }
  }
}

const WHY = { cluster: () => 'all the free cores on the cluster', qos: (c, q) => `up to your limit of ${plural(q?.caps.cpu_pu ?? c.head, 'core')}`, group: () => 'up to the group cap, shared with other users', jobs: () => 'up to your running-job limit' }

function cpuNote(r) {
  const c = r.cpu.best
  if (!c) return 'No limit data yet.'
  if (c.can > 0) {
    const u = r.cpu.qos?.use.cpus, cap = r.cpu.qos?.caps.cpu_pu
    return `on ${c.qos}, ${(WHY[c.limiting] ?? WHY.cluster)(c, r.cpu.qos)}${u && cap ? `. ${u} of ${cap} in use` : ''}`
  }
  if (c.head === 0) return `You are at your ${c.qos} limit. Wait for a job to finish.`
  return 'The cluster has no free cores. A new job would wait in the queue.'
}
function gpuNote(r, v) {
  const g = r.gpu.best
  if (!g) return 'No limit data yet.'
  if (g.can_total > 0) {
    let left = g.can_total  // the number above is capped by my limit, so is the breakdown
    const what = g.items.filter((i) => i.can > 0).map((i) => { const n = Math.min(i.can, left); left -= n; return n ? `${n}${NB}${i.label.replace(/^MIG .*/, 'MIG')}` : '' }).filter(Boolean).join(', ')
    const rest = g.head != null && g.head > g.can_total ? `. Your limit allows ${g.head - g.can_total} more, none free` : ''
    return `${what} on ${g.qos}${rest}`
  }
  const parts = []
  if (r.gpu.used >= r.gpu.scale) parts.push(`you hold all ${r.gpu.scale} GPUs your limit allows`)
  if (!r.gpu.blk && g.items.every((i) => i.free === 0)) parts.push(v.cluster?.gpuTotal ? `all ${v.cluster.gpuTotal} GPUs on the cluster are busy` : 'no GPU is free')
  if (!parts.length) return g.head === 0 ? `You are at your ${g.qos} limit. Wait for a job to finish.` : 'No GPU is free. A new GPU job would wait in the queue.'
  const t = parts.join(', and ')
  return t.charAt(0).toUpperCase() + t.slice(1) + '.'
}
function memNote(r) {
  const m = r.mem
  return m.cores > 0 ? `With ${plural(m.cores, 'core')} at the default ${(DEF_MEM_PER_CPU_MB / 1024).toFixed(1)}${NB}GB per core. Ask for more per core if you need it.` : 'No cores can start, so no memory can either.'
}

function hbar(label, scale, used, can, blk, near) {
  const f = (x) => `${(100 * x / scale).toFixed(2)}%`
  const txt = `${label}: ${used} in use, ${can} can start now, ${blk} allowed but blocked, out of ${scale}`
  return `<div class="hbar" role="img" aria-label="${esc(txt)}" style="--u:${f(used)};--c:${f(can)};--b:${f(blk)}"><i class="s used ${near ? 'near' : ''}"></i><i class="s can"></i><i class="s blk"></i></div>`
}
function hrow(k, label, big, unit, bar, note, nearNote) {
  return `<div class="hrow" data-k="h-${k}"><div class="hrow-h"><h3 class="lbl">${esc(label)}</h3><span class="big" data-t>${esc(big)}<small>${esc(unit)}</small></span></div>${bar}<p class="note ${nearNote ? 'near' : ''}" data-t>${esc(note)}</p></div>`
}

function canStart(v) {
  const r = headroom(v)
  const head = '<h2>Can start now</h2>'
  if (!r) return `<section data-k="can">${head}<p class="empty">Your limits load on the first poll. This takes a few seconds.</p></section>`
  const nearCpu = r.cpu.best && r.cpu.best.head === 0 || r.cpu.used / r.cpu.scale >= NEAR
  const nearGpu = r.gpu.best && r.gpu.best.head === 0 || r.gpu.used / r.gpu.scale >= NEAR
  const mem = r.mem.can ? (r.mem.can / 1024) : 0
  const memBig = mem >= 1000 ? (mem / 1024).toFixed(1) : String(Math.round(mem))
  const memUnit = mem >= 1000 ? 'TB' : 'GB'
  return `<section data-k="can">${head}
${hrow('cpu', 'CPU', String(r.cpu.can), r.cpu.can === 1 ? 'core' : 'cores', hbar('CPU cores', r.cpu.scale, r.cpu.used, r.cpu.can, r.cpu.blk, nearCpu), cpuNote(r), nearCpu && r.cpu.can === 0)}
${hrow('gpu', 'GPU', String(r.gpu.can), r.gpu.can === 1 ? 'GPU' : 'GPUs', hbar('GPUs', r.gpu.scale, r.gpu.used, r.gpu.can, r.gpu.blk, nearGpu), gpuNote(r, v), nearGpu && r.gpu.can === 0)}
${hrow('mem', 'Memory', memBig, memUnit, hbar('Memory', r.mem.scale, r.mem.used, r.mem.can, r.mem.blk, false), memNote(r), false)}
<p class="note key" aria-hidden="true"><span><i class="k-used"></i>In use</span><span><i class="k-can"></i>Can start now</span><span><i class="k-blk"></i>Blocked</span></p></section>`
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
  if (r.gpu.can > 0) return `A 1-GPU job would start now on ${r.gpu.best.qos}.`
  if (r.cpu.can > 0) return `A job with up to ${plural(r.cpu.can, 'core')} would start now on ${r.cpu.best.qos}.`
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
  return `<section data-k="qos"><h2>By time limit</h2><p class="note">The scheduler picks the QOS from the time limit you ask for. Rows show what you have used against each limit.</p>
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
  const sections = hasData || v.conn === 'live' ? { can: canStart(v), jobs: myJobs(v, ui, now), qos: byLimit(v), cluster: cluster(v, h, ui) } : null
  const wrap = (html) => `<div class="wrap ${stale ? 'stale' : ''}" data-k="wrap">${html}</div>`
  const body = sections
    ? ui.web
      ? `<div class="cols"><div class="col">${sections.can}${sections.jobs}</div><div class="col">${sections.qos}${sections.cluster}</div></div>`
      : `${sections.can}${sections.jobs}${sections.qos}${sections.cluster}`
    : ''
  return `${header(v, ui, now)}${settings(v, ui)}${notice(v)}${body ? wrap(body) : ''}${footer(v, ui)}`
}
