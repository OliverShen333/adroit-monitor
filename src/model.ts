// Pure logic: merge dashboard data, build the compact view, detect job transitions.
import type { AgentsView, AlertSettings, ClusterView, GpuView, JobView, NodeView, PartView, RecentJob, ViewState } from './protocol'

/** "1-00:00:00" / "4:00:00" / "30:00" -> seconds. */
export function parseLimit(l: string): number | null {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(l ?? '')
  if (!m) return null
  return (Number(m[1] ?? 0) * 24 + Number(m[2] ?? 0)) * 3600 + Number(m[3]) * 60 + Number(m[4])
}
function usedPct(j: any, mineAt: number, now: number): number | null {
  const lim = parseLimit(j.limit)
  if (j.state !== 'RUNNING' || !lim || typeof j.elapsed_s !== 'number') return null
  return Math.min(100, Math.round(((j.elapsed_s + Math.max(0, now - mineAt) / 1000) / lim) * 100))
}

export const FINAL = ['COMPLETED', 'FAILED', 'TIMEOUT', 'CANCELLED', 'OUT_OF_MEMORY', 'NODE_FAIL', 'PREEMPTED', 'BOOT_FAIL', 'DEADLINE']
const FLASH_MS = 4000

type Json = any

/** Accumulated dashboard sections (same shape as /api/snapshot). */
export class Monitor {
  data: { mine: Json; fast: Json; slow: Json; limits: Json; trend: Json; agents: Json; bots: Json; agtrend: Json; storage: Json; errors: Json } = { mine: null, fast: null, slow: null, limits: null, trend: null, agents: null, bots: null, agtrend: null, storage: null, errors: {} }
  user = ''
  version = ''
  cadence: ViewState['cadence'] = null
  /** Server `polled.mine` mapped to the client clock (ms), or the receipt time. */
  checkedAt: number | null = null
  lastChangeAt: number | null = null
  /** key -> expiry (ms) of "just changed" highlighting. */
  flash = new Map<string, number>()
  private mineAt = 0 // client time the 'mine' section was last refreshed

  /** A full /api/snapshot body, or an SSE `update` body ({sections, meta}). */
  apply(msg: Json, now = Date.now()): { changed: string[] } {
    const sections = msg.sections ?? msg
    const meta = msg.meta ?? msg
    const changed: string[] = []
    for (const k of ['mine', 'fast', 'slow', 'limits', 'trend', 'agents', 'bots', 'agtrend', 'storage', 'errors'] as const) {
      if (sections[k] === undefined || sections[k] === null) continue
      if (JSON.stringify(strip(this.data[k])) !== JSON.stringify(strip(sections[k]))) changed.push(k)
      if (k === 'mine') this.mineAt = now
      this.data[k] = sections[k]
    }
    if (meta?.user) this.user = meta.user
    if (meta?.version) this.version = String(meta.version)
    if (meta?.cadence) this.cadence = meta.cadence
    this.tick(meta, now)
    if (changed.length) this.lastChangeAt = now
    this.markFlash(changed, now)
    return { changed }
  }

  /** Per-poll heartbeat: {now, polled|checked}. */
  tick(meta: Json, now = Date.now()): void {
    if (meta?.cadence) this.cadence = meta.cadence
    const polled = meta?.polled ?? meta?.checked
    const sNow = meta?.now
    if (polled && typeof sNow === 'number') {
      const t = Math.max(polled.mine ?? 0, polled.fast ?? 0)
      this.checkedAt = t ? now - Math.max(0, (sNow - t) * 1000) : now
    } else this.checkedAt = now
  }

  private prevJobs = new Map<string, string>()
  private prevGpu = new Map<string, string>()
  private markFlash(changed: string[], now: number): void {
    if (changed.includes('mine')) {
      const cur = new Map<string, string>((this.data.mine?.jobs ?? []).map((j: Json) => [j.id, j.state + '|' + j.reason]))
      for (const [id, s] of cur) if (this.prevJobs.size && this.prevJobs.get(id) !== s) this.flash.set('job:' + id, now + FLASH_MS)
      this.prevJobs = cur
    }
    if (changed.includes('fast')) {
      const cur = new Map<string, string>()
      for (const g of this.gpus()) cur.set(g.label, g.used + '/' + g.total)
      for (const [l, s] of cur) if (this.prevGpu.size && this.prevGpu.get(l) !== s) this.flash.set('gpu:' + l, now + FLASH_MS)
      this.prevGpu = cur
    }
  }

