import { assert, test } from 'orca/testing'
// @ts-ignore plain JS modules shared with the web dashboard
import { render } from './panel/render.js'
// @ts-ignore
import { agentAct } from './panel/agents-actions.js'
import { AgentWatch, agentsText, statusText } from './model'
import type { AgentSession, AgentsView, ViewState } from './protocol'

const NOW = 1_000_000_000_000, MB = 1048576, GB = 1073741824
const S = (id: string, o: Partial<AgentSession>): AgentSession => ({ kind: 'chat', agent: 'claude', state: 'done', vs: 'done', since: NOW - 60_000, wt: 'w', ws: 'Project', title: id, last: '', home: false, ram: 0, cpu: 0, pid: null, spark: [], ...o, id }) as AgentSession
function agents(sessions: AgentSession[], cg: Partial<AgentsView['cg']> = {}): AgentsView {
  return { at: NOW / 1000, error: '', idle_hours: 2, host: { mem_total: 400 * GB, mem_avail: 300 * GB, cores: 32, load1: 1 }, cg: { mem_max: 100 * GB, mem_cur: 10 * GB, ws: 10 * GB, anon: 2 * GB, file: 8 * GB, cpu_cap: 16, cpu_used: 2, ...cg },
    sessions, outside: [{ pid: 4242, start: 1, name: 'codex', cmd: 'codex app-server', age: 28 * 86400, ram: 274 * MB, cpu: 0, procs: 2, spark: [] }],
    ram_by: { needs: 100 * MB, working: 400 * MB, sessions: 50 * MB, outside: 274 * MB }, cpu_by: { needs: 0, working: 1.2, sessions: 0, outside: 0, other: 0.5 }, total: { ram: 824 * MB, cpu: 1.2 } }
}
const base = (a: AgentsView | null): ViewState => ({
  conn: 'live', transport: 't', error: '', user: 'me', running: 0, pending: 0, jobs: [], gpus: [], parts: [], nodeList: [], cluster: null, limits: null, queue: null, trend: null, recent: [], checkedAt: NOW - 1000, lastChangeAt: null,
  notify: true, hasToken: true, tunnel: '', myCpus: 0, myGpus: 0, agents: a, bots: { at: 1, errors: [], bots: [
    { id: 'b1', name: 'Study', agent: 'claude', paused: false, chats_n: 2, chats: [{ id: 'home1', title: 'Lecture notes', at: NOW - 5000, asked: 'q', said: 'a', home: true }, { id: 'old', title: 'Old chat', at: NOW - 86400e3, asked: '', said: '', home: false }],
      work: [{ id: 'w1', title: 'Build the Agents tab', state: 'working', at: NOW - 600e3, agent: 'claude', ws: 'Project' }], work_done: 4, items: [{ n: 1, title: 'Choose a layout', status: 'needs_you' }, { n: 2, title: 'Plugin work', status: 'in_progress' }], item_counts: { needs_you: 1, in_progress: 1 },
      automations: [{ id: 'a', name: 'Quota monitor', next: NOW + 180e3, on: true, rrule: '*/5 * * * *' }] }] }, agtrend: null, version: '0.9.0', alerts: { ramMb: 2048, waitMin: 10 }
} as unknown as ViewState)
const SESS = [S('home1', { home: true, ws: 'Study', title: 'Lecture notes', vs: 'working', state: 'working', ram: 400 * MB, cpu: 0.4, pid: 5, tokens: { i: 1, c: 2e6, o: 15000, ctx: 120000 }, msgs: 320, tool: 'Bash python3 x.py', subs: [{ name: 'Extract figures', since: NOW / 1000 - 90 }], top: [{ pid: 6, name: 'python3', cmd: 'python3 x.py', ram: 180 * MB, cpu: 0.3 }] }),
  S('p-needs', { vs: 'needs', state: 'waiting', ram: 100 * MB, ws: 'Paper', title: 'Check appendix' }), S('p-done', { ws: 'Paper', title: 'Fix copies' }), S('p-idle', { ws: 'Paper', title: 'Audit', vs: 'idle' }),
  S('term', { kind: 'terminal', vs: 'idle', ws: 'Paper', title: 'old terminal' })]
const ui = (o: object = {}) => ({ web: false, isLight: false, view: 'agents', filter: null, armed: null, msg: '', ...o })
const html = (a: AgentsView | null = agents(SESS), u: object = ui()): string => render(base(a), u, NOW)

