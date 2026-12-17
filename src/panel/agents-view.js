// Adroit 0.9 "Agents": the Orca sessions on the login node, what they use, and what runs in the bots' homes. Same language as the cluster view (viz.js): pictures first,
// labels and one number per chart, details on hover, orange = needs you / mine. Colours: running = blue, done/idle = muted blue/grey, free = aqua outline.
// Feature list follows Agent Monitor Mimamori (MIT), drawn differently; see agents.py for where the numbers come from.
import { esc, dur } from './render.js'
import { area, haveSpan, legend, sec, setCtx } from './viz.js'

const sum = (a) => a.reduce((x, y) => x + y, 0)
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`
const gb = (b) => (b >= 1073741824 ? `${(b / 1073741824).toFixed(b >= 10737418240 ? 0 : 1)} GB` : `${Math.round(b / 1048576)} MB`)
const kn = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n))
/** "3m", "2h", "5d": how long, in two characters. */
export const short = (sec) => { sec = Math.max(0, Math.round(sec)); return sec < 90 ? `${sec}s` : sec < 5400 ? `${Math.round(sec / 60)}m` : sec < 129600 ? `${Math.round(sec / 3600)}h` : `${Math.round(sec / 86400)}d` }
const AG = { claude: 'claude', codex: 'codex', antigravity: 'agy', opencode: 'opencode', gemini: 'gemini' }
const agName = (a) => AG[a] ?? a ?? '?'
const STATE_WORD = { working: 'working', needs: 'needs you', done: 'done', idle: 'idle' }
const ORDER = { needs: 0, working: 1, done: 2, idle: 3 }
const sortSessions = (l) => [...l].sort((a, b) => ORDER[a.vs] - ORDER[b.vs] || (b.since ?? 0) - (a.since ?? 0))

/** State glyph: shape + colour, so it never depends on colour alone. needs = orange ring with a dot, working = solid blue, done = hollow, idle = dash. */
const glyph = (vs) => `<i class="gly g-${vs}" role="img" aria-label="${STATE_WORD[vs]}" title="${STATE_WORD[vs]}"></i>`

function spark(vals, cls = '') {
  if (!vals || vals.length < 3) return '<svg class="sp" viewBox="0 0 48 14" aria-hidden="true"></svg>'
  const max = Math.max(1, ...vals) * 1.1, n = vals.length
  const pts = vals.map((v, i) => `${((i / (n - 1)) * 48).toFixed(1)},${(13 - 12 * (v / max)).toFixed(1)}`).join(' ')
  return `<svg class="sp ${cls}" viewBox="0 0 48 14" preserveAspectRatio="none" role="img" aria-label="RAM, last hour"><polyline points="${pts}" vector-effect="non-scaling-stroke"/></svg>`
}

// ------------------------------------------------------------------ the login node: cores and memory of my cgroup, coloured by who uses them
const CAT = [['needs', 'needs you'], ['working', 'working'], ['sessions', 'other sessions'], ['outside', 'outside Orca'], ['other', 'everything else']]
function cores(a) {
  const cap = Math.max(1, Math.round(a.cg.cpu_cap ?? a.host.cores)), cs = 14, gp = 3, cols = 8, rows = Math.ceil(cap / cols)
  const W = cols * (cs + gp) - gp, H = rows * (cs + gp) - gp
  const segs = CAT.map(([k]) => [k, a.cpu_by[k] ?? 0]).filter(([, c]) => c > 0)
  let at = 0
  const cum = segs.map(([k, c]) => { const r = [k, at, at + c]; at += c; return r })
  const cells = Array.from({ length: cap }, (_, i) => {
    const x = (i % cols) * (cs + gp), y = Math.floor(i / cols) * (cs + gp)
    let fills = ''
    for (const [k, lo, hi] of cum) {
      const a0 = Math.max(lo, i), a1 = Math.min(hi, i + 1)
      if (a1 > a0) { const h = Math.max(1.2, (a1 - a0) * cs), yb = y + cs - ((a0 - i) * cs) - h; fills += `<rect class="cu-${k}" x="${x}" y="${yb.toFixed(1)}" width="${cs}" height="${h.toFixed(1)}"/>` }
    }
    return `<rect class="cu-free" x="${x}" y="${y}" width="${cs}" height="${cs}" rx="3"/>${fills}`
  }).join('')
  const used = sum(segs.map((s) => s[1]))
  const tip = `Your cores on adroit5: ${used.toFixed(2)} of ${cap} in use.\n${CAT.map(([k, t]) => `${t}: ${(a.cpu_by[k] ?? 0).toFixed(2)} cores`).join('\n')}`
  return `<div class="cores" title="${esc(tip)}"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(tip.replace(/\n/g, '. '))}">${cells}</svg><div class="cn num"><b>${used.toFixed(1)}</b><span>of ${cap} cores</span></div></div>`
}
function memBar(a) {
  const max = a.cg.mem_max ?? a.host.mem_total, anon = a.cg.anon ?? 0, file = a.cg.file ?? 0
  const rb = a.ram_by, ag = sum(Object.values(rb)), other = Math.max(0, anon - ag), ws = a.cg.ws ?? anon + file
  const parts = [['needs', rb.needs, 'needs you'], ['working', rb.working, 'working'], ['sessions', rb.sessions, 'other sessions'], ['outside', rb.outside, 'outside Orca'], ['other', other, 'everything else (your processes)'], ['cache', Math.max(0, ws - anon), 'file cache in use']]
  const p = (x) => (100 * x) / max
  const avail = a.host.mem_avail, head = Math.min(Math.max(0, max - ws), avail), nodeBound = avail < max - ws
  const tip = `Your memory limit on adroit5: ${gb(ws)} of ${gb(max)} in use (${Math.round(p(ws))} %).\nThe bar shows the working set: memory.current (${gb(a.cg.mem_cur ?? ws)}, which includes page cache) minus inactive file cache; process memory (anon) is ${gb(anon)}, hatched is file cache in use.\n${gb(max)} is the per-user ceiling (memory.max of your slice), not a guarantee: adroit5 has ${gb(a.host.mem_total)} shared by everyone logged in, and only ${gb(avail)} is free on the node now.\nReal headroom = the smaller of the two: ${gb(head)}${nodeBound ? ' (the node is the limit)' : ' (your ceiling is the limit)'}.\nAgents ${gb(ag)} of it: ${parts.slice(0, 4).map(([, v, t]) => `${t} ${gb(v)}`).join(', ')}.`
  return `<div class="mem" title="${esc(tip)}"><div class="mb" role="img" aria-label="${esc(tip.replace(/\n/g, ' '))}">${parts.map(([k, v, t]) => (v > 0 ? `<i class="mu-${k}" style="width:max(${p(v)}%,3px)" title="${esc(`${t}: ${gb(v)}`)}"></i>` : '')).join('')}<u class="m80" title="80 % of your ceiling: the alert level"></u></div><div class="mt num"><b>${gb(ws)}</b><span>ceiling ${gb(max)}, shared node</span><span class="${nodeBound ? 'sm1' : ''}">node free ${gb(avail)}</span><span class="hd">headroom ${gb(head)}</span></div></div>`
}
function loginNode(v, now) {
  const a = v.agents
  if (!a) return sec('node', 'Login node', '', '<div class="gempty">Waiting for the server…</div>')
  const T = v.agtrend, have = haveSpan(T, now), win = Math.max(300, have)
  const ch = (label, val, body) => `<div class="mc"><div class="mh"><span>${esc(label)}</span><b class="num">${val}</b></div>${body}</div>`
  const tip = `adroit5: ${a.host.cores} cores, ${gb(a.host.mem_total)} memory, load ${a.host.load1}. Your limit: ${a.cg.cpu_cap ?? '?'} cores and ${a.cg.mem_max ? gb(a.cg.mem_max) : '?'}.`
  const used = sum(Object.values(a.cpu_by)).toFixed(1)
  return sec('node', 'Login node', `${gb(a.total.ram)} agents`, `${cores(a)}${memBar(a)}${legend([['cu-needs', 'needs you'], ['cu-working', 'working'], ['cu-sessions', 'other sessions'], ['cu-outside', 'outside Orca'], ['cu-other', 'else'], ['cu-free', 'free']])}
<div class="mini">${ch('agents RAM', gb(a.total.ram), area(T, 'ag_ram', now, { win, cls: 'run', fmt: (x) => `${Math.round(x)} MB in agent sessions` }))}${ch('agents CPU', `${a.total.cpu.toFixed(1)}`, area(T, 'ag_cpu', now, { win, cls: 'run', fmt: (x) => `${x.toFixed(2)} cores in agent sessions` }))}</div>`, tip, `${gb(a.total.ram)} agents, ${used} of ${a.cg.cpu_cap ?? a.host.cores} cores`)
}

