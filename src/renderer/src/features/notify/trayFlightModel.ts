// 通知卡收进状态列表时每一帧该画成什么样（纯数学，trayFlight.ts 逐帧调用）。
// 两段叠着走：卡片先朝自己的图标缩掉（前 40%），图标接着沿弧线飞到标题栏胶囊 —— 先往上、再往左拐，
// 中途看得出它要去哪。曲线两头慢中间匀：飞团子用的那条（起步极快）跨半个窗口时眼睛跟不上。
import { cubicBezier, type RectLike } from '../status/flightMath.ts'

export const TRAY_FLIGHT_MS = 820
const GATHER = 0.4
const LIFT_OFF = 0.16
const gather = cubicBezier(0.4, 0, 0.6, 1)
const fly = cubicBezier(0.45, 0.05, 0.35, 1)

export interface TrayPose {
  /** 图标中心此刻在哪（视口坐标）；卡片也朝这里缩 */
  x: number
  y: number
  puckScale: number
  puckOpacity: number
  cardScale: number
  cardOpacity: number
}

const clamp = (v: number): number => Math.min(1, Math.max(0, v))

/** icon = 卡片上状态图标的位置，to = 胶囊里那颗图标此刻的位置，t = 时间进度 0–1 */
export function trayPose(icon: RectLike, to: RectLike, t: number): TrayPose {
  const g = gather(clamp(t / GATHER)), e = fly(clamp((t - LIFT_OFF) / (1 - LIFT_OFF)))
  const ax = icon.left + icon.width / 2, ay = icon.top + icon.height / 2
  const bx = to.left + to.width / 2, by = to.top + to.height / 2
  // 二次贝塞尔，控制点在起点正上方：先往上走
  const cx = ax, cy = by + (ay - by) * 0.2
  const q = (a: number, c: number, b: number): number => (1 - e) * (1 - e) * a + 2 * (1 - e) * e * c + e * e * b
  return {
    x: q(ax, cx, bx), y: q(ay, cy, by),
    puckScale: 1 + (to.width / icon.width - 1) * e,
    puckOpacity: clamp(g / 0.6),
    cardScale: 1 - 0.88 * g,
    cardOpacity: 1 - g
  }
}
