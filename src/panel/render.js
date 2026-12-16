// Pure rendering for the Adroit Monitor panel: ViewState + HistoryData + UI state -> HTML string.
// No DOM access, so it is unit-tested in Node. panel.js morphs the result into the page.
// Layout follows the owner's reference (Mimamori): header with range/theme/settings, 2-up metric cards with a line chart,
// a status-dot row, segmented tabs with a Mine/All toggle.

export const RANGES = { '5m': 300, '15m': 900, '1h': 3600, '3h': 10800 }
export const TABS = [['limits', 'Limits'], ['jobs', 'Jobs'], ['gpu', 'GPU'], ['cluster', 'Cluster'], ['nodes', 'Nodes']]

export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const clamp = (n, a = 0, b = 100) => Math.max(a, Math.min(b, n))
export const pct = (a, t) => (t > 0 ? clamp(Math.round((100 * a) / t)) : 0)
export const gb = (mb) => (mb >= 1048576 ? (mb / 1048576).toFixed(1) + ' TB' : Math.round(mb / 1024) + ' GB')
const level = (p) => (p >= 90 ? 'bad' : p >= 70 ? 'warn' : 'ok')
/** Limit bars: amber from 80 %, red at the cap. */
const llevel = (p) => (p >= 100 ? 'bad' : p >= 80 ? 'warn' : 'ok')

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
  return s < 60 ? `${s} s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : `${Math.floor(s / 3600)} h ago`
}
export function dur(sec) {
  sec = Math.max(0, Math.round(sec))
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60
  return d ? `${d}d ${h}h` : h ? `${h}h ${String(m).padStart(2, '0')}m` : m ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`
}

const I = {
  chevron: '<svg class="chev" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  empty: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="2.5" y="3.5" width="11" height="9" rx="2" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M5 7.5h6M5 10h3.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
  refresh: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5v3h-3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  sun: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="8" cy="8" r="2.8" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  moon: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M13 9.6A5.5 5.5 0 0 1 6.4 3 5.5 5.5 0 1 0 13 9.6Z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
  sliders: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M2 5h7M12 5h2M2 11h2M7 11h7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="10.5" cy="5" r="1.6" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="5.5" cy="11" r="1.6" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>'
}

function bar(p, label, title, cls = '', lv = level(p)) {
  return `<div class="bar ${cls} ${lv}" role="progressbar" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p}" title="${esc(title)}"><i style="width:${p}%"></i></div>`
}

// ------------------------------------------------------------------ charts
/** Smooth path through points (Catmull-Rom -> cubic Bézier). `ys` are 0..1 (1 = top); null breaks nothing: callers fill gaps. */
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
/** A card chart: thin line over a faint fill. `ymax` 100 for percentages. */
function chart(vals, ymax, cls, label, capLine = false) {
  const v = vals.length ? vals : [0, 0]
  const { line, area } = linePath((v.length === 1 ? [v[0], v[0]] : v).map((x) => x / ymax))
  const cap = capLine ? '<line class="capline" x1="0" x2="300" y1="2" y2="2" vector-effect="non-scaling-stroke"/>' : ''
  return `<svg class="chart ${cls}" viewBox="0 0 300 44" preserveAspectRatio="none" role="img" aria-label="${esc(label)}">${cap}<path class="area" d="${area}"/><path class="line" d="${line}" vector-effect="non-scaling-stroke"/></svg>`
}
const stats = (v) => (v.length ? { peak: Math.max(...v), avg: v.reduce((a, b) => a + b, 0) / v.length } : null)

/** Metric card: label, muted stat top-right, big number, line chart, caption. */
function card({ k, cls, label, side, big, unit, vals, ymax, caption, title, capLine }) {
  return `<div class="card ${cls}" data-k="c-${k}" title="${esc(title ?? '')}"><div class="card-h"><span class="lbl">${esc(label)}</span><span class="side num" data-t>${esc(side ?? '')}</span></div>
<div class="card-n"><span class="big num" data-t>${esc(big)}</span>${unit ? `<span class="unit">${esc(unit)}</span>` : ''}</div>
${chart(vals, ymax, cls, `${label} history`, capLine)}<div class="cap num" data-t>${esc(caption)}</div></div>`
}

