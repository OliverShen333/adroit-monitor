// Adroit 0.8 "Machine room": the body of the panel and the web page. Pictures carry the meaning; text is labels, one number per chart,
// and title= tooltips for the details. Hand-made SVG/CSS, no libraries. Accent (orange) means "you / what you can start"; everything
// else is neutral ink. Layout and colours live in panel.css.
import { esc, parseLimit, span, dur, headroom, askText, waiting, DEF_MEM_PER_CPU_MB } from './render.js'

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
  return `${n.name}${n.bad ? ` (${n.state}, not usable)` : ''}\n${c.free} of ${n.cpuTotal} cores free${c.noMem ? `, ${c.noMem} more idle but without memory` : ''}\n${gb(Math.max(0, n.memTotal - n.memAlloc))} of ${gb(n.memTotal)} memory free${who ? `\nRunning: ${who}` : ''}`
}
function nodeBlock(n, v, hr, cols = 8) {
  const c = nodeCells(n, v.user)
  const rows = Math.ceil(n.cpuTotal / cols), cs = 10, gp = 2
  const W = cols * (cs + gp) - gp, H = rows * (cs + gp) - gp
  const best = !n.bad && hr?.cpu?.can > 0 && (hr.cpu.node?.names ?? []).includes(n.name)
  const rects = c.cells.map((k, i) => `<rect class="c-${k}" x="${(i % cols) * (cs + gp)}" y="${Math.floor(i / cols) * (cs + gp)}" width="${cs}" height="${cs}" rx="2"/>`).join('')
  return `<div class="nb ${best ? 'best' : ''} ${n.bad ? 'bad' : ''}" title="${esc(nodeTip(n, c, v.user))}"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(nodeTip(n, c, v.user).replace(/\n/g, '. '))}">${rects}</svg>
<div class="nl"><span translate="no">${esc(shortNode(n.name))}</span><b class="num">${n.bad ? '–' : c.free}</b></div></div>`
}
const nodeSort = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })
const legend = (items) => `<div class="lg">${items.map(([cls, t]) => `<span><i class="sw ${cls}"></i>${esc(t)}</span>`).join('')}</div>`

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
  const ctip = c ? `Biggest CPU job you can start now: ${c.can} cores on one node${c.node?.names?.length ? ` (${c.node.names.map(shortNode).join(', ')})` : ''}, ${c.qos} queue${c.max_s ? `, jobs up to ${span(c.max_s)} (${BAND_NOTE})` : ''}.\nYou use ${c.used} of ${c.cap ?? 'no cap'} cores; the cluster has ${c.free} free in total, spread over nodes.` : ''
  const gtip = g ? `GPUs you can start now: ${g.can}${gt.length ? ` (${gt.join(', ')})` : ''}, ${g.qos} queue${g.max_s ? `, jobs up to ${span(g.max_s)} (${BAND_NOTE})` : ''}.\nYou use ${g.used} of ${g.cap ?? 'no cap'}; ${g.free} are free on the cluster.` : ''
  const glabel = gt.length ? gt.join(' / ') : g && g.free === 0 ? 'GPU · none free' : g && g.head === 0 ? 'GPU · at your limit' : 'GPU'
  return `<div class="hero"><div class="hb" title="${esc(ctip)}"><b class="big num ${c && c.can ? 'go' : 'no'}">${c ? c.can : '–'}</b><span class="hl">cores · one job</span>${c ? bullet(c.cap, c.used, c.can, c.free, `${c.used} of ${c.cap ?? '∞'} used, ${c.can} can start`) : ''}</div>
<div class="hb" title="${esc(gtip)}"><b class="big num ${g && g.can ? 'go' : 'no'}">${g ? g.can : '–'}</b><span class="hl">${esc(glabel)}</span>${g ? bullet(g.cap, g.used, g.can, g.free, `${g.used} of ${g.cap ?? '∞'} used, ${g.can} can start`) : ''}</div></div>`
}
function limitRows(v) {
  const L = v.limits
  if (!L) return []
  const canBy = Object.fromEntries(L.can.map((c) => [c.qos, c]))
  return L.qos.filter((q) => (q.gpu ? q.caps.gpu_pu : q.caps.cpu_pu) != null).map((q) => {
    const cap = q.gpu ? q.caps.gpu_pu : q.caps.cpu_pu, used = q.gpu ? q.use.gpus : q.use.cpus, c = canBy[q.name]
    const can = q.gpu ? c?.can_total ?? 0 : c?.can_job ?? c?.can ?? 0
    const free = q.gpu ? (c?.items ?? []).reduce((a, i) => a + i.free, 0) : c?.free ?? null
    return { name: q.name, cap, used, can: Math.min(can, Math.max(0, cap - used)), free, band: q.band, unit: q.gpu ? 'GPUs' : 'cores', c: q.caps }
  })
}
const limTip = (r) => `${r.name}: you use ${r.used} of ${r.cap} ${r.unit}; you can start ${r.can} more now; ${r.free ?? '?'} free on the cluster.${r.c.cpu_job != null ? `\nAt most ${r.c.cpu_job} cores per job.` : ''}${r.c.jobs_pu != null ? `\nUp to ${r.c.jobs_pu} running jobs.` : ''}${r.band ? `\nJobs seen here run from ${span(r.band.min_s)} to ${span(r.band.max_s)} (${BAND_NOTE}).` : ''}`

