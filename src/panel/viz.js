// Adroit 0.8 "Machine room": the body of the panel and the web page. Pictures carry the meaning; text is labels, one number per chart,
// and title= tooltips for the details. Hand-made SVG/CSS, no libraries. Accent (orange) means "you / what you can start"; everything
// else is neutral ink. Layout and colours live in panel.css.
import { esc, parseLimit, span, dur, headroom, askText, waiting, memMb, DEF_MEM_PER_CPU_MB } from './render.js'

const short = (sec) => { sec = Math.max(0, Math.round(sec)); return sec < 90 ? `${sec}\u00a0s` : sec < 5400 ? `${Math.round(sec / 60)}\u00a0min` : sec < 129600 ? `${Math.round(sec / 3600)}\u00a0h` : `${Math.round(sec / 86400)}\u00a0d` }

const sum = (a) => a.reduce((x, y) => x + y, 0)
const shortNode = (n) => n.replace(/^adroit-/, '')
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
function nodeTip(n, c, me) {
  const who = (n.users ?? []).map((u) => `${u[0] === me ? 'you' : u[0]} ${u[1]} cores${u[2] ? `, ${u[2]} GPU` : ''}`).join('; ')
  const gb = (mb) => `${Math.round(mb / 1024)} GB`
  return `${n.name}${n.bad ? ` (${n.state}, not usable)` : ''}\n${c.free} of ${n.cpuTotal} cores free${c.noMem ? `, ${c.noMem} more idle but without memory` : ''}${c.free ? `\nOne job here could use up to ${c.free} cores (memory included)` : ''}\n${gb(Math.max(0, n.memTotal - n.memAlloc))} of ${gb(n.memTotal)} memory free${who ? `\nRunning: ${who}` : ''}`
}
function nodeBlock(n, v, cols = 8) {
  const c = nodeCells(n, v.user)
  const rows = Math.ceil(n.cpuTotal / cols), cs = 10, gp = 2
  const W = cols * (cs + gp) - gp, H = rows * (cs + gp) - gp
  const rects = c.cells.map((k, i) => `<rect class="c-${k}" x="${(i % cols) * (cs + gp)}" y="${Math.floor(i / cols) * (cs + gp)}" width="${cs}" height="${cs}" rx="2"/>`).join('')
  return `<div class="nb ${n.bad ? 'bad' : ''}" title="${esc(nodeTip(n, c, v.user))}"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(nodeTip(n, c, v.user).replace(/\n/g, '. '))}">${rects}</svg>
<div class="nl"><span translate="no">${esc(shortNode(n.name))}</span><b class="num">${n.bad ? '–' : c.free}</b></div></div>`
}
const nodeSort = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })
export const legend = (items) => `<div class="lg">${items.map(([cls, t]) => `<span><i class="sw ${cls}"></i>${esc(t)}</span>`).join('')}</div>`