// ------------------------------------------------------------------ sections
function header(v, ui, now) {
  const k = v.conn === 'live' ? 'live' : ['connecting', 'duo', 'offline', 'duostop'].includes(v.conn) ? 'wait' : 'off'
  const rng = Object.keys(RANGES).map((r) => `<button class="seg-b ${ui.range === r ? 'on' : ''}" data-act="range" data-v="${r}" aria-pressed="${ui.range === r}">${r}</button>`).join('')
  const light = ui.isLight
  return `<header class="head"><div class="title"><h1>Adroit</h1><span class="dot ${k}" title="${esc(v.tunnel || v.conn)}" role="img" aria-label="${esc(v.conn)}"></span></div>
<div class="tools"><div class="seg" role="group" aria-label="History range">${rng}</div>
<button class="icon" data-act="theme" aria-label="Switch to ${light ? 'dark' : 'light'} theme" title="Switch theme">${light ? I.moon : I.sun}</button>
${ui.web ? '' : `<button class="icon ${ui.settings ? 'on' : ''}" data-act="settings" aria-label="Settings" aria-pressed="${!!ui.settings}" title="Settings">${I.sliders}</button>`}</div></header>`
}

function notice(v) {
  const [head, ...rest] = String(v.error || '').split('\n')
  const btn = (txt) => `<button class="btn solid" data-act="retry">${I.refresh}<span>${esc(txt)}</span></button>`
  if (v.conn === 'duo') return `<section class="note duo" data-k="note" role="status"><span class="spin" aria-hidden="true"></span><div><b>Approve the Duo push on your phone</b><p>The tunnel connects by itself once you approve; it can take up to a minute.</p></div></section>`
  if (v.conn === 'duostop') return `<section class="note warn" data-k="note" role="alert"><div><b>Reconnect paused</b><p>Duo wasn’t approved twice in a row, so automatic reconnects stopped to avoid spamming your phone.</p></div>${btn('Reconnect (send Duo push)')}</section>`
  if (v.conn === 'sshkey') return `<section class="note bad" data-k="note" role="alert"><div><b>SSH key not accepted</b><p>Duo is handled by the plugin, but the server must accept your key first.</p><pre>${esc(rest.filter((l) => !/^Then press/.test(l)).join('\n'))}</pre></div>${btn('I’ve set it up — Reconnect')}</section>`
  if (v.conn === 'auth') return `<section class="note bad" data-k="note" role="alert"><div><b>Authentication problem</b><p>${esc(v.error)}</p></div>${btn('Reconnect')}</section>`
  if (v.conn === 'offline') return `<section class="note warn" data-k="note" role="status"><div><b>Can’t reach the dashboard</b><p>${esc(head)}</p></div></section>`
  return ''
}

function clusterCards(v, h, ui) {
  const secs = RANGES[ui.range] ?? 900, step = h?.step ?? 10000
  const c = v.cluster
  const win = (a) => windowed(a, step, secs)
  const cap = (vals, what) => { const s = stats(vals); return s ? `peak ${Math.round(s.peak)}% · avg ${Math.round(s.avg)}%` : `Collecting ${what} history…` }
  const cpu = win(h?.cpu), mem = win(h?.mem), gpu = win(h?.gpu)
  const out = []
  if (c) {
    out.push(card({ k: 'cpu', cls: 'cpu', label: 'CPU', side: `${c.cpuAlloc}/${c.cpuTotal} cores`, big: pct(c.cpuAlloc, c.cpuTotal) + '', unit: '%', vals: cpu, ymax: 100, caption: cap(cpu, 'CPU'), title: `${c.cpuAlloc} of ${c.cpuTotal} CPUs allocated · load ${c.load}` }))
    out.push(card({ k: 'mem', cls: 'mem', label: 'Memory', side: gb(c.memAlloc), big: pct(c.memAlloc, c.memTotal) + '', unit: '%', vals: mem, ymax: 100, caption: cap(mem, 'memory'), title: `${gb(c.memAlloc)} of ${gb(c.memTotal)} allocated` }))
    if (c.gpuTotal) {
      const free = c.gpuTotal - c.gpuUsed
      out.push(card({ k: 'gpu', cls: 'gpu', label: 'GPU', side: `${free} free`, big: pct(c.gpuUsed, c.gpuTotal) + '', unit: '%', vals: gpu, ymax: 100, caption: cap(gpu, 'GPU'), title: `${c.gpuUsed} of ${c.gpuTotal} GPUs in use` }))
    }
  }
  return `<div class="cards">${out.join('')}</div>`
}