// ------------------------------------------------------------------ jobs timeline
function timeLeft(s) { return dur(Math.max(0, s)) }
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
      return `<div class="gr" title="${esc(tip)}"><div class="gl"><span translate="no">${esc(j.name)}</span><em class="num">${esc(left)}</em></div><div class="gb"><i class="${r.run ? 'run' : 'pend'}" style="left:${x(r.s)}%;width:${Math.max(1, x(r.e) - x(r.s))}%"></i>${r.run ? `<i class="el" style="left:${x(r.s)}%;width:${x(0) - x(r.s)}%"></i>` : ''}</div></div>`
    }).join('')}</div>`
  }
  if (finished.length) {
    const DAY = 86400000
    out += `<div class="gn fin"><div class="gk">finished, last 24 h</div>${finished.map((r) => {
      const ok = r.state === 'COMPLETED', x1 = 100 * (1 - (now - r.endMs) / DAY), w = Math.max(1.2, (100 * r.elapsedS * 1000) / DAY)
      const tip = `${r.name}: ${ok ? 'completed' : r.state.toLowerCase().replace(/_/g, ' ')} after ${dur(r.elapsedS)}, ended ${dur((now - r.endMs) / 1000)} ago (${r.cpus} cores${r.gpus ? `, ${r.gpus} GPU` : ''})`
      return `<div class="gr" title="${esc(tip)}"><div class="gb sm"><i class="${ok ? 'done' : 'bad'}" style="left:${Math.max(0, x1 - w)}%;width:${w}%"></i></div></div>`
    }).join('')}</div>`
  }
  return out
}

// ------------------------------------------------------------------ queue and people
function queueBars(v) {
  const q = v.queue
  if (!q) return ''
  const rows = q.rows.filter((r) => r.running + r.waiting + r.held > 0)
  const max = Math.max(1, ...rows.map((r) => r.running + r.waiting + r.held))
  const mineBy = {}
  for (const m of q.mine ?? []) mineBy[m.kind === 'cpu' ? 'CPU' : m.res] = m
  return `<div class="qs">${rows.map((r) => {
    const tot = r.running + r.waiting + r.held, m = mineBy[r.key]
    const name = r.key === 'GPU' ? 'GPU, any type' : r.key
    const tip = `${name}: ${r.running} running, ${r.waiting} waiting, ${r.held} on hold${m ? `\nYour job is ${m.pos ? `#${m.pos} of ${m.of} in line` : 'waiting at a limit'}` : ''}`
    return `<div class="qr" title="${esc(tip)}"><span class="ql" translate="no">${esc(r.key === 'GPU' ? 'any GPU' : resWord(r.key))}</span><div class="qb" style="width:${(100 * tot) / max}%"><i class="q-run" style="flex:${r.running}"></i><i class="q-wait" style="flex:${r.waiting}"></i><i class="q-held" style="flex:${r.held}"></i></div>${m ? '<b class="me-dot"></b>' : '<span></span>'}<span class="qn num">${r.waiting}</span></div>`
  }).join('')}${legend([['q-run', 'running'], ['q-wait', 'waiting'], ['q-held', 'on hold']])}</div>`
}
function bars(list, me, max, tipOf, valOf) {
  return list.map((x) => `<div class="ur ${x.u === me ? 'me' : ''}" title="${esc(tipOf(x))}"><span class="ul" translate="no">${esc(x.u === me ? 'you' : x.u)}</span><div class="ub"><i style="width:${(100 * valOf(x)) / max}%"></i></div><span class="un num">${valOf(x)}</span></div>`).join('')
}
function people(v, n) {
  const run = v.queue?.cpu_users ?? [], wait = v.queue?.users ?? []
  const pick = (list) => { const l = list.slice(0, n), m = list.find((x) => x.u === v.user); if (m && !l.includes(m)) l.push(m); return l }
  const a = pick(run), b = wait.slice(0, n)
  return `${a.length ? `<div class="us"><div class="gk">cores running</div>${bars(a, v.user, Math.max(1, ...a.map((x) => x.cores)), (x) => `${x.u === v.user ? 'You' : x.u}: ${x.cores} cores in ${x.jobs} jobs on partition all`, (x) => x.cores)}</div>` : ''}
