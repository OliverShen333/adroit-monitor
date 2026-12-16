// Adroit Monitor panel wiring: gets state from the worker, renders it, morphs the DOM in place (so bars animate
// and only changed values flash), handles clicks. All markup comes from render.js.
import { render } from './render.js'
import { patch, setPainted } from './morph.js'

const root = document.getElementById('app')
let state = null
let hist = null
const ui = { range: '15m', tab: 'limits', scope: 'mine', settings: false, isLight: false, theme: null }

const store = { get(k) { try { return localStorage.getItem(k) } catch { return null } }, set(k, v) { try { localStorage.setItem(k, v) } catch { /* private window */ } } }
try { Object.assign(ui, JSON.parse(store.get('adroit-ui') || '{}')) } catch { /* ignore */ }
const saveUi = () => store.set('adroit-ui', JSON.stringify({ range: ui.range, tab: ui.tab, scope: ui.scope, theme: ui.theme }))

function applyTheme() {
  const el = document.documentElement
  if (ui.theme) { el.classList.toggle('light', ui.theme === 'light'); el.classList.toggle('dark', ui.theme === 'dark') }
  ui.isLight = el.classList.contains('light')
}

function paint() {
  const html = render(state, hist, ui, Date.now())
  patch(root, html)
  setPainted(!!state)
}

// ---- events -------------------------------------------------------------------
root.addEventListener('click', async (e) => {
  const b = e.target instanceof Element ? e.target.closest('[data-act]') : null
  if (!b || b.disabled) return
  const act = b.dataset.act, v = b.dataset.v
  if (act === 'range') ui.range = v
  else if (act === 'tab') ui.tab = v
  else if (act === 'scope') ui.scope = v
  else if (act === 'settings') ui.settings = !ui.settings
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
})

// ---- data -----------------------------------------------------------------------
orca.on?.('theme', () => { applyTheme(); paint() })
orca.plugin.on('state.changed', (v) => { state = v; paint() })
orca.plugin.on('history.changed', (h) => { hist = h; paint() })
applyTheme()
orca.plugin.request('state.get').then((v) => { state = v; paint() }, () => paint())
orca.plugin.request('history.get').then((h) => { hist = h; paint() }, () => {})
setInterval(() => { if (!document.hidden) paint() }, 1000)  // elapsed / "ago" tick locally; no worker traffic
paint()