/** The cap to draw against: the QOS I use most (by share of its cap), else the largest cap I could use. */
export function capFor(v, key, useKey) {
  const q = (v.limits?.qos ?? []).filter((x) => x.caps[key] != null)
  if (!q.length) return null
  const active = q.filter((x) => x.use[useKey] > 0)
  const pick = active.length ? active.reduce((a, b) => (b.use[useKey] / b.caps[key] > a.use[useKey] / a.caps[key] ? b : a)) : q.reduce((a, b) => (b.caps[key] > a.caps[key] ? b : a))
  return { cap: pick.caps[key], qos: pick.name, used: pick.use[useKey] }
}

/** Two cards: my CPUs and my GPUs in use, each with its history line against the cap. */
function myCards(v, h, ui) {
  const secs = RANGES[ui.range] ?? 900, step = h?.step ?? 10000
  const mk = (k, cls, label, now, key, useKey, series, unit) => {
    const c = capFor(v, key, useKey)
    const vals = windowed(series, step, secs)
    const peak = vals.length ? Math.max(...vals) : 0
    const ymax = Math.max(1, c ? c.cap : peak * 1.25)
    const cap = c ? `${c.qos.replace(/^gpu-/, '')} · peak ${Math.round(peak)}` : vals.length ? `${ui.range} · peak ${Math.round(peak)}` : `Collecting ${label.toLowerCase()} history…`
    return card({ k, cls, label, side: c ? `of ${c.cap}` : 'no cap', big: String(now), unit, vals, ymax, capLine: !!c, caption: cap,
      title: c ? `${now} ${unit} in use · cap ${c.cap} in ${c.qos} (per-user limit)` : `${now} ${unit} in use` })
  }
  return `<section class="cards">${mk('mycpu', 'cpu', 'My CPUs', v.myCpus, 'cpu_pu', 'cpus', h?.myCpu, 'in use')}${mk('mygpu', 'gpu', 'My GPUs', v.myGpus, 'gpu_pu', 'gpus', h?.myGpu, 'in use')}</section>`
}

const hrs = (s) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : s < 2 * 86400 ? `${+(s / 3600).toFixed(1)} h` : `${+(s / 86400).toFixed(1)} d`)
const fmtBand = (b) => (b ? `${hrs(b.min_s)} – ${hrs(b.max_s)}` : '')
const cnt = (x, cap) => (cap == null ? `${x}` : `${x} / ${cap}`)

