// 缓动：都是 [0,1] → 数值的纯函数，端点精确（p(0)=起点，p(1)=1）。
// 曲线数值：M3 emphasized/standard、Carbon productive/expressive（Apache-2.0）；outExpo、inCubic、outBack 为通用公式。

export const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x)
export const lerp = (a, b, t) => a + (b - a) * t
export const smoothstep = (t) => { t = clamp01(t); return t * t * (3 - 2 * t) }

export function cubicBezier(x1, y1, x2, y2) {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by
  const sx = (t) => ((ax * t + bx) * t + cx) * t, sy = (t) => ((ay * t + by) * t + cy) * t
  const dx = (t) => (3 * ax * t + 2 * bx) * t + cx
  return (x) => {
    if (x <= 0) return 0
    if (x >= 1) return 1
    let t = x
    for (let i = 0; i < 8; i++) { const e = sx(t) - x, d = dx(t); if (Math.abs(e) < 1e-6) break; if (Math.abs(d) < 1e-6) break; t -= e / d }
    let lo = 0, hi = 1
    if (Math.abs(sx(t) - x) > 1e-5) { t = x; for (let i = 0; i < 30; i++) { const v = sx(t); if (Math.abs(v - x) < 1e-6) break; if (v < x) lo = t; else hi = t; t = (lo + hi) / 2 } }
    return sy(t)
  }
}

export const EASE = {
  linear: (t) => clamp01(t),
  emphasized: cubicBezier(0.2, 0, 0, 1),           // M3
  decelerate: cubicBezier(0.05, 0.7, 0.1, 1),      // M3 emphasized decelerate
  accelerate: cubicBezier(0.3, 0, 0.8, 0.15),      // M3 emphasized accelerate
  productive: cubicBezier(0.2, 0, 0.38, 0.9),      // Carbon productive standard
  expressive: cubicBezier(0.4, 0.14, 0.3, 1),      // Carbon expressive standard
  outExpo: (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * clamp01(t))),
  inCubic: (t) => { t = clamp01(t); return t * t * t },
  inOutSine: (t) => -(Math.cos(Math.PI * clamp01(t)) - 1) / 2
}
export function outBack(s = 1.70158) { return (t) => { t = clamp01(t) - 1; return t * t * ((s + 1) * t + s) + 1 } }
export function steps(n, ease = EASE.linear) { return (t) => Math.floor(ease(t) * n) / n }

// 预备 → 急冲 → 过冲 → 落定。anticipation：反向幅度（占行程，0–0.15）；antShare：预备占时长比例；
// overshoot：第一次冲过头的幅度（占行程，0–0.3）。返回 p(u)，p(0)=0，p(1)=1，预备段为负。
export function motionCurve({ anticipation = 0, antShare = 0.15, overshoot = 0 } = {}) {
  const a = Math.max(0, anticipation), share = a > 0 ? Math.min(0.3, Math.max(0.05, antShare)) : 0
  const o = Math.max(0, Math.min(0.45, overshoot))
  let body
  if (o < 0.005) {
    const lam = 7
    body = (v) => 1 - (1 + a) * (1 + lam * v) * Math.exp(-lam * v)
  } else {
    const r = Math.min(0.9, o / (1 + a)), L = Math.log(r)
    const zeta = -L / Math.sqrt(Math.PI * Math.PI + L * L)
    const omega = Math.min(6.2 / zeta, 40), wd = omega * Math.sqrt(1 - zeta * zeta)
    body = (v) => 1 - (1 + a) * Math.exp(-zeta * omega * v) * (Math.cos(wd * v) + (zeta * omega / wd) * Math.sin(wd * v))
  }
  return (u) => {
    if (u <= 0) return 0
    if (u >= 1) return 1
    if (u < share) return -a * EASE.inOutSine(u / share)
    const v = (u - share) / (1 - share), p = body(v)
    return v > 0.9 ? p + (1 - p) * smoothstep((v - 0.9) / 0.1) : p
  }
}

// 确定性随机：同一个 seed + key 永远同一个数（mulberry32）
export function rand(seed, key = 0) {
  let x = (Math.imul(seed | 0, 2654435761) ^ Math.imul((key | 0) + 0x9e3779b9, 1597334677)) >>> 0
  x = (x + 0x6d2b79f5) | 0; let t = Math.imul(x ^ (x >>> 15), 1 | x); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
export function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) } return h >>> 0 }