test('Agents view: login node block with 16 core cells, a memory bar coloured by who uses it, and the last-hour charts', () => {
  const h = html()
  assert.equal((h.match(/class="cu-free"/g) ?? []).length, 16, 'one cell per core of the cgroup cap')
  assert.ok(/class="cu-working"/.test(h) && /class="mu-needs"/.test(h) && /class="mu-outside"/.test(h) && h.includes('class="m80"'))
  assert.ok(h.includes('Your memory limit on adroit5: 10') && h.includes('of 100') && h.includes('needs you 100'))
  assert.ok(h.includes('ceiling 100\u00a0GB, shared node') && h.includes('node free 300\u00a0GB') && h.includes('headroom 90\u00a0GB'), 'the 100 GB is labelled a shared ceiling, next to what the node has free and the smaller of the two')
  assert.ok(h.includes('memory.current (10\u00a0GB, which includes page cache) minus inactive file cache') && h.includes('not a guarantee'), 'the tooltip says which memory number the bar shows')
  assert.ok(h.includes('Your cores on adroit5: 1.70 of 16 in use'))
  assert.ok(!/<p[ >]/.test(h), 'no paragraphs')
})

test('Agents view: needs-you first, state counts as filters, glyphs say the state by shape, rows carry age, RAM and a sparkline', () => {
  const h = html()
  assert.ok(h.indexOf('Check appendix') < h.indexOf('Fix copies') || h.indexOf('<span>Projects') < 0)
  assert.ok(/class="flt" data-act="filter" data-v="needs" aria-pressed="false" [^>]*><i class="gly g-needs"[^>]*><\/i><b class="num">1<\/b><span>needs you/.test(h))
  assert.ok(/data-v="working"[^>]*>.*?<b class="num">1<\/b><span>working/.test(h) && /data-v="idle"[^>]*>.*?<b class="num">2<\/b>/.test(h))
  const row = h.split('<details class="ag working"')[1]
  assert.ok(row.includes('Lecture notes') && row.includes('400 MB') && row.includes('class="sp'))
  const f = html(agents(SESS), ui({ filter: 'needs' }))
  assert.ok(f.includes('Check appendix') && !f.includes('Fix copies') && !f.includes('Lecture notes') && /data-v="needs" aria-pressed="true"/.test(f))
})

test('Agents view: inside a session, tokens, messages, tool now, subagents and busiest processes', () => {
  const d = html().split('<details class="ag working"')[1].split('</details>')[0]
  for (const t of ['320</b><span>messages', '15k</b><span>output tokens', '120k</b><span>context', 'Bash python3 x.py', 'Extract figures', 'busiest processes', '>python3<']) assert.ok(d.includes(t), t)
})

test('Agents view: bots first, each Home with its chats, workers, items that need the owner (orange) and automations', () => {
  const h = html()
  const bot = h.split('class="bot needs"')[1].split('<section class="bot')[0]
  assert.ok(h.indexOf('Bots (Home)') < h.indexOf('<span>Projects'))
  for (const t of ['Lecture notes', 'Old chat', 'Build the Agents tab', '4 finished', 'Choose a layout', 'Quota monitor', 'in 3m']) assert.ok(bot.includes(t), t)
  assert.ok(/class="wk it needs"[^>]*><i class="gly g-needs"/.test(bot) && /class="wk it "[^>]*><i class="gly g-idle"/.test(bot))
  assert.ok(!h.includes('data-k="proj-Study"'), 'home sessions are under their bot, not under Projects')
})

test('Agents view: outside Orca rows with a Quit button; closing is only offered for finished terminal agents, chats say they cannot be closed', () => {
  const h = html()
  assert.ok(h.includes('<span>Outside Orca</span>') && /data-act="quit" data-pid="4242"/.test(h) && h.includes('28d'))
  assert.ok(/data-act="close" data-id="term"/.test(h) && !/data-act="close" data-id="p-done"/.test(h) && h.includes('data-act="close-idle" data-ids="term"'))
  assert.ok(h.includes('Orca\'s CLI has no command to close a chat'))
})