/** One labelled limit bar: used vs cap (amber from 80 %, red at the cap). Without a cap, just the number. */
function lim(label, used, cap, title) {
  if (cap == null) return `<div class="lrow nocap"><span class="ln">${esc(label)}</span><span class="lb"></span><span class="lv num muted" data-t>${used} · no cap</span></div>`
  const p = pct(used, cap)
  return `<div class="lrow" title="${esc(title ?? '')}"><span class="ln">${esc(label)}</span>${bar(p, `${label}: ${used} of ${cap}`, `${used} of ${cap}`, 'lim', llevel((100 * used) / cap))}<span class="lv num" data-t>${used}<em> / ${cap}</em></span></div>`
}
/** Bars use llevel (80/100) instead of the usage levels, so pass the class explicitly. */
function qosCard(q) {
  const c = q.caps, u = q.use
  const rows = [
    c.cpu_pu != null || !q.gpu ? lim('CPUs', u.cpus, c.cpu_pu, 'CPUs held by my running jobs vs the per-user cap (MaxTRESPU)') : '',
    q.gpu || c.gpu_pu != null ? lim('GPUs', u.gpus, c.gpu_pu, 'GPUs held by my running jobs vs the per-user cap (MaxTRESPU)') : '',
    lim('Running jobs', u.running, c.jobs_pu, 'MaxJobsPerUser'),
    lim('Submitted', u.submitted, c.submit_pu, 'MaxSubmitJobsPerUser (running + pending)'),
    c.grp_cpu != null ? lim('Group CPUs', q.group.cpus, c.grp_cpu, 'Everyone’s running CPUs in this QOS vs the QOS group cap (GrpTRES), shared by all users') : ''
  ].join('')
  const per = [c.cpu_job != null ? `${c.cpu_job} CPUs/job` : '', c.node_job != null ? `${c.node_job} nodes/job` : '', c.node_pu != null ? `${c.node_pu} nodes total` : ''].filter(Boolean)
  const worst = Math.max(...[[u.cpus, c.cpu_pu], [u.gpus, c.gpu_pu], [u.running, c.jobs_pu], [u.submitted, c.submit_pu]].filter(([, k]) => k != null).map(([x, k]) => (100 * x) / k), 0)
  const busy = u.running + u.pending > 0
  return `<details class="qcard ${llevel(worst)}" data-k="q-${esc(q.name)}" ${busy ? 'open' : ''}><summary><span class="qn">${esc(q.name)}</span>
<span class="qband" title="Time limits observed on jobs in this QOS (the QOS is picked by the scheduler from the requested time limit)">${q.band ? esc(fmtBand(q.band)) : '—'}</span>
<span class="qsum num" data-t>${busy ? `${u.running} running` : 'idle'}</span>${I.chevron}</summary>
<div class="qbody">${rows}<div class="qmeta">${[...per, `priority ${q.prio}`, q.deny ? 'over-limit submits are rejected' : ''].filter(Boolean).map((x) => `<span class="chip">${esc(x)}</span>`).join('')}</div></div></details>`
}

function canRow(c, qmap) {
  if (c.kind === 'gpu') {
    const items = (c.items ?? []).map((i) => `<span class="gt ${i.can > 0 ? 'yes' : 'no'}" title="${esc(`${i.label}: ${i.free} free of ${i.total}; you could start ${i.can}`)}"><b class="num" data-t>${i.can}</b> ${esc(i.label.replace(/^MIG 3g\.20gb$/, 'MIG'))}</span>`).join('')
    const note = c.head == null ? 'no per-user GPU cap' : `${c.head} left of ${qmap[c.qos]?.caps.gpu_pu} allowed`
    return `<div class="can ${c.can_total > 0 ? 'yes' : 'no'}" data-k="can-${esc(c.qos)}"><div class="can-h"><span class="qn">${esc(c.qos)}</span><span class="can-n num" data-t><b>${c.can_total}</b> GPU${c.can_total === 1 ? '' : 's'} now</span></div><div class="can-d">${items}<span class="muted">${esc(note)}</span></div></div>`
  }
  const why = { qos: 'your QOS cap', group: 'group cap', jobs: 'jobs cap', cluster: 'free CPUs' }[c.limiting] ?? ''
  const jobNote = c.can_job < c.can ? ` · ≤${c.can_job}/job` : ''
  return `<div class="can one ${c.can > 0 ? 'yes' : 'no'}" data-k="can-${esc(c.qos)}" title="${esc(`${c.free} CPUs free on ${c.partition}; your remaining QOS headroom ${c.head ?? '–'}; limited by ${why}${jobNote}`)}"><span class="qn">${esc(c.qos)}</span><span class="can-d muted">by ${esc(why)}</span><span class="can-n num" data-t><b>${c.can}</b> CPUs</span></div>`
}

const KIND = { own: ['Your limit', 'warn'], group: ['Group cap', 'info'], cluster: ['Cluster busy', ''], held: ['Held', ''] }