// ------------------------------------------------------------------ session rows
function procRows(s) {
  if (!s.top?.length) return ''
  const max = Math.max(1, ...s.top.map((p) => p.ram))
  return `<div class="pr"><div class="gk">busiest processes</div>${s.top.map((p) => `<div class="prr" title="${esc(`${p.cmd}\npid ${p.pid}`)}"><span translate="no">${esc(p.name)}</span><div class="ub"><i style="width:${(100 * p.ram) / max}%"></i></div><span class="num">${gb(p.ram)}</span><span class="num mut">${p.cpu.toFixed(2)}</span></div>`).join('')}</div>`
}
function details(s, ui, now) {
  const t = s.tokens
  const stat = (n, l, tip) => `<div class="st" title="${esc(tip)}"><b class="num">${n}</b><span>${esc(l)}</span></div>`
  const stats = t ? `<div class="sts">${stat(kn(s.msgs ?? 0), 'messages', 'Prompts and replies in this session')}${stat(kn(t.o), 'output tokens', 'Tokens the model wrote')}${stat(kn(t.ctx), 'context', 'Tokens in the context window now')}${stat(kn(t.c), 'cache reads', 'Tokens served from the prompt cache over the session')}</div>` : ''
  const age = s.age != null ? `session ${short(s.age)}` : ''
  const closable = s.kind === 'terminal' && (s.vs === 'done' || s.vs === 'idle')
  const subs = s.subs?.length ? `<div class="pr"><div class="gk">subagents</div>${s.subs.map((x) => `<div class="sub1" title="${esc(x.name)}"><i class="gly g-working"></i><span>${esc(x.name)}</span><em class="num">${short(now / 1000 - x.since)}</em></div>`).join('')}</div>` : ''
  return `<div class="agd">${stats}
${s.tool ? `<div class="tl1" title="The tool this agent is running now"><i class="gly g-working"></i><span translate="no">${esc(s.tool)}</span></div>` : ''}
${s.last ? `<div class="last" title="${esc(s.last)}">${esc(s.last)}</div>` : ''}${subs}${procRows(s)}
<div class="agf"><span class="mut">${esc([age, s.model, s.procs ? plural(s.procs, 'process', 'processes') : ''].filter(Boolean).join(' · '))}</span>${closable ? `<button class="btn sm" data-act="close" data-id="${esc(s.id)}">Close</button>` : s.kind === 'chat' ? '<span class="mut" title="Orca\'s CLI has no command to close a chat; close it in Orca">chat</span>' : ''}</div></div>`
}
function row(s, v, ui, now, maxRam) {
  const since = s.since ? short((now - s.since) / 1000) : ''
  const tip = `${s.title || s.ws} · ${agName(s.agent)} · ${STATE_WORD[s.vs]} for ${since}\n${s.repo ? `${s.repo} / ` : ''}${s.ws}${s.ram ? `\nRAM ${gb(s.ram)}, CPU ${s.cpu.toFixed(2)} cores` : ''}`
  const open = ui.open?.[s.id] ? ' open' : ''
  return `<details class="ag ${s.vs}"${open} data-k="ag-${esc(s.id)}" data-sid="${esc(s.id)}"><summary title="${esc(tip)}" style="--r:${maxRam ? Math.round((100 * s.ram) / maxRam) : 0}%">${glyph(s.vs)}<span class="ti">${esc(s.title || s.ws)}</span>${s.agent === 'claude' ? '<i></i>' : `<em class="tag">${esc(agName(s.agent))}</em>`}<span class="num ag-t">${since}</span><span class="num ag-r">${s.ram ? gb(s.ram) : ''}</span>${spark(s.spark)}</summary>${details(s, ui, now)}</details>`
}

