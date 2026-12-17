// Adroit Reef: drawing. Everything is hand-made vector shapes on Canvas2D (beziers, gradients, one generated caustic texture); no assets.
// Two looks share the shapes: 'glow' (bioluminescent, additive halos, for the dark theme) and 'flat' (bright lagoon, plain fills, light theme).
import { gpuHue } from './reef-model.js'

const TAU = Math.PI * 2
const lerp = (a, b, k) => a + (b - a) * k
const clamp = (n, a = 0, b = 1) => Math.max(a, Math.min(b, n))
export const ease = { out: (x) => 1 - (1 - x) ** 3, back: (x) => 1 + 2.7 * (x - 1) ** 3 + 1.7 * (x - 1) ** 2, sm: (x) => x * x * (3 - 2 * x) }

// The palette is the one of the other tabs (orange = mine, blue = running, amber = waiting, aqua = free) on water instead of a page.
export const PAL = {
  dark: { top: '#0f4766', mid: '#082f4a', bot: '#03111c', surf: '#9be8ff', sand0: '#233b3e', sand1: '#0d1a1d', sandHi: '#4c7a78', murk: '#2c5a4a', mine: '#ff8a1f', mineHi: '#ffd08a', other: '#4d97f0', otherHi: '#a9d0ff', wait: '#e0a21a', free: '#2fd9a4', busy: '#3d6fae', egg: '#ffb766', red: '#ff4a3d', ink: '#04101a', shaft: '#8fe0ff' },
  light: { top: '#9af0ec', mid: '#37c1cf', bot: '#128aa8', surf: '#ffffff', sand0: '#f6e7bd', sand1: '#d9bd84', sandHi: '#fff6dc', murk: '#6a9a5a', mine: '#e96a00', mineHi: '#ffc680', other: '#1f5fc0', otherHi: '#7fb0f0', wait: '#f7b500', free: '#10b981', busy: '#4d7fc4', egg: '#ff9d3d', red: '#e5322a', ink: '#06324a', shaft: '#ffffff' }
}

/** 0 at night .. 1 at noon, from the local hour; the dark theme stays a night tank, only less deep by day. */
export const dayness = (d = new Date()) => { const h = d.getHours() + d.getMinutes() / 60; return ease.sm(clamp((h - 5.5) / 2.5)) * ease.sm(clamp((20.5 - h) / 2.5)) }

// ------------------------------------------------------------------ small caches
const cache = new Map()
function memo(key, make) { let v = cache.get(key); if (!v) { v = make(); cache.set(key, v); if (cache.size > 80) cache.delete(cache.keys().next().value) } return v }
function offscreen(w, h) { if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h); const c = document.createElement('canvas'); c.width = w; c.height = h; return c }

/** A soft round halo of one colour, drawn with drawImage (far cheaper per frame than a gradient per creature). */
export function halo(color, px = 64) {
  return memo('h' + color + px, () => {
    const c = offscreen(px, px), g = c.getContext('2d')
    g.fillStyle = color; g.fillRect(0, 0, px, px)
    const r = g.createRadialGradient(px / 2, px / 2, 0, px / 2, px / 2, px / 2)   // any CSS colour: the shape is cut out of a solid with an alpha gradient
    r.addColorStop(0, 'rgba(0,0,0,1)'); r.addColorStop(0.3, 'rgba(0,0,0,0.4)'); r.addColorStop(1, 'rgba(0,0,0,0)')
    g.globalCompositeOperation = 'destination-in'; g.fillStyle = r; g.fillRect(0, 0, px, px); return c
  })
}
/** Seamless caustic texture: bright net of light lines, from min over a few sine lattices (cheap, once). */
export function causticTile(px = 160) {
  return memo('caus' + px, () => {
    const c = offscreen(px, px), g = c.getContext('2d'), im = g.createImageData(px, px), d = im.data
    const f = (x, y, k, p) => Math.sin((x * k + p) * TAU / px) + Math.sin((y * k * 0.87 + x * k * 0.5 + p * 1.7) * TAU / px) + Math.sin((y * k - x * k * 0.5 + p * 2.3) * TAU / px)
    for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) {
      const a = Math.abs(f(x, y, 1, 0) * 0.5 + f(x, y, 2, 3) * 0.35), b = Math.abs(f(x, y, 1, 5.5) * 0.5 + f(x, y, 3, 1) * 0.3)
      const v = Math.pow(clamp(1 - Math.min(a, b) * 1.7), 3), i = (y * px + x) * 4
      d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = Math.round(255 * v)
    }
    g.putImageData(im, 0, 0); return c
  })
}

// ------------------------------------------------------------------ the ribbon: one body shape for every swimmer
const PROFILES = {
  fish: [[0, 0], [0.05, 0.09], [0.2, 0.17], [0.4, 0.19], [0.58, 0.13], [0.72, 0.06], [0.78, 0.045], [0.88, 0.16], [1, 0.25]],
  koi: [[0, 0], [0.04, 0.06], [0.16, 0.1], [0.4, 0.118], [0.58, 0.1], [0.7, 0.055], [0.76, 0.04], [0.86, 0.13], [1, 0.22]],
  whale: [[0, 0.03], [0.02, 0.09], [0.12, 0.14], [0.35, 0.155], [0.6, 0.105], [0.8, 0.05], [0.9, 0.04], [0.95, 0.12], [1, 0.19]]
}
const pts = new Float32Array(13 * 4)
function widthAt(pr, u) { for (let i = 1; i < pr.length; i++) if (u <= pr[i][0]) { const a = pr[i - 1], b = pr[i], k = (u - a[0]) / (b[0] - a[0] || 1); return lerp(a[1], b[1], ease.sm(k)) } return pr[pr.length - 1][1] }