function limitsTab(v) {
  const L = v.limits
  if (!L) return empty('Limits load on the first poll (they are refreshed every 10 minutes).')
  const qmap = Object.fromEntries(L.qos.map((q) => [q.name, q]))
  const best = L.can.filter((c) => (c.kind === 'gpu' ? c.can_total : c.can) > 0)
  const blocked = L.blocked.length ? `<div class="sec">Pending jobs</div>${L.blocked.map((b) => `<div class="blk" data-k="b-${esc(b.id)}"><span class="pill ${KIND[b.kind][1]}">${KIND[b.kind][0]}</span><span class="bn" title="${esc(b.name)}">${esc(b.name || '#' + b.id)}</span><span class="bq muted">${esc(b.qos)} · ${esc(b.why)}</span></div>`).join('')}` : ''
  const fs = L.fairshare
  const hint = fs ? `<p class="hint">Fairshare <b class="num">${fs.value.toFixed(2)}</b> (account ${esc(fs.account)}) · higher means your pending jobs start sooner. Priority also favours QOS test &gt; short &gt; medium &gt; long.</p>` : ''
  return `<div class="sec">What I can start now</div>${L.can.map((c) => canRow(c, qmap)).join('') || empty('No data yet.')}${best.length ? '' : '<p class="hint">Nothing can start immediately right now.</p>'}${blocked}
<div class="sec">My limits by QOS <span class="sec-s">· observed time limits</span></div>${L.qos.map(qosCard).join('')}${hint}`
}

function statusRow(v, now) {
  const c = v.cluster
  const idle = c ? (c.buckets.idle ?? 0) : 0
  return `<div class="statusrow"><span class="st"><i class="sd ok"></i><span class="num" data-t>${v.running}</span> running</span><span class="st"><i class="sd warn"></i><span class="num" data-t>${v.pending}</span> pending</span>${c ? `<span class="st" title="Nodes with no jobs"><i class="sd hollow"></i><span class="num" data-t>${idle}</span> idle</span>` : ''}<span class="ago" data-t title="Last poll of the cluster">${v.checkedAt ? esc(ago(v.checkedAt, now)) : '—'}</span></div>`
}

function tabs(ui) {
  const t = TABS.map(([k, l]) => `<button class="seg-b ${ui.tab === k ? 'on' : ''}" data-act="tab" data-v="${k}" aria-pressed="${ui.tab === k}">${l}</button>`).join('')
  const sc = ['mine', 'all'].map((s) => `<button class="seg-b ${ui.scope === s ? 'on' : ''}" data-act="scope" data-v="${s}" aria-pressed="${ui.scope === s}">${s === 'mine' ? 'Mine' : 'All'}</button>`).join('')
  return `<div class="tabbar"><div class="seg" role="tablist" aria-label="Details">${t}</div></div>${['jobs', 'gpu'].includes(ui.tab) ? `<div class="scoperow" data-k="scope"><div class="seg sm" role="group" aria-label="Scope">${sc}</div></div>` : ''}`
}

function jobCard(j, now) {
  const run = j.state === 'RUNNING'
  const lim = parseLimit(j.limit)
  const el = run && j.startMs ? (now - j.startMs) / 1000 : null
  const used = el !== null && lim ? pct(el, lim) : null
  const chips = [j.cpus ? `${j.cpus} CPU` : '', j.mem && j.mem !== 'N/A' ? j.mem : '', j.gpus ? `${j.gpus} GPU` : '', j.partition].filter(Boolean)
  return `<article class="job ${j.flash ? 'flash' : ''}" data-k="job-${esc(j.id)}">
<div class="job-h"><span class="job-n" title="${esc(j.name)} (#${esc(j.id)})">${esc(j.name || '(unnamed)')}</span><span class="pill ${esc(j.state)}">${esc(j.state.replace(/_/g, ' '))}</span></div>
${used !== null ? `<div class="job-p">${bar(used, `${j.name} time used`, `${dur(el)} of ${j.limit}`, 'thin')}<span class="rem num" data-t>${esc(dur(Math.max(0, lim - el)))} left</span></div>` : ''}
${!run && j.reason ? `<div class="reason">Waiting · ${esc(j.reason)}</div>` : ''}
<div class="chips">${chips.map((c) => `<span class="chip">${esc(c)}</span>`).join('')}<span class="chip id">#${esc(j.id)}</span></div></article>`
}

