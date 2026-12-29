// 团队卡片的版式与坐标纯函数（无 DOM / 无 store，node --test 直接测）。
import type { Card } from '../../../../../shared/roomCards.ts'

export const CARD_W = 240
export const CARD_GAP = 24
export interface Rect { x: number; y: number; w: number; h: number }
type Vp = { x: number; y: number; scale: number }

/** 估高只用于自动找空位（真实高度由 DOM 决定）：头 44 + 标题 24 + 正文最多 6 行 × 21 + 底部行 */
export function estimateCardHeight(c: Card): number {
  const lines = Math.min(6, Math.max(1, c.text.split('\n').length, Math.ceil(Array.from(c.text).length / 18)))
  return 44 + 24 + lines * 21 + (c.kind === 'note' ? 14 : 44)
}

const overlaps = (a: Rect, b: Rect): boolean => !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y)

/** 在视野内按网格找第一个不与已有卡片重叠的位置；视野放不下就排到所有卡片右侧 */
export function findFreeSlot(occupied: Rect[], view: Rect, size: { w: number; h: number }): { x: number; y: number } {
  const stepX = size.w + CARD_GAP, stepY = size.h + CARD_GAP
  for (let y = view.y + CARD_GAP; y + size.h <= view.y + view.h; y += stepY / 2) {
    for (let x = view.x + CARD_GAP; x + size.w <= view.x + view.w; x += stepX / 2) {
      const r = { x, y, ...size }
      if (!occupied.some((o) => overlaps(r, o))) return { x, y }
    }
  }
  const right = occupied.reduce((m, o) => Math.max(m, o.x + o.w), view.x)
  return { x: right + CARD_GAP, y: view.y + CARD_GAP }
}

export const screenToWorld = (p: { x: number; y: number }, o: { left: number; top: number }, vp: Vp): { x: number; y: number } =>
  ({ x: (p.x - o.left - vp.x) / vp.scale, y: (p.y - o.top - vp.y) / vp.scale })
export const worldToScreen = (p: { x: number; y: number }, o: { left: number; top: number }, vp: Vp): { x: number; y: number } =>
  ({ x: p.x * vp.scale + vp.x + o.left, y: p.y * vp.scale + vp.y + o.top })

/** box（相对视口元素的屏幕矩形）越界时，镜头要平移多少才刚好完整可见 */
export function ensureVisibleDelta(box: Rect, view: { w: number; h: number }, m: { top: number; right: number; bottom: number; left: number }): { dx: number; dy: number } {
  let dx = 0, dy = 0
  // 盒子比可用视野还大：左 / 上边优先可见（标题和操作在左上），不能为了右 / 下边把左上推出去
  if (box.x < m.left || box.w > view.w - m.left - m.right) dx = m.left - box.x
  else if (box.x + box.w > view.w - m.right) dx = -(box.x + box.w - (view.w - m.right))
  if (box.y < m.top || box.h > view.h - m.top - m.bottom) dy = m.top - box.y
  else if (box.y + box.h > view.h - m.bottom) dy = -(box.y + box.h - (view.h - m.bottom))
  return { dx, dy }
}

export function boundsOf(rects: Rect[]): Rect | null {
  if (!rects.length) return null
  const x = Math.min(...rects.map((r) => r.x)), y = Math.min(...rects.map((r) => r.y))
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y }
}
export const isMiniScale = (scale: number): boolean => scale < 0.5

/** 把一张卡居中到「画布可见区」里：右侧被半屏面板盖住 rightInset 宽（D69），所以中心点在 (view.w - rightInset) / 2。返回新镜头（缩放不变） */
export function centerOnCard(i: { card: Rect; view: { w: number; h: number }; vp: { x: number; y: number; scale: number }; rightInset: number }): { x: number; y: number; scale: number } {
  const inset = i.rightInset > 0 && i.rightInset < i.view.w ? i.rightInset : 0 // 面板全宽（盖满视口）：留白没有意义，回退为居中整个视口
  const cx = (i.view.w - inset) / 2
  return { x: cx - (i.card.x + i.card.w / 2) * i.vp.scale, y: i.view.h / 2 - (i.card.y + i.card.h / 2) * i.vp.scale, scale: i.vp.scale }
}
