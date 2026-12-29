// 分屏里任务队列那颗 chip 的数据模型（纯函数、有单测）。
// 设计稿 docs/reports/2026-10-13-split-chat-layout-design.html：圆环 + 「完成数/总数」+ 当前这一步。
// 「当前这一步」的优先级：受阻的（该用户出手）> 进行中的 > 第一个没做完的；全部完成时没有。
export interface PlanChipStep { title: string; status: string }
export type PlanChipTone = 'run' | 'hot' | 'ok'
export interface PlanChipModel { done: number; total: number; tone: PlanChipTone; currentTitle: string }

export function planChipModel(card: { steps: readonly PlanChipStep[] }): PlanChipModel {
  const total = card.steps.length
  const done = card.steps.filter((s) => s.status === 'reported_done').length
  const blocked = card.steps.find((s) => s.status === 'blocked')
  const running = card.steps.find((s) => s.status === 'in_progress')
  const next = card.steps.find((s) => s.status !== 'reported_done')
  const current = blocked ?? running ?? next
  const tone: PlanChipTone = blocked ? 'hot' : total > 0 && done === total ? 'ok' : 'run'
  return { done, total, tone, currentTitle: current?.title ?? '' }
}