${b.length ? `<div class="us"><div class="gk">jobs waiting</div>${bars(b, v.user, Math.max(1, ...b.map((x) => x.jobs)), (x) => `${x.u === v.user ? 'You' : x.u}: ${askText(x)}${x.held ? `; ${x.held} more on hold` : ''}`, (x) => x.jobs)}</div>` : ''}`
}

// ------------------------------------------------------------------ last hour (server ring buffer)
const HOUR = 3600
/** Area chart of one trend series over the last hour. Gaps (nobody was watching, so nothing was polled) stay gaps. Hover bins are 1/30 of the window. The window is the hour, or less while the server has not collected an hour yet. */
function area(trend, key, now, { max, win = HOUR, fmt = (x) => `${Math.round(x)}`, cls = '' } = {}) {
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
const haveSpan = (T, now) => (T?.t?.length ? Math.min(HOUR, now / 1000 - T.t[0]) : 0)
function lastHour(v, now, freeAll) {
  const c = v.cluster, T = v.trend
  const have = haveSpan(T, now), win = Math.max(300, have)
  const ch = (label, value, body) => `<div class="mc"><div class="mh"><span>${esc(label)}</span><b class="num">${value}</b></div>${body}</div>`
  return `<div class="mini">${ch('free cores', freeAll, area(T, 'free', now, { win, fmt: (x) => `${Math.round(x)} cores free in partition all` }))}
${ch('waiting jobs', v.queue ? v.queue.waiting : '–', area(T, 'wait', now, { win, fmt: (x) => `${Math.round(x)} jobs waiting` }))}
${ch('busy GPUs', c?.gpuTotal ? c.gpuUsed : '–', area(T, 'gpu', now, { win, max: c?.gpuTotal || undefined, fmt: (x) => `${Math.round(x)} GPUs busy` }))}
${ch('your cores', v.myCpus, area(T, 'mine', now, { win, cls: 'me', max: Math.max(4, ...(T?.mine ?? [0])) * 1.1, fmt: (x) => `${Math.round(x)} of your cores in use` }))}</div>`
}

// ------------------------------------------------------------------ the page body
const sec = (k, title, number, body, tip = '') => `<section class="vs" data-k="${k}"><div class="vt"><h2>${esc(title)}</h2>${number ? `<span class="vn num" title="${esc(tip)}">${esc(number)}</span>` : ''}</div>${body}</section>`

export function machineRoom(v, ui, now) {
  const hr = headroom(v), web = !!ui.web
  const allNodes = v.nodeList.filter((n) => n.partitions.split(',').includes('all')).sort(nodeSort)
  const gpuNodes = v.nodeList.filter((n) => n.partitions.split(',').includes('gpu') && !n.partitions.split(',').includes('all')).sort(nodeSort)
  const up = allNodes.filter((n) => !n.bad)
  const freeAll = sum(up.map((n) => Math.max(0, n.cpuTotal - n.cpuAlloc)))
  const canBy = Object.fromEntries((hr?.gpu?.types ?? []).map((t) => [t.label, t.can]))
  const gpus = v.gpus.map((g) => gpuGroup(g, v, canBy[g.label] ?? 0)).join('')
  const map = sec('map', 'Cores', allNodes.length ? `${freeAll} free` : '', `<div class="nmap">${allNodes.map((n) => nodeBlock(n, v, hr)).join('')}</div>${legend([['c-m', 'yours'], ['c-o1', 'others'], ['c-f', 'free'], ['c-b', 'no memory'], ['c-best', 'fits your job']])}`, 'Idle cores in partition all')
  const gmap = gpuNodes.length ? `<section class="vs sub" data-k="gcores"><div class="vt"><h2>GPU nodes <em>(GPU jobs only)</em></h2></div><div class="nmap g">${gpuNodes.map((n) => nodeBlock(n, v, hr, 12)).join('')}</div>${classBlock(v)}</section>` : classBlock(v)
  const wall = v.gpus.length ? sec('wall', 'GPUs', `${sum(v.gpus.map((g) => g.free))} free`, `<div class="wall">${gpus}</div>${legend([['t-m', 'yours'], ['t-o', 'busy'], ['t-f', 'free'], ['t-fc', 'you can start']])}`, 'Free GPUs of all types') : ''
  const jobs = sec('jobs', 'Your jobs', '', jobsGantt(v, now))
  const queue = v.queue ? sec('queue', 'Queue', `${v.queue.waiting} waiting`, queueBars(v), 'Jobs waiting for resources (not held)') : ''
  const ppl = v.queue ? sec('people', 'People', '', people(v, web ? 8 : 5)) : ''
  const lim = limitRows(v)
  const limits = lim.length ? sec('lim', 'Your limits', '', `<div class="lm">${lim.map((r) => `<div class="lr" title="${esc(limTip(r))}"><span class="ln" translate="no">${esc(r.name)}</span>${bullet(r.cap, r.used, r.can, r.free, limTip(r))}<span class="lv num">${r.used}/${r.cap}</span></div>`).join('')}${legend([['u', 'used'], ['cn', 'can start'], ['tk', 'cluster free']])}</div>`) : ''
  const have = haveSpan(v.trend, now)
  const hour = sec('hour', 'Last hour', have < 3300 ? `${Math.max(1, Math.round(have / 60))} min so far` : '', lastHour(v, now, freeAll), 'The server keeps the last hour while a page or panel is open')
  const h = hero(v, hr)
  if (!web) return `<div class="viz">${h}${map}${gmap}${wall}${jobs}${queue}${ppl}${limits}${hour}</div>`
  return `<div class="viz va-cols"><div class="va-1">${h}${map}${gmap}</div><div class="va-2">${wall}${jobs}${queue}${hour}</div><div class="va-3">${ppl}${limits}</div></div>`
}