/** Traces the body of a swimmer in a unit box (nose at +0.5, tail at -0.5, length 1) into ctx's current path; `phase` drives the swimming wave, `amp` is its size. */
export function bodyPath(ctx, kind, phase, amp, wavelen = 0.9, NPT = 13) {
  const pr = PROFILES[kind] ?? PROFILES.fish
  for (let i = 0; i < NPT; i++) {
    const u = i / (NPT - 1), x = 0.5 - u, env = 0.12 + 0.88 * u ** 1.7, y = amp * env * Math.sin(TAU * (u * wavelen) - phase), w = widthAt(pr, u)
    pts[i * 4] = x; pts[i * 4 + 1] = y - w; pts[i * 4 + 2] = x; pts[i * 4 + 3] = y + w
  }
  ctx.beginPath(); ctx.moveTo(pts[0], pts[1])
  for (let i = 1; i < NPT; i++) { const mx = (pts[(i - 1) * 4] + pts[i * 4]) / 2, my = (pts[(i - 1) * 4 + 1] + pts[i * 4 + 1]) / 2; ctx.quadraticCurveTo(pts[(i - 1) * 4], pts[(i - 1) * 4 + 1], mx, my) }
  const e = NPT - 1; ctx.lineTo(pts[e * 4], pts[e * 4 + 1])
  const notch = amp * Math.sin(TAU * 0.96 * wavelen - phase) * 0.9; ctx.lineTo(-0.44, notch)  // forked tail
  ctx.lineTo(pts[e * 4 + 2], pts[e * 4 + 3])
  for (let i = NPT - 2; i >= 0; i--) { const mx = (pts[(i + 1) * 4 + 2] + pts[i * 4 + 2]) / 2, my = (pts[(i + 1) * 4 + 3] + pts[i * 4 + 3]) / 2; ctx.quadraticCurveTo(pts[(i + 1) * 4 + 2], pts[(i + 1) * 4 + 3], mx, my) }
  ctx.closePath()
}
/** y of the spine at unit position x for the same wave (for fins that must ride the body). */
export const spineY = (x, phase, amp, wavelen = 0.9) => { const u = 0.5 - x; return amp * (0.12 + 0.88 * u ** 1.7) * Math.sin(TAU * u * wavelen - phase) }

