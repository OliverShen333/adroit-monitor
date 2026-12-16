// Dashboard snapshots for tests (same shape as /api/snapshot).
export function job(id: string, state: string, extra: Record<string, unknown> = {}) {
  return { id, partition: 'gpu', state, reason: state === 'PENDING' ? 'Priority' : 'None', name: 'job' + id, elapsed: '0:10',
    elapsed_s: state === 'RUNNING' ? 600 : 0, gpus: 1, nodelist: '', user: 'xs3425', ...extra }
}
export function gpuPart(a100Used = 4, miFree = 1) {
  return { name: 'gpu', nodes_total: 3, nodes_idle: 0, nodes_mixed: 3, cpu_idle: 112, cpu_total: 192, running: 13, pending: 85, pending_effective: 33,
    gpu_types: [
      { label: 'A100', total: 4, used: a100Used, queue_effective: 0, queue_any: 31 },
      { label: 'MIG 3g.20gb', total: 8, used: 8 - miFree, queue_effective: 2, queue_any: 31 },
      { label: 'A40', total: 2, used: 2, queue_effective: 0, queue_any: 31 }
    ] }
}
export function snap(jobs: any[], opts: { a100Used?: number; history?: any[]; now?: number } = {}) {
  const now = opts.now ?? 1_800_000_000
  return {
    mine: { jobs }, fast: { partitions: [gpuPart(opts.a100Used ?? 4), { name: 'all', nodes_total: 9, nodes_idle: 4, nodes_mixed: 5, cpu_idle: 227, cpu_total: 448, running: 69, pending: 46, pending_effective: 1, gpu_types: [] }] },
    slow: { history: opts.history ?? [] }, errors: {}, user: 'xs3425', now, polled: { mine: now - 1, fast: now - 2, slow: now - 100 }
  }
}
