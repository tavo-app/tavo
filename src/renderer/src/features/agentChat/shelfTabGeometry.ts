// 工作栏连体页签的几何：纯函数，不读 DOM、不 import React / CSS。
// 槽位、拖拽落位、键盘、状态切换（滑动 / 幽灵 / 补位）都在这里算，组件只负责量尺寸和播动画。

/** 一个页签在轨道里的槽位（布局像素，x 从轨道左沿算起） */
export interface TabSlot { x: number; w: number }
/** 量出来的尺寸。base = 每个页签不含 ⋯ 的宽度；extra = 该页签被选中时多出来的 ⋯ 的宽度（没有就缺省 / 0） */
export interface StripMetrics { gap: number; r: number; base: Readonly<Record<string, number>>; extra: Readonly<Record<string, number>> }
export interface SlotTable { slots: Readonly<Record<string, TabSlot>>; total: number }
/** 页签条某一刻的全部事实：顺序、选中、尺寸 */
export interface StripModel { order: readonly string[]; selected: string; metrics: StripMetrics }
/** 从上一刻到这一刻该怎么动：选中形状滑还是直接到位；哪些页签从偏移 dx 滑回 0；哪些页签刚被关、要在原槽位留幽灵 */
export interface StripTransition { shape: 'snap' | 'slide'; shifts: Readonly<Record<string, number>>; ghosts: readonly { id: string; slot: TabSlot }[] }

/** 选中形状中段的基准宽（px）；`shelfTabStrip.css` 里 `--cs-sel-base` 必须同值 */
export const SHAPE_MID_BASE = 100
/** 按住移动超过它才算拖（规格第六节：4px；屏幕像素） */
export const DRAG_THRESHOLD = 4
/** 拖到页签条边缘多近开始自动滚（屏幕像素）、最快多快（布局像素 / 秒） */
export const EDGE_ZONE = 28
export const EDGE_SPEED = 480

const HALF_PX = 0.5

/** 两份顺序同长且逐位相同（页签条的焦点善后与拖拽的收尾共用） */
export function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i])
}

export function metricsValid(order: readonly string[], m: StripMetrics): boolean {
  return order.every((id) => {
    const w = m.base[id]
    return typeof w === 'number' && Number.isFinite(w) && w > 0
  })
}

export function tabSlots(order: readonly string[], selected: string, m: StripMetrics): SlotTable {
  const slots: Record<string, TabSlot> = {}
  let x = 0
  let total = 0
  for (const id of order) {
    const w = (m.base[id] ?? 0) + (id === selected ? (m.extra[id] ?? 0) : 0)
    slots[id] = { x, w }
    total = x + w
    x += w + m.gap
  }
  return { slots, total }
}

/** 把 id 挪到下标 index（index 是它挪走之后、在新数组里的下标） */
export function moveTab(order: readonly string[], id: string, index: number): string[] {
  const from = order.indexOf(id)
  if (from < 0) return [...order]
  const rest = order.filter((x) => x !== id)
  const at = Math.max(0, Math.min(rest.length, index))
  rest.splice(at, 0, id)
  return rest
}

/** 被拖页签左沿在 left 时落到第几位：取「插到第 k 位时它的槽位左沿」离 left 最近的 k，k ≥ fixed；并列取小的 */
export function dropIndex(order: readonly string[], id: string, left: number, fixed: number, selected: string, m: StripMetrics): number {
  let best = Math.max(0, fixed)
  let bestDist = Infinity
  for (let k = Math.max(0, fixed); k <= order.length - 1; k++) {
    const x = tabSlots(moveTab(order, id, k), selected, m).slots[id]?.x ?? 0
    const d = Math.abs(x - left)
    if (d < bestDist) {
      bestDist = d
      best = k
    }
  }
  return best
}

/** 被拖页签左沿夹在「固定页签之后」与「最后一格」之间 */
export function clampDragLeft(left: number, id: string, order: readonly string[], fixed: number, selected: string, m: StripMetrics): number {
  const table = tabSlots(order, selected, m)
  let min = 0
  if (fixed > 0) {
    const last = table.slots[order[fixed - 1]]
    if (last) min = last.x + last.w + m.gap
  }
  const self = table.slots[id]
  const max = table.total - (self ? self.w : 0)
  if (max < min) return min
  return Math.max(min, Math.min(max, left))
}

/** 指针位移换成被拖页签的左沿：屏幕像素除以面板的屏幕缩放，再加上拖动期间页签条滚过的量 */
export function dragLeft(startLeft: number, startClientX: number, clientX: number, scale: number, scrolled?: number): number {
  return startLeft + (clientX - startClientX) / (scale > 0 ? scale : 1) + (scrolled ?? 0)
}

/** Alt+←/→：挪一格后的新顺序；挪不动（固定页签、越过固定页签、到头）返回 null */
export function keyMove(order: readonly string[], id: string, delta: -1 | 1, fixed: number): string[] | null {
  const from = order.indexOf(id)
  if (from < 0 || from < fixed) return null
  const to = from + delta
  if (to < fixed || to > order.length - 1) return null
  return moveTab(order, id, to)
}

/** ← / → / Home / End 之后选中谁（← → 首尾相接）；别的键返回 null */
export function nextByKey(order: readonly string[], current: string, key: string): string | null {
  const n = order.length
  if (n === 0) return null
  if (key === 'Home') return order[0]
  if (key === 'End') return order[n - 1]
  const i = order.indexOf(current)
  if (i < 0) return null
  if (key === 'ArrowRight') return order[(i + 1) % n]
  if (key === 'ArrowLeft') return order[(i - 1 + n) % n]
  return null
}