function withPose(ctx, p, len, fn) {
  // nose at +x; facing left mirrors it; a turn (|face| < 1) squashes the body, so a fish turns round instead of flipping
  ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.tilt ?? 0)
  ctx.scale(len * (p.face < 0 ? -1 : 1) * Math.max(0.2, Math.min(1, Math.abs(p.face))), len)
  fn(); ctx.restore()
}
const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})` }

function glowAt(ctx, look, x, y, r, color, a) {
  if (look !== 'glow' || a <= 0.01) return
  const h = halo(color), prev = ctx.globalCompositeOperation, pa = ctx.globalAlpha
  ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = pa * a; ctx.drawImage(h, x - r, y - r, r * 2, r * 2); ctx.globalCompositeOperation = prev; ctx.globalAlpha = pa
}

/** Many halos of one colour in one additive pass (switching the composite mode per creature is what costs). items: [x, y, radius, alpha, ...] flattened. */
export function haloBatch(ctx, color, items) {
  if (!items.length) return
  const h = halo(color), pa = ctx.globalAlpha, prev = ctx.globalCompositeOperation
  ctx.globalCompositeOperation = 'lighter'
  for (let i = 0; i < items.length; i += 4) { ctx.globalAlpha = pa * items[i + 3]; ctx.drawImage(h, items[i] - items[i + 2], items[i + 1] - items[i + 2], items[i + 2] * 2, items[i + 2] * 2) }
  ctx.globalCompositeOperation = prev; ctx.globalAlpha = pa
}

// ------------------------------------------------------------------ creatures
/** One of my koi (or a hatchling, `grow` < 1): orange body with cream and red patches, long fins, halo; a GPU job adds a crest and a halo in its type's hue. */
export function drawKoi(ctx, p, o) {
  const { len, t, look, pal, k, grow = 1, alpha = 1, beatMul = 1, dim = 0, ring = false } = o
  const spd = (0.5 + (k.eff ?? 0.5) * 1.0) * beatMul, phase = t * TAU * 0.55 * spd + (k.id.length * 1.7)
  const L = len * grow
  ctx.save(); ctx.globalAlpha = alpha
  const gpu = k.gpus > 0, hue = gpu ? gpuHue(k.gpuType) : 0
  glowAt(ctx, look, p.x, p.y, L * 0.9, look === 'glow' ? '#ff8a1f' : '#ff8a1f', 0.55)
  if (gpu) glowAt(ctx, look, p.x, p.y, L * 0.8, hsl(hue, 90, 60), 0.5)
  withPose(ctx, p, L, () => {
    const amp = 0.05 * (0.6 + 0.4 * spd)
    // pectoral fins and gpu crest behind the body
    const wing = Math.sin(phase * 0.9) * 0.5
    ctx.fillStyle = rgba(pal.mineHi, look === 'glow' ? 0.5 : 0.7)
    for (const s of [-1, 1]) { ctx.save(); ctx.translate(0.27, s * 0.07); ctx.rotate(s * (0.9 + wing * s)); ctx.beginPath(); ctx.ellipse(-0.04, 0, 0.11, 0.032, 0, 0, TAU); ctx.fill(); ctx.restore() }
    if (gpu) {
      ctx.fillStyle = hsl(hue, 90, look === 'glow' ? 62 : 48, look === 'glow' ? 0.75 : 0.9)
      ctx.beginPath(); ctx.moveTo(0.22, -0.06); ctx.bezierCurveTo(0.1, -0.26 + wing * 0.03, -0.12, -0.27, -0.28, -0.1 + spineY(-0.28, phase, amp) * 0.6); ctx.bezierCurveTo(-0.1, -0.14, 0.08, -0.1, 0.22, -0.06); ctx.fill()
    }
    bodyPath(ctx, 'koi', phase, amp)
    ctx.fillStyle = pal.mine; ctx.fill()
    ctx.save(); ctx.clip()
    // kohaku patches in cream and deep red, fixed per job
    for (let i = 0; i < 3; i++) {
      const a = hash(k.id + 'p' + i), x = lerp(0.3, -0.25, (i + a * 0.6) / 3), s = lerp(0.07, 0.15, hash(k.id + 's' + i)), y = spineY(x, phase, amp) + (hash(k.id + 'y' + i) - 0.5) * 0.06
      ctx.fillStyle = i === 1 ? '#b8300f' : look === 'glow' ? '#ffe9c7' : '#fff1d6'; ctx.globalAlpha = alpha * (i === 1 ? 0.8 : 0.9)
      ctx.beginPath(); ctx.ellipse(x, y, s, s * 0.7, 0, 0, TAU); ctx.fill()
    }
    ctx.globalAlpha = alpha
    ctx.fillStyle = rgba('#ffffff', look === 'glow' ? 0.18 : 0.25); ctx.fillRect(-0.5, -0.2, 1, 0.12)  // light from above on the back
    ctx.restore()
    ctx.fillStyle = pal.ink; ctx.beginPath(); ctx.arc(0.38, -0.025 + spineY(0.38, phase, amp), 0.012, 0, TAU); ctx.fill()
    if (dim) { bodyPath(ctx, 'koi', phase, amp); ctx.fillStyle = rgba(pal.ink, dim); ctx.fill() }
  })
  if (ring) drawRing(ctx, p.x, p.y, L * 0.5, pal)
  ctx.restore()
}

/** Other people's running jobs: a small blue fish; a lantern-tailed one for 1-3 GPUs. */
export function drawFish(ctx, p, o) {
  const { len, t, look, pal, s, alpha = 1, batched = false } = o
  const phase = t * TAU * (s.beat ?? 1) + s.op, kind = s.kind
  ctx.save(); ctx.globalAlpha = alpha * p.alpha
  if (look === 'glow' && !batched) glowAt(ctx, look, p.x, p.y, len * 0.9, pal.other, 0.28)
  withPose(ctx, p, len, () => {
    const small = len < 15   // level of detail: a fish under 15 px needs neither belly nor eye, and fewer points on its outline
    bodyPath(ctx, 'fish', phase, 0.075, 0.9, small ? 7 : 13)
    ctx.fillStyle = fishFill(pal, s.hue, look); ctx.fill()
    if (!small) {
      ctx.fillStyle = rgba(look === 'glow' ? pal.otherHi : '#ffffff', look === 'glow' ? 0.4 : 0.3)   // lit belly: a lens inside the body, no clip (clipping 60 fish per frame is slow)
      ctx.beginPath(); ctx.ellipse(0.02, 0.07, 0.3, 0.05, 0, 0, TAU); ctx.fill()
      ctx.fillStyle = pal.ink; ctx.beginPath(); ctx.arc(0.35, -0.03, 0.02, 0, TAU); ctx.fill()
    }
  })
  if (kind === 'gpufish') {  // a lantern on the tail: the GPU it holds
    const c = hsl(gpuHue(s.gpuType), 90, look === 'glow' ? 64 : 50)
    const tx = p.x - Math.sign(p.face) * len * 0.5 * Math.max(0.2, Math.abs(p.face)), ty = p.y + Math.sin(phase) * len * 0.07
    glowAt(ctx, look, tx, ty, len * 0.55, '#7ff0e0', 0.9); ctx.fillStyle = c; ctx.beginPath(); ctx.arc(tx, ty, Math.max(1.6, len * 0.08), 0, TAU); ctx.fill()
  }
  ctx.restore()
}

const FISH_FILL = new Map()
function fishFill(pal, hue, look) { const k = pal.other + look + Math.round(hue * 8); let v = FISH_FILL.get(k); if (!v) { v = tone(pal.other, (Math.round(hue * 8) / 8 - 0.5) * 0.07, look === 'glow' ? 0 : -0.04); FISH_FILL.set(k, v) } return v }

/** Whale shark: broad, slow, speckled, in the far water. */
export function drawWhale(ctx, p, o) {
  const { len, t, look, pal, s, alpha = 1 } = o
  const phase = t * TAU * 0.42 + s.hue * 6
  ctx.save(); ctx.globalAlpha = alpha * 0.82
  withPose(ctx, p, len, () => {
    // pectoral fin and tail fin of the body
    bodyPath(ctx, 'whale', phase, 0.035, 0.7)
    ctx.fillStyle = look === 'glow' ? '#2c6fbb' : '#2f6fc4'; ctx.fill()
    ctx.save(); ctx.clip()
    ctx.fillStyle = rgba(pal.otherHi, look === 'glow' ? 0.3 : 0.4); ctx.fillRect(-0.5, 0.03, 1, 0.3)
    ctx.fillStyle = rgba('#ffffff', look === 'glow' ? 0.4 : 0.55)
    for (let i = 0; i < 26; i++) { const x = lerp(0.42, -0.3, hash(s.key + 'x' + i)), y = (hash(s.key + 'y' + i) - 0.55) * 0.18 + spineY(x, phase, 0.035, 0.7); ctx.beginPath(); ctx.arc(x, y, 0.006 + 0.005 * hash(s.key + 'r' + i), 0, TAU); ctx.fill() }
    ctx.restore()
    ctx.fillStyle = rgba(pal.other, 0.9); ctx.beginPath(); ctx.moveTo(0.18, 0.05); ctx.quadraticCurveTo(0.08, 0.22 + Math.sin(phase) * 0.02, -0.06, 0.2); ctx.quadraticCurveTo(0.02, 0.1, 0.18, 0.05); ctx.fill()
    ctx.fillStyle = pal.ink; ctx.beginPath(); ctx.arc(0.44, -0.015, 0.008, 0, TAU); ctx.fill()
  })
  ctx.restore()
}

/** A MIG job: a small ray flapping low over the sand. */
export function drawRay(ctx, p, o) {
  const { len, t, look, pal, s, alpha = 1 } = o
  const flap = Math.sin(t * TAU * 0.7 + s.hue * 6)
  ctx.save(); ctx.globalAlpha = alpha
  glowAt(ctx, look, p.x, p.y, len * 0.9, pal.other, 0.25)
  withPose(ctx, p, len, () => {
    const w = 0.34 + flap * 0.06, lift = flap * 0.1
    ctx.beginPath(); ctx.moveTo(0.5, 0); ctx.bezierCurveTo(0.2, -w - lift, -0.1, -w * 0.9 - lift * 1.5, -0.28, -0.04)
    ctx.lineTo(-0.28, 0.04); ctx.bezierCurveTo(-0.1, w * 0.9 - lift * 1.5, 0.2, w - lift, 0.5, 0); ctx.closePath()
    ctx.fillStyle = tone(pal.other, 0, look === 'glow' ? 0.04 : -0.02); ctx.fill()
    ctx.strokeStyle = tone(pal.other, 0, -0.1); ctx.lineWidth = 0.02; ctx.beginPath(); ctx.moveTo(-0.28, 0); ctx.quadraticCurveTo(-0.5, Math.sin(t * 3 + s.hue * 6) * 0.12, -0.9, Math.sin(t * 2 + 1) * 0.1); ctx.stroke()
    ctx.fillStyle = pal.ink; ctx.beginPath(); ctx.arc(0.3, -0.04, 0.014, 0, TAU); ctx.arc(0.3, 0.04, 0.014, 0, TAU); ctx.fill()
  })
  ctx.restore()
}

/** An egg of mine waiting on the sand, wobbling. */
export function drawEgg(ctx, p, o) {
  const { look, pal, r, t, alpha = 1, ring = false, crack = 0 } = o
  ctx.save(); ctx.globalAlpha = alpha
  ctx.fillStyle = rgba(pal.ink, look === 'glow' ? 0.35 : 0.18); ctx.beginPath(); ctx.ellipse(p.x, p.y + r * 0.95, r * 1.1, r * 0.3, 0, 0, TAU); ctx.fill()
  glowAt(ctx, look, p.x, p.y, r * 3, '#ff8a1f', 0.45 + 0.15 * Math.sin(t * 1.6 + p.x))
  ctx.translate(p.x, p.y + r * 0.9); ctx.rotate(p.rot ?? 0); ctx.translate(0, -r * 0.9)
  ctx.beginPath(); ctx.ellipse(0, 0, r * 0.82, r, 0, 0, TAU)
  const g = ctx.createRadialGradient(-r * 0.25, -r * 0.35, r * 0.1, 0, 0, r * 1.1); g.addColorStop(0, pal.mineHi); g.addColorStop(0.5, pal.egg); g.addColorStop(1, pal.mine)
  ctx.fillStyle = g; ctx.fill()
  ctx.fillStyle = rgba('#ffffff', 0.6); ctx.beginPath(); ctx.ellipse(-r * 0.3, -r * 0.42, r * 0.16, r * 0.26, -0.5, 0, TAU); ctx.fill()
  if (crack > 0) { ctx.strokeStyle = rgba(pal.ink, 0.8); ctx.lineWidth = Math.max(1, r * 0.1); ctx.beginPath(); ctx.moveTo(-r * 0.5, -r * 0.1); ctx.lineTo(-r * 0.15, r * 0.1); ctx.lineTo(r * 0.1, -r * 0.2); ctx.lineTo(r * 0.45, r * 0.05); ctx.stroke() }
  ctx.restore()
  if (ring) drawRing(ctx, p.x, p.y, r * 1.8, pal)
}

/** All plankton in a few paths: bright, dim (held) and GPU rings; sprites carry their pose in s.p. A path per class instead of a fill per speck. */
export function drawPlanktonBatch(ctx, list, look, pal) {
  ctx.save()
  for (const [held, gpu, alpha] of [[false, false, 0.62], [false, false, 0.95], [true, false, 0.5], [false, true, 0.95], [true, true, 0.5]]) {
    const sel = list.filter((s) => s.held === held && !!s.gpu === gpu && (held || gpu ? true : (alpha > 0.8) === (s.depth > 0.75)))
    if (!sel.length) continue
    ctx.globalAlpha = alpha * (held ? 0.7 : 1); ctx.fillStyle = pal.wait; ctx.beginPath()
    for (const s of sel) { const r = s.r * (gpu ? 1.5 : 1); ctx.moveTo(s.p.x + r, s.p.y); ctx.arc(s.p.x, s.p.y, r, 0, TAU) }
    ctx.fill()
    if (gpu) { ctx.strokeStyle = pal.wait; ctx.lineWidth = 0.8; ctx.beginPath(); for (const s of sel) { const r = s.r * 2.2; ctx.moveTo(s.p.x + r, s.p.y); ctx.arc(s.p.x, s.p.y, r, 0, TAU) } ctx.stroke() }
  }
  ctx.restore()
}

/** A waiting job of somebody else: a plankton speck, amber; GPU jobs a little larger and brighter. */
export function drawPlankton(ctx, p, o) {
  const { look, pal, r, held, gpu, depth, batched = false } = o
  ctx.save(); ctx.globalAlpha = p.alpha * (0.5 + 0.5 * depth)
  if (look === 'glow' && !held && !batched) glowAt(ctx, look, p.x, p.y, r * (gpu ? 4.2 : 3.2), pal.wait, gpu ? 0.55 : 0.35)
  ctx.fillStyle = held ? rgba(pal.wait, 0.5) : pal.wait; ctx.beginPath(); ctx.arc(p.x, p.y, r * (gpu ? 1.5 : 1), 0, TAU); ctx.fill()
  if (gpu) { ctx.strokeStyle = rgba(pal.wait, held ? 0.4 : 0.9); ctx.lineWidth = 0.8; ctx.beginPath(); ctx.arc(p.x, p.y, r * 2.2, 0, TAU); ctx.stroke() }
  ctx.restore()
}

export function drawRing(ctx, x, y, r, pal) {
  ctx.save(); ctx.strokeStyle = pal.mineHi; ctx.lineWidth = 1.6; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke(); ctx.restore()
}

// ------------------------------------------------------------------ seabed (drawn once per data change, cached by reef.js)
/** Coral of one node: a few branching fans on the sand; colour from free cores (aqua = free, slate = busy), tips lit by the same amount. */
function coral(ctx, c, look, pal) {
  const n = 4 + Math.floor(c.seed * 3), mix = c.bad ? 0 : c.bright
  const col = mixHex(pal.busy, pal.free, ease.sm(mix)), tip = mixHex(col, '#ffffff', 0.35 * mix)
  ctx.fillStyle = mixHex(col, pal.ink, 0.35); ctx.beginPath(); ctx.ellipse(c.x, c.y + 1, c.w * 0.62, c.h * 0.17, 0, Math.PI, 0); ctx.fill()  // the mound the colony grows from
  for (let i = 0; i < n; i++) {
    const a = hash('b' + c.name + i), f = (i + 0.5) / n - 0.5, x0 = c.x + f * c.w * 0.9, h = c.h * lerp(0.55, 1, a) * (1 - Math.abs(f) * 0.5), bend = (hash('d' + c.name + i) - 0.5) * c.w * 0.7
    ctx.strokeStyle = col; ctx.lineWidth = Math.max(2, c.w * 0.12); ctx.lineCap = 'round'
    ctx.beginPath(); ctx.moveTo(x0, c.y); ctx.quadraticCurveTo(x0 + bend * 0.2, c.y - h * 0.55, x0 + f * c.w * 0.3 + bend, c.y - h); ctx.stroke()
    const tx = x0 + f * c.w * 0.3 + bend, ty = c.y - h
    if (look === 'glow' && mix > 0.05) glowAt(ctx, look, tx, ty, c.w * 0.6, pal.free, 0.7 * mix)
    ctx.fillStyle = tip; ctx.beginPath(); ctx.arc(tx, ty, Math.max(2, c.w * 0.14), 0, TAU); ctx.fill()
    // side polyps
    for (let j = 1; j <= 2; j++) { const q = j / 3, px = lerp(x0, tx, q) + (j % 2 ? 1 : -1) * c.w * 0.1, py = lerp(c.y, ty, q); ctx.beginPath(); ctx.arc(px, py, Math.max(1.4, c.w * 0.07), 0, TAU); ctx.fill() }
  }
  if (c.mine) { ctx.fillStyle = pal.mine; for (let i = 0; i < Math.min(5, Math.ceil(c.mine / 8)); i++) { ctx.beginPath(); ctx.arc(c.x - c.w * 0.4 + i * c.w * 0.2, c.y + 4, Math.max(1.8, c.w * 0.08), 0, TAU); ctx.fill() } }
}
function gpuFan(ctx, c, look, pal) {
  ctx.strokeStyle = rgba(pal.free, look === 'glow' ? 0.35 : 0.55); ctx.lineWidth = 1.4; ctx.lineCap = 'round'
  const n = 5
  for (let i = 0; i < n; i++) { const f = (i / (n - 1) - 0.5) * 2; ctx.beginPath(); ctx.moveTo(c.x + f * c.w * 0.08, c.y); ctx.quadraticCurveTo(c.x + f * c.w * 0.3, c.y - c.h * 0.5, c.x + f * c.w * 0.5, c.y - c.h); ctx.stroke() }
  ctx.fillStyle = rgba(pal.busy, 0.8); ctx.beginPath(); ctx.ellipse(c.x, c.y + 2, c.w * 0.55, 6, 0, 0, TAU); ctx.fill()
}

/** Water gradient, sand with ripples, class rocks, corals and GPU fans: the part that only changes with the data, the size and the theme. */
export function drawSeabed(ctx, L, scene, theme, look, style = 'glow') {
  const pal = PAL[theme], { W, H, bedY, S } = L
  if (style === 'minimal') { ctx.fillStyle = pal.mid; ctx.fillRect(0, 0, W, H); ctx.fillStyle = pal.top; ctx.fillRect(0, 0, W, H * 0.3); ctx.fillStyle = pal.bot; ctx.fillRect(0, H * 0.62, W, H) }
  else { const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, pal.top); g.addColorStop(0.55, pal.mid); g.addColorStop(1, pal.bot); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H) }
  // far dune and class rocks
  ctx.fillStyle = rgba(pal.ink, theme === 'dark' ? 0.35 : 0.14)
  ctx.beginPath(); ctx.moveTo(0, bedY - 4 * S); for (let x = 0; x <= W; x += 20) ctx.lineTo(x, bedY - 8 * S - Math.sin(x * 0.021) * 6 * S - Math.sin(x * 0.07) * 2 * S); ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.fill()
  for (const r of L.rocks) {
    const col = mixHex(pal.busy, pal.free, ease.sm(r.bright) * 0.6)
    ctx.fillStyle = rgba(col, theme === 'dark' ? 0.5 : 0.65); ctx.beginPath(); ctx.ellipse(r.x, r.y, r.w * 0.5, r.h * 0.5, 0, Math.PI, 0); ctx.fill()
    if (r.bright > 0.2 && look === 'glow') { ctx.fillStyle = rgba(pal.free, 0.4 * r.bright); ctx.beginPath(); ctx.arc(r.x - r.w * 0.12, r.y - r.h * 0.34, 1.6 * S, 0, TAU); ctx.fill() }
  }
  // sand
  const sg = ctx.createLinearGradient(0, bedY - 6 * S, 0, H); sg.addColorStop(0, pal.sand0); sg.addColorStop(1, pal.sand1)
  ctx.fillStyle = sg; ctx.beginPath(); ctx.moveTo(0, H)
  for (let x = 0; x <= W + 8; x += 8) ctx.lineTo(x, bedY + 10 * S + Math.sin(x * 0.03) * 3.5 * S + Math.sin(x * 0.011 + 1) * 4 * S)
  ctx.lineTo(W, H); ctx.closePath(); ctx.fill()
  ctx.strokeStyle = rgba(pal.sandHi, theme === 'dark' ? 0.18 : 0.5); ctx.lineWidth = 1
  for (let r = 0; r < 4; r++) { ctx.beginPath(); for (let x = 0; x <= W; x += 10) { const y = bedY + (20 + r * 14) * S + Math.sin(x * 0.045 + r * 2) * 2 * S; x ? ctx.lineTo(x, y) : ctx.moveTo(x, y) } ctx.stroke() }
}
/** Corals and GPU fans on their own transparent layer, so the grass can sway behind them. */
export function drawCorals(ctx, L, theme, look) {
  const pal = PAL[theme]
  for (const c of L.corals) if (c.gpu) gpuFan(ctx, c, look, pal)
  for (const c of L.corals) if (!c.gpu) coral(ctx, c, look, pal)
}

/** Seagrass blades: sway with the current (pressure), drawn every frame, a few dozen quadratic curves. */
export function drawGrass(ctx, L, t, pressure, pal, theme) {
  const { W, bedY, S } = L, n = Math.round(W / 22)
  ctx.lineCap = 'round'; ctx.strokeStyle = rgba(theme === 'dark' ? '#1f8f7a' : '#2f9e6a', theme === 'dark' ? 0.5 : 0.75)
  for (let i = 0; i < n; i++) {
    const x = (i + 0.5) * W / n + Math.sin(i * 7.1) * 6, h = (18 + 18 * ((i * 37) % 10) / 10) * S, sway = Math.sin(t * (0.8 + pressure * 1.8) + i * 0.9) * (3 + 14 * pressure) * S
    ctx.lineWidth = 1.6 * S; ctx.beginPath(); const y0 = bedY + 12 * S + Math.sin(x * 0.03) * 3 * S; ctx.moveTo(x, y0); ctx.quadraticCurveTo(x + sway * 0.4, y0 - h * 0.55, x + sway, y0 - h); ctx.stroke()
  }
}

/** Lanterns of the GPU reef: lit = free GPU (aqua), mine = orange, busy = a dull glass bead. Breathing a little. */
export function drawLanterns(ctx, L, t, look, pal, ringKey = null) {
  for (const l of L.lanterns) {
    const breathe = 0.82 + 0.18 * Math.sin(t * 1.3 + l.phase), on = l.lit || l.mine, col = l.mine ? pal.mine : pal.free
    ctx.strokeStyle = rgba(pal.free, 0.28); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(l.x, l.y + l.r); ctx.lineTo(l.x, l.y + l.r + 9 * L.S); ctx.stroke()
    if (on) glowAt(ctx, look, l.x, l.y, l.r * 4.4, col, 0.95 * breathe)
    if (on && look !== 'glow') { ctx.fillStyle = rgba(col, 0.35); ctx.beginPath(); ctx.arc(l.x, l.y, l.r * 1.9, 0, TAU); ctx.fill() }
    ctx.fillStyle = on ? col : pal.busy; ctx.globalAlpha = on ? 1 : 0.75
    ctx.beginPath(); ctx.arc(l.x, l.y, l.r, 0, TAU); ctx.fill(); ctx.globalAlpha = 1
    ctx.fillStyle = rgba('#ffffff', on ? 0.75 : 0.25); ctx.beginPath(); ctx.arc(l.x - l.r * 0.3, l.y - l.r * 0.3, l.r * 0.32, 0, TAU); ctx.fill()
    ctx.strokeStyle = rgba(on ? '#ffffff' : pal.ink, on ? 0.5 : 0.5); ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(l.x, l.y, l.r, 0, TAU); ctx.stroke()
  }
}

// ------------------------------------------------------------------ light. The big translucent layers (shafts, murk, tint, vignette) change slowly, so they are painted once
// into cached canvases by reef.js (paint* functions) and blitted; the caustics are blitted from one small tile without scaling, because a full-canvas pattern fill
// or gradient per frame is what costs the time on a software rasteriser (measured: 115 ms of a 170 ms frame before this change).
export function paintShafts(g, L, o) {
  const { W, H, S } = L, { pal, theme, busy } = o, n = Math.max(3, Math.round(W / 90)), ext = 60
  for (let i = 0; i < n; i++) {
    const x = ((i + 0.5) / n) * W + ext, wdt = (22 + 18 * ((i * 53) % 7) / 7) * S, a = (theme === 'dark' ? 0.1 : 0.22) * (1 - busy * 0.75) * (0.65 + 0.35 * Math.sin(i * 1.9))
    const gr = g.createLinearGradient(0, 0, 0, H * 0.85); gr.addColorStop(0, rgba(pal.shaft, a)); gr.addColorStop(1, rgba(pal.shaft, 0))
    g.fillStyle = gr; g.beginPath(); g.moveTo(x - wdt * 0.4, 0); g.lineTo(x + wdt * 0.4, 0); g.lineTo(x + wdt * 1.6 - 40 * S, H * 0.85); g.lineTo(x - wdt * 1.2 - 40 * S, H * 0.85); g.fill()
  }
}
export function paintMurk(g, L, o) {
  const { W, H } = L, { pal, busy } = o
  if (busy <= 0.02) return
  const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, rgba(pal.murk, 0.55 * busy)); gr.addColorStop(1, rgba(pal.murk, 0.15 * busy)); g.fillStyle = gr; g.fillRect(0, 0, W, H)
}
/** Day / night tint and the vignette, over everything. */
export function paintOverlay(g, L, o) {
  const { W, H } = L, { theme, day, tintOn = true } = o
  if (tintOn) {
    if (theme === 'dark') { g.fillStyle = `rgba(110,210,255,${0.06 * day})`; g.fillRect(0, 0, W, H); g.fillStyle = `rgba(0,0,30,${0.2 * (1 - day)})`; g.fillRect(0, 0, W, H) }
    else { g.fillStyle = `rgba(10,30,90,${0.4 * (1 - day)})`; g.fillRect(0, 0, W, H); g.fillStyle = `rgba(255,220,150,${0.4 * day * (1 - day)})`; g.fillRect(0, 0, W, H) }
  }
  const gr = g.createRadialGradient(W / 2, H * 0.55, Math.min(W, H) * 0.35, W / 2, H * 0.55, Math.max(W, H) * 0.8)
  gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, theme === 'dark' ? 'rgba(0,6,14,0.55)' : 'rgba(0,40,70,0.28)'); g.fillStyle = gr; g.fillRect(0, 0, W, H)
}
/** Caustics: the tile blitted at whole-pixel offsets, one or two layers drifting in different directions, over the upper three quarters (light fades with depth). */
export function drawCaustics(ctx, L, t, o, layers = 2) {
  const { W, H } = L, { theme, busy } = o, tile = causticTile(), P = tile.width, yMax = H * 0.7
  ctx.save()   // plain alpha blending (the additive 'lighter' mode is about twice as slow on a software rasteriser and looks the same at this strength)
  for (let k = 0; k < layers; k++) {
    ctx.globalAlpha = (theme === 'dark' ? 0.085 : 0.26) * (1 - busy * 0.8) * (k ? 0.7 : 1)
    const ox = (((Math.sin(t * 0.11 + k) * 30 + t * (k ? -6 : 5)) % P) + P) % P - P, oy = (((Math.cos(t * 0.09 + k * 2) * 20 + t * (k ? 3 : -2)) % P) + P) % P - P
    for (let x = Math.round(ox); x < W; x += P) for (let y = Math.round(oy); y < yMax; y += P) ctx.drawImage(tile, x, y)
  }
  ctx.restore()
}
/** The water surface: a lighter band with a moving ripple line. */
export function drawSurface(ctx, L, t, o) {
  const { W, surf, S } = L, { pal, theme } = o, sp = 0.9 + o.pressure * 1.5
  const yAt = (x) => surf + Math.sin(x * 0.04 + t * sp) * 2 * S + Math.sin(x * 0.013 - t * 0.5) * 2.5 * S
  if (!o.minimal) { ctx.fillStyle = rgba(pal.surf, theme === 'dark' ? 0.1 : 0.28); ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(W, 0); for (let x = W; x >= 0; x -= 6) ctx.lineTo(x, yAt(x)); ctx.closePath(); ctx.fill() }
  ctx.strokeStyle = rgba(pal.surf, o.minimal ? 0.55 : theme === 'dark' ? 0.4 : 0.8); ctx.lineWidth = o.minimal ? 1.5 : 1.2; ctx.beginPath()
  for (let x = 0; x <= W; x += 6) x ? ctx.lineTo(x, yAt(x)) : ctx.moveTo(x, yAt(x)); ctx.stroke()
}

/** Marine snow and plankton motes that make the water read as water; count follows busy (clear = few). */
export function drawMotes(ctx, L, t, busy, pal, theme, cur) {
  const n = Math.round(14 + busy * 46)
  ctx.fillStyle = theme === 'dark' ? '#cfeeff' : '#ffffff'
  for (let i = 0; i < n; i++) {
    const r = hash('m' + i), r2 = hash('n' + i), sp = 3 + 7 * r2 + 14 * cur
    const x = (((r * L.W - t * sp * 0.6) % L.W) + L.W) % L.W, y = L.surf + 10 + ((r2 * (L.bedY - L.surf - 10) + t * (2 + 3 * r)) % (L.bedY - L.surf - 10))
    ctx.globalAlpha = (theme === 'dark' ? 0.22 : 0.4) * (0.4 + 0.6 * r2); ctx.beginPath(); ctx.arc(x, y, 0.5 + 0.9 * r2, 0, TAU); ctx.fill()
  }
  ctx.globalAlpha = 1
}

// ------------------------------------------------------------------ event effects
const star = (ctx, x, y, r) => { ctx.beginPath(); ctx.moveTo(x, y - r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.quadraticCurveTo(x, y, x, y + r); ctx.quadraticCurveTo(x, y, x - r, y); ctx.quadraticCurveTo(x, y, x, y - r); ctx.fill() }
export function drawSplash(ctx, fx, a, L, pal) {
  const y = L.surf + 2, k = ease.out(a)
  ctx.save(); ctx.strokeStyle = rgba(pal.surf, 0.8 * (1 - a)); ctx.lineWidth = 1.5
  for (let i = 0; i < 3; i++) { const q = clamp(k - i * 0.14); if (q > 0) { ctx.beginPath(); ctx.ellipse(fx.x, y, 6 + q * 46 * L.S, 1.5 + q * 7 * L.S, 0, 0, TAU); ctx.stroke() } }
  ctx.fillStyle = rgba(pal.surf, 0.9 * (1 - a))
  for (let i = 0; i < 7; i++) { const ang = lerp(-2.5, -0.64, i / 6), v = 26 + 20 * hash(fx.id + i), tt = a * 0.7; ctx.beginPath(); ctx.arc(fx.x + Math.cos(ang) * v * tt * L.S, y + Math.sin(ang) * v * tt * L.S + 60 * tt * tt * L.S, 1.5 * L.S, 0, TAU); ctx.fill() }
  ctx.fillStyle = rgba(pal.surf, 0.6 * (1 - a)); for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.arc(fx.x + (hash(fx.id + 'b' + i) - 0.5) * 24 * L.S, y + 6 + a * (30 + 40 * hash(fx.id + 'c' + i)) * L.S, (1 + 1.6 * hash(fx.id + 'd' + i)) * L.S, 0, TAU); ctx.fill() }
  ctx.restore()
}
export function drawSparkles(ctx, x, y, a, pal, id, L, n = 9, spread = 34) {
  ctx.save(); ctx.fillStyle = pal.mineHi
  for (let i = 0; i < n; i++) {
    const r = hash(id + 'sp' + i), ang = r * TAU, d = (0.3 + a) * spread * L.S * (0.5 + hash(id + 'q' + i)), tw = 0.5 + 0.5 * Math.sin(a * 14 + i * 1.7)
    ctx.globalAlpha = clamp(1 - a) * tw; star(ctx, x + Math.cos(ang) * d, y + Math.sin(ang) * d - a * 14 * L.S, (2 + 3 * r) * L.S)
  }
  ctx.restore()
}
export function drawBurst(ctx, x, y, a, pal, id, L) {
  ctx.save()
  ctx.strokeStyle = rgba(pal.red, 0.8 * (1 - a)); ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, 6 + a * 40 * L.S, 0, TAU); ctx.stroke()
  for (let i = 0; i < 26; i++) {
    const r = hash(id + 'bb' + i), ang = r * TAU, v = (14 + 40 * hash(id + 'bv' + i)) * L.S, d = ease.out(a) * v, rise = a * a * 50 * L.S
    const rad = (1.6 + 3.4 * hash(id + 'br' + i)) * L.S * (1 - a * 0.4)
    ctx.globalAlpha = clamp(1.4 - a * 1.4); ctx.fillStyle = rgba(pal.red, 0.35); ctx.strokeStyle = pal.red; ctx.lineWidth = 1.2
    ctx.beginPath(); ctx.arc(x + Math.cos(ang) * d, y + Math.sin(ang) * d - rise, rad, 0, TAU); ctx.fill(); ctx.stroke()
  }
  ctx.restore()
}
export function drawHatch(ctx, x, y, a, pal, r, L) {
  ctx.save(); const k = ease.out(a)
  glowAt(ctx, 'glow', x, y, r * (3 + 9 * k), '#ffb766', 1 - a)
  ctx.strokeStyle = rgba(pal.mineHi, 0.9 * (1 - a)); ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, r + k * 34 * L.S, 0, TAU); ctx.stroke()
  ctx.fillStyle = pal.egg; for (const s of [-1, 1]) { ctx.globalAlpha = 1 - a; ctx.save(); ctx.translate(x + s * (r * 0.5 + k * 18 * L.S), y - k * 10 * L.S); ctx.rotate(s * k * 1.4); ctx.beginPath(); ctx.ellipse(0, 0, r * 0.6, r * 0.9, 0, s > 0 ? -Math.PI / 2 : Math.PI / 2, s > 0 ? Math.PI / 2 : Math.PI * 1.5); ctx.fill(); ctx.restore() }
  ctx.restore()
}

// ------------------------------------------------------------------ colour helpers
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) } h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13; return ((h >>> 0) % 100000) / 100000 }
export function hsl(h, s, l, a = 1) { return `hsla(${h},${s}%,${l}%,${a})` }
const toRgb = (c) => { if (c[0] === '#') { const n = parseInt(c.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255] } return c.match(/[\d.]+/g).slice(0, 3).map(Number) }
function mixHex(a, b, k) { const A = toRgb(a), B = toRgb(b); return `rgb(${A.map((x, i) => Math.round(lerp(x, B[i], k))).join(',')})` }
/** Shifts a hex colour's lightness by dl (-1..1) and a little hue by dh. */
function tone(hex, dh, dl) {
  const n = parseInt(hex.slice(1), 16); let r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let h = 0, s = 0, l = (mx + mn) / 2
  if (mx !== mn) { const d = mx - mn; s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn); h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h /= 6 }
  return `hsl(${Math.round(((h + dh) % 1 + 1) % 1 * 360)},${Math.round(s * 100)}%,${Math.round(clamp(l + dl, 0.05, 0.95) * 100)}%)`
}
