// 团子飞行的纯数学（2026-11-25）：缓动曲线 + 「当前起点 → 当前落点」的位姿。
// 为什么单拎出来：专注模式收起时，面板会随行折叠一路缩短，底栏那一摞迷你团子在往上走。
// 原来的飞行在开飞那一刻量一次落点、之后按固定高度播 WAAPI，图标就落在了旧位置。现在飞行每一帧都重新量起点 / 落点，
// 这里的函数只管「给定这一帧量到的两个矩形，图标该在哪」，纯函数、有单测。

/** 和 CSS cubic-bezier(x1,y1,x2,y2) 同一条曲线：给定时间进度 x∈[0,1]，返回缓动后的进度 */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (x: number) => number {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by
  const sx = (t: number): number => ((ax * t + bx) * t + cx) * t
  const sy = (t: number): number => ((ay * t + by) * t + cy) * t
  const dx = (t: number): number => (3 * ax * t + 2 * bx) * t + cx
  return (x: number): number => {
    if (x <= 0) return 0
    if (x >= 1) return 1
    let t = x
    for (let i = 0; i < 8; i++) { // 牛顿迭代
      const e = sx(t) - x
      if (Math.abs(e) < 1e-6) return sy(t)
      const d = dx(t)
      if (Math.abs(d) < 1e-6) break
      t -= e / d
    }
    let lo = 0, hi = 1 // 不收敛（导数太小）就二分
    t = x
    for (let i = 0; i < 40; i++) {
      const v = sx(t)
      if (Math.abs(v - x) < 1e-6) break
      if (v < x) lo = t; else hi = t
      t = (lo + hi) / 2
    }
    return sy(t)
  }
}

export interface RectLike { left: number; top: number; width: number; height: number }
export interface FlightPose { tx: number; ty: number; scale: number }

/** 这一帧图标的位姿，**相对 from 的左上角**（transform-origin 在 0 0）。
 *  from：图标自己的尺寸 + 这一帧起点的位置；to：这一帧落点的矩形；e：缓动后的进度；
 *  dip：飞行中途沿竖直方向多绕出去的弧高（正 = 往下沉，负 = 往上扬），按 sin(πe) 走，起落两端为 0；
 *  maxScale：落点比图标大时最多放大到几倍（待办小条的团子比行里的小，摞里的也小，所以多数是缩小）。
 *  e=1 时图标中心与落点中心重合（旧实现是「未缩放的盒子中心」对齐，缩小后会偏上偏左几像素，落地那一下会跳）。 */
export function flightPose(from: RectLike, to: RectLike, e: number, dip: number, maxScale = 1): FlightPose {
  const sEnd = Math.min(maxScale, to.width / from.width)
  const scale = 1 + (sEnd - 1) * e
  const fcx = from.left + from.width / 2, fcy = from.top + from.height / 2
  const tcx = to.left + to.width / 2, tcy = to.top + to.height / 2
  const cx = fcx + (tcx - fcx) * e
  const cy = fcy + (tcy - fcy) * e + dip * Math.sin(Math.PI * e)
  const w = from.width * scale, h = from.height * scale
  return { tx: cx - w / 2 - from.left, ty: cy - h / 2 - from.top, scale }
}
