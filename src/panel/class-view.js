// Adroit 0.9.6 "Class": partition class (nodes adroit-08..16 and the two big-memory nodes) with its own per-user caps, on top of the job's own QOS.
// Same language as viz.js: pictures first, labels and one number per chart, details on hover, orange = mine, blue = running, amber = waiting, aqua = free.
// Every number is read from the data (partition caps from `limits.partitions`, nodes from sinfo, history from sacct); nothing about class is hard-coded here.
import { esc, span, dur, DEF_MEM_PER_CPU_MB } from './render.js'
import { sec, setCtx, legend, nodeBlock, nodeSort, shortNode, bullet, bars, jobsGantt, plural, CLASS_NOTE } from './viz.js'

const sum = (a) => a.reduce((x, y) => x + y, 0)
const isClass = (partition) => String(partition ?? '').split(',').includes('class')
const BANDS = ['test', 'short', 'medium', 'long']   // the CPU job QOS whose per-user caps are shared by partition all and class
const kindOf = (a) => { a = String(a ?? '').toLowerCase(); return a === 'student' || a === 'grad' ? a : 'other' }
/** Class nodes, the wide (more than 64 cores) ones first so they share a row, then by name. */
const nodesOf = (v) => (v.nodeList ?? []).filter((n) => n.partitions.split(',').includes('class')).sort((a, b) => (b.cpuTotal > 64) - (a.cpuTotal > 64) || nodeSort(a, b))
const gbDec = (mb) => `${Math.round(mb / 1000)} GB`

/** Class nodes that are up, with idle cores and the cores usable with the default memory per core (min of idle and free memory / default). */
export function classNodes(v) {
  return nodesOf(v).filter((n) => !n.bad).map((n) => {
    const idle = Math.max(0, n.cpuTotal - n.cpuAlloc), freeMem = Math.max(0, n.memTotal - n.memAlloc)
    return { name: n.name, total: n.cpuTotal, alloc: n.cpuAlloc, idle, freeMem, usable: Math.min(idle, Math.floor(freeMem / DEF_MEM_PER_CPU_MB)) }
  })
}

/** The class numbers. can = min(usable cores free on class nodes, partition cap left, job-QOS headroom for the best time band), 0 at the running-job limit of the partition or of that QOS.
 *  A job runs under one QOS chosen by its time limit (test, short, medium, long); that QOS's per-user caps count my jobs in all and class together, so the band with the most room is used. */
export function classHeadroom(v) {
  const L = v.limits
  const part = L?.partitions?.find((p) => p.name === 'class')
  if (!L || !part) return null
  const caps = part.caps ?? {}
  const mine = (v.jobs ?? []).filter((j) => isClass(j.partition))
  const run = mine.filter((j) => j.state === 'RUNNING')
  const used = sum(run.map((j) => j.cpus)), jobs = run.length
  const nodes = classNodes(v), free = sum(nodes.map((n) => n.usable)), idle = sum(nodes.map((n) => n.idle))
  const capHead = caps.cpu_pu == null ? null : Math.max(0, caps.cpu_pu - used)
  const jobsHead = caps.jobs_pu == null ? null : Math.max(0, caps.jobs_pu - jobs)
  const canBy = Object.fromEntries((L.can ?? []).filter((c) => c.kind === 'cpu').map((c) => [c.qos, c]))
  const bands = L.qos.filter((q) => BANDS.includes(q.name) && q.caps.cpu_pu != null).sort((a, b) => BANDS.indexOf(a.name) - BANDS.indexOf(b.name)).map((q) => {
    const c = canBy[q.name], grp = q.caps.grp_cpu == null ? null : Math.max(0, q.caps.grp_cpu - q.group.cpus)
    const head = Math.max(0, Math.min(...[q.caps.cpu_pu - q.use.cpus, grp].filter((x) => x != null)))
    const jh = c?.jobs_head ?? null
    const mineRun = (v.jobs ?? []).filter((j) => j.state === 'RUNNING' && j.qos === q.name)
    const inClass = sum(mineRun.filter((j) => isClass(j.partition)).map((j) => j.cpus)), inAll = sum(mineRun.filter((j) => !isClass(j.partition)).map((j) => j.cpus))
    return { name: q.name, cap: q.caps.cpu_pu, used: q.use.cpus, inAll, inClass, grp, grpCap: q.caps.grp_cpu, grpUsed: q.group.cpus, head: jh === 0 ? 0 : head, band: q.band, quick: (q.band?.max_s ?? Infinity) < 3600 }
  })
  const real = bands.filter((b) => !b.quick && b.head > 0)
  const best = (real.length ? real : bands.filter((b) => !b.quick).length ? bands.filter((b) => !b.quick) : bands).reduce((a, b) => (!a || b.head > a.head || (b.head === a.head && (b.band?.max_s ?? 0) > (a.band?.max_s ?? 0)) ? b : a), null)
  const qosHead = best ? best.head : null
  const lims = [['free on class nodes', free], ['left on the class cap', capHead], [best ? `left on your ${best.name} limit` : '', qosHead]].filter(([n, x]) => n && x != null)
  const bind = lims.reduce((a, b) => (b[1] < a[1] ? b : a), lims[0] ?? ['', 0])
  const can = jobsHead === 0 ? 0 : Math.max(0, Math.min(...lims.map(([, x]) => x)))
  const reason = can ? '' : jobsHead === 0 ? 'you are at your running-job limit here' : free === 0 ? 'no free cores on class nodes' : capHead === 0 ? 'at the class core cap' : qosHead === 0 ? `at your ${best.name} limit` : 'nothing fits'
  const bestNode = Math.max(0, ...nodes.map((n) => n.usable))
  return { cap: caps.cpu_pu ?? null, jobsCap: caps.jobs_pu ?? null, used, jobs, free, idle, can, reason, lims, bind, best, bands, bestNode, nodes, maxtime: part.maxtime_s, qos: part.qos, submitCap: null }
}

