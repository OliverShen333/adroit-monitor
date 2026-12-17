// Adroit Reef: the live tank. `Reef` draws a scene onto one canvas (no DOM lookups, no timers: any dev page can drive it frame by frame);
// `reefSync` is the glue the panel and the web page call after every paint: it finds the host element, keeps one Reef alive across repaints,
// runs requestAnimationFrame only while the tank can be seen, and handles click, keyboard, legend and card.
import { reefModel, reefEvents, cardOf } from './reef-model.js'
import { layout, pose } from './reef-sim.js'
import * as A from './reef-art.js'

const clamp = (n, a = 0, b = 1) => Math.max(a, Math.min(b, n))
const lerp = (a, b, k) => a + (b - a) * k
const FX = { splash: 1.2, hatch: 1.7, ok: 2.8, fail: 1.9, gone: 1.4 }

export class Reef {
  constructor(canvas) {
    this.canvas = canvas; this.ctx = canvas.getContext('2d')
    this.W = 0; this.H = 0; this.dpr = 1; this.theme = 'dark'; this.scene = null; this.L = null; this.bg = null; this.bgSig = ''
    this.fx = []; this.born = new Map(); this.hits = []; this.selected = null; this.pressure = 0; this.tintOn = true; this.reduced = false
    this.stats = { frames: 0, ms: 0, last: 0, worst: 0 }; this.prof = null; this.layers = {}; this.q = 0; this.fpsHint = 60
  }
  /** art direction: 'glow' (bioluminescent, dark theme), 'lagoon' (bright, light theme) or 'minimal' (flat shapes, no light effects) */
  get style() { return this.styleOverride ?? (this.theme === 'dark' ? 'glow' : 'lagoon') }
  get look() { return this.style === 'glow' ? 'glow' : 'flat' }
  resize(W, H, dpr = 1) {
    W = Math.max(120, Math.round(W)); H = Math.max(120, Math.round(H)); dpr = Math.min(2, dpr || 1)
    if (W === this.W && H === this.H && dpr === this.dpr) return
    this.W = W; this.H = H; this.dpr = dpr
    this.setRes(); this.relayout()
  }
  get res() { return this.dpr }
  setRes() {
    this.canvas.width = Math.round(this.W * this.res); this.canvas.height = Math.round(this.H * this.res)
    this.canvas.style.width = this.W + 'px'; this.canvas.style.height = this.H + 'px'; this.bgSig = ''
  }
  setTheme(light) { const t = light ? 'light' : 'dark'; if (t !== this.theme) { this.theme = t; this.bgSig = '' } }
  relayout() { if (this.scene && this.W) { this.L = layout(this.scene, this.W, this.H); this.L.sprites.sort((a, b) => a.depth - b.depth) } }
  find(key) { return this.L?.sprites.find((s) => s.key === key) ?? null }

  /** New scene (and the events that led to it). `tw` is the water clock now, `rt` the real-time clock, used by effects. */
  update(scene, events, tw, rt) {
    const old = this.L
    const at = (sp, t) => (sp && old ? pose(sp, t, old) : null)
    const pre = []
    for (const e of events ?? []) {
      if (e.type === 'ok' || e.type === 'fail' || e.type === 'gone') {
        const sp = old?.sprites.find((s) => s.key === 'k' + e.id), egg = old?.sprites.find((s) => s.key === 'e' + e.id), p = at(sp ?? egg, tw)
        if (p) pre.push({ type: e.type, id: e.id, t0: rt, dur: FX[e.type], x: p.x, y: p.y, face: p.face, tilt: p.tilt, k: sp?.data ?? null, len: sp?.len ?? 0, r: egg?.r ?? 0, egg: !sp })
      } else if (e.type === 'hatch') {
        const egg = old?.sprites.find((s) => s.key === 'e' + e.id), p = at(egg, tw)
        if (p) { pre.push({ type: 'hatch', id: e.id, t0: rt, dur: FX.hatch, x: p.x, y: p.y, r: egg.r }); this.born.set('k' + e.id, { t0: rt, x: p.x, y: p.y }) }
      }
    }
    this.scene = scene; this.relayout()
    for (const e of events ?? []) if (e.type === 'splash') {
      const sp = this.find('k' + e.id) ?? this.find('e' + e.id), p = sp ? pose(sp, tw, this.L) : null
      if (p) { pre.push({ type: 'splash', id: e.id, t0: rt, dur: FX.splash, x: p.x, y: p.y }); this.born.set(sp.key, { t0: rt, x: p.x, y: this.L.surf, drop: true }) }
    }
    if (!this.reduced) this.fx.push(...pre)
    this.pressure = this.pressure || scene.water.pressure
    this.targetPressure = scene.water.pressure
  }