  jobs(now = Date.now()): JobView[] {
    return (this.data.mine?.jobs ?? []).map((j: Json): JobView => ({
      id: String(j.id), name: String(j.name ?? ''), state: String(j.state), reason: j.reason && j.reason !== 'None' ? String(j.reason) : '',
      partition: String(j.partition ?? ''), gpus: Number(j.gpus) || 0,
      startMs: j.state === 'RUNNING' && typeof j.elapsed_s === 'number' ? this.mineAt - j.elapsed_s * 1000 : null,
      usedPct: usedPct(j, this.mineAt, now), limit: String(j.limit ?? ''), qos: String(j.qos ?? ''), cpus: Number(j.cpus) || 0, mem: String(j.mem ?? ''),
      flash: (this.flash.get('job:' + j.id) ?? 0) > now, estAt: typeof j.est_at === 'number' ? j.est_at * 1000 : null,
      cpuBusy: typeof j.cpu_busy === 'number' ? j.cpu_busy : null, memUsedMb: typeof j.mem_used_mb === 'number' ? j.mem_used_mb : null
    }))
  }

  /** GPU types merged across partitions (a type listed in several partitions counts once, from the largest). */
  gpus(now = Date.now()): GpuView[] {
    const by = new Map<string, GpuView>()
    for (const p of this.data.fast?.partitions ?? []) {
      for (const g of p.gpu_types ?? []) {
        const queue = g.queue_effective ?? 0
        const cur = by.get(g.label)
        if (!cur || g.total > cur.total)
          by.set(g.label, { label: g.label, free: g.total - g.used, used: g.used, total: g.total, queue, flash: false, holders: (g.holders ?? []).map((h: Json) => ({ u: String(h.u), g: Number(h.g) || 0, rem: Number(h.rem) || 0 })) })
      }
    }
    return [...by.values()].map((g) => ({ ...g, flash: (this.flash.get('gpu:' + g.label) ?? 0) > now }))
  }

  parts(): PartView[] {
    return (this.data.fast?.partitions ?? []).map((p: Json): PartView => ({
      name: p.name, idleNodes: p.nodes_idle + p.nodes_mixed, nodes: p.nodes_total, cpuIdle: p.cpu_idle, cpuAlloc: p.cpu_alloc ?? 0,
      cpuTotal: p.cpu_total, memAlloc: p.mem_alloc ?? 0, memTotal: p.mem_total ?? 0, gpuUsed: p.gpu_used ?? 0, gpuTotal: p.gpu_total ?? 0,
      running: p.running, pending: p.pending_effective ?? p.pending, flash: false
    }))
  }

  nodeList(): NodeView[] {
    return (this.data.fast?.nodes ?? []).map((n: Json): NodeView => ({
      name: n.node, partitions: (n.partitions ?? []).join(','), state: n.state, bad: ['down', 'drain', 'other'].includes(n.bucket),
      cpuAlloc: n.cpu_alloc, cpuTotal: n.cpu_total, memAlloc: n.mem_alloc, memTotal: n.mem_total, load: n.load ?? 0, users: n.users ?? [],
      gpus: Object.values(n.gpus ?? {}).map((g: any) => `${g.label} ${g.used}/${g.total}`).join(' ')
    }))
  }

  cluster(): ClusterView | null {
    const c = this.data.fast?.cluster
    if (!c || c.cpu_total === undefined) return null
    const b = c.buckets ?? {}
    return {
      nodes: c.nodes, down: (b.down ?? 0) + (b.drain ?? 0) + (b.other ?? 0), cpuAlloc: c.cpu_alloc, cpuTotal: c.cpu_total,
      memAlloc: c.mem_alloc ?? 0, memTotal: c.mem_total ?? 0, gpuUsed: c.gpu_used ?? 0, gpuTotal: c.gpu_total ?? 0, load: c.load ?? 0,
      buckets: { ...b }
    }
  }

  /** Jobs of mine that ended in the last 24 h. Anything still running or waiting is left out. */
  recent(now = Date.now()): RecentJob[] {
    return (this.data.slow?.history ?? [])
      .filter((h: Json) => typeof h.end_at === 'number' && h.end_at * 1000 <= now && now - h.end_at * 1000 < 86400000 && !['RUNNING', 'PENDING', 'COMPLETING', 'SUSPENDED', 'REQUEUED'].includes(String(h.state)))
      .map((h: Json): RecentJob => ({ id: String(h.id), name: String(h.name ?? ''), state: String(h.state), elapsedS: parseElapsed(h.elapsed), endMs: h.end_at * 1000, cpus: Number(h.cpus) || 0, gpus: Number(h.gpus) || 0, partition: String(h.partition ?? '') }))
  }

