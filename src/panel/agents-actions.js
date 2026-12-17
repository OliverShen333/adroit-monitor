// Clicks of the Agents view, shared by the Orca panel and the web page. `call(kind, body)` is supplied by the host: the panel asks its worker, the page POSTs to the dashboard.
// Closing a session and quitting an agent are two presses: the first asks the server what would happen (nothing is changed), the page shows exactly that, and only a separate second
// press sends the one-time nonce the server handed out. The server refuses anything else, so this is a convenience, not the guard (see agents.py Confirm).
import { viewOf } from './viz.js'
/** Sections that can fold, per view. */
export const FOLD_KEYS = { cpu: ['map', 'jobs', 'queue', 'people', 'lim', 'hour', 'storage'], gpu: ['wall', 'jobs', 'queue', 'people', 'lim', 'hour'], class: ['map', 'jobs', 'queue', 'who', 'stack'], agents: ['node', 'bots', 'projects', 'outside'] }
const GUARD_MS = 600   // a double-click is one press, not two

const why = (r) => (r.refused ?? []).map((x) => `${x.title || x.id}: ${x.why}`).join('; ')

export async function agentAct(ui, act, el, call, paint = () => {}) {
  const d = el?.dataset ?? {}
  if (act === 'view') { ui.view = viewOf(d.v ? { view: d.v } : null); return true }
  if (act === 'fold' || act === 'fold-all' || act === 'unfold-all') {
    const view = viewOf(ui), m = ((ui.fold ??= {})[view] ??= {})
    if (act === 'fold') { if (m[d.key]) delete m[d.key]; else m[d.key] = true }
    else for (const k of FOLD_KEYS[view]) { if (act === 'fold-all') m[k] = true; else delete m[k] }
    ui.foldChanged = true
    return true
  }
  if (act === 'filter') { ui.filter = ui.filter === d.v ? null : d.v; return true }
  if (act === 'dismiss') { ui.msg = ''; return true }
  if (act === 'cancel') { ui.armed = null; return true }
  if (act === 'close' || act === 'close-idle') {
    const ids = act === 'close' ? [d.id] : String(d.ids || '').split(',').filter(Boolean)
    const r = await call('close', { ids })
    if (r.error) ui.msg = r.error
    else if (r.armed) { ui.armed = { kind: 'close', ids, nonce: r.nonce, will_close: r.will_close, refused: r.refused, ttl: r.ttl, at: Date.now() }; ui.msg = '' }
    else ui.msg = `Nothing to close. ${why(r)}`
    return true
  }
  if (act === 'quit') {
    const pid = Number(d.pid)
    const r = await call('quit', { pid })
    if (r.error) ui.msg = r.error
    else if (r.armed) { ui.armed = { kind: 'quit', pid, nonce: r.nonce, will_quit: r.will_quit, ttl: r.ttl, at: Date.now() }; ui.msg = '' }
    return true
  }
  if (act === 'confirm') {
    const ar = ui.armed
    if (!ar || Date.now() - ar.at < GUARD_MS) return false
    if (Date.now() > ar.at + ar.ttl * 1000) { ui.armed = null; ui.msg = 'That confirmation expired. Press again to start over.'; return true }
    ui.armed = null
    const r = await call(ar.kind, ar.kind === 'quit' ? { pid: ar.pid, nonce: ar.nonce } : { ids: ar.ids, nonce: ar.nonce })
    ui.msg = r.error ? r.error : ar.kind === 'quit' ? `Sent SIGTERM to ${ar.will_quit.name} (pid ${ar.pid}).` : `Closed ${(r.closed ?? []).length}${(r.failed ?? []).length ? `, failed ${r.failed.length}: ${r.failed.map((f) => f.why).join('; ')}` : ''}.`
    return true
  }
  if (act === 'update-check') {
    ui.update = { busy: true, msg: 'Checking…' }; paint()
    const r = await call('update', {})
    ui.update = { busy: false, msg: r.error ? r.error : r.status === 'newer' ? `Version ${r.latest} is out (you run ${r.current}).` : r.status === 'ahead' ? `You run ${r.current}, newer than the latest tag ${r.latest}.` : r.status === 'none' ? 'No version tags found.' : `Up to date (${r.current}).`, url: r.status === 'newer' ? r.url : '' }
    return true
  }
  return false
}
