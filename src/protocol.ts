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
  cpus: number
  mem: string
  flash: boolean
}
export interface GpuView { label: string; free: number; used: number; total: number; queue: number; flash: boolean }
export interface PartView {
  name: string; idleNodes: number; nodes: number; cpuIdle: number; cpuAlloc: number; cpuTotal: number
  memAlloc: number; memTotal: number; gpuUsed: number; gpuTotal: number; running: number; pending: number; flash: boolean
}
export interface NodeView {
  name: string; partitions: string; state: string; bad: boolean; cpuAlloc: number; cpuTotal: number
  memAlloc: number; memTotal: number; load: number; gpus: string
}
export interface ClusterView {
  nodes: number; down: number; cpuAlloc: number; cpuTotal: number; memAlloc: number; memTotal: number
  gpuUsed: number; gpuTotal: number; load: number; buckets: Record<string, number>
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
  /** Epoch ms (client clock) of the last poll the server reported. */
  checkedAt: number | null
  lastChangeAt: number | null
  notify: boolean
  hasToken: boolean
  /** Tunnel status line, '' when not using the tunnel path. */
  tunnel: string
  /** Last ~30 min of cluster use, percent, oldest first (at most 360 points). */
  history: { cpu: number[]; gpu: number[] }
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
