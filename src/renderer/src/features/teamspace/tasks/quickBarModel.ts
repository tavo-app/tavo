// 对话任务按钮条只投影既有权限；不写状态、不含验收 / 退回 / 取消的快捷动作。
import { isTerminal, taskPerms, type Task } from '../../../../../shared/roomTasks.ts'
import { canGoReview } from './goReviewModel.ts'
import type { BindingKind } from './handoffBindings.ts'
import { canCommentNow, canWriteTasks, canWriteTasksNow, hasTasks2a, type TaskPerspective } from './tasksModel.ts'
import { confirmIdsOf, pendingForMeItems, wasRejected } from './turnModel.ts'

export type QbAction = 'start' | 'decline' | 'deliver' | 'abandon' | 'review' | 'confirm'
export type QbMenuItem = 'open' | 'assign' | 'refill' | 'unbind'
export type QbStatusKey = 'todo' | 'doing' | 'doingReturned' | 'waitReview' | 'toReview' | 'returned' | 'other'
export interface QuickBar {
  status: { key: QbStatusKey; round: number; assigner: string }
  primary: QbAction | null
  secondary: QbAction | null
  extra: QbAction[]
  common: QbMenuItem[]
  confirmIds: string[]
  writeBlocked: boolean
  /** 确认沿用详情的评论门控（viewer 在 need 里也可确认），不能拿状态写权限替代。 */
  confirmBlocked: boolean
  /** 仅连接状态，用于离线提示；只读角色本身不等于房主离线。 */
  offline: boolean
}
export const WRITE_ACTIONS: ReadonlySet<QbAction> = new Set<QbAction>(['start', 'decline', 'deliver', 'abandon', 'confirm'])

export function quickBarModel(task: Task, persp: TaskPerspective, kind: BindingKind): QuickBar | null {
  if (isTerminal(task.state)) return null
  const me = { id: persp.me, role: persp.role }
  const p = taskPerms(task, me)
  const canReview = canGoReview(task, me)
  let primary: QbAction | null = null
  let secondary: QbAction | null = null
  const extra: QbAction[] = []
  if (kind === 'work') {
    if (p.start) primary = 'start'
    if (p.decline) secondary = 'decline'
    if (p.deliver) primary = 'deliver'
    if (p.abandon) extra.push('abandon')
  } else if (canReview) primary = 'review'
  const confirmIds = hasTasks2a(persp) ? confirmIdsOf(pendingForMeItems(task, me, true)) : []
  if (confirmIds.length) { if (secondary) extra.unshift(secondary); secondary = 'confirm' }
  const common: QbMenuItem[] = ['open', ...(canWriteTasks(persp) ? ['assign' as const] : []), 'refill', 'unbind']
  let status: QbStatusKey = 'other'
  if (kind === 'work') {
    if (task.state === 'todo') status = 'todo'
    else if (task.state === 'doing') status = wasRejected(task) ? 'doingReturned' : 'doing'
    else if (task.state === 'review') status = 'waitReview'
  } else if (task.state === 'review' && canReview) status = 'toReview'
  else if (task.state === 'doing') status = 'returned'
  return { status: { key: status, round: task.round, assigner: task.assigner }, primary, secondary, extra, common, confirmIds,
    writeBlocked: !canWriteTasksNow(persp), confirmBlocked: !canCommentNow(persp), offline: !persp.online }
}

/** 只返回索引、不修改输入；同档同时间时稳定保留原顺序。 */
export function orderBars(list: ReadonlyArray<{ kind: BindingKind; task: Task }>): number[] {
  return list.map((_, i) => i).sort((a, b) => Number(list[b].kind === 'review') - Number(list[a].kind === 'review') || list[b].task.updatedAt - list[a].task.updatedAt || a - b)
}
