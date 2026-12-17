// Adroit Reef: where everything is, as pure functions of time. layout(scene, W, H) places the seabed and gives every creature its fixed
// personality (from a hash of its id, so it keeps it across refreshes); pose(sprite, t) is where it is at time t seconds.
// Positions are analytic (sums of sines), not integrated, so a frame can be drawn for any t: stills, GIF frames and the reduced-motion
// picture all use the same code, and nothing drifts when the tab was hidden.
import { hash01 } from './reef-model.js'

const TAU = Math.PI * 2
const lerp = (a, b, k) => a + (b - a) * k
const sm = (x) => x * x * (3 - 2 * x)

/** Scale of a sprite: 1 at the 340 x 380 panel, grows with a taller tank, never below .8. */
export const scaleOf = (W, H) => Math.max(0.8, Math.min(1.7, H / 380, W / 300))

/** Pixel length of a creature from its size (0..1) and kind. */
const LEN = { koi: [34, 66], fish: [11, 23], gpufish: [18, 30], whale: [92, 118], ray: [24, 34] }
const lenOf = (kind, size, S) => lerp(LEN[kind][0], LEN[kind][1], size) * S

export function layout(scene, W, H) {
  const S = scaleOf(W, H)
  const bedY = Math.round(H * 0.8), surf = Math.round(H * 0.075)
  const L = { W, H, S, bedY, surf, sprites: [], corals: [], rocks: [], lanterns: [], gpuReef: { x0: W * 0.7, x1: W * 0.97 } }

  // seabed: coral per node of partition all across the left 2/3, class-only nodes as dim rocks behind
  const cs = scene.corals, n = cs.length, x0 = W * 0.045, x1 = W * 0.66
  cs.forEach((c, i) => {
    const r = hash01('c' + c.name), x = n > 1 ? lerp(x0, x1, i / (n - 1)) : (x0 + x1) / 2
    L.corals.push({ ...c, x: x + (r - 0.5) * 8 * S, y: bedY + 6 * S + r * 14 * S, h: (22 + 24 * Math.min(1, c.total / 64)) * S, w: (16 + 10 * Math.min(1, c.total / 64)) * S, seed: r, i })
  })
  const rk = scene.classRocks
  rk.forEach((c, i) => { const r = hash01('r' + c.name); L.rocks.push({ ...c, x: lerp(W * 0.02, W * 0.66, (i + 0.5) / Math.max(1, rk.length)) + (r - 0.5) * 16 * S, y: bedY + 1 * S + r * 4 * S, h: (10 + 8 * Math.min(1, c.total / 128)) * S, w: (18 + 10 * r) * S, seed: r }) })

  // GPU reef: lanterns grouped by type, each group on its own sea-fan
  const groups = []
  for (const l of scene.lanterns) { const g = groups.find((x) => x.type === l.type); if (g) g.items.push(l); else groups.push({ type: l.type, items: [l] }) }
  const gx0 = L.gpuReef.x0, gx1 = L.gpuReef.x1
  const wsum = groups.reduce((a, g) => a + g.items.length + 1.5, 0)
  let cursor = gx0
  groups.forEach((g, gi) => {
    const wgt = g.items.length + 1.5, wpx = (gx1 - gx0) * (wgt / wsum), cx = cursor + wpx / 2
    cursor += wpx
    const cols = Math.min(g.items.length, Math.max(2, Math.round(Math.sqrt(g.items.length * 1.3))))
    const rows = Math.ceil(g.items.length / cols), top = bedY - (46 + 14 * rows) * S
    L.corals.push({ gpu: true, type: g.type, x: cx, y: bedY + 10 * S, h: bedY - top + 6 * S, w: Math.min(wpx * 0.9, (cols * 15 + 14) * S), seed: hash01('g' + g.type), i: gi })
    g.items.forEach((it, k) => {
      const col = k % cols, row = Math.floor(k / cols), jitter = hash01(g.type + k)
      L.lanterns.push({ ...it, x: cx + (col - (cols - 1) / 2) * 15 * S + (jitter - 0.5) * 4 * S, y: top + row * 17 * S + (col % 2) * 5 * S, r: 4.6 * S, phase: jitter * TAU, group: gi })
    })
  })

  const yTop = surf + 26 * S, yLow = bedY - 38 * S
  // koi (mine): in front, anywhere in the open water
  scene.koi.forEach((k, i) => {
    const r = (s) => hash01(k.id + s)
    L.sprites.push({ key: 'k' + k.id, kind: 'koi', data: k, depth: 1, len: lenOf('koi', k.size, S), cx: W * lerp(0.28, 0.62, r('x')), cy: lerp(yTop + 20 * S, yLow - 20 * S, r('y')), ax: W * lerp(0.17, 0.3, r('ax')), ay: (yLow - yTop) * lerp(0.1, 0.22, r('ay')), wx: lerp(0.075, 0.12, r('wx')) * (0.6 + 0.9 * (k.eff ?? 0.5)), wy: lerp(0.1, 0.17, r('wy')), px: r('px') * TAU, py: r('py') * TAU, hue: r('h') })
  })
  // schools: one per user; centre wanders, members hold a loose formation around it
  scene.others.schools.forEach((s, si) => {
    const r = (x) => hash01(s.user + x), depth = lerp(0.55, 0.95, r('d'))
    const cx = W * lerp(0.12, 0.88, r('x')), cy = lerp(yTop, yLow, r('y')), ax = W * lerp(0.08, 0.22, r('ax')), ay = (yLow - yTop) * lerp(0.05, 0.12, r('ay')), wx = lerp(0.05, 0.09, r('wx')), wy = lerp(0.07, 0.12, r('wy'))
    const rad = (14 + Math.sqrt(s.members.length + s.folded) * 9) * S * depth
    s.members.forEach((m, mi) => {
      const q = (x) => hash01(m.key + x)
      L.sprites.push({ key: 'f' + m.key, kind: m.kind, data: { ...m, school: s }, depth, len: lenOf(m.kind, m.size, S) * depth, cx, cy, ax, ay, wx, wy, px: r('px') * TAU, py: r('py') * TAU, ox: (q('ox') - 0.5) * 2 * rad, oy: (q('oy') - 0.5) * rad * 1.1, ow: lerp(0.4, 0.9, q('ow')), op: q('op') * TAU, hue: q('h'), beat: lerp(0.9, 1.5, q('b')), si, mi })
    })
  })
  // whales: slow, far, crossing the whole tank
  scene.others.whales.forEach((m, i) => {
    const r = (x) => hash01(m.key + x)
    L.sprites.push({ key: 'w' + m.key, kind: 'whale', data: m, depth: 0.62, len: lenOf('whale', m.size, S), hue: r('h'), dir: r('d') < 0.5 ? -1 : 1, v: lerp(5.5, 8, r('v')) * S, yy: lerp(yTop + 12 * S, yTop + (yLow - yTop) * 0.42, r('y')), off: r('o'), beat: 0.45 })
  })
  // rays: glide low over the sand
  scene.others.rays.forEach((m, i) => {
    const r = (x) => hash01(m.key + x)
    L.sprites.push({ key: 'r' + m.key, kind: 'ray', data: m, depth: 0.85, len: lenOf('ray', m.size, S), hue: r('h'), dir: r('d') < 0.5 ? -1 : 1, v: lerp(9, 14, r('v')) * S, yy: bedY - lerp(14, 30, r('y')) * S, off: r('o'), beat: 0.9 })
  })
  // eggs on the sand, front left to right
  scene.eggs.forEach((e, i) => {
    const r = hash01(e.id + 'e'), rad = (5 + 4 * Math.min(1, Math.log2(Math.max(1, e.cores)) / 6)) * S
    L.sprites.push({ key: 'e' + e.id, kind: 'egg', data: e, depth: 1, x: W * (0.11 + 0.1 * (i % 6)) + (r - 0.5) * 6 * S, y: bedY + (22 + (Math.floor(i / 6) % 3) * 9 + r * 4) * S, r: rad, phase: r * TAU })
  })
  // plankton: amber specks that drift in from the right edge; held ones sit dim near the surface of the sand and barely move
  let pi = 0
  for (const p of scene.plankton) {
    for (let k = 0; k < p.nWait + p.nHeld; k++, pi++) {
      const held = k >= p.nWait, key = p.user + ':' + k, r = (x) => hash01(key + x)
      L.sprites.push({ key: 'p' + key, kind: 'plankton', data: p, held, depth: lerp(0.5, 1, r('d')), r: (0.9 + 1.0 * Math.min(1, (p.gpu ? p.gpus * 6 : p.cores) / 16)) * S * (held ? 0.8 : 1), yy: lerp(yTop - 6 * S, bedY - 8 * S, r('y')), v: lerp(5, 11, r('v')) * S * (held ? 0.25 : 1), off: r('o'), wob: r('w') * TAU, gpu: p.gpu })
    }
  }
  return L
}