test('Agents view: the Codex daemon row says what it is and Quit says it ends what it started; every row has the same time and RAM cells', () => {
  const a = agents(SESS); (a.outside[0] as any).label = 'Codex app-server daemon'; (a.outside[0] as any).note = 'restarts when Codex is used'
  const h = html(a)
  assert.ok(h.includes('Codex app-server daemon<small>restarts when Codex is used</small>') && h.includes('Send SIGTERM to it and what it started'))
  const q = html(a, ui({ armed: { kind: 'quit', pid: 4242, nonce: 'n', will_quit: { pid: 4242, name: 'Codex app-server daemon', note: 'restarts when Codex is used', age: 86400, ram: 274 * MB }, ttl: 60, at: NOW } }))
  assert.ok(q.includes('Codex app-server daemon</b> (restarts when Codex is used)') && q.includes('It and what it started get SIGTERM'))
  const rows = h.match(/<summary [^>]*>.*?<\/summary>/g) ?? []
  assert.ok(rows.length > 3 && rows.every((r) => /<span class="num ag-t">[^<]*<\/span><span class="num ag-r">[^<]*<\/span>/.test(r)), 'each session row has an age cell then a RAM cell, in the same order, so the columns line up')
})

test('Agents view: the banner after the first press names exactly what will close; the second press button is separate', () => {
  const armed = { kind: 'close', ids: ['term'], nonce: 'n', will_close: [{ id: 'term', title: 'old terminal', ws: 'Paper' }], refused: [{ id: 'p-done', why: 'a chat' }], ttl: 60, at: NOW }
  const h = html(agents(SESS), ui({ armed }))
  assert.ok(h.includes('Close 1 session: old terminal') && h.includes('Not closable: 1') && h.includes('data-act="confirm"') && h.includes('Press again to close'))
  const q = html(agents(SESS), ui({ armed: { kind: 'quit', pid: 4242, nonce: 'n', will_quit: { pid: 4242, name: 'codex', age: 28 * 86400, ram: 274 * MB }, ttl: 60, at: NOW } }))
  assert.ok(q.includes('Quit <b translate="no">codex</b> (pid 4242') && q.includes('SIGTERM'))
  const expired = html(agents(SESS), ui({ armed: { ...armed, at: NOW - 120_000 } }))
  assert.ok(/data-act="confirm" disabled/.test(expired), 'an expired confirmation cannot be pressed')
})

test('the two-press flow: first press only asks; a double-click is not a second press; confirm sends the nonce; cancel drops it', async () => {
  const calls: any[] = []
  const call = async (kind: string, body: any) => { calls.push([kind, body]); return body.nonce ? { closed: [{ id: 'term' }], failed: [] } : { armed: true, nonce: 'abc', will_close: [{ id: 'term', title: 'T' }], refused: [], ttl: 60 } }
  const u: any = ui()
  assert.equal(await agentAct(u, 'close', { dataset: { id: 'term' } }, call), true)
  assert.equal(u.armed.nonce, 'abc'); assert.deepEqual(calls, [['close', { ids: ['term'] }]], 'the first press carries no nonce')
  assert.equal(await agentAct(u, 'confirm', {}, call), false, 'a double-click lands inside the guard time and does nothing'); assert.equal(calls.length, 1)
  u.armed.at -= 1000
  await agentAct(u, 'confirm', {}, call)
  assert.deepEqual(calls[1], ['close', { ids: ['term'], nonce: 'abc' }]); assert.equal(u.armed, null); assert.ok(u.msg.startsWith('Closed 1'))
  await agentAct(u, 'close', { dataset: { id: 'term' } }, call); await agentAct(u, 'cancel', {}, call); assert.equal(u.armed, null)
  const refuse: any = ui(); await agentAct(refuse, 'close', { dataset: { id: 'c' } }, async () => ({ armed: false, refused: [{ id: 'c', title: 'Chat', why: 'a chat' }] }))
  assert.ok(refuse.msg.includes('Nothing to close') && refuse.armed === null)
  const upd: any = ui(); await agentAct(upd, 'update-check', {}, async () => ({ current: '0.9.0', latest: '0.9.1', status: 'newer', url: 'https://x' }))
  assert.ok(upd.update.msg.includes('0.9.1 is out') && upd.update.url === 'https://x')
})

test('header switch CPU | GPU | Class | Reef | Agents is plain text buttons with a dot when an agent needs you; settings show alerts and the version with a check button', () => {
  const h = html()
  assert.ok(/<nav class="vsw"[^>]*><button data-act="view" data-v="cpu" aria-pressed="false">CPU<\/button><i aria-hidden="true"><\/i><button data-act="view" data-v="gpu" aria-pressed="false">GPU<\/button><i aria-hidden="true"><\/i><button data-act="view" data-v="class" aria-pressed="false">Class<\/button><i aria-hidden="true"><\/i><button data-act="view" data-v="reef" aria-pressed="false">Reef<\/button><i aria-hidden="true"><\/i><button data-act="view" data-v="agents" aria-pressed="true">Agents<b class="nd"/.test(h))
  const s = html(agents(SESS), ui({ settings: true }))
  assert.ok(s.includes('Adroit Monitor 0.9.0') && s.includes('data-act="update-check"') && s.includes('data-act="alert-ram"') && s.includes('<option value="2048" selected>2048 MB</option>') && s.includes('<option value="10" selected>10 min</option>'))
  const c = render(base(agents(SESS)), { ...ui(), view: 'cluster' }, NOW), g = render(base(agents(SESS)), { ...ui(), view: 'gpu' }, NOW)
  assert.ok(c.includes('aria-pressed="true">CPU') && g.includes('aria-pressed="true">GPU') && !c.includes('Bots (Home)'), 'the old saved view cluster means CPU')
})