/** Compact, muted third block: the class partition (shares nodes with all; its rules are not confirmed, so it is never counted in my numbers). */
function classBlock(v) {
  const p = (v.parts ?? []).find((x) => x.name === 'class')
  if (!p) return ''
  const used = Math.round((100 * p.cpuAlloc) / Math.max(1, p.cpuTotal))
  const tip = `class partition: ${p.cpuIdle} of ${p.cpuTotal} cores idle on ${p.nodes} nodes.\nIt uses the same machines as all and is meant for courses; its rules are not confirmed, so these cores are not counted in your numbers.`
  return `<div class="cls" title="${esc(tip)}"><div class="cl-h"><span>class <em>(rules unconfirmed)</em></span><b class="num">${p.cpuIdle} free</b></div><div class="cl-b" role="img" aria-label="${esc(`class: ${p.cpuIdle} of ${p.cpuTotal} cores free`)}"><i style="width:${used}%"></i></div></div>`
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
function bullet(cap, used, can, free, title) {
  const scale = Math.max(1, cap ?? used + can)
  const p = (x) => Math.min(100, (100 * x) / scale)
  return `<div class="bl" role="img" aria-label="${esc(title)}" title="${esc(title)}"><i class="u" style="width:${p(used)}%"></i><i class="cn" style="left:${p(used)}%;width:${p(Math.min(can, Math.max(0, scale - used)))}%"></i>${free != null && used + free < scale ? `<i class="tk" style="left:${p(used + free)}%"></i>` : ''}</div>`
}
const BAND_NOTE = 'observed from jobs in the queue, not a published rule'
function hero(v, hr) {
  const c = hr?.cpu, g = hr?.gpu
  const gt = g ? g.types.filter((t) => t.can > 0).map((t) => resWord(t.label)) : []
  const ctip = c ? `Cores you can use now: ${c.can} = the smaller of ${c.free} idle cores in partition all and ${c.head ?? 'no cap'} left on your ${c.qos} limit${c.max_s ? ` (jobs up to ${span(c.max_s)}, ${BAND_NOTE})` : ''}.\nYou use ${c.used} of ${c.cap ?? 'no cap'} cores. Spread over many jobs and nodes this is available; one job fits on one node, at most ${c.node?.best ?? '?'} cores${c.node?.names?.length ? ` (${c.node.names.map(shortNode).join(', ')})` : ''}.` : ''
  const gtip = g ? `GPUs you can start now: ${g.can}${gt.length ? ` (${gt.join(', ')})` : ''}, ${g.qos} queue${g.max_s ? `, jobs up to ${span(g.max_s)} (${BAND_NOTE})` : ''}.\nYou use ${g.used} of ${g.cap ?? 'no cap'}; ${g.free} are free on the cluster.` : ''
  const glabel = gt.length ? gt.join(' / ') : g && g.free === 0 ? 'GPU · none free' : g && g.head === 0 ? 'GPU · at your limit' : 'GPU'
  return `<div class="hero"><div class="hb" title="${esc(ctip)}"><b class="big num ${c && c.can ? 'go' : 'no'}">${c ? c.can : '–'}</b><span class="hl">cores you can use now</span>${c ? bullet(c.cap, c.used, c.can, c.free, `${c.used} of ${c.cap ?? '∞'} used, ${c.can} can start`) : ''}</div>
<div class="hb" title="${esc(gtip)}"><b class="big num ${g && g.can ? 'go' : 'no'}">${g ? g.can : '–'}</b><span class="hl">${esc(glabel)}</span>${g ? bullet(g.cap, g.used, g.can, g.free, `${g.used} of ${g.cap ?? '∞'} used, ${g.can} can start`) : ''}</div></div>`
}
function limitRows(v) {
  const L = v.limits
  if (!L) return []
  const canBy = Object.fromEntries(L.can.map((c) => [c.qos, c]))
  return L.qos.filter((q) => (q.gpu ? q.caps.gpu_pu : q.caps.cpu_pu) != null).map((q) => {
    const cap = q.gpu ? q.caps.gpu_pu : q.caps.cpu_pu, used = q.gpu ? q.use.gpus : q.use.cpus, c = canBy[q.name]
    const can = q.gpu ? c?.can_total ?? 0 : c?.can ?? 0
    const free = q.gpu ? (c?.items ?? []).reduce((a, i) => a + i.free, 0) : c?.free ?? null
    return { name: q.name, cap, used, can: Math.min(can, Math.max(0, cap - used)), free, band: q.band, unit: q.gpu ? 'GPUs' : 'cores', c: q.caps }
  })
}
const limTip = (r) => `${r.name}: you use ${r.used} of ${r.cap} ${r.unit}; you can start ${r.can} more now; ${r.free ?? '?'} free on the cluster.${r.c.cpu_job != null ? `\nAt most ${r.c.cpu_job} cores per job.` : ''}${r.c.jobs_pu != null ? `\nUp to ${r.c.jobs_pu} running jobs.` : ''}${r.band ? `\nJobs seen here run from ${span(r.band.min_s)} to ${span(r.band.max_s)} (${BAND_NOTE}).` : ''}`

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

function jobsGantt(v, now) {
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
const plural = (n, one, many = one + 's') => `${n}\u00a0${n === 1 ? one : many}`
/** Queue: one bar per resource, in cores or GPUs. The solid part is the capacity, running (blue) + free (aqua) = the total, closed by a tick labelled with it (448 total).
 *  Waiting is demand beyond the capacity, drawn after the tick as a hatched amber extension (solid amber = ahead of a new job, hatched = blocked by its own limit or a dependency);
 *  an extension longer than the capacity is clipped and the rest is a "+N". Jobs on hold and suspended jobs are only in the tooltip. CPU has its own scale, GPU rows share one. */
function queueBars(v, freeCores) {
  const q = v.queue
  if (!q) return ''
  const empty = (key, kind) => ({ key, kind, unit: kind === 'cpu' ? 'cores' : 'GPUs', ...Object.fromEntries(['run', 'wait', 'limit', 'dep', 'other', 'held', 'susp'].map((k) => [k, { n: 0, u: 0 }])) })
  const byKey = Object.fromEntries(q.rows.map((r) => [r.key, r]))
  const gpu = Object.fromEntries(v.gpus.map((g) => [g.label, g]))
  const list = [byKey.CPU ?? empty('CPU', 'cpu'), ...v.gpus.map((g) => byKey[g.label] ?? empty(g.label, 'gpu')), ...(byKey.GPU ? [byKey.GPU] : [])]
  const all = list.map((r) => {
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
function bars(list, me, max, tipOf, valOf) {
  return list.map((x) => `<div class="ur ${x.u === me ? 'me' : ''}" title="${esc(tipOf(x))}"><span class="ul" translate="no">${esc(x.u === me ? 'you' : x.u)}</span><div class="ub"><i style="width:${(100 * valOf(x)) / max}%"></i></div><span class="un num">${valOf(x)}</span></div>`).join('')
}
function people(v, n) {
  const run = v.queue?.cpu_users ?? [], wait = v.queue?.users ?? []
  const pick = (list) => { const l = list.slice(0, n), m = list.find((x) => x.u === v.user); if (m && !l.includes(m)) l.push(m); return l }
  const a = pick(run), b = wait.slice(0, n)
  return `${a.length ? `<div class="us run"><div class="gk">cores running</div>${bars(a, v.user, Math.max(1, ...a.map((x) => x.cores)), (x) => `${x.u === v.user ? 'You' : x.u}: ${x.cores} cores in ${x.jobs} jobs on partition all`, (x) => x.cores)}</div>` : ''}
${b.length ? `<div class="us wait"><div class="gk">jobs waiting</div>${bars(b, v.user, Math.max(1, ...b.map((x) => x.jobs)), (x) => `${x.u === v.user ? 'You' : x.u}: ${askText(x)}${x.held ? `; ${x.held} more on hold` : ''}`, (x) => x.jobs)}</div>` : ''}`
}

// ------------------------------------------------------------------ last hour (server ring buffer)
const HOUR = 3600
/** Area chart of one trend series over the last hour. Gaps (nobody was watching, so nothing was polled) stay gaps. Hover bins are 1/30 of the window. The window is the hour, or less while the server has not collected an hour yet. */
export function area(trend, key, now, { max, win = HOUR, fmt = (x) => `${Math.round(x)}`, cls = '' } = {}) {
  const t0 = now / 1000 - win
  const pts = trend ? trend.t.map((t, i) => [t, trend[key][i]]).filter(([t, y]) => t >= t0 && typeof y === 'number') : []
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
function lastHour(v, now, freeAll) {
  const c = v.cluster, T = v.trend
  const have = haveSpan(T, now), win = Math.max(300, have)
  const ch = (label, value, body) => `<div class="mc"><div class="mh"><span>${esc(label)}</span><b class="num">${value}</b></div>${body}</div>`
  return `<div class="mini">${ch('free cores', freeAll, area(T, 'free', now, { win, cls: 'free', fmt: (x) => `${Math.round(x)} cores free in partition all` }))}
${ch('waiting jobs', v.queue ? v.queue.waiting : '–', area(T, 'wait', now, { win, cls: 'wait', fmt: (x) => `${Math.round(x)} jobs waiting` }))}
${ch('busy GPUs', c?.gpuTotal ? c.gpuUsed : '–', area(T, 'gpu', now, { win, cls: 'run', max: c?.gpuTotal || undefined, fmt: (x) => `${Math.round(x)} GPUs busy` }))}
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


export function machineRoom(v, ui, now) {
  setCtx(ui, 'cluster')
  const hr = headroom(v), web = !!ui.web
  const allNodes = v.nodeList.filter((n) => n.partitions.split(',').includes('all')).sort(nodeSort)
  const gpuOnly = v.nodeList.filter((n) => n.partitions.split(',').includes('gpu') && !n.partitions.split(',').includes('all') && !n.bad)
  const up = allNodes.filter((n) => !n.bad)
  const freeAll = sum(up.map((n) => Math.max(0, n.cpuTotal - n.cpuAlloc)))
  const gpuNodeIdle = sum(gpuOnly.map((n) => Math.max(0, n.cpuTotal - n.cpuAlloc)))
  const canBy = Object.fromEntries((hr?.gpu?.types ?? []).map((t) => [t.label, t.can]))
  const gpus = v.gpus.map((g) => gpuGroup(g, v, canBy[g.label] ?? 0)).join('')
  const map = sec('map', 'Cores', allNodes.length ? `${freeAll} free` : '', `<div class="nmap">${allNodes.map((n) => nodeBlock(n, v)).join('')}</div>${legend([['c-m', 'yours'], ['c-o1', 'others'], ['c-f', 'free'], ['c-b', 'no memory']])}${classBlock(v)}`, 'Idle cores in partition all')
  const gnote = gpuNodeIdle ? `<div class="gnote" title="The GPU nodes' CPU cores can only be used together with a GPU, so they are not counted in your cores.">GPU nodes: ${gpuNodeIdle} idle CPU cores, usable only with a GPU</div>` : ''
  const wall = v.gpus.length ? sec('wall', 'GPUs', `${sum(v.gpus.map((g) => g.free))} free`, `<div class="wall">${gpus}</div>${legend([['t-m', 'yours'], ['t-o', 'busy'], ['t-f', 'free'], ['t-fc', 'you can start']])}${gnote}`, 'Free GPUs of all types') : ''
  const nRun = v.jobs.filter((j) => j.state === 'RUNNING').length, nWait = v.jobs.filter((j) => j.state === 'PENDING').length
  const jobs = sec('jobs', 'Your jobs', '', jobsGantt(v, now), '', nRun + nWait ? `${nRun} running, ${nWait} waiting` : 'none running')
  const cpuRow = v.queue?.rows.find((r) => r.key === 'CPU')
  const queue = v.queue ? sec('queue', 'Queue', cpuRow ? `${plural(cpuRow.wait.u, 'core')} ahead` : '', queueBars(v, freeAll), 'Cores waiting for the cluster (not blocked by a limit or dependency, not on hold): ahead of a new CPU job') : ''
  const ppl = v.queue ? sec('people', 'People', '', people(v, web ? 8 : 5), '', v.queue.cpu_users?.[0] ? `top ${v.queue.cpu_users[0].u === v.user ? 'you' : v.queue.cpu_users[0].u} ${v.queue.cpu_users[0].cores} cores` : 'nobody running') : ''
  const lim = limitRows(v)
  const limits = lim.length ? sec('lim', 'Your limits', '', `<div class="lm">${lim.map((r) => `<div class="lr" title="${esc(limTip(r))}"><span class="ln" translate="no">${esc(r.name)}</span>${bullet(r.cap, r.used, r.can, r.free, limTip(r))}<span class="lv num">${r.used}/${r.cap}</span></div>`).join('')}${legend([['u', 'used'], ['cn', 'can start'], ['tk', 'cluster free']])}</div>`, '', (() => { const near = lim.filter((r) => r.cap > 0 && r.used / r.cap >= 0.8); return near.length ? near.map((r) => `${r.name} ${r.used}/${r.cap}`).join(', ') + ' near' : 'nothing near a limit' })()) : ''
  const have = haveSpan(v.trend, now)
  const hour = sec('hour', 'Last hour', have < 3300 ? `${Math.max(1, Math.round(have / 60))} min so far` : '', lastHour(v, now, freeAll), 'The server keeps the last hour while a page or panel is open', `${freeAll} free, ${v.queue ? v.queue.waiting : 0} waiting`)
  const h = hero(v, hr)
  if (!web) return `<div class="viz">${h}${map}${wall}${jobs}${queue}${ppl}${limits}${hour}</div>`
  return `<div class="viz va-cols"><div class="va-1">${h}${map}</div><div class="va-2">${wall}${jobs}${queue}${hour}</div><div class="va-3">${ppl}${limits}</div></div>`
}
