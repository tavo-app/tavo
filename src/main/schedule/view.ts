// 把权威状态算成界面要看的视图（纯函数，零 electron）：下一次运行、最近一次结果、连续失败、是否在跑。
// 渲染层只拿这份视图——台账原文（slotKey → 条目）不出主进程。

import { nextFires, type ScheduleView, type TaskView } from '../../shared/schedule.ts'
import { runsSince } from './plan.ts'
import type { ScheduleStateFile } from './state.ts'

/** 关窗前要不要提醒：有已启用任务、且用户没勾过「不再提示」 */
export function needCloseHint(activeCount: number, hintOff: boolean | undefined): boolean {
  return activeCount > 0 && !hintOff
}

export function buildView(
  state: ScheduleStateFile,
  now: number,
  running: ReadonlySet<string>,
  opts: { root: string; enabled: boolean; globalCap: number; maxConcurrent: number; dayStart: number }
): ScheduleView {
  const lastBy = new Map<string, TaskView['last']>()
  for (const [key, e] of Object.entries(state.ledger.done)) {
    // 「已错过」是系统账，不当作一次有意义的结果给人看
    if (e.kind === 'skipped' && e.reason === 'missed') continue
    if (e.kind === 'ran' && !e.outcome) continue // 刚发出去还没结局
    const id = key.slice(0, key.lastIndexOf('@'))
    const prev = lastBy.get(id)
    if (!prev || e.at > prev.at) lastBy.set(id, { at: e.at, kind: e.kind, ...(e.outcome ? { outcome: e.outcome } : {}), ...(e.reason ? { reason: e.reason } : {}) })
  }
  const tasks: TaskView[] = state.tasks.map((t) => ({
    id: t.id, name: t.name, state: t.state, when: t.when, tz: t.tz, cli: t.cli, ...(t.model ? { model: t.model } : {}),
    perm: t.perm, network: t.network, catchUp: t.catchUp, limits: t.limits, notify: t.notify, brief: t.brief === true, prompt: t.prompt, createdAt: t.createdAt,
    nextAt: t.state === 'active' ? nextFires(t, now, 1)[0] ?? null : null,
    last: lastBy.get(t.id) ?? null,
    failStreak: state.ledger.failStreak[t.id] ?? 0,
    running: running.has(t.id)
  }))
  return { tasks, runsToday: runsSince(state.ledger, opts.dayStart).total, globalCap: opts.globalCap, maxConcurrent: opts.maxConcurrent, root: opts.root, enabled: opts.enabled }
}
