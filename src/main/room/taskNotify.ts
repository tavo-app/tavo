// 任务变更 → 通知的纯函数。房主与参与者各自对「我看到的任务列表」做一次 diff，所以通知不需要上线（线上只传任务本身）。
// 规格 §三.7：只通知相关两方，只在四件事上——被派活、有人评论 / 提问、交付了、被退回。
// 没有基线（prev=null）时一律不通知：参与者第一次拿到快照、重连后的 reset 之前都不能刷一屏提醒。
import type { Task, TaskNotice } from '../../shared/roomTasks.ts'

export function diffTaskNotices(prev: readonly Task[] | null, next: readonly Task[], me: string): TaskNotice[] {
  if (prev === null) return []
  const before = new Map(prev.map((t) => [t.id, t]))
  const out: TaskNotice[] = []
  for (const t of next) {
    const p = before.get(t.id)
    if (!p) {
      // 终态任务第一次出现在镜像里（例如老任务被房主撤回内容后以增量到达、或翻页并入）不是「新派给我的活」
      if (t.state === 'todo' && t.assignee === me && t.assigner !== me) out.push({ kind: 'assigned', task: t.id, title: t.title, fromName: t.assignerName })
      continue
    }
    const batches = new Set<string>()
    const seen = new Set(p.entries.map((x) => x.id))
    for (const e of t.entries) {
      if (seen.has(e.id)) continue
      if (e.by === me) continue
      const party = t.assigner === me || t.assignee === me
      if (e.kind === 'comment' && party && !e.withdrawn && !e.redacted) {
        if (e.batch) {
          const key = JSON.stringify([t.id, e.by, e.batch.id])
          if (batches.has(key)) continue
          batches.add(key)
        }
        out.push({ kind: 'commented', task: t.id, title: t.title, fromName: e.byName, ...(e.ask ? { ask: true } : {}), ...(e.batch ? { batch: e.batch.n } : {}) })
      } else if (e.kind === 'deliver' && t.assigner === me) {
        out.push({ kind: 'delivered', task: t.id, title: t.title, fromName: e.byName })
      } else if (e.kind === 'reject' && t.assignee === me) {
        out.push({ kind: 'rejected', task: t.id, title: t.title, fromName: e.byName })
      }
    }
  }
  return out
}