function hero(v, h, now) {
  if (!h) return `<div class="hero one"><div class="hb"><b class="big no"><span class="hu">–</span><span class="hs"> / –</span><small>cores (class)</small></b><span class="hl">no limits data yet</span></div></div>`
  const cap = h.cap ?? h.used + h.can
  const tip = `In use now: ${h.used} cores in ${plural(h.jobs, 'running class job')}.\nClass cap: ${h.cap ?? 'none'} cores per user${h.maxtime ? `, jobs up to ${span(h.maxtime)}` : ''}.\nCan start now: ${h.can} = the smaller of ${h.lims.map(([n, x]) => `${x} ${n}`).join(' and ')}${h.can ? `; ${h.bind[0]} binds` : ''}.\nOne job fits one node: at most ${h.bestNode} cores.\nThe job's own QOS caps come on top and are shared with partition all (see the stack below).`
  const pips = h.jobsCap == null ? '' : `<span class="pips" aria-hidden="true">${Array.from({ length: h.jobsCap }, (_, i) => `<i class="${i < h.jobs ? 'on' : ''}"></i>`).join('')}</span>`
  const jtip = `Running class jobs: ${h.jobs} of ${h.jobsCap ?? 'no limit'} allowed at once (partition class, per user). Up to 100 may be submitted.`
  return `<div class="hero one"><div class="hb" title="${esc(tip)}"><b class="big num"><span class="hu">${h.used}</span><span class="hs"> / ${cap}</span><small>cores (class)</small></b><span class="hl ${h.can ? 'cs' : ''}">${h.can ? `+${h.can} can start now` : `+0 now: ${esc(h.reason)}`}</span>${bullet(cap, h.used, h.can, h.free, `${h.used} in use, ${h.can} can start now, of ${cap}`, true)}</div>
<div class="hb jh" title="${esc(jtip)}"><span class="jl">jobs:</span><b class="mid num"><span class="hu">${h.jobs}</span><span class="hs"> / ${h.jobsCap ?? '–'}</span></b>${pips}</div></div>`
}

function nodeMap(v, h) {
  const all = nodesOf(v)
  if (!all.length) return ''
  const biggest = all.reduce((a, n) => (n.memTotal > a.memTotal ? n : a), all[0])
  const star = all.filter((n) => n.memTotal === biggest.memTotal).length === 1 && all.length > 1 ? biggest : null
  const others = (v.nodeList ?? []).filter((n) => n.name !== star?.name)
  const clusterBiggest = star && others.every((n) => n.memTotal < star.memTotal)
  const blocks = all.map((n) => {
    const shared = n.partitions.split(',').includes('all'), wide = n.cpuTotal > 64, big = n === star
    const cols = wide ? Math.ceil(n.cpuTotal / 8) : 8
    const more = `${shared ? 'Also in partition all: its idle cores are free for all jobs too.' : 'Only in class.'}${big ? `\nLargest memory ${clusterBiggest ? 'of any Adroit node' : 'in class'}${shared ? '' : ', and only in class'}.` : ''}`
    return nodeBlock(n, v, cols, { div: 1000, cls: `${wide ? 'wide' : ''} ${big ? 'big' : ''}`, tag: shared ? 'all' : '', tagTip: 'also in all', sub: big ? `${gbDec(n.memTotal)} node` : '', more })
  })
  const free = h ? h.free : sum(classNodes(v).map((n) => n.usable))
  const total = sum(all.filter((n) => !n.bad).map((n) => n.cpuTotal))
  return sec('map', 'Class nodes', `${free} free`, `<div class="nmap">${blocks.join('')}</div>${legend([['c-m', 'yours'], ['c-o1', 'others'], ['c-f', 'free'], ['c-b', 'no memory']])}<div class="lg"><span><i class="ntag">all</i>also in all</span></div>`,
    `Idle cores usable with their memory, ${total} cores on ${all.length} nodes`, `${free} of ${total} free`)
}

