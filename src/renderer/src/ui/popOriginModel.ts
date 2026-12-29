// 弹层从哪一点长出来（15a「弹层动效契约」，2026-12-21）。纯判定与换算，不碰 DOM；挂到页面上的那一半在 popOrigin.ts。
//
// 原来原点写死在样式里：一律是弹层上边缘的正中间。鼠标点的地方往往不在那里（弹层往上弹、贴着窗口边、由一颗靠边的按钮打开），
// 量出来差几十到几百像素，对话框则从自己的中心放大，和点击处无关。

export interface Spot { x: number; y: number }
export interface Box { left: number; top: number; right: number; bottom: number }
/** 用户做过的一下：在哪、什么时候 */
export interface Act extends Spot { at: number }

/** 「刚刚」有多久。对话框离点击处多远都认，只能靠时间分清是不是那一下点出来的 */
export const RECENT_MS = 1200
/** 小浮层旁边多近算「就是在这里点的」 */
export const NEAR_PX = 320

/** data-pop-from 的值：这颗触发钮的中心 */
export const popFrom = (r: Box): string => `${(r.left + r.right) / 2} ${(r.top + r.bottom) / 2}`

export interface SpotInput {
  /** panel = 面板 / 对话框（data-pop="panel"），其余都是 small */
  tier: 'small' | 'panel'
  /** 弹层停稳后的框 */
  box: Box
  now: number
  /** 最近一次按下：点击、右键、拖放松手，或在按钮上按回车 / 空格（算点了那颗按钮的中心） */
  press: Act | null
  /** 鼠标现在在哪、什么时候挪到那里的 */
  pointer: Act | null
  /** 最近一次敲键 */
  typedAt: number
  /** 弹层自己声明的触发点（data-pop-from），鼠标说不清时用 */
  anchor: Spot | null
}

const gap = (p: Spot, b: Box): number => Math.hypot(Math.max(b.left - p.x, 0, p.x - b.right), Math.max(b.top - p.y, 0, p.y - b.bottom))

/** 从哪一点长出来；null = 说不清，用样式里的老办法（小浮层从触发边的正中间，面板从自己的中心） */
export function popSpot({ tier, box, now, press, pointer, typedAt, anchor }: SpotInput): Spot | null {
  // 之后又敲过键盘的不算：快捷键、打字弹出来的东西和鼠标没关系
  const mouse = [press, pointer].filter((p): p is Act => !!p && p.at >= typedAt)
  const recent = (p: Act): boolean => now - p.at <= RECENT_MS
  if (tier === 'panel') return press && mouse.includes(press) && recent(press) ? press : null
  // 排序是稳定的：一样近时按下的那一点在前
  const near = mouse.filter((p) => gap(p, box) <= NEAR_PX).sort((a, b) => gap(a, box) - gap(b, box))
  return near.find(recent) ?? anchor ?? near[0] ?? null
}

/** 弹层此刻的样子：量到的框 + 动画正加在它身上的缩放 / 位移 */
export interface Pose {
  rect: Box
  scale: number
  translate: Spot
  /** transform-origin，相对布局框左上角 */
  origin: Spot
  /** 元素自己的位移（translateX(-50%) 这类居中写法） */
  own: Spot
  /** 外层容器的缩放 */
  zoom: number
}

/** 停稳后的框。弹层一挂出来动画就在第一帧，直接量到的是缩小、挪开的样子 */
export function settledBox({ rect, scale: s, translate, origin, own, zoom }: Pose): Box {
  if (s <= 0) return rect
  // 浏览器的顺序：点 q → 原点 + 位移 + 缩放 ×（q + 自己的位移 − 原点）；停稳时缩放 1、位移 0
  const off = (axis: 'x' | 'y'): number => zoom * (origin[axis] * (1 - s) + translate[axis] - own[axis] * (1 - s))
  const left = rect.left - off('x'), top = rect.top - off('y')
  return { left, top, right: left + (rect.right - rect.left) / s, bottom: top + (rect.bottom - rect.top) / s }
}

/** 弹层里某个元素量到的框 → 它停稳后的框 */
export function settledIn(pose: Pose, r: Box): Box {
  const { rect, scale: s } = pose, rest = settledBox(pose)
  if (s <= 0) return r
  const x = (v: number): number => rest.left + (v - rect.left) / s, y = (v: number): number => rest.top + (v - rect.top) / s
  return { left: x(r.left), top: y(r.top), right: x(r.right), bottom: y(r.bottom) }
}

/** 屏幕上的一点 → transform-origin 的两个值。贴着离它近的那条边写：弹层开着时长高变宽，长的是另一侧，原点不跟着跑 */
export function originOf(p: Spot, box: Box, { own, zoom }: Pick<Pose, 'own' | 'zoom'>): { x: string; y: string } {
  const one = (v: number, from: number, to: number, mine: number): string => {
    const px = (d: number): number => Math.round((d / zoom + mine) * 10) / 10
    return Math.abs(v - from) <= Math.abs(v - to) ? `${px(v - from)}px` : `calc(100% + ${px(v - to)}px)`
  }
  return { x: one(p.x, box.left, box.right, own.x), y: one(p.y, box.top, box.bottom, own.y) }
}