  seabed() {
    const { W, H } = this, dpr = this.res
    const sig = [W, H, dpr, this.theme, this.style, this.scene.corals.map((c) => `${c.name}${Math.round(c.bright * 20)}${c.mine}${c.bad ? 'x' : ''}`).join(), this.scene.classRocks.map((c) => Math.round(c.bright * 10)).join(), this.scene.lanterns.length].join('|')
    if (sig === this.bgSig && this.bg) return
    const layer = (c, fn) => { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); fn(g); return c }
    this.bg = layer(this.bg ?? document.createElement('canvas'), (g) => A.drawSeabed(g, this.L, this.scene, this.theme, this.look, this.style))
    this.fg = layer(this.fg ?? document.createElement('canvas'), (g) => A.drawCorals(g, this.L, this.theme, this.look))
    this.bgSig = sig
  }

  /** A cached canvas that is repainted only when `key` changes (one slot per name), at device resolution. */
  layer(name, key, w, h, paint) {
    let l = this.layers[name]
    if (!l) l = this.layers[name] = { c: document.createElement('canvas'), key: '' }
    if (l.key !== key + '|' + this.res) {
      l.c.width = Math.round(w * this.res); l.c.height = Math.round(h * this.res)
      const g = l.c.getContext('2d'); g.setTransform(this.res, 0, 0, this.res, 0, 0); g.clearRect(0, 0, w, h); paint(g); l.key = key + '|' + this.res
    }
    return l.c
  }

  /** Draw one frame. tw = water clock (seconds, advances faster in a strong current), rt = real clock for effects. */
  draw(tw, rt, now = new Date()) {
    if (!this.scene || !this.L) return
    const t0 = performance.now()
    let lastT = t0; const lap = (k) => { if (this.prof) { const n = performance.now(); this.prof[k] = (this.prof[k] ?? 0) + n - lastT; lastT = n } }   // ?prof=1: ms per stage, summed over frames
    this.seabed(); lap('seabed')
    const { ctx, L, W, H, theme, look } = this, pal = A.PAL[theme], sc = this.scene.water
    ctx.setTransform(this.res, 0, 0, this.res, 0, 0)
    ctx.drawImage(this.bg, 0, 0, W, H)
    const minimal = this.style === 'minimal'
    const lightO = { pal, theme, busy: sc.busy, day: A.dayness(now), look, pressure: this.pressure, tintOn: this.tintOn, minimal }
    lap('bg')
    if (!minimal) {
      const sh = this.layer('shafts', `${W}|${H}|${theme}|${Math.round(sc.busy * 10)}`, W + 120, Math.round(H * 0.86), (g) => A.paintShafts(g, L, lightO))
      ctx.save(); ctx.globalAlpha = this.q >= 2 ? 0.8 : 0.7 + 0.3 * Math.sin(tw * 0.3); ctx.drawImage(sh, -60 + (this.q >= 2 ? 0 : Math.sin(tw * 0.13) * 16 * L.S), 0); ctx.restore()
      if (this.q < 1) A.drawCaustics(ctx, L, tw, lightO, 1)
    }
    const mk = this.layer('murk', `${W}|${H}|${theme}|${Math.round(sc.busy * 50)}`, W, H, (g) => A.paintMurk(g, L, lightO)); if (sc.busy > 0.02) ctx.drawImage(mk, 0, 0, W, H)
    lap('light')
    lap('motes')
    const clar = 0.7 + 0.3 * sc.clarity
    const hits = (this.hits.length = 0, this.hits)
    const sel = this.selected
    let koi = null
    const ph = (kind, key, p, r, data) => { hits.push({ kind, key, x: p.x, y: p.y, r: Math.max(r, 9), data }) }
    // far to near: whales, grass, plankton, fish by depth, rays, lanterns, eggs, koi
    for (const s of L.sprites) if (s.kind === 'whale') { const p = pose(s, tw, L); A.drawWhale(ctx, p, { len: s.len, t: tw, look, pal, s, alpha: clar * 0.9 }); ph('whale', s.key, p, s.len * 0.3, s.data) }
    lap('whales'); A.drawGrass(ctx, L, tw, this.pressure, pal, theme); lap('grass')
    ctx.drawImage(this.fg, 0, 0, W, H)
    const batched = look === 'glow', hp = [], hf = []
    for (const s of L.sprites) if (s.kind === 'plankton') {
      const p = s.p = pose(s, tw, L)
      if (batched && !s.held) hp.push(p.x, p.y, s.r * (s.gpu ? 4.2 : 3.2), (s.gpu ? 0.55 : 0.35) * p.alpha * (0.5 + 0.5 * s.depth))
    }
    A.haloBatch(ctx, pal.wait, hp)
    const pl = L.sprites.filter((s) => s.kind === 'plankton')
    A.drawPlanktonBatch(ctx, pl, look, pal)
    for (const s of pl) hits.push({ kind: 'plankton', key: s.key, x: s.p.x, y: s.p.y, r: Math.max(7, s.r * 3), data: s.data })
    lap('plankton')
    if (batched) { for (const s of L.sprites) if (s.kind === 'fish' || s.kind === 'gpufish') { const p = s.p = pose(s, tw, L); hf.push(p.x, p.y, s.len * 0.9, 0.28 * (0.45 + 0.55 * s.depth) * clar * p.alpha) }; A.haloBatch(ctx, pal.other, hf) }
    for (const s of L.sprites) if (s.kind === 'fish' || s.kind === 'gpufish') { const p = batched ? s.p : pose(s, tw, L); A.drawFish(ctx, p, { len: s.len, t: tw, look, pal, s, alpha: (0.45 + 0.55 * s.depth) * clar, batched }); ph(s.kind, s.key, p, s.len * 0.6, s.data) }
    lap('fish')
    for (const s of L.sprites) if (s.kind === 'ray') { const p = pose(s, tw, L); A.drawRay(ctx, p, { len: s.len, t: tw, look, pal, s, alpha: clar }); ph('ray', s.key, p, s.len * 0.5, s.data) }
    lap('rays'); A.drawLanterns(ctx, L, tw, look, pal); lap('lanterns')
    for (const l of L.lanterns) hits.push({ kind: 'lantern', key: 'l' + l.group + ':' + l.i + l.type, x: l.x, y: l.y, r: Math.max(9, l.r * 2), data: l })
    for (const c of L.corals) if (!c.gpu) hits.push({ kind: 'coral', key: 'c' + c.name, x: c.x, y: c.y - c.h * 0.4, r: Math.max(10, c.w * 0.6), data: c })
    for (const s of L.sprites) if (s.kind === 'egg') {
      let p = pose(s, tw, L), alpha = 1
      const b = this.born.get(s.key)   // a new egg sinks from the surface to the sand
      if (b) { const a = clamp((rt - b.t0) / 1.3); if (a >= 1) this.born.delete(s.key); else { p = { ...p, y: lerp(b.y, p.y, a * a) }; alpha = clamp(a * 4) } }
      A.drawEgg(ctx, p, { look, pal, r: s.r, t: tw, ring: sel === s.key, alpha })
      hits.push({ kind: 'egg', key: s.key, x: p.x, y: p.y, r: s.r * 2, data: s.data })
    }
    lap('eggs')
    for (const s of L.sprites) if (s.kind === 'koi') {
      let p = pose(s, tw, L), grow = 1
      const b = this.born.get(s.key)
      if (b) { const a = clamp((rt - b.t0) / 1.5); if (a >= 1) this.born.delete(s.key); else { const k = A.ease.sm(clamp(a * 1.2 - 0.05)); p = { ...p, x: lerp(b.x, p.x, k), y: lerp(b.y, p.y, k) }; grow = A.ease.back(clamp(a * 1.1)) * 0.9 + 0.1 * a } }
      A.drawKoi(ctx, p, { len: s.len, t: tw, look, pal, k: s.data, grow, ring: sel === s.key })
      hits.push({ kind: 'koi', key: s.key, x: p.x, y: p.y, r: s.len * 0.45, data: s.data })
      if (sel === s.key) koi = p
    }
    lap('koi')
    // effects
    const keep = []
    for (const f of this.fx) {
      const a = (rt - f.t0) / f.dur
      if (a >= 1) continue
      keep.push(f)
      if (f.type === 'splash') A.drawSplash(ctx, f, a, L, pal)
      else if (f.type === 'hatch') A.drawHatch(ctx, f.x, f.y, a, pal, f.r, L)
      else if (f.type === 'ok' && f.k) {
        const k = A.ease.sm(a), dir = f.face >= 0 ? 1 : -1, x = f.x + dir * k * W * 0.12 + Math.sin(a * 9) * 4, y = lerp(f.y, L.surf - 14 * L.S, A.ease.out(a) * 0.5 + k * 0.5)
        A.drawKoi(ctx, { x, y, face: dir * 0.95, tilt: -dir * 0.9 * Math.min(1, a * 3) }, { len: f.len, t: tw, look, pal, k: f.k, alpha: clamp(1.6 - a * 1.4), beatMul: 2.4 })
        A.drawSparkles(ctx, x, y, a, pal, f.id, L)
      } else if (f.type === 'fail') {
        if (f.k && a < 0.25) A.drawKoi(ctx, { x: f.x, y: f.y, face: f.face, tilt: f.tilt }, { len: f.len * (1 - a), t: tw, look, pal, k: f.k, alpha: 1 - a * 3, dim: a * 3 })
        A.drawBurst(ctx, f.x, f.y, clamp((a - 0.1) / 0.9), pal, f.id, L)
      } else if (f.type === 'gone' && f.k) A.drawKoi(ctx, { x: f.x, y: f.y - a * 8, face: f.face, tilt: f.tilt }, { len: f.len, t: tw, look, pal, k: f.k, alpha: 1 - A.ease.sm(a), beatMul: 0.5 })
      else if (f.type === 'gone') A.drawEgg(ctx, { x: f.x, y: f.y, rot: 0 }, { look, pal, r: f.r, t: tw, alpha: 1 - a })
    }
    this.fx = keep
    lap('fx'); A.drawSurface(ctx, L, tw, lightO); lap('post')
    if (!minimal) ctx.drawImage(this.layer('overlay', `${W}|${H}|${theme}|${Math.round(lightO.day * 20)}|${this.tintOn}`, W, H, (g) => A.paintOverlay(g, L, lightO)), 0, 0, W, H); lap('vignette')
    const ms = performance.now() - t0, st = this.stats
    st.frames++; st.ms += ms; st.last = ms; st.worst = Math.max(st.worst, ms); st.avg = st.avg ? st.avg * 0.95 + ms * 0.05 : ms
    // quality steps down when frames are slow (a software rasteriser): 0 full (one caustic layer, marine snow), 1 no marine snow or caustics, 2 shafts hold still
    if (this.fixedQ == null) this.q = st.avg > 18 ? 2 : st.avg > 9 ? Math.max(this.q, 1) : st.avg < 6 ? 0 : this.q; else this.q = this.fixedQ
    // a slow renderer (software canvas) asks for fewer frames: 60, 30 or 20 per second, re-judged every 60 frames
    if (this.fixedQ == null && st.frames % 60 === 0) this.fpsHint = st.avg > 22 ? 20 : st.avg > 12 ? 30 : 60
    return koi
  }

  /** Nearest creature under (x, y) in CSS pixels, small ones win over the big ones behind them. */
  hit(x, y) {
    let best = null, bd = 1e9
    for (const h of this.hits) { const d = Math.hypot(h.x - x, h.y - y); const score = d - h.r * 0.2; if (d <= h.r && score < bd) { bd = score; best = h } }
    return best
  }
}

