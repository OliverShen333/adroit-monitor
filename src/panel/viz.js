// Adroit 0.8 "Machine room": the body of the panel and the web page. Pictures carry the meaning; text is labels, one number per chart,
// and title= tooltips for the details. Hand-made SVG/CSS, no libraries. Accent (orange) means "you / what you can start"; everything
// else is neutral ink. Layout and colours live in panel.css.
import { esc, parseLimit, span, dur, headroom, askText, waiting, memMb, DEF_MEM_PER_CPU_MB } from './render.js'

const short = (sec) => { sec = Math.max(0, Math.round(sec)); return sec < 90 ? `${sec}\u00a0s` : sec < 5400 ? `${Math.round(sec / 60)}\u00a0min` : sec < 129600 ? `${Math.round(sec / 3600)}\u00a0h` : `${Math.round(sec / 86400)}\u00a0d` }

const sum = (a) => a.reduce((x, y) => x + y, 0)
export const shortNode = (n) => n.replace(/^adroit-/, '')
const resWord = (l) => l.replace('MIG 3g.20gb', 'MIG')

// ------------------------------------------------------------------ node map
/** One cell per core, in this order: mine, other users (two alternating greys), idle without memory, free. */
function nodeCells(n, me) {
  const total = n.cpuTotal, alloc = Math.max(0, Math.min(total, n.cpuAlloc))
  if (n.bad) return { cells: Array(total).fill('x'), free: 0, idle: 0, mine: 0, noMem: 0 }
  const idle = total - alloc, freeMem = Math.max(0, n.memTotal - n.memAlloc)
  const usable = Math.min(idle, Math.floor(freeMem / DEF_MEM_PER_CPU_MB))
  const cells = []
  const mine = Math.min(alloc, (n.users ?? []).filter((u) => u[0] === me).reduce((a, u) => a + u[1], 0))
  for (let i = 0; i < mine; i++) cells.push('m')
  let k = 0
  for (const u of n.users ?? []) { if (u[0] === me) continue; for (let i = 0; i < u[1] && cells.length < alloc; i++) cells.push(k % 2 ? 'o2' : 'o1'); k++ }
  while (cells.length < alloc) cells.push('o1')
  for (let i = 0; i < idle - usable; i++) cells.push('b')
  for (let i = 0; i < usable; i++) cells.push('f')
  return { cells, free: usable, idle, mine, noMem: idle - usable }
}
function nodeTip(n, c, me, div = 1024) {
  const who = (n.users ?? []).map((u) => `${u[0] === me ? 'you' : u[0]} ${u[1]} cores${u[2] ? `, ${u[2]} GPU` : ''}`).join('; ')
  const gb = (mb) => `${Math.round(mb / div)} GB`
  return `${n.name}${n.bad ? ` (${n.state}, not usable)` : ''}\n${c.free} of ${n.cpuTotal} cores free${c.noMem ? `, ${c.noMem} more idle but without memory` : ''}${c.free ? `\nOne job here could use up to ${c.free} cores (memory included)` : ''}\n${gb(Math.max(0, n.memTotal - n.memAlloc))} of ${gb(n.memTotal)} memory free${who ? `\nRunning: ${who}` : ''}`
}
/** One node as a block of core cells. opts: div (MB per GB in the hover), cls (extra class), tag (small marker after the name, with its own hover), sub (a line under the name). */
export function nodeBlock(n, v, cols = 8, opts = {}) {
  const c = nodeCells(n, v.user), tip = nodeTip(n, c, v.user, opts.div) + (opts.more ? `\n${opts.more}` : '')
  const rows = Math.ceil(n.cpuTotal / cols), cs = 10, gp = 2
  const W = cols * (cs + gp) - gp, H = rows * (cs + gp) - gp
  const rects = c.cells.map((k, i) => `<rect class="c-${k}" x="${(i % cols) * (cs + gp)}" y="${Math.floor(i / cols) * (cs + gp)}" width="${cs}" height="${cs}" rx="2"/>`).join('')
  return `<div class="nb ${n.bad ? 'bad' : ''} ${opts.cls ?? ''}" title="${esc(tip)}"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(tip.replace(/\n/g, '. '))}">${rects}</svg>
<div class="nl"><span translate="no">${esc(shortNode(n.name))}${opts.tag ? `<i class="ntag" title="${esc(opts.tagTip ?? '')}">${esc(opts.tag)}</i>` : ''}</span><b class="num">${n.bad ? '–' : c.free}</b></div>${opts.sub ? `<div class="nsub">${esc(opts.sub)}</div>` : ''}</div>`
}
export const nodeSort = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })
export const legend = (items) => `<div class="lg">${items.map(([cls, t]) => `<span><i class="sw ${cls}"></i>${esc(t)}</span>`).join('')}</div>`

export const CLASS_NOTE = 'Slurm accepts grad jobs here; Princeton policy not confirmed.'
/** Compact, muted third block: the class partition (shares nodes with all; its rules are not confirmed, so it is never counted in my numbers). */
function classBlock(v) {
  const nodes = (v.nodeList ?? []).filter((n) => { const ps = n.partitions.split(','); return ps.includes('class') && !ps.includes('all') && !n.bad })
  if (!nodes.length) return ''
  const shared = (v.nodeList ?? []).filter((n) => { const ps = n.partitions.split(','); return ps.includes('class') && ps.includes('all') })
  const total = sum(nodes.map((n) => n.cpuTotal)), alloc = sum(nodes.map((n) => n.cpuAlloc)), idle = Math.max(0, total - alloc)
  const tip = `class partition: ${idle} of ${total} cores idle on ${nodes.length} nodes that only class uses.\n${shared.length ? `${shared.map((n) => shortNode(n.name)).join(', ')} belong to both all and class; they are counted once, under Cores.\n` : ''}${CLASS_NOTE}\nThese cores are not in your numbers here; the Class tab has them.`
  return `<div class="cls" title="${esc(tip)}"><div class="cl-h"><span>class</span><b class="num">${idle} free</b></div><em class="cl-n">${CLASS_NOTE}</em><div class="cl-b" role="img" aria-label="${esc(`class: ${idle} of ${total} cores free`)}"><i style="width:${Math.round((100 * alloc) / Math.max(1, total))}%"></i></div></div>`
}

