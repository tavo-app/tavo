// 渲染层的定时任务视图：主进程把算好的 ScheduleView 推过来（`schedule:state`），这里只存一份、给组件订阅。
// 不放进 zustand 的 AppState：它不参与画布 / 标签页的任何状态，也不该跟着画布一起持久化。
import { useSyncExternalStore } from 'react'
import type { ScheduleView } from '../../../../shared/schedule.ts'

let view: ScheduleView | null = null
const subs = new Set<() => void>()
const emit = (): void => { for (const f of subs) f() }

export function setScheduleView(v: ScheduleView): void { view = v; emit() }
export function getScheduleView(): ScheduleView | null { return view }

/** 开始同步：先拉一份，之后跟着主进程的推送走。返回取消函数 */
export function startScheduleSync(): () => void {
  let alive = true
  void window.api.schedule.list().then((v) => { if (alive) setScheduleView(v) }).catch(() => {})
  const off = window.api.schedule.onState((v) => { if (alive) setScheduleView(v) })
  return () => { alive = false; off() }
}

export function useScheduleView(): ScheduleView | null {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb) } }, () => view)
}
