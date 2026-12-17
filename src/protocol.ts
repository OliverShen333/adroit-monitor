// Panel <-> worker contract (declared once; panel.tsx and worker.ts both include it).
export type Conn = 'connecting' | 'live' | 'offline' | 'auth' | 'sshkey' | 'duo' | 'duostop'

export interface JobView {
  id: string
  name: string
  state: string
  reason: string
  partition: string
  gpus: number
  /** Epoch ms the job started running (client clock); null while pending. */
  startMs: number | null
  /** Elapsed share of the time limit, 0-100, or null when unknown/pending. */
  usedPct: number | null
  limit: string
  qos: string
  cpus: number
  mem: string
  flash: boolean
  /** Slurm's estimated start (epoch ms, from squeue --start), null when unknown. */
  estAt: number | null
  /** Live use of a running job from sstat: cores busy (null until two samples exist) and the largest step's memory in MB. Absent for waiting jobs. */
  cpuBusy?: number | null
  memUsedMb?: number | null
}
/** One running GPU job on a type: owner, GPUs it holds, seconds left of its time limit. */
export interface GpuHolder { u: string; g: number; rem: number }
export interface GpuView { label: string; free: number; used: number; total: number; queue: number; flash: boolean; holders: GpuHolder[] }
export interface PartView {
  name: string; idleNodes: number; nodes: number; cpuIdle: number; cpuAlloc: number; cpuTotal: number
  memAlloc: number; memTotal: number; gpuUsed: number; gpuTotal: number; running: number; pending: number; flash: boolean
}
export interface NodeView {
  name: string; partitions: string; state: string; bad: boolean; cpuAlloc: number; cpuTotal: number
  memAlloc: number; memTotal: number; load: number; gpus: string
  /** Who runs here: [netid, cores, gpus], biggest first. */
  users: [string, number, number][]
}
export interface ClusterView {
  nodes: number; down: number; cpuAlloc: number; cpuTotal: number; memAlloc: number; memTotal: number
  gpuUsed: number; gpuTotal: number; load: number; buckets: Record<string, number>
}

/** Last hour from the server's ring buffer, one point per `step` seconds (about 120). `t` are epoch seconds (server clock). Gaps stay gaps. */
export interface TrendData { step: number; t: number[]; free: number[]; wait: number[]; gwait: number[]; gpu: number[]; mine: number[] }
/** A job of mine that finished in the last 24 h (from sacct). */
export interface RecentJob { id: string; name: string; state: string; elapsedS: number; endMs: number; cpus: number; gpus: number; partition: string }

export interface ClassNow { run: { n: number; u: number }; wait: { n: number; u: number }; blocked: { n: number; u: number }; held: { n: number; u: number }; users: { u: string; cores: number; jobs: number }[] }
export interface Class30 { at: number; days: number; by: { k: 'student' | 'grad' | 'other'; users: number; jobs: number; core_h: number }[] }

export interface QueueView {
  /** One row per resource, measured in that resource (cores or GPUs); n = jobs. wait competes with a new job, limit/dep/other are blocked, run includes suspended (susp). */
  rows: ({ key: string; kind: 'cpu' | 'gpu'; unit: 'cores' | 'GPUs' } & Record<'run' | 'wait' | 'limit' | 'dep' | 'other' | 'held' | 'susp', { n: number; u: number }>)[]
  why: Record<'priority' | 'nodes' | 'limit' | 'dependency' | 'other' | 'held', number>
  users: { u: string; jobs: number; held: number; gpus: number; cpus: number; limit_s: number; res: string }[]
  /** Jobs that could start before a new job: waiting only for priority or free nodes. */
  ahead: { cpu: number; gpu: number }
  /** Distinct users with a running job in partition all. */
  all_users: number
  /** Running cores per user in partition all, top 8 (plus me when lower). */
  cpu_users: { u: string; cores: number; jobs: number }[]
  mine: { id: string; kind: 'cpu' | 'gpu'; res: string; why: string; pos: number | null; of: number | null }[]
  running: number; waiting: number; held: number
}

/** One QOS I may use: per-user caps vs my usage, plus group usage (from the server's `limits` section). */
export interface QosView {
  name: string; prio: number; gpu: boolean; deny: boolean
  caps: { cpu_pu: number | null; gpu_pu: number | null; node_pu: number | null; jobs_pu: number | null; submit_pu: number | null; cpu_job: number | null; node_job: number | null; grp_cpu: number | null; grp_gpu: number | null }
  use: { cpus: number; gpus: number; running: number; submitted: number; pending: number }
  group: { cpus: number; gpus: number; running: number; pending: number }
  /** Observed time-limit band of jobs in this QOS (seconds); the QOS is assigned server-side from the requested time limit. */
  band: { min_s: number; max_s: number; n: number } | null
}
export interface CanView {
  qos: string; partition: string; kind: 'gpu' | 'cpu'; head: number | null; jobs_head: number | null; sub_head: number | null
  items?: { label: string; total: number; free: number; can: number }[]; can_total?: number
  free?: number; group_head?: number | null; can?: number; can_job?: number; limiting?: string
}
export interface BlockedView { id: string; name: string; qos: string; kind: 'own' | 'group' | 'cluster' | 'held'; why: string; reason: string }
export interface LimitsView {
  account: string; qos: QosView[]; can: CanView[]; blocked: BlockedView[]; at: number
  partitions: { name: string; maxtime: string; maxtime_s: number; qos: string; nodes: number; cpus: number; gpus: number; default: boolean; state: string; allow_accounts: string; mine: boolean; caps: { cpu_pu: number | null; jobs_pu: number | null } | null }[]
  fairshare: { value: number; account: string } | null
}