test('web Agents page: three columns, login node first, bots in the middle, projects on the right', () => {
  const h = html(agents(SESS), ui({ web: true }))
  assert.equal((h.match(/class="va-[123]"/g) ?? []).length, 3)
  assert.ok(h.indexOf('<span>Login node') < h.indexOf('<span>Bots (Home)') && h.indexOf('<span>Bots (Home)') < h.indexOf('<span>Projects') && h.includes('Check for updates'))
})

test('status bar: working agents and the RAM of all sessions; amber when an agent needs you or the cgroup is above 80 %, red over the RAM limit', () => {
  const v = base(agents(SESS))
  assert.equal(agentsText(v.agents), ' · 1 agent 824 MB')
  assert.deepEqual(statusText(v), { text: 'Adroit: 0 running · 0 pending · 1 agent 824 MB', tone: 'warning' })
  const calm = base(agents([S('x', { vs: 'working', ram: 100 * MB })])); assert.equal(statusText(calm).tone, 'neutral')
  assert.equal(statusText(base(agents([S('x', { vs: 'working', ram: 3000 * MB })]))).tone, 'danger')
  assert.equal(statusText(base(agents([S('x', { vs: 'done' })], { ws: 85 * GB }))).tone, 'warning')
  assert.equal(agentsText(null), '')
})

test('alerts: RAM once per session and re-armed below 90 %, waiting once per wait after N minutes, cgroup above 80 % once, 0 turns one off', () => {
  const w = new AgentWatch(), set = { ramMb: 2048, waitMin: 10 }
  const big = S('a', { agent: 'claude', title: 'Big', ram: 3000 * MB }), wait = S('b', { vs: 'needs', since: NOW - 11 * 60000, title: 'Asks' })
  let ev = w.update(agents([big, wait], { ws: 85 * GB }), set, NOW)
  assert.deepEqual(ev.map((e) => e.kind).sort(), ['cgroup', 'ram', 'wait'])
  assert.deepEqual(w.update(agents([big, wait], { ws: 85 * GB }), set, NOW + 5000), [], 'each fires once')
  assert.equal(w.update(agents([S('a', { ram: 1000 * MB }), wait], { ws: 50 * GB }), set, NOW + 6000).length, 0)
  ev = w.update(agents([S('a', { ram: 3000 * MB }), wait], { ws: 85 * GB }), set, NOW + 7000)
  assert.deepEqual(ev.map((e) => e.kind).sort(), ['cgroup', 'ram'], 're-armed after dropping below 90 % / 70 %; the same wait does not repeat')
  assert.deepEqual(new AgentWatch().update(agents([big, S('c', { vs: 'needs', since: NOW - 5 * 60000 })]), { ramMb: 0, waitMin: 10 }, NOW), [], 'RAM off; 5 min < 10 min')
  assert.equal(new AgentWatch().update(agents([S('c', { vs: 'needs', since: NOW - 5 * 60000 })]), { ramMb: 0, waitMin: 3 }, NOW)[0].kind, 'wait')
  assert.equal(new AgentWatch().update(null, set, NOW).length, 0)
})

test('Agents sections fold too, with summaries: login node, bots, projects, outside', () => {
  const h = html(agents(SESS), ui({ fold: { agents: { node: true, bots: true, projects: true, outside: true } } }))
  for (const t of ['824\u00a0MB agents, 1.7 of 16 cores', '1\u00a0bot, 1 needs you', '1\u00a0project, 4\u00a0sessions', '1\u00a0agent, 274\u00a0MB']) assert.ok(h.includes(t), t)
  assert.ok(!h.includes('class="cores"') && !h.includes('class="bot') && !h.includes('data-act="quit"'), 'folded bodies are not drawn')
  assert.equal((h.match(/aria-expanded="false"/g) ?? []).length, 4)
})
