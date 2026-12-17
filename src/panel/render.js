// Pure rendering for the Adroit panel and web page (v0.8 "Machine room"): ViewState + UI state -> HTML string.
// No DOM access, so it is unit-tested in Node. panel.js / static/app.js morph the result into the page.
// This file holds the shared numbers (headroom), helpers and chrome; the picture-first bodies are in viz.js (Cluster) and agents-view.js (Agents).
import { machineRoom, viewOf } from './viz.js'
import { agentsView, needsYou } from './agents-view.js'
import { classView } from './class-view.js'
import { reefView } from './reef-view.js'
export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const clamp = (n, a = 0, b = 100) => Math.max(a, Math.min(b, n))
export const pct = (a, t) => (t > 0 ? clamp(Math.round((100 * a) / t)) : 0)
const NB = '\u00a0'  // non-breaking space between a number and its unit
const plural = (n, one, many = one + 's') => `${n}${NB}${n === 1 ? one : many}`
export const gb = (mb) => (mb >= 1048576 ? (mb / 1048576).toFixed(1) + `${NB}TB` : Math.round(mb / 1024) + `${NB}GB`)
/** Adroit's DefMemPerCPU (scontrol show config). Memory has no per-user cap, so the memory bar is cores times this. */
export const DEF_MEM_PER_CPU_MB = 3200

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
    return { ...c, free, head, grp, multi: c.jobs_head === 0 ? 0 : Math.max(0, lo(free, head, grp)), single: c.jobs_head === 0 ? 0 : Math.max(0, lo(free1, head, grp)), can: c.jobs_head === 0 ? 0 : Math.max(0, lo(free, head, grp)) }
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

/** What a user asks for, for the "who is waiting" list: "14 jobs, 4 GPUs each, 30 min". */
export function askText(u) {
  const what = u.gpus ? `${u.gpus}${NB}${u.res && u.res !== 'GPU' ? u.res.replace(/^MIG .*/, 'MIG') + (u.gpus > 1 ? ' GPUs' : ' GPU') : u.gpus > 1 ? 'GPUs' : 'GPU'} each` : `${plural(u.cpus, 'core')} each`
  return `${plural(u.jobs, 'job')}, ${what}, ${u.limit_s ? span(u.limit_s) : 'no time limit'}`
}

// ------------------------------------------------------------------ chrome and states
/** Header tooltip: how fast the dashboard is polling for this client. */
export function cadenceText(v) {
  const c = v.cadence
  if (!c || c.mode === 'idle') return ''
  return c.mode === 'slow' ? `slowed to ${c.hidden_every} s while hidden` : `live, jobs every ${c.mine} s, cluster every ${c.cluster} s`
}

function header(v, ui, now) {
  const stamp = v.conn === 'live' && v.checkedAt ? ago(v.checkedAt, now) : v.conn === 'live' ? '' : v.conn === 'connecting' ? 'Connecting…' : v.checkedAt ? `Last data ${ago(v.checkedAt, now)}` : 'No data yet'
  const view = viewOf(ui), n = needsYou(v)
  const tab = (id, label, extra = '') => `<button data-act="view" data-v="${id}" aria-pressed="${view === id}">${label}${extra}</button>`
  const nav = `<nav class="vsw" aria-label="View">${tab('cpu', 'CPU')}<i aria-hidden="true"></i>${tab('gpu', 'GPU')}<i aria-hidden="true"></i>${tab('class', 'Class')}<i aria-hidden="true"></i>${tab('reef', 'Reef')}<i aria-hidden="true"></i>${tab('agents', 'Agents', n ? `<b class="nd" role="img" aria-label="${n} need you" title="${n} need${n === 1 ? 's' : ''} you"></b>` : '')}</nav>`
  return `<header class="head"><h1>Adroit</h1>${nav}<span class="ago num" data-t aria-live="off" title="${esc(cadenceText(v))}">${esc(stamp)}</span>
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

/** Version of the dashboard this page or panel talks to, and a check against the latest GitHub tag that runs only when pressed. */
function versionRow(v, ui) {
  const u = ui.update
  return `<div class="ver"><span class="mut">Adroit Monitor ${esc(v.version || '?')}</span><button class="btn sm" data-act="update-check" ${u?.busy ? 'disabled' : ''}>Check for updates</button>${u?.msg ? `<span class="mut" role="status">${esc(u.msg)}${u.url ? ` <a href="${esc(u.url)}" target="_blank" rel="noopener">Release notes</a>` : ''}</span>` : ''}</div>`
}

function settings(v, ui) {
  if (!ui.settings || ui.web) return ''
  return `<section class="set" data-k="set"><h2>Settings</h2><label><input type="checkbox" data-act="notify" ${v.notify ? 'checked' : ''}> Notify me when a job changes state</label>
<div class="tok"><input type="password" id="tok" name="dashboard-token" placeholder="${v.hasToken ? 'Token saved. Paste to replace…' : 'Dashboard token…'}" aria-label="Dashboard token" autocomplete="off" spellcheck="false"><button class="btn" data-act="token">Save token</button></div>
<div class="alerts"><label>Alert when an agent uses more than <select data-act="alert-ram" aria-label="RAM alert">${[0, 1024, 2048, 4096, 8192].concat([v.alerts?.ramMb]).filter((x, i, a) => x != null && a.indexOf(x) === i).sort((a, b) => a - b).map((m) => `<option value="${m}" ${m === (v.alerts?.ramMb ?? 2048) ? 'selected' : ''}>${m ? `${m} MB` : 'Off'}</option>`).join('')}</select></label>
<label>Alert when an agent waits for you longer than <select data-act="alert-wait" aria-label="Waiting alert">${[0, 5, 10, 20, 30].concat([v.alerts?.waitMin]).filter((x, i, a) => x != null && a.indexOf(x) === i).sort((a, b) => a - b).map((m) => `<option value="${m}" ${m === (v.alerts?.waitMin ?? 10) ? 'selected' : ''}>${m ? `${m} min` : 'Off'}</option>`).join('')}</select></label></div>
<div class="ver"><span class="mut">Sections</span><button class="btn sm" data-act="fold-all">Fold all</button><button class="btn sm" data-act="unfold-all">Unfold all</button></div>
${versionRow(v, ui)}
<p class="note">SSH host, user, port, key file and Duo options are in Settings, Adroit Monitor.</p></section>`
}

function footer(v, ui) {
  if (!ui.web) return ''
  return `<footer class="foot"><span class="note">${esc(v.tunnel || '')}</span><span class="foldall"><button class="btn sm" data-act="fold-all">Fold all</button><button class="btn sm" data-act="unfold-all">Unfold all</button></span>${versionRow(v, ui)}<a class="note" href="classic">Classic view with finished-job stats</a></footer>`
}

export function render(v, ui, now = Date.now()) {
  if (!v) return `<div class="boot">Connecting…</div>`
  const hasData = !!(v.limits || v.cluster || v.jobs.length)
  const stale = v.conn !== 'live' && v.conn !== 'connecting'
  const page = viewOf(ui) === 'agents' ? agentsView(v, ui, now) : viewOf(ui) === 'class' ? classView(v, ui, now) : viewOf(ui) === 'reef' ? reefView(v, ui, now) : machineRoom(v, ui, now)
  const body = hasData || v.conn === 'live' || (viewOf(ui) === 'agents' && (v.agents || v.bots)) ? `<div class="wrap ${stale ? 'stale' : ''}" data-k="wrap">${page}</div>` : ''
  return `${header(v, ui, now)}${settings(v, ui)}${notice(v)}${body}${footer(v, ui)}`
}
