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
export interface TrendData { step: number; t: number[]; free: number[]; wait: number[]; gpu: number[]; mine: number[] }
/** A job of mine that finished in the last 24 h (from sacct). */
export interface RecentJob { id: string; name: string; state: string; elapsedS: number; endMs: number; cpus: number; gpus: number }

export interface QueueView {
  rows: { key: string; kind: 'cpu' | 'gpu'; running: number; waiting: number; held: number }[]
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
  /** My jobs that finished in the last 24 h; running or waiting jobs are never in here. */
  recent: RecentJob[]
  /** Everyone's queue (null until the first cluster poll). */
  queue: QueueView | null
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
  }
  interface PluginPanelEvents {
    'state.changed': ViewState
  }
}