/** One bar like the Queue section: running (blue) + free (aqua) = the class cores, waiting as an extension after the tick. */
function queue(v, now) {
  const nodes = nodesOf(v).filter((n) => !n.bad)
  if (!nodes.length) return ''
  const total = sum(nodes.map((n) => n.cpuTotal)), run = sum(nodes.map((n) => n.cpuAlloc)), free = Math.max(0, total - run)
  const c = v.cls ?? { run: { n: 0, u: 0 }, wait: { n: 0, u: 0 }, blocked: { n: 0, u: 0 }, held: { n: 0, u: 0 } }
  const ahead = c.wait.u, wait = ahead + c.blocked.u, span_ = total + Math.min(wait, total)
  const viaAll = Math.max(0, run - c.run.u)
  const seg = (cls, u, label, st = '') => (u > 0 ? `<i class="${cls}" style="flex:${u};${st}" title="${esc(label)}">${(100 * u) / span_ >= 7 ? `<em class="num">${u}</em>` : ''}</i>` : '')
  const tip = `class cores: ${total} in all\n${run} running (${c.run.u} in ${plural(c.run.n, 'class job')}${viaAll ? `, ${viaAll} by partition-all jobs on the shared nodes` : ''}), ${free} free\n${wait} cores waiting on top: ${ahead} ahead of a new job (${plural(c.wait.n, 'job')}), ${c.blocked.u} blocked by a limit or dependency (${plural(c.blocked.n, 'job')})\n${c.held.u} cores more on hold in ${plural(c.held.n, 'job')}`
  const ext = wait ? `<div class="qe" style="flex:${Math.min(wait, total)}">${seg('q-wait', Math.min(wait, total), `${wait} cores waiting, ${ahead} ahead of a new job`, `--ahead:${wait ? Math.round((100 * ahead) / wait) : 100}%`)}${wait > total ? `<b class="num">+${wait - total}</b>` : ''}</div>` : ''
  const body = `<div class="qs"><div class="qr" title="${esc(tip)}"><span class="ql" translate="no">class cores</span><div class="qb" style="width:100%"><div class="qc" style="flex:${total}">${seg('q-run', run, `${run} cores running`)}${seg('q-free', free, `${free} cores free now`)}<u class="qt"><s class="num">${total} total</s></u></div>${ext}</div><span></span></div>${legend([['q-run', 'running'], ['q-free', 'free'], ['q-wait', 'waiting (beyond the total)']])}</div>`
  return sec('queue', 'Queue', wait ? `${plural(ahead, 'core')} ahead` : '', body, 'Class cores waiting for the nodes (not blocked by a limit or dependency, not on hold)', `${free} free of ${total}${wait ? `, ${wait} waiting` : ''}`)
}