// ------------------------------------------------------------------ glue: one live Reef per page, attached to the host element of the Reef tab
const R = { reef: null, host: null, raf: 0, last: 0, rt: 0, tw: 0, prev: null, ui: null, v: null, isHidden: () => false, seen: true, io: null, ro: null, fps: 60, lastDraw: 0, card: null, legend: null, selKey: null, listening: false, mq: null, bat: false, scene: null }
/** Dev URL switches for screenshots: ?reeft=SECONDS freezes the water clock there, ?legend=1|0 forces the legend, ?reefstyle=minimal|glow|lagoon, ?pick=ID selects a creature. */
const DEV = (() => { try { return new URLSearchParams(location.search) } catch { return new URLSearchParams() } })()
const lsGet = (k) => { try { return localStorage.getItem(k) } catch { return null } }
const lsSet = (k, v) => { try { localStorage.setItem(k, v) } catch { /* private window */ } }

/** Called after every paint with the current view state. Starts, updates or stops the tank depending on whether the Reef tab is on screen. */
export function reefSync(root, v, ui, opts = {}) {
  const host = root.querySelector('[data-reef]')
  R.isHidden = opts.isHidden ?? (() => document.visibilityState !== 'visible')
  if (!host) { stop(); R.host = null; R.prev = null; return }
  if (host !== R.host) attach(root, host)
  R.v = v; R.ui = ui
  const now = Date.now(), scene = reefModel(v, now), me = v.jobs ?? []
  const events = reefEvents(R.prev, me.map((j) => ({ id: j.id, state: j.state })), v.recent ?? [])
  R.prev = me.map((j) => ({ id: j.id, state: j.state }))
  R.reef.setTheme(ui.isLight); R.scene = scene
  R.reef.update(scene, events, R.tw, R.rt)
  if (R.reef.reduced) drawStill()
  else if (!R.raf && !DEV.has('reefstep')) kick()
  syncCard()
}

