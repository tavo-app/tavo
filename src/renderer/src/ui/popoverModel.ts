// 锚定弹层的纯判定。坐标只来自视口 Rect，不读画布缩放或 DOM offset。
import { isImeComposing, type EnterKeyLike } from './imeEnter.ts'
export type Side = 'bottom' | 'top' | 'left' | 'right'
export interface Rect { left: number; top: number; right: number; bottom: number }
export interface Placement { top: number; left: number; side: Side }
export type DismissReason = 'outside' | 'blur' | 'escape' | 'select' | 'tab'
export const POP_EDGE = 8
export const POP_GAP = 4
const opposite: Record<Side, Side> = { bottom: 'top', top: 'bottom', left: 'right', right: 'left' }
const cross = (v: number, lo: number, hi: number): number => Math.max(POP_EDGE, Math.min(Math.max(lo, v), hi))

/** 主轴先试首选 / 对面，都放不下贴视口底 / 右；clamp 只约束交叉轴。 */
export function placePopover(a: Rect, size: { w: number; h: number }, view: { w: number; h: number }, opts: { side?: Side; clamp?: Rect | null } = {}): Placement {
  const preferred = opts.side ?? 'bottom'
  const main = (s: Side): number => s === 'bottom' ? a.bottom + POP_GAP : s === 'top' ? a.top - POP_GAP - size.h : s === 'right' ? a.right + POP_GAP : a.left - POP_GAP - size.w
  const vertical = preferred === 'top' || preferred === 'bottom'
  const end = (vertical ? view.h - size.h : view.w - size.w) - POP_EDGE
  const fits = (s: Side): boolean => main(s) >= POP_EDGE && main(s) <= end
  const side = fits(preferred) ? preferred : fits(opposite[preferred]) ? opposite[preferred] : preferred
  const at = fits(side) ? main(side) : Math.max(POP_EDGE, end)
  const left = vertical ? cross(a.left, Math.max(POP_EDGE, (opts.clamp?.left ?? 0) + POP_EDGE), Math.min(view.w, opts.clamp?.right ?? view.w) - POP_EDGE - size.w) : at
  const top = vertical ? at : cross(a.top, Math.max(POP_EDGE, (opts.clamp?.top ?? 0) + POP_EDGE), Math.min(view.h, opts.clamp?.bottom ?? view.h) - POP_EDGE - size.h)
  return { left, top, side }
}
export const tabLeaves = (n: number, index: number, shift: boolean): boolean => n === 0 || (shift ? index <= 0 : index >= n - 1)
export function popoverEscPlan(e: EnterKeyLike & { shiftKey?: boolean }, focus: { n: number; index: number }): 'none' | 'close' | 'tab' {
  if (isImeComposing(e)) return 'none'
  if (e.key === 'Escape') return 'close'
  return e.key === 'Tab' && tabLeaves(focus.n, focus.index, !!e.shiftKey) ? 'tab' : 'none'
}
export const outsideDismiss = (t: { inPop: boolean; inAnchor: boolean; inModal: boolean }): boolean => !t.inPop && !t.inAnchor && !t.inModal
export const popoverOwnsKey = (i: { focusInside: boolean; focusOnBody: boolean; modalAbove: boolean }): boolean => !i.modalAbove && (i.focusInside || i.focusOnBody)