/** Web only: my jobs that finished in the last 24 h (from sacct). */
function recentJobs(v) {
  if (!v.recent?.length) return ''
  const eff = (x) => (x === null || x === undefined ? '' : ` · ${Math.round(x)}% CPU eff`)
  return `<div class="sec">Finished in the last 24 h</div>${v.recent.map((r) => `<div class="recent" data-k="r-${esc(r.id)}"><span class="job-n" title="${esc(r.name)}">${esc(r.name)} <span class="muted">#${esc(r.id)}</span></span><span class="muted num">${esc(r.elapsed)}${esc(eff(r.cpuEff))}</span><span class="pill ${esc(r.state)}">${esc(r.state)}</span></div>`).join('')}`
}
const empty = (txt) => `<div class="empty">${I.empty}<span>${esc(txt)}</span></div>`

/** Rows of "name | bar | numbers", used by the CPU / Memory / GPU tabs. */
function usageRow(k, name, p, label, numbers, title) {
  return `<div class="urow" data-k="u-${esc(k)}" title="${esc(title ?? '')}"><span class="un ${name === 'memory' ? 'sub' : ''}">${esc(name)}</span>${bar(p, label, title ?? numbers, 'thin')}<span class="uv num" data-t>${esc(numbers)}</span></div>`
}

function tabBody(v, h, ui, now) {
  const mineJobs = v.jobs.filter((j) => j.state === 'RUNNING')
  if (ui.tab === 'jobs') {
    if (ui.scope === 'mine') return (v.jobs.map((j) => jobCard(j, now)).join('') || empty('Nothing in the queue right now.')) + recentJobs(v)
    return v.parts.map((p) => `<div class="prow" data-k="q-${esc(p.name)}"><span class="pname">${esc(p.name)}</span><span class="q num" data-t><b>${p.running}</b> running</span><span class="q num" data-t><b>${p.pending}</b> waiting</span></div>`).join('') || empty('No partitions.')
  }
  if (ui.tab === 'limits') return limitsTab(v)
  if (ui.tab === 'cluster') {
    const rows = v.parts.map((p) => usageRow('c' + p.name, p.name, pct(p.cpuAlloc, p.cpuTotal), `${p.name} CPU`, `${p.cpuAlloc}/${p.cpuTotal} CPU`, `${p.cpuAlloc} of ${p.cpuTotal} CPUs · ${p.idleNodes}/${p.nodes} nodes with free CPUs`)
      + usageRow('m' + p.name, 'memory', pct(p.memAlloc, p.memTotal), `${p.name} memory`, gb(p.memAlloc), `${gb(p.memAlloc)} of ${gb(p.memTotal)}`)).join('')
    return `${clusterCards(v, h, ui)}<div class="sec">Partitions</div>${rows || empty('No partitions.')}`
  }
  if (ui.tab === 'gpu') {
    const secs = RANGES[ui.range] ?? 900, step = h?.step ?? 10000
    const types = v.gpus.map((g) => {
      const vals = windowed(h?.types?.[g.label], step, secs)
      const s = stats(vals)
      return card({ k: 'g-' + g.label, cls: g.free > 0 ? 'gtype free' : 'gtype full', label: g.label, side: g.queue > 0 ? `queue ${g.queue}` : 'no queue', big: g.free > 0 ? String(g.free) : 'full', unit: g.free > 0 ? 'free' : '', vals, ymax: 100, caption: `${g.used}/${g.total} in use${s ? ` · peak ${Math.round(s.peak)}%` : ''}`, title: `${g.label}: ${g.used} of ${g.total} in use` })
    }).join('')
    const list = ui.scope === 'mine'
      ? (mineJobs.filter((j) => j.gpus).map((j) => `<div class="prow" data-k="mg-${esc(j.id)}" title="${esc(j.name)}"><span class="pname">${esc(j.name)}</span><span class="q num"><b>${j.gpus}</b> GPU</span><span class="q">${esc(j.qos)}</span></div>`).join('') || empty('No running job uses a GPU.'))
      : v.parts.filter((p) => p.gpuTotal).map((p) => usageRow(p.name, p.name, pct(p.gpuUsed, p.gpuTotal), `${p.name} GPU`, `${p.gpuUsed}/${p.gpuTotal}`, `${p.gpuUsed} of ${p.gpuTotal} GPUs in use`)).join('')
    return `<div class="cards">${types || empty('No GPU partitions.')}</div>${list}`
  }
  // nodes, grouped by partition
  if (!v.nodeList.length) return empty('No node data yet.')
  const groups = new Map()
  for (const n of v.nodeList) { const k = n.partitions.split(',')[0]; groups.set(k, [...(groups.get(k) ?? []), n]) }
  const dotFor = (n) => (n.bad ? 'down' : n.state.startsWith('idle') ? 'idle' : n.state.startsWith('mix') ? 'mixed' : 'alloc')
  return [...groups].map(([part, list]) => `<div class="ngroup" data-k="ng-${esc(part)}"><div class="ng-h">${esc(part)}</div>${list.map((n) => `<div class="nrow" data-k="n-${esc(n.name)}" title="${esc(n.name)} · ${esc(n.state)} · CPU ${n.cpuAlloc}/${n.cpuTotal} · load ${n.load} · mem ${gb(n.memAlloc)}/${gb(n.memTotal)}">
<i class="sd ${dotFor(n)}"></i><span class="nn">${esc(n.name)}</span>${bar(pct(n.cpuAlloc, n.cpuTotal), `${n.name} CPU`, `CPU ${n.cpuAlloc}/${n.cpuTotal}`, 'micro')}${bar(pct(n.memAlloc, n.memTotal), `${n.name} memory`, `Memory ${gb(n.memAlloc)}/${gb(n.memTotal)}`, 'micro')}<span class="ng">${esc(n.gpus.replace(/MIG 3g\.20gb/, 'MIG'))}</span></div>`).join('')}</div>`).join('')
}