// ------------------------------------------------------------------ GPU wall
/** Tiles of one GPU type: mine first, then other users (longest time left first, so the next to finish sit beside the free ones), then free. */
function gpuTiles(g, me, canN) {
  const hs = g.holders ?? [], tiles = []
  const mine = hs.filter((h) => h.u === me), others = hs.filter((h) => h.u !== me).sort((a, b) => b.rem - a.rem)
  for (const h of [...mine, ...others]) for (let i = 0; i < h.g && tiles.length < g.used; i++) tiles.push({ k: h.u === me ? 'm' : 'o', tip: `${h.u === me ? 'You' : h.u}: ${dur(h.rem)} left of the time limit` })
  while (tiles.length < g.used) tiles.push({ k: 'o', tip: 'Busy (not available or owner unknown)' })
  for (let i = 0; tiles.length < g.total; i++) tiles.push({ k: i < canN ? 'fc' : 'f', tip: i < canN ? 'Free, and your limits allow it' : 'Free' })
  return tiles
}
function gpuGroup(g, v, canN) {
  const tiles = gpuTiles(g, v.user, canN)
  const cols = g.total >= 8 ? 4 : 2
  const tip = `${g.label}: ${g.free} of ${g.total} free${g.queue ? `, ${g.queue} jobs waiting for it` : ''}`
  return `<div class="gg" style="--cols:${cols}"><div class="gh" title="${esc(tip)}"><span translate="no">${esc(g.label)}</span><span class="gq" title="${g.queue} jobs waiting for ${esc(g.label)}">${g.queue ? `<svg viewBox="0 0 12 10" width="12" height="10" aria-hidden="true"><path d="M1 1.5h10M1 5h7M1 8.5h4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>${g.queue}` : ''}</span><b class="num">${g.free}</b></div>
<div class="gt">${tiles.map((t) => `<i class="t-${t.k}" role="img" aria-label="${esc(`${g.label}: ${t.tip}`)}" title="${esc(`${g.label}: ${t.tip}`)}"></i>`).join('')}</div></div>`
}

// ------------------------------------------------------------------ hero and limits
/** Bullet: my use (ink), what I can start (accent), the cap as the track, a tick where the cluster's free resources end. */
export function bullet(cap, used, can, free, title, hero = false) {
  const scale = Math.max(1, cap ?? used + can)
  const p = (x) => Math.min(100, (100 * x) / scale)
  return `<div class="bl ${hero ? 'hbar' : ''}" role="img" aria-label="${esc(title)}" title="${esc(title)}"><i class="u" style="width:${p(used)}%"></i><i class="cn" style="left:${p(used)}%;width:${p(Math.min(can, Math.max(0, scale - used)))}%"></i>${free != null && used + free < scale ? `<i class="tk" style="left:${p(used + free)}%"></i>` : ''}</div>`
}
const gbs = (b) => (b >= 1024 ** 4 ? `${(b / 1024 ** 4).toFixed(1)}\u00a0TB` : `${(b / 1024 ** 3).toFixed(b >= 1024 ** 3 * 100 ? 0 : 1)}\u00a0GB`)
const BAND_NOTE = 'observed from jobs in the queue, not a published rule'
/** One hero per tab: big "in use / your cap" (the per-user cap of the QOS that gives the most), then "+N can start now" = the smaller of what is free on the cluster and
 *  what is left on your per-user and group (GrpTRES) caps, or "+0 now: <reason>". The bar: in use (orange) and can start now (green) against the cap. */
function hero(v, hr, kind) {
  const gpu = kind === 'gpu', m = gpu ? hr?.gpu : hr?.cpu
  const gpuJobsCpu = sum(v.jobs.filter((j) => j.state === 'RUNNING' && j.gpus > 0).map((j) => j.cpus))
  const used = gpu ? v.myGpus : Math.max(0, v.myCpus - gpuJobsCpu), unit = gpu ? 'GPUs' : 'cores'
  let tip = '', cap = null, can = 0, reason = ''
  if (m) {
    can = m.can; cap = m.cap ?? used + can
    const lims = [['free on the cluster', m.free], [`left on your ${m.qos} limit`, m.head], ...(m.grp != null ? [['left on the QOS group cap', m.grp]] : [])].filter(([, x]) => x != null)
    const bind = lims.reduce((a, b) => (b[1] < a[1] ? b : a))
    const types = gpu ? m.types.filter((t) => t.can > 0).map((t) => resWord(t.label)) : []
    if (!can) reason = m.jobsHead === 0 ? 'you are at your running-job limit' : gpu && m.free === 0 ? 'all GPUs busy' : !gpu && m.free === 0 ? 'no idle cores' : m.head === 0 ? `at your ${m.qos} limit` : m.grp === 0 ? 'the QOS group cap is used up' : 'nothing fits'
    tip = `In use now: ${used} ${unit} (your running ${gpu ? 'GPU jobs' : 'jobs without a GPU'}).\nYour cap: ${m.cap ?? 'none'} ${unit} per user on ${m.qos}${m.max_s ? ` (jobs up to ${span(m.max_s)}, ${BAND_NOTE})` : ''}.\nCan start now: ${can} = the smaller of ${lims.map(([n, x]) => `${x} ${n}`).join(' and ')}; ${bind[0]} binds.${gpu && types.length ? `\nFree types: ${types.join(', ')}.` : ''}${gpu ? '' : `\nOne job fits one node: at most ${m.node?.best ?? '?'} cores${m.node?.names?.length ? ` (${m.node.names.map(shortNode).join(', ')})` : ''}.`}`
  }
  return `<div class="hero one"><div class="hb" title="${esc(tip)}"><b class="big num ${m ? '' : 'no'}"><span class="hu">${m ? used : '–'}</span><span class="hs"> / ${m ? cap : '–'}</span><small>${unit}${m ? ` (${esc(m.qos)})` : ''}</small></b><span class="hl ${can ? 'cs' : ''}">${m ? (can ? `+${can} can start now` : `+0 now: ${reason}`) : 'no limits data yet'}</span>${m ? bullet(cap, used, can, m.free, `${used} in use, ${can} can start now, of ${cap}`, true) : ''}</div></div>`
}
function limitRows(v) {
  const L = v.limits
  if (!L) return []
  const canBy = Object.fromEntries(L.can.map((c) => [c.qos, c]))
  return L.qos.filter((q) => (q.gpu ? q.caps.gpu_pu : q.caps.cpu_pu) != null).map((q) => {
    const cap = q.gpu ? q.caps.gpu_pu : q.caps.cpu_pu, used = q.gpu ? q.use.gpus : q.use.cpus, c = canBy[q.name]
    const can = q.gpu ? c?.can_total ?? 0 : c?.can ?? 0
    const free = q.gpu ? (c?.items ?? []).reduce((a, i) => a + i.free, 0) : c?.free ?? null
    const grp = q.gpu ? q.caps.grp_gpu : q.caps.grp_cpu, grpUsed = q.gpu ? q.group.gpus : q.group.cpus
    return { name: q.name, cap, used, can: Math.min(can, Math.max(0, cap - used)), free, band: q.band, unit: q.gpu ? 'GPUs' : 'cores', c: q.caps, grp: grp ?? null, grpUsed, subs: q.use.submitted, subCap: q.caps.submit_pu }
  })
}
const limTip = (r) => `${r.name}: you use ${r.used} of ${r.cap} ${r.unit}; you can start ${r.can} more now; ${r.free ?? '?'} free on the cluster.${r.c.cpu_job != null ? `\nAt most ${r.c.cpu_job} cores per job.` : ''}${r.grp != null ? `\nQOS-wide group cap: everyone together may use ${r.grp} ${r.unit}; ${r.grpUsed} in use now, ${Math.max(0, r.grp - r.grpUsed)} left. That is counted in what you can start.` : ''}${r.c.jobs_pu != null ? `\nUp to ${r.c.jobs_pu} running jobs.` : ''}${r.subCap && r.subs / r.subCap >= 0.7 ? `\nSubmitted jobs ${r.subs} of ${r.subCap}: close to the submit limit.` : ''}${r.band ? `\nJobs seen here run from ${span(r.band.min_s)} to ${span(r.band.max_s)} (${BAND_NOTE}).` : ''}`

// ------------------------------------------------------------------ jobs timeline
function timeLeft(s) { return dur(Math.max(0, s)) }
/** What a job uses or asks for, on its row: one cell per core (up to 16), filled by the cores busy right now (running, from sstat) or dashed when only requested (waiting),
 *  then the numbers: "1.4 of 2 cores busy", GPUs, memory (used of requested when known). Orange: these are mine. */
function jobRes(j) {
  const run = j.state === 'RUNNING', cpus = Math.max(0, j.cpus), busy = run && typeof j.cpuBusy === 'number' ? j.cpuBusy : null
  const n = Math.min(16, cpus), cs = 6, gp = 2
  const cells = Array.from({ length: n }, (_, i) => {
    const f = busy === null ? 0 : Math.max(0, Math.min(1, busy - i)), x = i * (cs + gp)
    return `<rect class="${run ? 'jc' : 'jc q'}" x="${x}" y="0" width="${cs}" height="${cs}" rx="1.5"/>${f > 0 ? `<rect class="jf" x="${x}" y="${(cs * (1 - f)).toFixed(1)}" width="${cs}" height="${(cs * f).toFixed(1)}"/>` : ''}`
  }).join('')
  const cores = busy !== null ? `${Math.round(busy * 10) / 10} of ${cpus} cores busy` : `${cpus} core${cpus === 1 ? '' : 's'}${run ? '' : ' asked'}`
  const req = memMb(j.mem), gbs = (mb) => (mb >= 1024 ? `${+(mb / 1024).toFixed(mb >= 10240 ? 0 : 1)}` : `${Math.round(mb)} MB`)
  const mem = req ? (run && typeof j.memUsedMb === 'number' && j.memUsedMb > 0 ? `${gbs(j.memUsedMb)} of ${gbs(req)}${req >= 1024 ? ' GB' : ''}` : `${gbs(req)}${req >= 1024 ? ' GB' : ''}`) : ''
  const parts = [cores, j.gpus ? `${j.gpus} GPU${j.gpus === 1 ? '' : 's'}` : '', mem].filter(Boolean)
  const tip = `${run ? 'Uses' : 'Asks for'} ${cpus} cores${j.gpus ? `, ${j.gpus} GPU` : ''}${req ? `, ${gbs(req)}${req >= 1024 ? ' GB' : ''} memory` : ''}${busy !== null ? `.\nLive from sstat: ${Math.round(busy * 10) / 10} cores busy${typeof j.memUsedMb === 'number' && j.memUsedMb > 0 ? `, ${gbs(j.memUsedMb)}${j.memUsedMb >= 1024 ? ' GB' : ''} memory used` : ''}` : run ? '.\nNo live CPU figure yet (sstat has no sample)' : ''}`
  return `<div class="jres" title="${esc(tip)}">${n ? `<svg viewBox="0 0 ${n * (cs + gp) - gp} ${cs}" width="${n * (cs + gp) - gp}" height="${cs}" aria-hidden="true">${cells}</svg>` : ''}<span class="num">${esc(parts.join(' · '))}${cpus > 16 ? '' : ''}</span></div>`
}

export function jobsGantt(v, now) {
  const rows = (v.jobs ?? []).slice(0, 5).map((j) => {
    const lim = parseLimit(j.limit) ?? 3600
    if (j.state === 'RUNNING' && j.startMs) { const e = (now - j.startMs) / 1000; return { j, s: -e, e: lim - e, el: e, run: true } }
    const s = j.estAt ? Math.max(0, (j.estAt - now) / 1000) : 0
    return { j, s, e: s + lim, run: false, est: !!j.estAt }
  })
  const finished = (v.recent ?? []).filter((r) => r.endMs <= now && now - r.endMs < 86400000).slice(0, 4)
  if (!rows.length && !finished.length) return '<div class="gn gempty" title="No running, waiting or recently finished jobs">–</div>'
  let out = ''
  if (rows.length) {
    const lo = Math.min(0, ...rows.map((r) => r.s)), hi = Math.max(1, ...rows.map((r) => r.e)), W = hi - lo
    const x = (t) => (100 * (t - lo)) / W
    out += `<div class="gn" style="--now:${x(0)}%">${rows.map((r) => {
      const j = r.j, left = r.run ? `${timeLeft(r.e)} left` : r.est ? `starts in ${timeLeft(r.s)}` : 'start unknown'
      const what = `${j.qos}, ${j.cpus} cores${j.gpus ? `, ${j.gpus} GPU` : ''}, limit ${span(parseLimit(j.limit) ?? 0)}`
      const tip = `${j.name} (${what})\n${r.run ? `Ran ${dur(r.el)}, ${left}.` : `${waiting(j, v.limits?.blocked)}.${r.est ? ` Slurm estimates it ${left}.` : ' Slurm has no start estimate yet.'}`}`
      return `<div class="gr" title="${esc(tip)}"><div class="gl"><span translate="no">${esc(j.name)}</span><em class="num">${esc(left)}</em></div>${jobRes(j)}<div class="gb"><i class="${r.run ? 'run' : 'pend'}" style="left:${x(r.s)}%;width:${Math.max(1, x(r.e) - x(r.s))}%"></i>${r.run ? `<i class="el" style="left:${x(r.s)}%;width:${x(0) - x(r.s)}%"></i>` : ''}</div></div>`
    }).join('')}</div>`
  }
  if (finished.length) {
    const DAY = 86400000
    out += `<div class="gn fin"><div class="gk">${plural(finished.length, 'job')} finished in the last 24 h</div>${finished.map((r) => {
      const ok = r.state === 'COMPLETED', x1 = 100 * (1 - (now - r.endMs) / DAY), w = Math.max(1.2, (100 * r.elapsedS * 1000) / DAY)
      const word = ok ? 'completed' : r.state.toLowerCase().replace(/_/g, ' ')
      const tip = `${r.name}: ${word} after ${dur(r.elapsedS)}, ended ${dur((now - r.endMs) / 1000)} ago (${r.cpus} cores${r.gpus ? `, ${r.gpus} GPU` : ''})`
      return `<div class="gr" title="${esc(tip)}"><div class="gl"><span translate="no">${esc(r.name)}</span><em class="num">${esc(word)}, ${short(now / 1000 - r.endMs / 1000)} ago</em></div><div class="gb sm"><i class="${ok ? 'done' : 'bad'}" style="left:${Math.max(0, x1 - w)}%;width:${w}%"></i></div></div>`
    }).join('')}</div>`
  }
  return out
}

// ------------------------------------------------------------------ queue and people
const QLABEL = { CPU: 'CPU cores', GPU: 'any GPU type' }
const qLabel = (r) => QLABEL[r.key] ?? `${resWord(r.key)} GPUs`
export const plural = (n, one, many = one + 's') => `${n}\u00a0${n === 1 ? one : many}`
/** Queue: one bar per resource, in cores or GPUs. The solid part is the capacity, running (blue) + free (aqua) = the total, closed by a tick labelled with it (448 total).
 *  Waiting is demand beyond the capacity, drawn after the tick as a hatched amber extension (solid amber = ahead of a new job, hatched = blocked by its own limit or a dependency);
 *  an extension longer than the capacity is clipped and the rest is a "+N". Jobs on hold and suspended jobs are only in the tooltip. CPU has its own scale, GPU rows share one. */
function queueBars(v, freeCores, only) {
  const q = v.queue
  if (!q) return ''
  const empty = (key, kind) => ({ key, kind, unit: kind === 'cpu' ? 'cores' : 'GPUs', ...Object.fromEntries(['run', 'wait', 'limit', 'dep', 'other', 'held', 'susp'].map((k) => [k, { n: 0, u: 0 }])) })
  const byKey = Object.fromEntries(q.rows.map((r) => [r.key, r]))
  const gpu = Object.fromEntries(v.gpus.map((g) => [g.label, g]))
  const list = [byKey.CPU ?? empty('CPU', 'cpu'), ...v.gpus.map((g) => byKey[g.label] ?? empty(g.label, 'gpu')), ...(byKey.GPU ? [byKey.GPU] : [])]
  const all = list.filter((r) => !only || r.kind === only).map((r) => {
    const wait = r.wait.u + r.limit.u + r.dep.u + r.other.u
    const cap = r.cap ?? (r.key === 'GPU' ? null : r.kind === 'cpu' ? { run: r.run.u, free: freeCores, total: r.run.u + freeCores } : gpu[r.key] ? { run: gpu[r.key].used, free: gpu[r.key].free, total: gpu[r.key].total } : { run: r.run.u, free: 0, total: r.run.u })
    const total = cap?.total ?? 0, ext = Math.min(wait, total || wait)
    return { r, cap, wait, total, ext, ahead: r.wait.u, span: total + ext }
  }).filter((x) => x.span > 0 || x.r.held.u > 0)
  const maxBy = { cpu: Math.max(1, ...all.filter((x) => x.r.kind === 'cpu').map((x) => x.span)), gpu: Math.max(1, ...all.filter((x) => x.r.kind === 'gpu').map((x) => x.span)) }   // cores and GPUs never share a scale
  const anyGpu = all.find((x) => x.r.key === 'GPU')
  const mineBy = {}
  for (const m of q.mine ?? []) mineBy[m.kind === 'cpu' ? 'CPU' : m.res] = m
  const seg = (cls, u, scale, label, style = '') => (u > 0 ? `<i class="${cls}" style="flex:${u};${style}" title="${esc(label)}">${(100 * u) / scale >= 7 ? `<em class="num">${u}</em>` : ''}</i>` : '')
  return `<div class="qs">${all.map((x) => {
    const { r, cap } = x, scale = maxBy[r.kind], u = r.unit, n = (g) => plural(g.n, 'job')
    const ahead = x.ahead + (r.kind === 'gpu' && r.key !== 'GPU' && anyGpu ? anyGpu.ahead : 0), m = mineBy[r.key]
    const blocked = r.limit.u + r.dep.u + r.other.u, clip = x.wait - x.ext
    const tip = `${qLabel(r)}${cap ? `: ${cap.total} ${u} in all` : ''}\n${cap ? `${cap.run} ${u} running${r.run.n ? ` in ${n(r.run)}` : ''}, ${cap.free} free\n` : ''}${x.wait} ${u} waiting on top of that, in ${plural(r.wait.n + r.limit.n + r.dep.n + r.other.n, 'job')}: ${x.ahead} ahead of a new job (${n(r.wait)})${r.kind === 'gpu' && r.key !== 'GPU' && anyGpu && anyGpu.ahead ? `, plus ${anyGpu.ahead} ${u} asking for any GPU type` : ''}; ${blocked} blocked: ${r.limit.u} by their own limit (${n(r.limit)}), ${r.dep.u} by a dependency (${n(r.dep)})${r.other.u ? `, ${r.other.u} for other reasons (${n(r.other)})` : ''}\n${r.held.u} ${u} more on hold in ${n(r.held)}${r.susp.n ? `\n${r.susp.u} ${u} in ${plural(r.susp.n, 'suspended job')} (not running)` : ''}${m ? `\nYour job is ${m.pos ? `#${m.pos} of ${m.of} in line` : 'waiting at a limit'}` : ''}`
    const pAhead = x.wait ? Math.round((100 * x.ahead) / x.wait) : 100
    const capHtml = cap ? `<div class="qc" style="flex:${x.total}">${seg('q-run', cap.run, scale, `${cap.run} ${u} running`)}${seg('q-free', cap.free, scale, `${cap.free} ${u} free now`)}<u class="qt"><s class="num">${cap.total} total</s></u></div>` : ''
    const ext = x.ext ? `<div class="qe" style="flex:${x.ext}">${seg('q-wait', x.ext, scale, `${x.wait} ${u} waiting, ${x.ahead} of them ahead of a new job`, `--ahead:${pAhead}%`)}${clip > 0 ? `<b class="num" title="${esc(`${clip} ${u} more waiting than fits here`)}">+${clip}</b>` : ''}</div>` : ''
    return `<div class="qr" title="${esc(tip)}"><span class="ql" translate="no">${esc(qLabel(r))}</span><div class="qb" style="width:${(100 * x.span) / scale}%">${capHtml}${ext}</div>${m ? '<b class="me-dot"></b>' : '<span></span>'}</div>`
  }).join('')}${legend([['q-run', 'running'], ['q-free', 'free'], ['q-wait', 'waiting (beyond the total)']])}</div>`
}
export function bars(list, me, max, tipOf, valOf) {
  return list.map((x) => `<div class="ur ${x.u === me ? 'me' : ''}" title="${esc(tipOf(x))}"><span class="ul" translate="no">${esc(x.u === me ? 'you' : x.u)}</span><div class="ub"><i style="width:${(100 * valOf(x)) / max}%"></i></div><span class="un num">${valOf(x)}</span></div>`).join('')
}
/** CPU tab: cores running and CPU jobs waiting. GPU tab: GPUs held (from the GPU holders) and users waiting for GPUs. */
function people(v, n, kind) {
  const pick = (list) => { const l = list.slice(0, n), m = list.find((x) => x.u === v.user); if (m && !l.includes(m)) l.push(m); return l }
  const section = (cls, label, list, tipOf, valOf) => (list.length ? `<div class="us ${cls}"><div class="gk">${label}</div>${bars(list, v.user, Math.max(1, ...list.map(valOf)), tipOf, valOf)}</div>` : '')
  const waiting = v.queue?.users ?? []
  if (kind === 'gpu') {
    const held = {}
    for (const g of v.gpus) for (const h of g.holders ?? []) { const x = (held[h.u] ??= { u: h.u, gpus: 0, jobs: 0, types: new Set() }); x.gpus += h.g; x.jobs++; x.types.add(g.label) }
    const holders = pick(Object.values(held).sort((a, b) => b.gpus - a.gpus || a.u.localeCompare(b.u)))
    return `${section('run', 'GPUs held', holders, (x) => `${x.u === v.user ? 'You' : x.u}: ${x.gpus} GPUs in ${plural(x.jobs, 'job')} (${[...x.types].map(resWord).join(', ')})`, (x) => x.gpus)}
${section('wait', 'jobs waiting for GPUs', waiting.filter((x) => x.gpus > 0).slice(0, n), (x) => `${x.u === v.user ? 'You' : x.u}: ${askText(x)}${x.held ? `; ${x.held} more on hold` : ''}`, (x) => x.jobs)}`
  }
  return `${section('run', 'cores running', pick(v.queue?.cpu_users ?? []), (x) => `${x.u === v.user ? 'You' : x.u}: ${x.cores} cores in ${x.jobs} jobs on partition all`, (x) => x.cores)}
${section('wait', 'CPU jobs waiting', waiting.filter((x) => !x.gpus).slice(0, n), (x) => `${x.u === v.user ? 'You' : x.u}: ${askText(x)}${x.held ? `; ${x.held} more on hold` : ''}`, (x) => x.jobs)}`
}

// ------------------------------------------------------------------ last hour (server ring buffer)
const HOUR = 3600
/** Area chart of one trend series over the last hour. Gaps (nobody was watching, so nothing was polled) stay gaps. Hover bins are 1/30 of the window. The window is the hour, or less while the server has not collected an hour yet. */
export function area(trend, key, now, { max, win = HOUR, fmt = (x) => `${Math.round(x)}`, cls = '' } = {}) {
  const t0 = now / 1000 - win
  const pts = trend && trend[key] ? trend.t.map((t, i) => [t, trend[key][i]]).filter(([t, y]) => t >= t0 && typeof y === 'number') : []
  if (pts.length < 4) return `<div class="ar empty" title="Collecting: the server keeps the last hour while a page or panel is open"></div>`
  const top = max ?? Math.max(1, ...pts.map((p) => p[1])) * 1.15
  const X = (t) => ((t - t0) / win) * 300, Y = (y) => 54 - 52 * Math.min(1, Math.max(0, y / top))
  const gap = (trend.step ?? 30) * 3.5
  let segs = [], cur = []
  for (const p of pts) { if (cur.length && p[0] - cur[cur.length - 1][0] > gap) { segs.push(cur); cur = [] } cur.push(p) }
  segs.push(cur)
  let line = '', fill = ''
  for (const s of segs) {
    if (s.length < 2) continue
    const d = s.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join('')
    line += d; fill += `${d}L${X(s[s.length - 1][0]).toFixed(1)},56L${X(s[0][0]).toFixed(1)},56Z`
  }
  const bins = []
  for (let k = 0; k < 30; k++) {
    const bw = win / 30, a = t0 + k * bw, inb = pts.filter((p) => p[0] >= a && p[0] < a + bw)
    if (!inb.length) continue
    bins.push(`<rect x="${(k * 10).toFixed(0)}" y="0" width="10" height="56"><title>${esc(fmt(sum(inb.map((p) => p[1])) / inb.length))} · ${Math.max(0, Math.round((now / 1000 - a - bw / 2) / 60))} min ago</title></rect>`)
  }
  return `<svg class="ar ${cls}" viewBox="0 0 300 56" preserveAspectRatio="none" role="img" aria-label="last hour, now ${esc(fmt(pts[pts.length - 1][1]))}"><path class="af" d="${fill}"/><path class="al" d="${line}" vector-effect="non-scaling-stroke"/>${bins.join('')}</svg>`
}
export const haveSpan = (T, now) => (T?.t?.length ? Math.min(HOUR, now / 1000 - T.t[0]) : 0)
function lastHour(v, now, freeAll, kind) {
  const c = v.cluster, T = v.trend
  const have = haveSpan(T, now), win = Math.max(300, have)
  const ch = (label, value, body) => `<div class="mc"><div class="mh"><span>${esc(label)}</span><b class="num">${value}</b></div>${body}</div>`
  if (kind === 'gpu') {
    const gw = v.queue ? sum(v.queue.rows.filter((r) => r.kind === 'gpu').map((r) => r.wait.n + r.limit.n + r.dep.n + r.other.n)) : '–'
    return `<div class="mini">${ch('busy GPUs', c?.gpuTotal ? c.gpuUsed : '–', area(T, 'gpu', now, { win, cls: 'run', max: c?.gpuTotal || undefined, fmt: (x) => `${Math.round(x)} GPUs busy` }))}
${ch('waiting GPU jobs', gw, area(T, 'gwait', now, { win, cls: 'wait', fmt: (x) => `${Math.round(x)} GPU jobs waiting` }))}</div>`
  }
  return `<div class="mini">${ch('free cores', freeAll, area(T, 'free', now, { win, cls: 'free', fmt: (x) => `${Math.round(x)} cores free in partition all` }))}
${ch('your cores', v.myCpus, area(T, 'mine', now, { win, cls: 'me', max: Math.max(4, ...(T?.mine ?? [0])) * 1.1, fmt: (x) => `${Math.round(x)} of your cores in use` }))}</div>`
}

// ------------------------------------------------------------------ the page body
/** Sections fold: the header is a button (aria-expanded) with a chevron; folded, the body is not drawn and the header carries a one-line summary instead of the number. State lives in ui.fold[view][key]. */
const CHEV = '<svg class="chev" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>'
let CTX = { ui: {}, view: 'cluster' }
export const setCtx = (ui, view) => { CTX = { ui, view } }
export const isFolded = (k) => !!CTX.ui?.fold?.[CTX.view]?.[k]
export const sec = (k, title, number, body, tip = '', summary = '') => {
  const folded = isFolded(k), shown = folded ? summary || number : number
  return `<section class="vs ${folded ? 'folded' : ''}" data-k="${k}"><div class="vt"><h2><button class="fold" data-act="fold" data-key="${k}" aria-expanded="${!folded}" title="${folded ? 'Unfold' : 'Fold'} ${esc(title)}">${CHEV}<span>${esc(title)}</span></button></h2>${shown ? `<span class="vn num" title="${esc(tip)}">${esc(shown)}</span>` : ''}</div>${folded ? '' : body}</section>`
}


/** The four views: cpu, gpu, class (Slurm) and agents. Old saved value "cluster" means cpu. */
export const VIEWS = ['cpu', 'gpu', 'class', 'reef', 'agents']
export const viewOf = (ui) => (VIEWS.includes(ui?.view) ? ui.view : 'cpu')

/** Disk quotas: bar of used against the soft limit, amber from 80 % (bytes or files). */
function storage(v) {
  const fs = v.storage?.fs ?? []
  if (!fs.length) return ''
  const row = (f) => {
    const pb = f.used / f.limit, pf = f.files_limit ? f.files_used / f.files_limit : 0, hot = Math.max(pb, pf) >= 0.8
    const tip = `${f.name} (${f.mount}): ${gbs(f.used)} of ${gbs(f.limit)} (hard limit ${gbs(f.max)})${f.files_limit ? `\nFiles: ${Math.round(f.files_used).toLocaleString()} of ${Math.round(f.files_limit).toLocaleString()}` : ''}${hot ? '\nAbove 80 % of the limit.' : ''}`
    return `<div class="st1" title="${esc(tip)}"><span translate="no">${esc(f.mount === '/scratch/network' ? 'scratch' : f.mount)}</span><div class="stb ${hot ? 'hot' : ''}" role="img" aria-label="${esc(tip.replace(/\n/g, '. '))}"><i style="width:${Math.min(100, 100 * pb)}%"></i><u></u></div><span class="num ${hot ? 'near' : ''}">${gbs(f.used)} of ${gbs(f.limit)}</span></div>`
  }
  const worst = fs.reduce((a, f) => (Math.max(f.used / f.limit, f.files_limit ? f.files_used / f.files_limit : 0) > Math.max(a.used / a.limit, a.files_limit ? a.files_used / a.files_limit : 0) ? f : a))
  const hotAny = fs.some((f) => Math.max(f.used / f.limit, f.files_limit ? f.files_used / f.files_limit : 0) >= 0.8)
  return sec('storage', 'Storage', hotAny ? 'near a limit' : '', `<div class="us">${fs.map(row).join('')}</div>`, 'checkquota, refreshed every 12 minutes', `${worst.mount === '/scratch/network' ? 'scratch' : worst.mount} ${Math.round((100 * worst.used) / worst.limit)} %${hotAny ? ', near a limit' : ''}`)
}

/** Maintenance (any reservation that has not ended): only drawn when there is one. */
function maintenance(v, now) {
  const rs = (v.reservations ?? []).filter((r) => !r.end || r.end * 1000 > now)
  if (!rs.length) return ''
  const when = (t) => (t ? new Date(t * 1000).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '?')
  return `<div class="maint" role="status" data-k="maint">${rs.map((r) => `<span title="${esc(`${r.name}: ${r.n} nodes (${r.nodes}), flags ${r.flags || 'none'}`)}"><b>${/MAINT/.test(r.flags) ? 'Maintenance' : 'Reservation'}</b> ${esc(r.name)}: ${when(r.start)} to ${when(r.end)}</span>`).join('')}<span class="mut">Jobs whose time limit crosses this window will wait until it ends.</span></div>`
}

export function machineRoom(v, ui, now) {
  const kind = viewOf(ui) === 'gpu' ? 'gpu' : 'cpu'
  setCtx(ui, kind)
  const hr = headroom(v), web = !!ui.web
  const allNodes = v.nodeList.filter((n) => n.partitions.split(',').includes('all')).sort(nodeSort)
  const gpuOnly = v.nodeList.filter((n) => n.partitions.split(',').includes('gpu') && !n.partitions.split(',').includes('all') && !n.bad)
  const up = allNodes.filter((n) => !n.bad)
  const freeAll = sum(up.map((n) => Math.max(0, n.cpuTotal - n.cpuAlloc)))
  const gpuNodeIdle = sum(gpuOnly.map((n) => Math.max(0, n.cpuTotal - n.cpuAlloc)))
  const mineJobs = v.jobs.filter((j) => (kind === 'gpu' ? j.gpus > 0 : !j.gpus)), mineRecent = (v.recent ?? []).filter((r) => (kind === 'gpu' ? r.gpus > 0 : !r.gpus))
  const nRun = mineJobs.filter((j) => j.state === 'RUNNING').length, nWait = mineJobs.filter((j) => j.state === 'PENDING').length
  const jobs = sec('jobs', kind === 'gpu' ? 'Your GPU jobs' : 'Your jobs', '', jobsGantt({ ...v, jobs: mineJobs, recent: mineRecent }, now), '', nRun + nWait ? `${nRun} running, ${nWait} waiting` : 'none running')
  const lim = limitRows(v).filter((r) => (kind === 'gpu') === r.name.startsWith('gpu'))
  const limits = lim.length ? sec('lim', 'Your limits', '', `<div class="lm">${lim.map((r) => `<div class="lr" title="${esc(limTip(r))}"><span class="ln" translate="no">${esc(r.name)}${r.subCap && r.subs / r.subCap >= 0.7 ? `<b class="warn" title="Submitted jobs ${r.subs} of ${r.subCap}">submit ${r.subs}/${r.subCap}</b>` : ''}</span><div class="lb">${bullet(r.cap, r.used, r.can, r.free, limTip(r))}${r.grp != null ? `<div class="gb2" role="img" aria-label="${esc(`group ${r.grpUsed} of ${r.grp} ${r.unit}`)}" title="${esc(`QOS-wide group cap: ${r.grpUsed} of ${r.grp} ${r.unit} in use by everyone`)}"><i style="width:${Math.min(100, (100 * r.grpUsed) / Math.max(1, r.grp))}%"></i><em class="num">group ${r.grpUsed}/${r.grp}</em></div>` : ''}</div><span class="lv num">${r.used}/${r.cap}</span></div>`).join('')}${legend([['u', 'used'], ['cn', 'can start'], ['tk', 'cluster free']])}</div>`, '', (() => { const near = lim.filter((r) => r.cap > 0 && r.used / r.cap >= 0.8); return near.length ? near.map((r) => `${r.name} ${r.used}/${r.cap}`).join(', ') + ' near' : 'nothing near a limit' })()) : ''
  const have = haveSpan(v.trend, now)
  const hourNote = have < 3300 ? `${Math.max(1, Math.round(have / 60))} min so far` : ''
  const h = maintenance(v, now) + hero(v, hr, kind)
  let page, side
  if (kind === 'cpu') {
    const map = sec('map', 'Cores', allNodes.length ? `${freeAll} free` : '', `<div class="nmap">${allNodes.map((n) => nodeBlock(n, v)).join('')}</div>${legend([['c-m', 'yours'], ['c-o1', 'others'], ['c-f', 'free'], ['c-b', 'no memory']])}${classBlock(v)}`, 'Idle cores in partition all')
    const cpuRow = v.queue?.rows.find((r) => r.key === 'CPU')
    const queue = v.queue ? sec('queue', 'Queue', cpuRow ? `${plural(cpuRow.wait.u, 'core')} ahead` : '', queueBars(v, freeAll, 'cpu'), 'Cores waiting for the cluster (not blocked by a limit or dependency, not on hold): ahead of a new CPU job') : ''
    const top = v.queue?.cpu_users?.[0]
    const ppl = v.queue ? sec('people', 'People', '', people(v, web ? 8 : 5, 'cpu'), '', top ? `top ${top.u === v.user ? 'you' : top.u} ${top.cores} cores` : 'nobody running') : ''
    const hour = sec('hour', 'Last hour', hourNote, lastHour(v, now, freeAll, 'cpu'), 'The server keeps the last hour while a page or panel is open', `${freeAll} free, you ${v.myCpus} cores`)
    page = { main: [h, map], mid: [jobs, queue, hour], side: [ppl, limits, storage(v)], order: [jobs, queue, ppl, limits, hour, storage(v)] }
  } else {
    const canBy = Object.fromEntries((hr?.gpu?.types ?? []).map((t) => [t.label, t.can]))
    const gnote = gpuNodeIdle ? `<div class="gnote" title="The GPU nodes' CPU cores can only be used together with a GPU, so they are not counted in your cores.">GPU nodes: ${gpuNodeIdle} idle CPU cores, usable only with a GPU</div>` : ''
    const wall = v.gpus.length ? sec('wall', 'GPUs', `${sum(v.gpus.map((g) => g.free))} free`, `<div class="wall">${v.gpus.map((g) => gpuGroup(g, v, canBy[g.label] ?? 0)).join('')}</div>${legend([['t-m', 'yours'], ['t-o', 'busy'], ['t-f', 'free'], ['t-fc', 'you can start']])}${gnote}`, 'Free GPUs of all types') : ''
    const gRows = (v.queue?.rows ?? []).filter((r) => r.kind === 'gpu')
    const ahead = sum(gRows.map((r) => r.wait.u))
    const queue = v.queue ? sec('queue', 'Queue', `${plural(ahead, 'GPU')} ahead`, queueBars(v, freeAll, 'gpu'), 'GPUs requested by jobs waiting for the cluster (not blocked by a limit or dependency, not on hold)') : ''
    const ppl = v.queue ? sec('people', 'People', '', people(v, web ? 8 : 5, 'gpu'), '', (() => { const h = {}; for (const g of v.gpus) for (const x of g.holders ?? []) h[x.u] = (h[x.u] ?? 0) + x.g; const t = Object.entries(h).sort((a, b) => b[1] - a[1])[0]; return t ? `top ${t[0] === v.user ? 'you' : t[0]} ${t[1]} GPUs` : 'no GPUs in use' })()) : ''
    const hour = sec('hour', 'Last hour', hourNote, lastHour(v, now, freeAll, 'gpu'), 'The server keeps the last hour while a page or panel is open', `${v.cluster?.gpuUsed ?? '–'} busy GPUs`)
    page = { main: [h, wall], mid: [jobs, queue, hour], side: [ppl, limits], order: [jobs, queue, ppl, limits, hour] }
  }
  if (!web) return `<div class="viz">${page.main.join('')}${page.order.join('')}</div>`
  return `<div class="viz va-cols"><div class="va-1">${page.main.join('')}</div><div class="va-2">${page.mid.join('')}</div><div class="va-3">${page.side.join('')}</div></div>`
}
