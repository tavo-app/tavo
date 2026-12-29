// 原子动作：时间 → 属性。单位：位移与模糊以「字高」计，字距以 em 计，遮罩为揭示比例 0..1。
import { ENTERS } from '../catalog.mjs'
import { EASE, clamp01, lerp, motionCurve } from './ease.mjs'

export function enterCurve(prm) {
  if (prm.curve === 'productive') return EASE.productive
  return motionCurve({ anticipation: prm.anticipation, antShare: 0.16, overshoot: prm.overshoot })
}

// u：这个单元自己的入场进度（0..1，可 <0 表示还没开始）
export function unitEnter(enterId, prm, u, curve) {
  const e = ENTERS[enterId] ?? ENTERS.rise
  if (u <= 0) return { alpha: 0, dx: 0, dy: 0, scale: 1, scaleY: 1, blur: 0, track: 0, clip: 1 }
  if (enterId === 'typewriter') return { alpha: 1, dx: 0, dy: 0, scale: 1, scaleY: 1, blur: 0, track: 0, clip: 1 }
  const p = curve(clamp01(u)), q = clamp01(p)
  const st = { alpha: clamp01(u / 0.3), dx: 0, dy: 0, scale: 1, scaleY: 1, blur: 0, track: 0, clip: 1 }
  const dist = prm.distance
  if (e.dir) { st.dx = e.dir[0] * dist * (1 - p); st.dy = e.dir[1] * dist * (1 - p) }
  if (e.scale) st.scale = Math.max(0.01, lerp(e.scale, 1, p))
  if (e.blur) st.blur = e.blur * (1 - q)
  if (e.tracking) st.track = e.tracking * (1 - q)
  if (e.clip) { st.clip = q; st.alpha = 1 }
  if (e.flip) st.scaleY = Math.max(0.02, Math.min(1.2, p))
  if (enterId === 'stamp') st.alpha = clamp01(u / 0.12)
  return st
}

// ue：出场进度（handoff 不走这里）。出场用加速曲线、比入场短
export function unitExit(exitId, ue) {
  if (ue <= 0) return { alpha: 1, dy: 0, clip: 1 }
  const k = EASE.inCubic(clamp01(ue))
  switch (exitId) {
    case 'fade': return { alpha: 1 - k, dy: 0, clip: 1 }
    case 'sink': return { alpha: 1 - k, dy: 0.5 * k, clip: 1 }
    case 'wipe-out': return { alpha: 1, dy: 0, clip: 1 - k }
    default: return { alpha: 1, dy: 0, clip: 1 }
  }
}

// 风格质感 glitch：时间量化到 12 fps（逐帧跳变）
export function quantize(t, stepped) { return stepped ? Math.floor(t * stepped) / stepped : t }

// 场内停留的小动作（作用于整场的文字与主体组）
export function holdOffset(holdId, k, t, W) {
  if (holdId === 'drift') return { dx: Math.sin(k * Math.PI) * W * 0.004, scale: 1 }
  if (holdId === 'breathe') return { dx: 0, scale: 1 + 0.006 * Math.sin(t * 2.1) }
  return { dx: 0, scale: 1 }
}

// 数字滚动：按入场进度从 0 滚到目标值，保留原格式（千分位、小数、百分号）
export function countUp(raw, k) {
  const s = String(raw), m = /^([+-]?)([\d,]*\.?\d+)(%?)$/.exec(s.trim())
  if (!m) return s
  const target = parseFloat(m[2].replace(/,/g, '')), dec = (m[2].split('.')[1] ?? '').length
  const v = target * EASE.outExpo(clamp01(k))
  const str = v.toFixed(dec), [a, b] = str.split('.')
  const grouped = m[2].includes(',') ? a.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : a
  return m[1] + grouped + (b ? '.' + b : '') + m[3]
}
