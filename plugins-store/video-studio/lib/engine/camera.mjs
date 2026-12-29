// 舞台与相机：每场落在同一个世界画布的不同位置；转场 = 相机在世界里移动。
// 景别给基础变焦，停留阶段持续缓推（画面不停住），推近不得把文字推出安全区（推不动就改横向漂移）。
// 任一时刻只有一个主导运动：相机在走时，下一场的文字等相机快到位才入场（timeline 的 pre）。
import { EASE, lerp, clamp01, rand } from './ease.mjs'

const SHOT_ZOOM = { wide: 0.9, medium: 1, close: 1.16, extreme: 1.32 }

export function worldPositions(project) {
  const { w: W, h: H } = project.format, seed = project.look.seed, vertical = H > W
  return project.scenes.map((s, i) => {
    const j = (rand(seed, 100 + i) - 0.5) * 2
    return vertical ? { x: j * W * 0.12, y: i * H * 1.04 } : { x: i * W * 1.04, y: j * H * 0.12 }
  })
}

// 最大可推近倍数：文字盒子绕取景中心放大后仍在安全区内
export function fitZoom(layout) {
  if (!layout.textBox) return 1.3
  const { W, H, safe, textBox: b } = layout, cx = W / 2, cy = H / 2
  const lim = (edge, v, c) => (Math.abs(v - c) < 1 ? 9 : Math.abs(edge - c) / Math.abs(v - c))
  return Math.max(1, Math.min(lim(safe.x, b.x, cx), lim(safe.x + safe.w, b.x + b.w, cx), lim(safe.y, b.y, cy), lim(safe.y + safe.h, b.y + b.h, cy), 1.4))
}

// 一场自己的相机（不含转场）：位置 = 该场中心 + 漂移；变焦 = 景别 × 缓推
export function sceneCamera(prep, i, t) {
  const sc = prep.tl.scenes[i], pos = prep.world[i], lay = prep.layouts[i], s = prep.project.scenes[i]
  if (!lay) return { x: pos.x, y: pos.y, z: 1 }   // 实拍场景（3b）没有版式：相机不动，画面由面板直接铺视频帧
  const base = Math.min(SHOT_ZOOM[s.shot?.size ?? 'medium'] ?? 1, fitZoom(lay))
  const maxZ = fitZoom(lay)
  // 从这一场开始就推（文字为卡拍晚入场时，等待段也不能静止）；匀速推进，开头软起步
  const span = Math.max(0.5, sc.end - sc.start)
  const k = Math.max(0, (t - sc.start) / span)   // 从第一帧起就匀速动：软起步会让开头约 0.4 秒被判成静止
  let z = base, dx = 0, dy = 0
  const hold = sc.hold
  const W = prep.project.format.w
  // 推不动（文字贴着安全区）时改横向漂移：朝有空余的一侧，漂移量不超过实际空余。
  // 空余要按**当前变焦**量：文字绕画面中心放大后已经吃掉一部分边距（2026-10-05 真实 AI 实测：特写 + 缓推的大字被漂出安全区）
  const slack = (zoom) => {
    if (!lay.textBox) return { dir: 1, room: W * 0.02 }
    const cx = W / 2, x0 = cx + (lay.textBox.x - cx) * zoom, x1 = cx + (lay.textBox.x + lay.textBox.w - cx) * zoom
    const left = x0 - lay.safe.x, right = lay.safe.x + lay.safe.w - x1
    return right >= left ? { dir: -1, room: Math.max(0, right - 4) } : { dir: 1, room: Math.max(0, left - 4) }
  }
  if (hold === 'push') {
    const want = base * (1 + sc.params.push * k)
    z = Math.min(want, maxZ)
    const extra = want - z
    if (extra > 0.0005) { const sl = slack(z); dx = sl.dir * Math.min(sl.room / z, extra * W * 0.6) }
  } else if (hold === 'drift') {
    z = base * Math.min(maxZ, 1 + 0.01 * k); const sl = slack(z); dx = sl.dir * Math.min(sl.room / z, W * 0.012) * Math.sin(Math.min(1, k) * Math.PI / 2)
  } else if (hold === 'breathe') {
    z = Math.min(maxZ, base * (1 + 0.008 * Math.sin(t * 1.6)))
  }
  return { x: pos.x + dx, y: pos.y + dy, z }
}

// 全片在时刻 t 的相机，以及转场信息（哪两场、进度、类型）
export function cameraAt(prep, t) {
  const sc = prep.tl.scenes
  for (let i = 0; i < sc.length - 1; i++) {
    const a = sc[i], tStart = a.end - a.transOut
    if (a.transOut > 0 && t >= tStart && t < a.end) {
      const k = (t - tStart) / a.transOut, kind = a.transition
      const ca = sceneCamera(prep, i, t), cb = sceneCamera(prep, i + 1, t)
      if (kind === 'camera-travel' || kind === 'whip') {
        const e = kind === 'whip' ? EASE.inOutSine(clamp01((k - 0.15) / 0.7)) : prep.params[i + 1]?.overshoot > 0.02 ? travelCurve(prep.params[i + 1])(k) : EASE.expressive(k)
        const dip = kind === 'camera-travel' ? 1 - 0.09 * Math.sin(Math.PI * clamp01(k)) * (0.6 + prep.project.look.intensity) : 1
        const vel = kind === 'whip' ? Math.sin(Math.PI * clamp01(k)) : 0
        return { x: lerp(ca.x, cb.x, e), y: lerp(ca.y, cb.y, e), z: lerp(ca.z, cb.z, e) * dip, trans: { from: i, to: i + 1, k, kind, blur: vel }, own: [ca, cb] }
      }
      return { ...(k < 0.5 ? ca : cb), trans: { from: i, to: i + 1, k, kind }, own: [ca, cb] }
    }
  }
  let i = sc.findIndex((s, j) => t < s.end - (j < sc.length - 1 ? s.transOut : 0))
  if (i < 0) i = sc.length - 1
  return { ...sceneCamera(prep, i, t), trans: null, current: i }
}

// 相机穿行也要有「蓄力 → 急冲 → 过头回弹」：用轻微过冲的曲线
function travelCurve(p) {
  const o = Math.min(0.08, p.overshoot * 0.4)
  return (k) => { const x = EASE.outExpo(clamp01(k)); return x + o * Math.sin(Math.PI * clamp01(k)) * (1 - clamp01(k)) * 2 }
}

// 落定震一下：impactTimes 里每个时刻产生 0.25 秒衰减抖动
export function shakeAt(prep, t) {
  let dx = 0, dy = 0
  for (const { at, amp } of prep.impacts) {
    const d = t - at
    if (d < 0 || d > 0.28) continue
    const a = amp * Math.exp(-d * 16)
    dx += a * Math.sin(d * 70); dy += a * Math.cos(d * 55) * 0.6
  }
  return { dx, dy }
}