/** 关掉 id 之后选中谁：关的不是选中的 → 原样；否则右邻，没有就左邻 */
export function closeTarget(order: readonly string[], id: string, selected: string): string {
  if (id !== selected) return selected
  const i = order.indexOf(id)
  if (i < 0) return selected
  return order[i + 1] ?? order[i - 1] ?? selected
}

/** 焦点在页签 id 上按了一个键，页签条该做什么；null = 不归页签条管（交回浏览器 / 上层） */
export type StripKeyAction = { type: 'select'; id: string } | { type: 'close'; id: string } | { type: 'move'; order: string[] } | null
export function stripKeyAction(
  e: { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean },
  id: string,
  order: readonly string[],
  fixed: number,
  can: { close: boolean; move: boolean }
): StripKeyAction {
  if (e.ctrlKey || e.metaKey || e.shiftKey) return null
  if (e.altKey) {
    if (!can.move) return null
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return null
    const next = keyMove(order, id, e.key === 'ArrowLeft' ? -1 : 1, fixed)
    return next ? { type: 'move', order: next } : null
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && can.close) return { type: 'close', id }
  const to = nextByKey(order, id, e.key)
  if (to !== null && to !== id) return { type: 'select', id: to }
  return null
}

const fmt = (n: number): string => `${Math.round(n * 1000) / 1000}`

/** 选中形状五段各自的 transform 字符串 */
export function shapeParts(slot: TabSlot, r: number): { left: string; mid: string; right: string; footL: string; footR: string } {
  const scale = Math.max(0, (slot.w - 2 * r + 2 * HALF_PX) / SHAPE_MID_BASE)
  return {
    left: `translateX(${fmt(slot.x)}px)`,
    mid: `translateX(${fmt(slot.x + r - HALF_PX)}px) scaleX(${fmt(scale)})`,
    right: `translateX(${fmt(slot.x + slot.w - r)}px)`,
    footL: `translateX(${fmt(slot.x - r)}px)`,
    footR: `translateX(${fmt(slot.x + slot.w)}px)`
  }
}

export function stripTransition(prev: StripModel | null, next: StripModel, reduced: boolean): StripTransition {
  const still: StripTransition = { shape: 'snap', shifts: {}, ghosts: [] }
  if (!prev || reduced) return still
  if (!metricsValid(prev.order, prev.metrics) || !metricsValid(next.order, next.metrics)) return still
  if (Math.abs(prev.metrics.gap - next.metrics.gap) >= HALF_PX || Math.abs(prev.metrics.r - next.metrics.r) >= HALF_PX) return still
  for (const id of next.order) {
    if (!prev.order.includes(id)) continue
    if (Math.abs((prev.metrics.base[id] ?? 0) - (next.metrics.base[id] ?? 0)) >= HALF_PX) return still
  }
  const a = tabSlots(prev.order, prev.selected, prev.metrics).slots
  const b = tabSlots(next.order, next.selected, next.metrics).slots
  const shifts: Record<string, number> = {}
  for (const id of next.order) {
    if (!a[id] || !b[id]) continue
    const dx = a[id].x - b[id].x
    if (Math.abs(dx) >= HALF_PX) shifts[id] = dx
  }
  const ghosts = prev.order.filter((id) => !next.order.includes(id)).map((id) => ({ id, slot: a[id] }))
  return { shape: 'slide', shifts, ghosts }
}

/** 页签条两端哪边要渐隐（那边还有内容） */
export function edgeFade(scrollLeft: number, clientWidth: number, scrollWidth: number): 'none' | 'start' | 'end' | 'both' {
  if (scrollWidth - clientWidth <= 1) return 'none'
  if (scrollLeft <= 1) return 'end'
  if (scrollLeft >= scrollWidth - clientWidth - 1) return 'start'
  return 'both'
}

/** 拖拽时指针贴近页签条左右边缘的自动滚动速度（布局像素 / 秒，负数向左） */
export function edgeScrollVelocity(pointerX: number, viewLeft: number, viewRight: number): number {
  const clamp01 = (n: number): number => Math.max(0, Math.min(1, n))
  const l = clamp01((viewLeft + EDGE_ZONE - pointerX) / EDGE_ZONE)
  if (l > 0) return -EDGE_SPEED * l || 0
  const r = clamp01((pointerX - (viewRight - EDGE_ZONE)) / EDGE_ZONE)
  return EDGE_SPEED * r || 0
}

/** 让选中页签连同它两侧各 margin 宽的外侧余量完整露出来需要的 scrollLeft（已经露全就返回原值）。
    margin：页签条传的是整段左内边距（脚宽 + --sp-4），第一个 / 最后一个就滚到头、两端渐隐盖不住脚；pad = 页签条的左内边距 */
export function revealScrollLeft(slot: TabSlot, margin: number, pad: number, scrollLeft: number, clientWidth: number): number {
  const lo = slot.x - margin
  const hi = slot.x + slot.w + margin
  const viewLo = scrollLeft - pad
  const viewHi = viewLo + clientWidth
  if (lo < viewLo) return lo + pad
  if (hi > viewHi) return hi + pad - clientWidth
  return scrollLeft
}