/** One Orca session (chat or terminal agent) on the login node, from `orca agent list` plus /proc. vs: working | needs (waiting for the owner) | done | idle (done and quiet). */
export interface AgentSession {
  id: string; kind: string; agent: string; state: string; vs: 'working' | 'needs' | 'done' | 'idle'; since: number | null; wt: string; ws: string; repo?: string; title: string; last: string; home: boolean
  ram: number; cpu: number; pid: number | null; procs?: number; age?: number; spark: number[]
  top?: { pid: number; name: string; cmd: string; ram: number; cpu: number }[]
  tokens?: { i: number; c: number; o: number; ctx: number }; msgs?: number; tool?: string | null; subs?: { name: string; since: number }[]; model?: string; first?: number | null
}
export interface OutsideAgent { pid: number; start: number; name: string; cmd: string; age: number; ram: number; cpu: number; procs: number; spark: number[] }
export interface AgentsView {
  at: number; error: string; idle_hours: number
  host: { mem_total: number; mem_avail: number; cores: number; load1: number }
  cg: { mem_max: number | null; mem_cur: number | null; ws: number | null; anon: number | null; file: number | null; cpu_cap: number | null; cpu_used: number | null }
  sessions: AgentSession[]; outside: OutsideAgent[]
  ram_by: Record<'needs' | 'working' | 'sessions' | 'outside', number>
  cpu_by: Record<'needs' | 'working' | 'sessions' | 'outside' | 'other', number>
  total: { ram: number; cpu: number }
}
/** A bot (its Home) with its chats, workers, open items and automations (from the `orca bot` and `orca automations` CLI). */
export interface BotView {
  id: string; name: string; agent: string; paused: boolean; chats_n: number
  chats: { id: string; title: string | null; at: number | null; asked: string; said: string; home: boolean }[]
  work: { id: string; title: string; state: string; at: number | null; agent: string; ws: string }[]; work_done: number
  items: { n: number; title: string; status: string }[]; item_counts: Record<string, number>
  automations: { id: string; name: string; next: number | null; on: boolean; rrule: string }[]
}
export interface BotsView { at: number; bots: BotView[]; errors: string[] }
/** Last hour of the agents' numbers (30 s points): their RAM and CPU, and the user's cgroup working set (both in MB) and CPU cores. */
export interface AgentTrend { step: number; t: number[]; ag_ram: number[]; cg_ws: number[]; ag_cpu: number[]; cg_cpu: number[] }
export interface StorageView { at: number; fs: { mount: string; name: string; used: number; limit: number; max: number; files_used?: number; files_limit?: number; files_max?: number }[] }
export interface Reservation { name: string; start: number | null; end: number | null; nodes: string; n: number; flags: string; users: string; accounts: string }
/** Alert limits (0 = off) and what the plugin has already told the owner. */
export interface AlertSettings { ramMb: number; waitMin: number }

export interface ViewState {
  conn: Conn
  transport: string
  /** Human text for offline/auth states, with what to do next. */
  error: string
  user: string
  running: number
  pending: number
  jobs: JobView[]
  gpus: GpuView[]
  parts: PartView[]
  nodeList: NodeView[]
  cluster: ClusterView | null
  /** My limits vs usage, what I can start now (null until the server has polled limits). */
  limits: LimitsView | null
  /** Last hour of cluster numbers from the server (null until it has any). */
  trend: TrendData | null
  /** Agents on the login node, the bots' homes, and their last hour (null until the server has polled them). */
  agents: AgentsView | null
  bots: BotsView | null
  agtrend: AgentTrend | null
  /** Disk quotas of /home and /scratch/network (checkquota every 12 min), null until polled. */
  storage: StorageView | null
  /** Slurm reservations that have not ended (maintenance windows); empty = no banner. */
  reservations: Reservation[]
  /** What the dashboard's pollers are doing: live (my jobs and the cluster at their fast rate) or slowed while every client is hidden. */
  cadence: { mode: 'fast' | 'slow' | 'idle'; mine: number; cluster: number; hidden_every: number } | null
  /** Plugin version the server runs, and the alert limits. */
  version: string
  alerts: AlertSettings
  /** My jobs that finished in the last 24 h; running or waiting jobs are never in here. */
  recent: RecentJob[]
  /** Everyone's queue (null until the first cluster poll). */
  queue: QueueView | null
  /** Partition class right now (running cores, waiting, who runs there) and over the last 30 days by account kind (sacct, refreshed at most every 30 min). */
  cls: ClassNow | null
  class30: Class30 | null
  /** CPUs / GPUs held by my running jobs. */
  myCpus: number
  myGpus: number
  /** Epoch ms (client clock) of the last poll the server reported. */
  checkedAt: number | null
  lastChangeAt: number | null
  notify: boolean
  hasToken: boolean
  /** Tunnel status line, '' when not using the tunnel path. */
  tunnel: string
}

declare module 'orca' {
  interface PluginRequests {
    'state.get': { output: ViewState }
    'retry': { output: ViewState }
    'token.set': { input: { token: string }; output: { ok: boolean } }
    'notify.set': { input: { on: boolean }; output: { ok: boolean } }
    'visibility.set': { input: { hidden: boolean }; output: { ok: boolean } }
    'fold.get': { input: Record<string, never>; output: { fold: Record<string, Record<string, boolean>> } }
    'fold.set': { input: { fold: Record<string, Record<string, boolean>> }; output: { ok: boolean } }
    'alerts.set': { input: Partial<AlertSettings>; output: { ok: boolean } }
    'agents.close': { input: { ids: string[]; nonce?: string }; output: any }
    'agents.quit': { input: { pid: number; nonce?: string }; output: any }
    'update.check': { input: Record<string, never>; output: any }
  }
  interface PluginPanelEvents {
    'state.changed': ViewState
  }
}
