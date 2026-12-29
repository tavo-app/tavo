// 「去验收」弹窗的纯模型：零 react / DOM，弹窗所有判断（轮次归并、能否操作、是否过时、能否开链接、Esc 分层、一次性弹出意图）都在这里，node --test 直接测。
import type { Task, TaskMe, TaskRef } from '../../../../../shared/roomTasks.ts'
import { isKeyRepeatActivation } from '../teamConfirmModel.ts'
import { canGoReview } from './goReviewModel.ts'

export { deliveryRoundsOf, type DeliveryRound, type RoundOutcome } from '../../../../../shared/roomTasksV3.ts'
import { deliveryRoundsOf, type DeliveryRound } from '../../../../../shared/roomTasksV3.ts'

export type ReviewDialogView =
  | { kind: 'gone' }
  | { kind: 'ok'; round: DeliveryRound; canAct: boolean; stale: boolean; canOpenRefs: boolean; trackSeen: boolean; brief: string | null; earlier: DeliveryRound[] }

export function reviewDialogView(task: Task, me: TaskMe, round: number, openedActable: boolean): ReviewDialogView {
  const rounds = deliveryRoundsOf(task)
  const idx = rounds.findIndex((r) => r.round === round)
  if (idx < 0) return { kind: 'gone' }
  const r = rounds[idx]
  const canAct = canGoReview(task, me) && r.current
  const brief = task.brief !== null && !task.briefRedacted && task.brief.trim() !== '' ? task.brief : null
  return {
    kind: 'ok', round: r, canAct, stale: openedActable && !canAct,
    canOpenRefs: r.current && !r.redacted, trackSeen: canAct, brief,
    earlier: rounds.slice(0, idx).reverse()
  }
}

export type ReviewEsc = 'ignore' | 'swallow' | 'close-reject' | 'close'
export function reviewEscPlan(i: { key: string; composing: boolean; busy: boolean; rejectOpen: boolean }): ReviewEsc {
  if (i.key !== 'Escape' || i.composing) return 'ignore'
  if (i.busy) return 'swallow'
  return i.rejectOpen ? 'close-reject' : 'close'
}

/** 弹窗的 window 捕获 keydown 管不管这一下：上面压着确认框（.confirm-overlay，与 TeamConfirm 同在 window 捕获、先注册的先跑）或焦点在别的弹层里 → 不管，
 *  让上层自己收（否则一下 Esc 同时关两层）。focusInside 由调用方算：焦点在弹窗盒内，或落在 body / 无焦点（按钮提交中被禁用时焦点会掉到 body） */
export const reviewOwnsKey = (i: { focusInside: boolean; overlayAbove: boolean }): boolean => i.focusInside && !i.overlayAbove
/** 文本输入目标：textarea / input / contenteditable——按住回车 / 空格在这里是打字，不是激活按钮 */
export const isTextEntry = (el: { tagName?: string; isContentEditable?: boolean } | null | undefined): boolean =>
  !!el && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' || el.isContentEditable === true)
/** 按住回车 / 空格的键盘重复：只在非输入目标（按钮等）上吞；退回理由 textarea 里按住回车照常换行 */
export const swallowRepeat = (e: { key: string; repeat: boolean }, textEntry: boolean): boolean => !textEntry && isKeyRepeatActivation(e)
/** 退回表单发送中：ReasonForm（原样复用、不暴露 busy）发送时给自己的 fieldset 加 disabled（TaskForms.tsx `<fieldset className="tk-fs" disabled={act.busy}>`） */
export const REJECT_BUSY_SEL = '[data-tk-form=reason-reject] fieldset:disabled'
/** 弹窗「提交中」= 验收或退回任一在途：Esc 吞掉、遮罩 / × 不关。按事件发生时现查（退回的 busy 不在弹窗的 state 里） */
export const reviewBusy = (box: { querySelector(sel: string): unknown } | null, accepting: boolean): boolean =>
  accepting || !!box?.querySelector(REJECT_BUSY_SEL)
/** 账本里的引用渲染前的形状检查（旧一轮的 refs 原样来自条目，不经 reviewTargets）：链接要字符串 url、卡片要字符串 cardId，其余不渲染 */
export function refShapeOk(r: unknown): r is TaskRef {
  if (!r || typeof r !== 'object') return false
  const x = r as { kind?: unknown; url?: unknown; cardId?: unknown }
  return (x.kind === 'link' && typeof x.url === 'string') || (x.kind === 'card' && typeof x.cardId === 'string')
}

/** 「去验收」打开哪一轮：deliveryRoundsOf 里 current 那一轮的 round（旧数据交付条目缺 round 时是序号，可能 ≠ delivery.round——
 *  拿 delivery.round 去开，reviewDialogView 会判 gone、弹窗立刻自关）。动作栏 / 末尾节点 / 列表行意图都走它；没有当前一轮 → null */
export const reviewOpenRound = (task: Pick<Task, 'entries' | 'delivery'>): number | null =>
  deliveryRoundsOf(task).find((r) => r.current)?.round ?? null

/** 时间线交付条目上的「查看交付」打开哪一轮；不显示 → null：被撤回、找不到，或当前一轮且我能验收（与「去验收」打开同一个可操作弹窗，重复入口） */
export function viewDeliveryRound(task: Task, me: TaskMe, entryId: string): number | null {
  const r = deliveryRoundsOf(task).find((x) => x.entryId === entryId)
  if (!r || r.redacted) return null
  return r.current && canGoReview(task, me) ? null : r.round
}

/** 列表行「去验收」→ 先进详情、再自动弹出：一次性意图，3 秒内被同一任务 take 才算；命中或过期即清空，别的任务来问不消耗它 */
export const REVIEW_INTENT_MS = 3000
export function createReviewIntent(): {
  request(spaceId: string, taskId: string, now: number): void
  take(spaceId: string, taskId: string, now: number): boolean
  subscribe(cb: () => void): () => void
  version(): number
} {
  let cur: { spaceId: string; taskId: string; at: number } | null = null
  let revision = 0
  const listeners = new Set<() => void>()
  return {
    request(spaceId, taskId, now) { cur = { spaceId, taskId, at: now }; revision++; for (const cb of listeners) cb() },
    take(spaceId, taskId, now) {
      const c = cur
      if (!c) return false
      if (now - c.at > REVIEW_INTENT_MS) { cur = null; return false } // 过期：清掉
      if (c.spaceId !== spaceId || c.taskId !== taskId) return false // 别的任务来问：不是它的意图，不动
      cur = null
      return true
    },
    subscribe(cb) { listeners.add(cb); return () => { listeners.delete(cb) } },
    version: () => revision
  }
}
export const reviewIntent = createReviewIntent()
