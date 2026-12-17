// Adroit Monitor panel wiring: gets state from the worker, renders it, morphs the DOM in place (so bars animate
// so the orange segment eases), handles clicks. All markup comes from render.js.
import { render } from './render.js'
import { patch, setPainted } from './morph.js'
import { agentAct } from './agents-actions.js'
import { reefSync } from './reef.js'

const root = document.getElementById('app')
let state = null
const ui = { fold: {}, settings: false, isLight: false, theme: null, view: 'cpu', filter: null, armed: null, msg: '', update: null }

const store = { get(k) { try { return localStorage.getItem(k) } catch { return null } }, set(k, v) { try { localStorage.setItem(k, v) } catch { /* private window */ } } }
try { Object.assign(ui, JSON.parse(store.get('adroit-ui') || '{}')) } catch { /* ignore */ }
const saveUi = () => {
  store.set('adroit-ui', JSON.stringify({ theme: ui.theme, view: ui.view }))
  if (ui.foldChanged) { ui.foldChanged = false; void orca.plugin.request('fold.set', { fold: ui.fold }).catch(() => {}) }   // folded sections are kept by the worker (plugin storage), so they survive reloads and plugin updates
}

function applyTheme() {
  const el = document.documentElement
  if (ui.theme) { el.classList.toggle('light', ui.theme === 'light'); el.classList.toggle('dark', ui.theme === 'dark') }
  ui.isLight = el.classList.contains('light')
}

function paint() {
  const html = render(state, ui, Date.now())
  patch(root, html)
  setPainted(!!state)
  if (state) reefSync(root, state, ui, { isHidden })   // the Reef tab's canvas; the loop pauses while the panel is hidden (isHidden is the 0.9.5 judgement)
}

/** Close / quit / update check go through the worker, which POSTs to the dashboard with the saved token. */
const call = (kind, body) => orca.plugin.request(kind === 'update' ? 'update.check' : 'agents.' + kind, body).catch((e) => ({ error: String(e?.message ?? e) }))

// ---- visibility: tell the worker whether this panel can be seen, so the dashboard polls fast only while somebody looks ----
// No Orca API for panel visibility or window focus was found in the plugin references available here, so the panel judges for itself: the page is not hidden (tab or window
// minimized), the panel has a size and is on screen (collapsed sidebar or another panel shown gives it none). A ping every 10 s doubles as a heartbeat: the worker treats 30 s of silence as hidden.
let lastSent = null
function isHidden() {
  return document.visibilityState !== 'visible' || window.innerWidth === 0 || window.innerHeight === 0 || root.getClientRects().length === 0 || seen === false
}
let seen = null
function reportVisibility(force = false) {
  const h = isHidden()
  if (!force && h === lastSent) return
  lastSent = h
  void orca.plugin.request('visibility.set', { hidden: h }).catch(() => { lastSent = null })
}
document.addEventListener('visibilitychange', () => reportVisibility())
window.addEventListener('pageshow', () => reportVisibility(true))
window.addEventListener('resize', () => reportVisibility())
try { new IntersectionObserver((e) => { seen = e[e.length - 1].isIntersecting; reportVisibility() }).observe(root) } catch { /* old webview: the other signals stay */ }
setInterval(() => reportVisibility(true), 10000)
reportVisibility(true)

// ---- events -------------------------------------------------------------------
root.addEventListener('click', async (e) => {
  const b = e.target instanceof Element ? e.target.closest('[data-act]') : null
  if (!b || b.disabled) return
  const act = b.dataset.act
  if (await agentAct(ui, act, b, call, paint)) { saveUi(); paint(); return }
  if (act === 'settings') ui.settings = !ui.settings
  else if (act === 'theme') { ui.theme = ui.isLight ? 'dark' : 'light'; applyTheme() }
  else if (act === 'retry') { try { state = await orca.plugin.request('retry') } catch { /* worker restarting */ } }
  else if (act === 'token') {
    const input = document.getElementById('tok')
    if (input && input.value.trim()) { await orca.plugin.request('token.set', { token: input.value }); input.value = '' }
  }
  saveUi(); paint()
})
root.addEventListener('change', (e) => {
  const t = e.target
  if (t instanceof HTMLInputElement && t.dataset.act === 'notify') void orca.plugin.request('notify.set', { on: t.checked })
  if (t instanceof HTMLSelectElement && t.dataset.act === 'alert-ram') void orca.plugin.request('alerts.set', { ramMb: Number(t.value) })
  if (t instanceof HTMLSelectElement && t.dataset.act === 'alert-wait') void orca.plugin.request('alerts.set', { waitMin: Number(t.value) })
})

// ---- data -----------------------------------------------------------------------
orca.on?.('theme', () => { applyTheme(); paint() })
orca.plugin.on('state.changed', (v) => { state = v; paint() })
applyTheme()
orca.plugin.request('fold.get').then((r) => { if (r?.fold) { ui.fold = r.fold; paint() } }, () => {})
orca.plugin.request('state.get').then((v) => { state = v; paint() }, () => paint())
setInterval(() => { if (!document.hidden) paint() }, 1000)  // elapsed / "ago" tick locally; no worker traffic
paint()