function attach(root, host) {
  stop()
  R.host = host; R.prev = null; R.fx = []
  host.innerHTML = '<canvas class="reef-cv" aria-hidden="true"></canvas><div class="reef-card" role="status" hidden></div><div class="reef-legend" hidden></div><button type="button" class="reef-help" aria-label="What the tank shows" title="What the tank shows">?</button>'
  const canvas = host.querySelector('canvas')
  R.reef = new Reef(canvas)
  R.card = host.querySelector('.reef-card'); R.legend = host.querySelector('.reef-legend')
  R.mq = matchMedia('(prefers-reduced-motion: reduce)'); R.reef.reduced = R.mq.matches || DEV.has('reeft')
  if (DEV.get('reefstyle')) R.reef.styleOverride = DEV.get('reefstyle')
  if (DEV.has('prof')) R.reef.prof = {}
  if (DEV.has('reefq')) R.reef.fixedQ = Number(DEV.get('reefq'))
  R.mq.addEventListener?.('change', () => { R.reef.reduced = R.mq.matches; if (R.reef.reduced) { stop(); drawStill() } else kick() })
  R.reef.tintOn = lsGet('adroit-reef-tint') !== '0'
  const size = () => { const r = host.getBoundingClientRect(); if (r.width > 20) { R.reef.resize(r.width, r.height, window.devicePixelRatio || 1); if (R.reef.reduced) drawStill() } }
  size()
  try { R.ro = new ResizeObserver(size); R.ro.observe(host) } catch { window.addEventListener('resize', size) }
  try { R.io = new IntersectionObserver((e) => { R.seen = e[e.length - 1].isIntersecting; if (R.seen) kick(); else stop() }); R.io.observe(host) } catch { /* old webview: the other signals stay */ }
  try { navigator.getBattery?.().then((b) => { const f = () => { R.fps = b.charging === false ? 30 : 60 }; f(); b.addEventListener('chargingchange', f) }) } catch { /* not detectable: 60 */ }
  host.addEventListener('pointerdown', (e) => { if (e.target.closest('.reef-help,.reef-legend')) return; const r = host.getBoundingClientRect(), h = R.reef.hit(e.clientX - r.left, e.clientY - r.top); select(h ? h.key : null, h) })
  host.addEventListener('pointermove', (e) => { if (e.pointerType !== 'mouse') return; const r = host.getBoundingClientRect(); canvas.style.cursor = R.reef.hit(e.clientX - r.left, e.clientY - r.top) ? 'pointer' : '' })
  host.addEventListener('click', (e) => { const b = e.target.closest('.reef-help'); if (b) toggleLegend(!R.legend.classList.contains('on')) })
  if (!R.listening) {
    R.listening = true
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') kick(); else stop() })
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && R.selKey) select(null) })
    // my jobs as buttons under the tank (Tab through them): picking one selects its koi or egg
    root.addEventListener('click', (e) => { const b = e.target instanceof Element ? e.target.closest('[data-reef-pick]') : null; if (b) pickJob(b.dataset.reefPick) })
    root.addEventListener('focusin', (e) => { const b = e.target instanceof Element ? e.target.closest('[data-reef-pick]') : null; if (b) pickJob(b.dataset.reefPick) })   // Tab through my jobs: the card follows the focus
  }
  buildLegend()
  if (DEV.get('legend') === '1' || (DEV.get('legend') !== '0' && lsGet('adroit-reef-legend') !== '1')) { toggleLegend(true); if (!DEV.has('legend')) setTimeout(() => toggleLegend(false, true), 16000) }
}