  finalState(id: string): string | null {
    const h = (this.data.slow?.history ?? []).find((x: Json) => String(x.id) === id)
    const s = h?.state ? String(h.state).split(' ')[0] : null
    return s && FINAL.includes(s) ? s : null
  }

  view(base: Pick<ViewState, 'conn' | 'transport' | 'error' | 'notify' | 'hasToken' | 'tunnel'> & { alerts?: AlertSettings }, now = Date.now()): ViewState {
    for (const [k, t] of this.flash) if (t <= now) this.flash.delete(k)
    const jobs = this.jobs(now)
    return {
      ...base, user: this.user, jobs, gpus: this.gpus(now), parts: this.parts(), nodeList: this.nodeList(), cluster: this.cluster(),
      limits: this.data.limits ?? null, trend: this.data.trend ?? null, agents: this.data.agents ?? null, bots: this.data.bots ?? null, agtrend: this.data.agtrend ?? null, storage: this.data.storage ?? null, reservations: this.data.slow?.reservations ?? [], version: this.version, cadence: this.cadence,
      alerts: base.alerts ?? { ramMb: 2048, waitMin: 10 }, recent: this.recent(now), queue: this.data.fast?.queue ?? null, cls: this.data.fast?.cls ?? null, class30: this.data.slow?.class30 ?? null, myCpus: jobs.filter((j) => j.state === 'RUNNING').reduce((a, j) => a + j.cpus, 0),
      myGpus: jobs.filter((j) => j.state === 'RUNNING').reduce((a, j) => a + j.gpus, 0),
      running: jobs.filter((j) => j.state === 'RUNNING').length, pending: jobs.filter((j) => j.state === 'PENDING').length,
      checkedAt: this.checkedAt, lastChangeAt: this.lastChangeAt
    }
  }
}

function strip(o: Json): Json {
  if (Array.isArray(o)) return o.map(strip)
  if (o && typeof o === 'object') {
    const r: Json = {}
    for (const k of Object.keys(o)) if (!['elapsed', 'elapsed_s', 'remaining_s'].includes(k)) r[k] = strip(o[k])
    return r
  }
  return o
}

export interface JobEvent { id: string; name: string; from: string | null; to: string }

/** Track my jobs between snapshots. A job that left the queue waits for sacct history (up to `grace` ms). */
export class JobWatch {
  private known = new Map<string, { state: string; name: string }>()
  private gone = new Map<string, { name: string; since: number }>()
  private primed = false
  constructor(private grace = 15000) {}
  export(): [string, { state: string; name: string }][] { return [...this.known] }
  load(rows: unknown): void {
    if (Array.isArray(rows)) { this.known = new Map(rows as any); this.primed = true }
  }

  update(mon: Monitor, now = Date.now()): JobEvent[] {
    const out: JobEvent[] = []
    if (!mon.data.mine) return out
    const cur = new Map<string, { state: string; name: string }>()
    for (const j of mon.data.mine.jobs ?? []) cur.set(String(j.id), { state: String(j.state), name: String(j.name ?? '') })
    if (this.primed) {
      for (const [id, j] of cur) {
        const was = this.known.get(id)
        if (!was) { if (j.state === 'RUNNING') out.push({ id, name: j.name, from: null, to: 'RUNNING' }) }
        else if (was.state !== j.state) out.push({ id, name: j.name, from: was.state, to: j.state })
        this.gone.delete(id)
      }
      for (const [id, j] of this.known) if (!cur.has(id) && !this.gone.has(id)) this.gone.set(id, { name: j.name, since: now })
    }
    for (const [id, g] of this.gone) {
      const fin = mon.finalState(id)
      if (fin) { out.push({ id, name: g.name, from: null, to: fin }); this.gone.delete(id) }
      else if (now - g.since > this.grace) { out.push({ id, name: g.name, from: null, to: 'FINISHED' }); this.gone.delete(id) }
    }
    this.known = cur
    this.primed = true
    return out
  }
  /** Re-check jobs waiting for history, without a new snapshot. */
  pendingGone(): number { return this.gone.size }
}

export function describe(e: JobEvent): { title: string; body: string } {
  const label = `${e.name || 'job'} (#${e.id})`
  if (e.to === 'RUNNING') return { title: 'Adroit job started', body: `${label} is now running` }
  if (e.to === 'COMPLETED') return { title: 'Adroit job completed', body: `${label} completed` }
  if (e.to === 'FINISHED') return { title: 'Adroit job finished', body: `${label} left the queue` }
  return { title: `Adroit job ${e.to.toLowerCase().replace('_', ' ')}`, body: `${label}: ${e.to}` }
}

