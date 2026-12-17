// Builds .orca/reef-snapshot.js for the Reef screenshots: the real cluster from .orca/live-snapshot.js (dev/capture-live.sh), netids replaced by user01..,
// plus a handful of invented jobs of mine (the real account has none running right now) and one 4-GPU holder so a whale shark is in the picture.
// usage: node dev/gen-reef-snapshot.js   (writes .orca/reef-snapshot.js, gitignored)
import fs from 'node:fs'
const D = new URL('../.orca/', import.meta.url).pathname
globalThis.window = {}
const S = (0, eval)('(' + fs.readFileSync(D + 'live-snapshot.js', 'utf8').replace('window.__ADROIT_SNAPSHOT =', '').trim().replace(/;$/, '') + ')')
const me = S.user, names = new Map()
const anon = (u) => (u === me ? me : names.get(u) ?? (names.set(u, 'user' + String(names.size + 1).padStart(2, '0')), names.get(u)))
const walk = (o) => {
  if (Array.isArray(o)) { if (o.length >= 1 && typeof o[0] === 'string' && o.length === 3 && typeof o[1] === 'number') o[0] = anon(o[0]); o.forEach(walk) }
  else if (o && typeof o === 'object') for (const k of Object.keys(o)) { if (['u', 'user'].includes(k) && typeof o[k] === 'string') o[k] = anon(o[k]); else walk(o[k]) }
}
walk(S.fast); walk(S.limits); walk(S.slow?.class30 ?? {})
// one 4-GPU holder on the A100 node
const a100 = S.fast.partitions.flatMap((p) => p.gpu_types ?? []).find((g) => g.label === 'A100')
if (a100) a100.holders = [{ u: 'user01', g: 4, rem: 5400 }]
const gn = S.fast.nodes.find((n) => n.gpus?.nvidia_a100); if (gn) gn.users = [['user01', 32, 4]]
const nowS = Math.floor(Date.now() / 1000)
const J = (id, name, state, o = {}) => ({ id, name, state, reason: '', partition: 'all', gpus: 0, elapsed_s: 0, limit: '4:00:00', qos: 'short', cpus: 4, mem: '12G', est_at: null, cpu_busy: null, mem_used_mb: null, ...o })
S.mine = { jobs: [
  J('4120001', 'train-resnet', 'RUNNING', { elapsed_s: 1800, limit: '12:00:00', qos: 'medium', cpus: 16, mem: '64G', cpu_busy: 13.1 }),
  J('4120002', 'preprocess', 'RUNNING', { elapsed_s: 600, cpus: 4, cpu_busy: 3.8 }),
  J('4120003', 'sweep-lr', 'RUNNING', { elapsed_s: 5400, limit: '8:00:00', qos: 'gpu-medium', partition: 'gpu', gpus: 1, cpus: 8, cpu_busy: 2.0 }),
  J('4120004', 'eval-big', 'PENDING', { reason: 'Priority', cpus: 32, limit: '24:00:00', qos: 'medium', est_at: nowS + 5400 }),
  J('4120005', 'ablation-b', 'PENDING', { reason: 'Resources', cpus: 8, qos: 'short' }),
] }
S.slow = { ...(S.slow ?? {}), history: [{ id: '4119990', name: 'tok-cache', state: 'COMPLETED', elapsed: '00:42:11', limit: '1:00:00', cpus: 4, gpus: 0, partition: 'all', end_at: nowS - 600 }, ...(S.slow?.history ?? [])] }
fs.writeFileSync(D + 'reef-snapshot.js', 'window.__ADROIT_SNAPSHOT = ' + JSON.stringify(S))
console.log('wrote', D + 'reef-snapshot.js', 'users', names.size)