/** Pose of one sprite at time t (seconds, the "water clock"): {x, y, face (-1..1, 1 = facing right; passes through 0 in a turn), tilt, beat phase, alpha}. */
export function pose(sp, t, L) {
  const W = L.W
  if (sp.kind === 'egg') {
    const wob = Math.sin(t * 1.9 + sp.phase) * 0.14 * Math.min(1, 0.4 + 0.6 * Math.abs(Math.sin(t * 0.37 + sp.phase)))
    return { x: sp.x, y: sp.y, rot: wob, face: 1, tilt: 0, alpha: 1 }
  }
  if (sp.kind === 'plankton') {
    const span = W + 40, q = (((t * sp.v + sp.off * span) % span) + span) % span
    return { x: W + 20 - q, y: sp.yy + Math.sin(t * 0.6 + sp.wob) * 6 * L.S + Math.sin(t * 0.23 + sp.wob * 2) * 3 * L.S, face: 1, tilt: 0, alpha: sp.held ? 0.35 : 0.85 }
  }
  if (sp.kind === 'whale' || sp.kind === 'ray') {
    const span = W + sp.len * 2.4, q = (((t * sp.v + sp.off * span) % span) + span) % span
    const x = sp.dir > 0 ? -sp.len * 1.2 + q : W + sp.len * 1.2 - q
    const y = sp.yy + Math.sin(t * 0.21 + sp.off * 9) * 10 * L.S
    return { x, y, face: sp.dir, tilt: Math.cos(t * 0.21 + sp.off * 9) * 0.04 * sp.dir, alpha: 1 }
  }
  const at = (tt) => {
    let x = sp.cx + sp.ax * Math.sin(TAU * sp.wx * tt + sp.px), y = sp.cy + sp.ay * Math.sin(TAU * sp.wy * tt + sp.py)
    if (sp.kind !== 'koi') { x += sp.ox + Math.sin(TAU * sp.ow * 0.12 * tt + sp.op) * 6 * L.S; y += sp.oy + Math.cos(TAU * sp.ow * 0.15 * tt + sp.op * 1.3) * 4 * L.S }
    return [x, y]
  }
  const [x, y] = at(t), [x2, y2] = at(t + 0.4)
  const dx = x2 - x, dy = y2 - y, sp_ = Math.hypot(dx, dy) / 0.4
  const face = Math.max(-1, Math.min(1, dx / 0.4 / (5 * L.S)))
  return { x, y, face: Math.abs(face) < 0.04 ? 0.04 : face, tilt: Math.atan2(dy, Math.abs(dx) + 1e-3) * Math.sign(face || 1) * 0.8, speed: sp_, alpha: 1 }
}
