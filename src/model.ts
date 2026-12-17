// Pure logic: merge dashboard data, build the compact view, detect job transitions.
import type { ClusterView, GpuView, HistoryData, JobView, NodeView, PartView, ViewState } from './protocol'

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

/** Rolling samples (ring buffer, default 3 h at 10 s). Fed from data the worker already has: no extra Slurm calls. */
export class History {
  cpu: (number | null)[] = []
  mem: (number | null)[] = []
  gpu: (number | null)[] = []
  mine: (number | null)[] = []
  myCpu: (number | null)[] = []
  myGpu: (number | null)[] = []
  types: Record<string, (number | null)[]> = {}
  private last = 0
  constructor(private max = 1080, readonly step = 10000) {}
  get length(): number { return this.cpu.length }
  data(): HistoryData { return { step: this.step, cpu: this.cpu, mem: this.mem, gpu: this.gpu, mine: this.mine, myCpu: this.myCpu, myGpu: this.myGpu, types: this.types } }
  load(v: any): void {
    if (!v || !Array.isArray(v.cpu) || v.step !== this.step) return
    this.cpu = v.cpu.slice(-this.max); this.mem = (v.mem ?? []).slice(-this.max); this.gpu = (v.gpu ?? []).slice(-this.max); this.mine = (v.mine ?? []).slice(-this.max)
    this.myCpu = (v.myCpu ?? []).slice(-this.max); this.myGpu = (v.myGpu ?? []).slice(-this.max)
    this.types = Object.fromEntries(Object.entries(v.types ?? {}).map(([k, a]: any) => [k, a.slice(-this.max)]))
  }
  /** Returns true when a sample was added (at most one per `step`). */
  sample(c: ClusterView | null, gpus: GpuView[], running: number, mine: { cpus: number; gpus: number }, now = Date.now()): boolean {
    if (!c || now - this.last < this.step) return false
    this.last = now
    const p = (a: number, t: number) => (t ? Math.round((1000 * a) / t) / 10 : 0)
    this.cpu.push(p(c.cpuAlloc, c.cpuTotal)); this.mem.push(p(c.memAlloc, c.memTotal)); this.gpu.push(p(c.gpuUsed, c.gpuTotal)); this.mine.push(running); this.myCpu.push(mine.cpus); this.myGpu.push(mine.gpus)
    const n = this.cpu.length
    for (const g of gpus) { const a = (this.types[g.label] ??= new Array(n - 1).fill(null)); a.push(p(g.used, g.total)) }
    for (const [k, a] of Object.entries(this.types)) if (a.length < n) a.push(null)
    if (n > this.max) { for (const a of [this.cpu, this.mem, this.gpu, this.mine, this.myCpu, this.myGpu, ...Object.values(this.types)]) a.shift() }
    return true
  }
}

export const FINAL = ['COMPLETED', 'FAILED', 'TIMEOUT', 'CANCELLED', 'OUT_OF_MEMORY', 'NODE_FAIL', 'PREEMPTED', 'BOOT_FAIL', 'DEADLINE']
const FLASH_MS = 4000

type Json = any

/** Accumulated dashboard sections (same shape as /api/snapshot). */
export class Monitor {
  data: { mine: Json; fast: Json; slow: Json; limits: Json; errors: Json } = { mine: null, fast: null, slow: null, limits: null, errors: {} }
  user = ''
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
    for (const k of ['mine', 'fast', 'slow', 'limits', 'errors'] as const) {
      if (sections[k] === undefined || sections[k] === null) continue
      if (JSON.stringify(strip(this.data[k])) !== JSON.stringify(strip(sections[k]))) changed.push(k)
      if (k === 'mine') this.mineAt = now
      this.data[k] = sections[k]
    }
    if (meta?.user) this.user = meta.user
    this.tick(meta, now)
    if (changed.length) this.lastChangeAt = now
    this.markFlash(changed, now)
    return { changed }
  }

  /** Per-poll heartbeat: {now, polled|checked}. */
  tick(meta: Json, now = Date.now()): void {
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
      flash: (this.flash.get('job:' + j.id) ?? 0) > now, estAt: typeof j.est_at === 'number' ? j.est_at * 1000 : null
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
          by.set(g.label, { label: g.label, free: g.total - g.used, used: g.used, total: g.total, queue, flash: false })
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
      cpuAlloc: n.cpu_alloc, cpuTotal: n.cpu_total, memAlloc: n.mem_alloc, memTotal: n.mem_total, load: n.load ?? 0,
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

  finalState(id: string): string | null {
    const h = (this.data.slow?.history ?? []).find((x: Json) => String(x.id) === id)
    const s = h?.state ? String(h.state).split(' ')[0] : null
    return s && FINAL.includes(s) ? s : null
  }

  view(base: Pick<ViewState, 'conn' | 'transport' | 'error' | 'notify' | 'hasToken' | 'tunnel'>, now = Date.now()): ViewState {
    for (const [k, t] of this.flash) if (t <= now) this.flash.delete(k)
    const jobs = this.jobs(now)
    return {
      ...base, user: this.user, jobs, gpus: this.gpus(now), parts: this.parts(), nodeList: this.nodeList(), cluster: this.cluster(),
      limits: this.data.limits ?? null, queue: this.data.fast?.queue ?? null, myCpus: jobs.filter((j) => j.state === 'RUNNING').reduce((a, j) => a + j.cpus, 0),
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

export function statusText(v: ViewState): { text: string; tone: 'neutral' | 'warning' | 'danger' } {
  if (v.conn === 'live') return { text: `Adroit: ${v.running} running · ${v.pending} pending`, tone: 'neutral' }
  if (v.conn === 'duo') return { text: 'Adroit: approve Duo on phone', tone: 'warning' }
  if (v.conn === 'duostop') return { text: 'Adroit: Duo needed — reconnect', tone: 'warning' }
  if (v.conn === 'sshkey') return { text: 'Adroit: needs SSH key', tone: 'danger' }
  if (v.conn === 'auth') return { text: 'Adroit: auth error', tone: 'danger' }
  if (v.conn === 'connecting') return { text: 'Adroit: connecting…', tone: 'neutral' }
  return { text: 'Adroit offline', tone: 'warning' }
}