function toggleLegend(on, auto = false) {
  if (!R.legend) return
  R.legend.hidden = !on; R.legend.classList.toggle('on', on)
  if (!on) lsSet('adroit-reef-legend', '1')   // hidden once seen, whether it timed out or was dismissed; the ? button brings it back
}
function buildLegend() {
  const sw = (c, shape = 'dot') => `<i class="sw ${shape}" style="--c:${c}"></i>`
  R.legend.innerHTML = `<span>${sw('#ff8a1f', 'koi')}koi: your running jobs (GPU jobs glow)</span>
<span>${sw('#ff8a1f', 'egg')}egg on the sand: your waiting job</span>
<span>${sw('#4d97f0', 'koi')}blue fish: others' jobs; whale 4 GPUs, ray MIG</span>
<span>${sw('#e0a21a')}amber specks: jobs waiting (dim = on hold)</span>
<span>${sw('#2fd9a4')}coral: a node, bright = free cores; lantern: a GPU, lit = free</span>
<span class="reef-w">Clearer water = emptier cluster; stronger current = longer queue</span>
<div class="reef-lr"><label><input type="checkbox" data-reef-tint ${R.reef.tintOn ? 'checked' : ''}> tint by time of day</label><button type="button" class="reef-ok">Got it</button></div>`
  R.legend.querySelector('.reef-ok').addEventListener('click', () => toggleLegend(false))
  R.legend.querySelector('[data-reef-tint]').addEventListener('change', (e) => { R.reef.tintOn = e.target.checked; lsSet('adroit-reef-tint', e.target.checked ? '1' : '0'); if (R.reef.reduced) drawStill() })
}