/** Who uses class: 30 days by account kind (jobs, with users and core-hours in the hover) and who runs there now. Mine is orange. */
function who(v, now) {
  const me = v.user, mineKind = kindOf(v.limits?.account)
  const c30 = v.class30
  let past = ''
  if (c30?.by?.length) {
    const max = Math.max(1, ...c30.by.map((x) => x.jobs))
    past = `<div class="us run"><div class="gk">jobs by account, last ${c30.days} days</div>${c30.by.map((x) => {
      const tip = `${x.k} accounts: ${plural(x.users, 'user')} ran ${plural(x.jobs, 'job')}, ${x.core_h.toLocaleString()} core-hours in class${x.k === mineKind ? '\nYour account kind.' : ''}\nsacct over ${c30.days} days, refreshed at most every 30 minutes (last ${dur(now / 1000 - c30.at)} ago).`
      return `<div class="ur ${x.k === mineKind ? 'me' : ''}" title="${esc(tip)}"><span class="ul" translate="no">${esc(x.k)}</span><div class="ub"><i style="width:${(100 * x.jobs) / max}%"></i></div><span class="un num">${x.jobs}</span></div>`
    }).join('')}</div>`
  } else past = `<div class="us"><div class="gk">jobs by account, last 30 days</div><div class="mut">collecting</div></div>`
  const now_ = v.cls?.users ?? []
  const nowRows = now_.length ? `<div class="us run"><div class="gk">cores running now</div>${bars(now_, me, Math.max(1, ...now_.map((x) => x.cores)), (x) => `${x.u === me ? 'You' : x.u}: ${x.cores} cores in ${plural(x.jobs, 'job')} on partition class`, (x) => x.cores)}</div>` : `<div class="us"><div class="gk">cores running now</div><div class="mut">nobody</div></div>`
  const total = sum((c30?.by ?? []).map((x) => x.jobs)), users = sum((c30?.by ?? []).map((x) => x.users))
  const sumry = c30?.by?.length ? c30.by.filter((x) => x.jobs).map((x) => `${x.k} ${x.users} users`).join(', ') : 'collecting'
  return sec('who', 'Who uses class', '', `${past}${nowRows}`, `${plural(users, 'user')}, ${plural(total, 'job')} in ${c30?.days ?? 30} days`, sumry)
}

/** Stacking hint: my running cores per job QOS across all + class against that QOS's per-user cap, so the room left in each band is visible. */
function stack(v, h) {
  if (!h || !h.bands.length) return ''
  const rows = h.bands.map((b) => {
    const left = Math.max(0, b.cap - b.used), p = (x) => (100 * x) / Math.max(1, b.cap)
    const tip = `${b.name}: you use ${b.used} of ${b.cap} cores, ${b.inAll} in all and ${b.inClass} in class, together.\n${left} left on your per-user cap${b.grp != null ? `\nQOS group cap: ${b.grpUsed} of ${b.grpCap} in use by everyone, ${b.grp} left (counted in what you can start)` : ''}${b.band ? `\nJobs seen here run from ${span(b.band.min_s)} to ${span(b.band.max_s)} (observed, not a published rule).` : ''}`
    return `<div class="sk" title="${esc(tip)}"><span class="ln" translate="no">${esc(b.name)}</span><div class="skb" role="img" aria-label="${esc(tip.replace(/\n/g, '. '))}"><i class="s-all" style="width:${p(b.inAll)}%"></i><i class="s-cls" style="width:${p(b.inClass)}%"></i></div><span class="num sv ${b === h.best ? 'bestb' : ''}">${left} left</span></div>`
  })
  return sec('stack', 'Your use per QOS', '', `<div class="skl">${rows.join('')}${legend([['s-all', 'in all'], ['s-cls', 'in class']])}</div>`, 'Per-user caps of test, short, medium and long count your running cores in all and class together',
    h.bands.map((b) => `${b.name} ${Math.max(0, b.cap - b.used)} left`).join(', '))
}

export function classView(v, ui, now) {
  setCtx(ui, 'class')
  const h = classHeadroom(v), web = !!ui.web
  const mineJobs = (v.jobs ?? []).filter((j) => isClass(j.partition)), mineRecent = (v.recent ?? []).filter((r) => isClass(r.partition))
  const nRun = mineJobs.filter((j) => j.state === 'RUNNING').length, nWait = mineJobs.filter((j) => j.state === 'PENDING').length
  const jobs = sec('jobs', 'Your class jobs', '', jobsGantt({ ...v, jobs: mineJobs, recent: mineRecent }, now), '', nRun + nWait ? `${nRun} running, ${nWait} waiting, ${sum(mineJobs.filter((j) => j.state === 'RUNNING').map((j) => j.cpus))} cores` : 'none running')
  const note = `<p class="note cnote" data-k="cnote">${esc(CLASS_NOTE)}</p>`
  const main = [note, hero(v, h, now), nodeMap(v, h)], rest = [jobs, queue(v, now), who(v, now), stack(v, h)]
  if (!web) return `<div class="viz">${main.join('')}${rest.join('')}</div>`
  return `<div class="viz va-cols"><div class="va-1">${main.join('')}</div><div class="va-2">${[rest[0], rest[1], rest[3]].join('')}</div><div class="va-3">${rest[2]}</div></div>`
}
