// 定时任务汇报的界面数据（团子角标 / 头像小点 / 助手面板「汇报」页共用一份，不进主 store）：
// 整份列表由主进程（assistant:reports）给，变了（新来一条 / 标已读）主进程广播 assistant:reports:changed，窗口回到前台也补拉一次。
// **这是助手自己的未读，不是项目状态机的提醒**：不碰 flagAttention / 铃铛 / 项目徽标 / 灵动岛 / 提示音（assistantUnread.test.ts 钉着）。
import { useEffect, useSyncExternalStore } from 'react'
import type { ScheduleReportsView } from '../../../../shared/scheduleReports.ts'

const EMPTY: ScheduleReportsView = { reports: [], unread: 0 }
let view: ScheduleReportsView = EMPTY
let started = false
const subs = new Set<() => void>()
const emit = (): void => subs.forEach((f) => f())

async function load(): Promise<void> {
  try {
    view = await window.api.assistant.reports()
    emit()
  } catch { /* 读不到就保持上一份；下次广播 / 回到前台再试 */ }
}

/** 订阅主进程的变化（整个进程只挂一次）。用到汇报数据的组件都经 useScheduleReports 间接调它 */
export function startReportsSync(): void {
  if (started) return
  started = true
  void load()
  window.api.assistant.onReportsChanged(() => { void load() })
  window.addEventListener('focus', () => { void load() })
}

export function useScheduleReports(): ScheduleReportsView {
  useEffect(() => { startReportsSync() }, [])
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => view)
}

/** 标已读：界面先乐观更新（角标立刻变），主进程写盘后会再广播一次校准 */
export function markReportsRead(ids: readonly string[] | 'all'): void {
  const set = ids === 'all' ? null : new Set(ids)
  let changed = false
  const reports = view.reports.map((r) => {
    if (!r.unread || (set && !set.has(r.id))) return r
    changed = true
    return { ...r, unread: false }
  })
  if (changed) { view = { reports, unread: reports.filter((r) => r.unread).length }; emit() }
  void window.api.assistant.reportsSeen(ids === 'all' ? 'all' : [...ids]).catch(() => undefined)
}
