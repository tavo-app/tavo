import type { QbAction, QbMenuItem, QuickBar } from './quickBarModel.ts'
export const QB_WIDE = 480
export const QB_MID = 360
export type QbFit = 'wide' | 'mid' | 'narrow'
export function quickBarFit(width: number, need: { wide: number; mid: number }): QbFit {
  if (width >= Math.max(QB_WIDE, need.wide)) return 'wide'
  if (width >= Math.max(QB_MID, need.mid)) return 'mid'
  return 'narrow'
}
export interface QbLayout { title: boolean; statusInline: boolean; inline: QbAction[]; menu: Array<QbAction | QbMenuItem | 'status'>; shortLabel: boolean }
export function quickBarLayout(bar: QuickBar, fit: QbFit): QbLayout {
  const actions = [bar.primary, bar.secondary].filter((action): action is QbAction => action !== null)
  const inline = actions.slice(0, fit === 'wide' ? 2 : 1)
  return { title: fit === 'wide', statusInline: fit !== 'narrow', inline, menu: [...(fit === 'narrow' ? ['status' as const] : []), ...actions.slice(inline.length), ...bar.extra, ...bar.common], shortLabel: fit === 'narrow' }
}