const mb = (b: number): string => (b >= 1073741824 ? `${(b / 1073741824).toFixed(1)} GB` : `${Math.round(b / 1048576)} MB`)

/** Short agents part of the status bar: working agents and the RAM of all sessions. Empty until the server has agent data. */
export function agentsText(a: AgentsView | null): string {
  if (!a) return ''
  const working = a.sessions.filter((s) => s.vs === 'working').length
  return ` · ${working} agent${working === 1 ? '' : 's'} ${mb(a.total.ram)}`
}

export function statusText(v: ViewState): { text: string; tone: 'neutral' | 'warning' | 'danger' } {
  if (v.conn === 'live') {
    const a = v.agents, over = a && v.alerts.ramMb > 0 && a.sessions.some((s) => s.ram > v.alerts.ramMb * 1048576)
    const needs = !!a && a.sessions.some((s) => s.vs === 'needs'), hot = !!a && a.cg.mem_max != null && (a.cg.ws ?? 0) / a.cg.mem_max >= 0.8
    return { text: `Adroit: ${v.running} running · ${v.pending} pending${agentsText(a)}`, tone: over ? 'danger' : needs || hot ? 'warning' : 'neutral' }
  }
  if (v.conn === 'duo') return { text: 'Adroit: approve Duo on phone', tone: 'warning' }
  if (v.conn === 'duostop') return { text: 'Adroit: Duo needed — reconnect', tone: 'warning' }
  if (v.conn === 'sshkey') return { text: 'Adroit: needs SSH key', tone: 'danger' }
  if (v.conn === 'auth') return { text: 'Adroit: auth error', tone: 'danger' }
  if (v.conn === 'connecting') return { text: 'Adroit: connecting…', tone: 'neutral' }
  return { text: 'Adroit offline', tone: 'warning' }
}

/** sacct Elapsed ("1-02:03:04", "08:46:12", "00:12.345") to seconds. */
function parseElapsed(s: unknown): number {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)/.exec(String(s ?? ''))
  return m ? ((Number(m[1] ?? 0) * 24 + Number(m[2] ?? 0)) * 3600 + Number(m[3]) * 60 + Number(m[4])) : 0
}

export interface AgentAlert { kind: 'ram' | 'wait' | 'cgroup'; id: string; title: string; body: string }

/** Decides when to tell the owner about agents: a session over the RAM limit (once, re-armed below 90 % of it), an agent waiting for the owner longer than N minutes (once per wait),
 *  the user's cgroup above 80 % of its memory (once, re-armed below 70 %). A limit of 0 turns that alert off. */
export class AgentWatch {
  private ram = new Set<string>()
  private waits = new Set<string>()
  private cg = false
  update(a: AgentsView | null, set: AlertSettings, now = Date.now()): AgentAlert[] {
    const out: AgentAlert[] = []
    if (!a) return out
    const live = new Set(a.sessions.map((s) => s.id))
    for (const id of [...this.ram]) if (!live.has(id)) this.ram.delete(id)
    for (const k of [...this.waits]) if (!live.has(k.split('|')[0])) this.waits.delete(k)
    const label = (s: AgentsView['sessions'][number]): string => `${s.agent} · ${s.title || s.ws}`
    for (const s of a.sessions) {
      if (set.ramMb > 0) {
        const lim = set.ramMb * 1048576
        if (s.ram > lim && !this.ram.has(s.id)) { this.ram.add(s.id); out.push({ kind: 'ram', id: s.id, title: 'Agent over its RAM limit', body: `${label(s)} uses ${mb(s.ram)} (limit ${set.ramMb} MB)` }) }
        else if (s.ram < lim * 0.9) this.ram.delete(s.id)
      }
      const key = `${s.id}|${s.since}`
      if (set.waitMin > 0 && s.vs === 'needs' && s.since && now - s.since > set.waitMin * 60000 && !this.waits.has(key)) {
        this.waits.add(key)
        out.push({ kind: 'wait', id: s.id, title: 'An agent is waiting for you', body: `${label(s)} has waited ${Math.round((now - s.since) / 60000)} min` })
      }
    }
    const max = a.cg.mem_max, ws = a.cg.ws
    if (max && ws != null) {
      if (ws / max >= 0.8 && !this.cg) { this.cg = true; out.push({ kind: 'cgroup', id: 'cgroup', title: 'Login node memory is filling up', body: `Your memory limit on adroit5 is ${Math.round((100 * ws) / max)} % used (${mb(ws)} of ${mb(max)})` }) }
      else if (ws / max < 0.7) this.cg = false
    }
    return out
  }
}