function pickJob(id) {
  const key = R.reef?.find('k' + id) ? 'k' + id : R.reef?.find('e' + id) ? 'e' + id : null
  if (key) { R.reef.draw(R.tw, R.rt); const h = R.reef.hits.find((x) => x.key === key); select(key, h) }
}
function select(key, hit) {
  R.selKey = key; R.reef.selected = key; R.cardHit = hit ?? null
  syncCard()
  if (R.reef.reduced) drawStill()
}
function syncCard() {
  const c = R.card
  if (!c) return
  const key = R.selKey
  if (!key) { c.hidden = true; return }
  const h = R.reef.hits.find((x) => x.key === key) ?? R.cardHit
  if (!h) { c.hidden = true; R.selKey = null; R.reef.selected = null; return }
  const info = cardOf(h.kind, { ...h.data, ...(h.kind === 'coral' || h.kind === 'lantern' ? h.data : {}) }, Date.now())
  const html = `<b translate="no">${esc(info.title)}</b>${info.lines.map((l) => `<span translate="no">${esc(l)}</span>`).join('')}`
  if (c.dataset.k !== key + html) { c.innerHTML = html; c.dataset.k = key + html }
  c.hidden = false
  const W = R.reef.W, cw = c.offsetWidth || 150, ch = c.offsetHeight || 70
  const x = clamp(h.x + 14, 6, W - cw - 6), y = clamp(h.y - ch - 10 < 6 ? h.y + 16 : h.y - ch - 10, 6, R.reef.H - ch - 6)
  c.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`
}
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

// ---- the loop: runs only while the tank is on screen, the page visible and the panel not judged hidden
function canRun() { return !DEV.has('reefstep') && !!R.host && !!R.reef && !R.reef.reduced && R.seen && document.visibilityState === 'visible' && !R.isHidden() }
function kick() { if (R.raf || !canRun()) return; R.last = 0; R.raf = requestAnimationFrame(tick) }
function stop() { if (R.raf) cancelAnimationFrame(R.raf); R.raf = 0 }
const re0 = () => R.reef ?? { fpsHint: 60 }
function tick(ts) {
  R.raf = 0
  if (!canRun()) return
  R.raf = requestAnimationFrame(tick)
  const dt = R.last ? Math.min(0.1, (ts - R.last) / 1000) : 0.016
  const cap = Math.min(R.fps, re0().fpsHint)
  if (cap < 60 && ts - R.lastDraw < 1000 / cap - 4) return   // on battery: 30 fps; a slow renderer asks for 30 or 20
  R.lastDraw = ts; R.last = ts
  const re = R.reef
  re.pressure += ((re.targetPressure ?? 0) - re.pressure) * Math.min(1, dt * 0.6)
  R.rt += dt; R.tw += dt * (0.55 + 1.2 * re.pressure)
  re.draw(R.tw, R.rt)
  if (R.selKey && (re.stats.frames & 3) === 0) syncCard()
}
function drawStill() { const re = R.reef; if (!re || !re.scene) return; re.pressure = re.targetPressure ?? 0; re.draw(Number(DEV.get('reeft')) || 24, 0); if (DEV.get('pick') && !R.selKey) pickJob(DEV.get('pick')); syncCard() }

/** Dev/test: the live controller state (frame cost, fps cap). */
export const reefStats = () => ({ ...R.reef?.stats, running: !!R.raf, fps: R.fps, reduced: !!R.reef?.reduced, fpsHint: R.reef?.fpsHint, q: R.reef?.q })

/** Dev only (?reefstep=1): the loop never runs, a page sets both clocks and draws frame by frame, so a recording is deterministic. */
export const reefDev = { set(tw, rt) { R.tw = tw; R.rt = rt }, draw() { const re = R.reef; if (re?.scene) { re.pressure = re.targetPressure ?? 0; re.draw(R.tw, R.rt) } }, reef: () => R.reef, stats: () => R.reef?.stats }