// ------------------------------------------------------------------ bots and their homes
const clock = (ms, now) => { const s = (ms - now) / 1000; return s < 0 ? 'due' : s < 5400 ? `in ${short(s)}` : new Date(ms).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }) }
function botBlock(b, v, ui, now, maxRam) {
  const a = v.agents
  const mine = (a?.sessions ?? []).filter((s) => s.home && s.ws === b.name)
  const byId = Object.fromEntries(mine.map((s) => [s.id, s]))
  const needsItems = b.items.filter((i) => i.status === 'needs_you')
  const needs = mine.some((s) => s.vs === 'needs') || needsItems.length
  const ram = sum(mine.map((s) => s.ram)), cpu = sum(mine.map((s) => s.cpu))
  const flt = ui.filter
  const show = (s) => !flt || s.vs === flt
  let others = 0
  const chatRows = b.chats.map((c) => {
    const s = byId[c.id]
    if (s) return show(s) ? row({ ...s, title: c.title || s.title || 'Home' }, v, ui, now, maxRam) : ''
    if (flt || ++others > 3) return ''
    return `<div class="ag idle off" title="${esc(`${c.title || 'chat'}\nasked: ${c.asked}\nsaid: ${c.said}`)}"><div class="sm">${glyph('idle')}<span class="ti">${esc(c.title || 'chat')}</span><i></i><span class="num ag-t">${c.at ? short((now - c.at) / 1000) : ''}</span></div></div>`
  }).join('')
  const work = b.work.map((w) => `<div class="wk" title="${esc(`${w.title}\n${w.ws} · ${w.agent} · ${w.state}`)}">${glyph(w.state === 'working' ? 'working' : 'done')}<span class="ti">${esc(w.title)}</span><span class="num ag-t">${w.at ? short((now - w.at) / 1000) : ''}</span></div>`).join('')
  const items = b.items.map((i) => `<div class="wk it ${i.status === 'needs_you' ? 'needs' : ''}" title="${esc(`#${i.n} ${i.title} (${i.status.replace('_', ' ')})`)}">${glyph(i.status === 'needs_you' ? 'needs' : 'idle')}<span class="ti">${esc(i.title)}</span></div>`).join('')
  const autos = b.automations.map((x) => `<div class="wk" title="${esc(`${x.name}\n${x.rrule}${x.on ? '' : ' (off)'}`)}"><i class="gly g-clock" aria-hidden="true"></i><span class="ti">${esc(x.name)}</span><span class="num ag-t">${x.next && x.on ? clock(x.next, now) : 'off'}</span></div>`).join('')
  const sub = (k, label, html, extra = '') => (html ? `<div class="bsub"><div class="gk">${label}${extra}</div>${html}</div>` : '')
  const tip = `${b.name} (${b.agent})${b.paused ? ' · paused' : ''}\n${plural(b.chats_n, 'chat')}, ${plural(b.work.length, 'worker')} running or stopped, ${b.work_done} finished\nOpen items: ${Object.entries(b.item_counts).map(([k, n]) => `${n} ${k.replace('_', ' ')}`).join(', ') || 'none'}`
  return `<section class="bot ${needs ? 'needs' : ''}" data-k="bot-${esc(b.id)}"><div class="bh" title="${esc(tip)}"><b translate="no">${esc(b.name)}</b><em class="tag">${esc(agName(b.agent))}</em>${needs ? '<i class="gly g-needs" role="img" aria-label="needs you" title="needs you"></i>' : ''}<span class="num mut">${ram ? gb(ram) : ''}${cpu >= 0.01 ? ` · ${cpu.toFixed(2)}` : ''}</span></div>
${chatRows}${sub('w', 'workers', work, b.work_done ? `<span class="mut"> · ${b.work_done} finished</span>` : '')}${sub('i', 'needs you', items)}${sub('a', 'automations', autos)}</section>`
}

// ------------------------------------------------------------------ outside Orca
function outsideRows(v, ui, now) {
  const a = v.agents
  if (!a?.outside.length) return ''
  const max = Math.max(1, ...a.outside.map((o) => o.ram))
  const armed = ui.armed?.kind === 'quit' ? ui.armed.pid : null
  const ramAll = gb(sum(a.outside.map((o) => o.ram)))
  return sec('outside', 'Outside Orca', ramAll, `${a.outside.map((o) => `<div class="ag out" data-k="out-${o.pid}"><div class="sm" title="${esc(`${o.cmd}\npid ${o.pid}, ${plural(o.procs, 'process', 'processes')}, CPU ${o.cpu.toFixed(2)} cores`)}" style="--r:${Math.round((100 * o.ram) / max)}%"><i class="gly g-done" aria-hidden="true"></i><span class="ti" translate="no">${esc(o.label || o.name)}${o.note ? `<small>${esc(o.note)}</small>` : ''}</span><i></i><span class="num ag-t">${short(o.age)}</span><span class="num ag-r">${gb(o.ram)}</span>${spark(o.spark)}<button class="btn sm ${armed === o.pid ? 'hot' : ''}" data-act="quit" data-pid="${o.pid}" title="Send SIGTERM to it and what it started; it can save and exit. Press twice.">Quit</button></div></div>`).join('')}`, 'Agent CLIs of yours that no Orca session owns', `${plural(a.outside.length, 'agent')}, ${ramAll}`)
}

// ------------------------------------------------------------------ banner for the second press
function banner(ui, now) {
  const ar = ui.armed
  if (!ar) return ui.msg ? `<div class="bn" role="status" data-k="bn"><span>${esc(ui.msg)}</span><button class="btn sm" data-act="dismiss">OK</button></div>` : ''
  const left = Math.max(0, Math.round((ar.at + ar.ttl * 1000 - now) / 1000))
  if (ar.kind === 'quit') {
    const w = ar.will_quit
    return `<div class="bn hot" role="alertdialog" data-k="bn"><span>Quit <b translate="no">${esc(w.name)}</b>${w.note ? ` (${esc(w.note)})` : ''} (pid ${w.pid}, ${short(w.age)}, ${gb(w.ram)})? It and what it started get SIGTERM and can save.</span><button class="btn sm hot" data-act="confirm" ${left ? '' : 'disabled'}>Press again to quit</button><button class="btn sm" data-act="cancel">Cancel</button></div>`
  }
  return `<div class="bn hot" role="alertdialog" data-k="bn"><span>Close ${plural(ar.will_close.length, 'session')}: ${ar.will_close.map((r) => esc(r.title || r.ws)).join(', ')}${ar.refused?.length ? `. Not closable: ${ar.refused.length}` : ''}</span><button class="btn sm hot" data-act="confirm" ${left ? '' : 'disabled'}>Press again to close</button><button class="btn sm" data-act="cancel">Cancel</button></div>`
}

// ------------------------------------------------------------------ the page
export function agentsView(v, ui, now) {
  setCtx(ui, 'agents')
  const a = v.agents, web = !!ui.web
  if (!a && !v.bots) return `<div class="viz">${loginNode(v, now)}<div class="gempty">No agent data yet. The server collects it while a panel or page is open.</div></div>`
  const sessions = a?.sessions ?? []
  const count = (k) => sessions.filter((s) => s.vs === k).length
  const flt = ui.filter
  const chips = ['needs', 'working', 'done', 'idle'].map((k) => `<button class="flt" data-act="filter" data-v="${k}" aria-pressed="${flt === k}" ${count(k) ? '' : 'disabled'} title="${esc(k === 'idle' ? `Finished and quiet for ${a?.idle_hours ?? 2} h. Orca has no command to close a chat, so only terminal agents can be closed from here.` : `Show only ${STATE_WORD[k]} sessions; press again to show all`)}">${glyph(k)}<b class="num">${count(k)}</b><span>${STATE_WORD[k]}</span></button>`).join('')
  const closableIdle = sessions.filter((s) => s.kind === 'terminal' && (s.vs === 'idle' || s.vs === 'done')).map((s) => s.id)
  const idleBtn = closableIdle.length ? `<button class="btn sm" data-act="close-idle" data-ids="${esc(closableIdle.join(','))}">Close idle ${closableIdle.length}</button>` : ''
  const maxRam = Math.max(1, ...sessions.map((s) => s.ram), 1)
  const projects = {}
  for (const s of sessions) if (!s.home) (projects[s.repo || s.ws] ??= []).push(s)
  const projBlocks = Object.entries(projects).sort((x, y) => Math.min(...x[1].map((s) => ORDER[s.vs])) - Math.min(...y[1].map((s) => ORDER[s.vs])) || sum(y[1].map((s) => s.ram)) - sum(x[1].map((s) => s.ram))).map(([ws, list]) => {
    const ordered = sortSessions(list).filter((s) => !flt || s.vs === flt)
    if (!ordered.length) return ''
    const live = ordered.filter((s) => s.vs === 'needs' || s.vs === 'working'), rest = ordered.filter((s) => s.vs !== 'needs' && s.vs !== 'working')
    const ram = sum(list.map((s) => s.ram))
    return `<section class="bot proj ${live.some((s) => s.vs === 'needs') ? 'needs' : ''}" data-k="proj-${esc(ws)}"><div class="bh"><b translate="no">${esc(ws)}</b><span class="num mut">${ram ? gb(ram) : ''}</span></div>${live.map((s) => row(s, v, ui, now, maxRam)).join('')}${rest.length > 3 && !flt ? `<details class="more" data-k="more-${esc(ws)}"><summary>${rest.length} finished</summary>${rest.map((s) => row(s, v, ui, now, maxRam)).join('')}</details>` : rest.map((s) => row(s, v, ui, now, maxRam)).join('')}</section>`
  }).join('')
  const needsBot = (b) => (sessions.some((s) => s.home && s.ws === b.name && s.vs === 'needs') || b.items.some((i) => i.status === 'needs_you') ? 0 : 1)
  const bots = [...(v.bots?.bots ?? [])].sort((x, y) => needsBot(x) - needsBot(y)).map((b) => botBlock(b, v, ui, now, maxRam)).join('')
  const head = `<div class="flts" data-k="flts">${chips}${idleBtn}</div>`
  const nBots = (v.bots?.bots ?? []).length, nNeed = (v.bots?.bots ?? []).filter((b) => needsBot(b) === 0).length
  const botsSec = bots ? sec('bots', 'Bots (Home)', '', bots, '', `${plural(nBots, 'bot')}${nNeed ? `, ${nNeed} need${nNeed === 1 ? 's' : ''} you` : ''}`) : ''
  const projSec = projBlocks ? sec('projects', 'Projects', '', projBlocks, '', `${plural(Object.keys(projects).length, 'project')}, ${plural(Object.values(projects).flat().length, 'session')}`) : ''
  const err = a?.error || (v.bots?.errors ?? [])[0] ? `<div class="gempty mut" title="${esc([a?.error, ...(v.bots?.errors ?? [])].filter(Boolean).join('\n'))}">Some agent data could not be read (hover)</div>` : ''
  const out = outsideRows(v, ui, now)
  if (!web) return `<div class="viz agv">${banner(ui, now)}${loginNode(v, now)}${head}${botsSec}${projSec}${out}${err}</div>`
  return `<div class="viz agv va-cols"><div class="va-1">${banner(ui, now)}${loginNode(v, now)}${out}${err}</div><div class="va-2">${head}${botsSec}</div><div class="va-3">${projSec}</div></div>`
}

/** Sessions that need the owner (for the Agents tab badge). */
export const needsYou = (v) => (v.agents?.sessions ?? []).filter((s) => s.vs === 'needs').length
