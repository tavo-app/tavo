// 审批卡排队（首启 B 期任务 4）。同一轮里 Claude 的审批工具可能连着要好几张卡（任务 5），不能后一张顶掉前一张：
// 按到达顺序排着，界面只画最前面那张，右上角写「第几张 / 共几张」。
//
// 「第几张 / 共几张」按**这一批**算：从队列由空变非空起，到它再次变空（或被清掉）为止。答掉最前面那张 settled 加一，
// 所以三张排队时是 1/3 → 2/3 → 3/3，而不是一直 1/3、1/2、1/1。
// 乱序答复（手机批了后面那张、超时兜底）只把那一张拿掉：最前面那张原样不动、序号不变，总数减一（2/3 → 2/2；负责人 2026-11-27 定）。
//
// 纯函数、不改入参：归约器（chatReduce.ts）每个事件替换一次引用。
import type { ApprovalPending } from './chatReduce.ts'

export interface ApprovalQueue {
  items: ApprovalPending[]
  /** 这一批里**按顺序**答掉的张数（只数答掉最前面那张的情况）。队列变空时归零（下一张是新的一批） */
  settled?: number
}

/** 同 id 不重复入队（同一张卡的请求重推时，不能变成两张） */
export function enqueueApproval(q: ApprovalQueue, p: ApprovalPending): ApprovalQueue {
  if (q.items.some((x) => x.approvalId === p.approvalId)) return q
  return { items: [...q.items, p], settled: q.items.length ? q.settled ?? 0 : 0 }
}

/** 只移除这一张；不存在的 id 原样返回 */
export function settleApproval(q: ApprovalQueue, id: string): ApprovalQueue {
  const items = q.items.filter((x) => x.approvalId !== id)
  if (items.length === q.items.length) return q
  if (!items.length) return { items, settled: 0 }
  // 只有答掉的是最前面那张才前进；乱序答掉后面的，当前这张序号不变、总数减一（2/3 → 2/2）
  const wasHead = q.items[0]?.approvalId === id
  return { items, settled: (q.settled ?? 0) + (wasHead ? 1 : 0) }
}

export function clearApprovals(q: ApprovalQueue): ApprovalQueue {
  return q.items.length || q.settled ? { items: [], settled: 0 } : q
}

export function headApproval(q: ApprovalQueue): { pending: ApprovalPending; index: number; total: number } | null {
  const pending = q.items[0]
  if (!pending) return null
  const settled = q.settled ?? 0
  return { pending, index: settled + 1, total: settled + q.items.length }
}