function settings(v, ui) {
  if (!ui.settings || ui.web) return ''
  return `<section class="panel-set" data-k="set"><label class="check"><input type="checkbox" data-act="notify" ${v.notify ? 'checked' : ''}> Notify on my job state changes</label>
<div class="tok"><input type="password" id="tok" placeholder="${v.hasToken ? 'Token saved — paste to replace' : 'Dashboard token'}" aria-label="Dashboard token" autocomplete="off"><button class="btn solid" data-act="token">Save</button></div>
<p class="hint">SSH host, user, port, key file and Duo options are in Settings → Adroit Monitor.</p></section>`
}

function footer(v, ui) {
  const mode = v.conn === 'live' ? (v.tunnel || `via ${v.transport}`) : (v.tunnel || v.conn)
  return `<footer class="foot"><span class="mode" title="${esc(v.tunnel)}">${esc(mode)}</span>${ui.web ? '<span><a href="classic" title="Tables, finished-job stats, wait estimates">Classic view</a> <button class="btn ghost" data-act="retry">' + I.refresh + '<span>Refresh</span></button></span>' : `<button class="btn ghost" data-act="retry" title="Reconnect now (sends a Duo push)">${I.refresh}<span>Reconnect</span></button>`}</footer>`
}

export function render(v, h, ui, now = Date.now()) {
  if (!v) return `<div class="boot"><span class="spin"></span> Connecting…</div>`
  return `${header(v, ui, now)}${settings(v, ui)}${notice(v)}${v.limits || v.cluster ? myCards(v, h, ui) + statusRow(v, now) : ''}${tabs(ui)}<section class="body" data-k="body-${ui.tab}-${ui.scope}">${tabBody(v, h, ui, now)}</section>${footer(v, ui)}`
}
