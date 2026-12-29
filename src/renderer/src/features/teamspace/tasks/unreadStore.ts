// 「未读圆点」的本机存储（localStorage `eas-task-unread`，只存本机、不进房间；仿 seenStore.ts）。
// 只存 since 与「空间:任务 → 已读签名」两类数字，不存任何文字。第一次读不到（或读坏了）就以「现在」建基线并立刻写回，
// 时刻 ≤ 基线的事件视为已读。内存里留一份，改动写回并通知订阅者（列表行据此重渲染）。纯逻辑在 unreadModel.ts。
import { useSyncExternalStore } from 'react'
import type { TasksSnap } from './tasksStore.ts'
import { freshUnread, isUnread, markUnread, parseUnread, sweepUnread, type UnreadState } from './unreadModel.ts'

const KEY = 'eas-task-unread'
let state: UnreadState | null = null
const subs = new Set<() => void>()
const persist = (s: UnreadState): void => {
  state = s
  try { localStorage.setItem(KEY, JSON.stringify(s)) } catch { /* 存不了就只在本次有效 */ }
}
const write = (s: UnreadState): void => { persist(s); for (const f of subs) f() }
// read 会在渲染中被 useSyncExternalStore 调：建基线只落盘、不通知订阅者（渲染中通知会触发「渲染时更新别的组件」）
function read(): UnreadState {
  if (state) return state
  const parsed = parseUnread((() => { try { return localStorage.getItem(KEY) } catch { return null } })())
  if (parsed) { state = parsed; return parsed }
  const s = freshUnread(Date.now())
  persist(s)
  return s
}
const subscribe = (f: () => void): (() => void) => { subs.add(f); return () => { subs.delete(f) } }

/** 应用启动（TaskPanel 挂载）时建好基线：面板关着期间到来的新事件也晚于基线，打开后照样未读 */
export const ensureUnreadBaseline = (): void => { read() }
/** 这一行现在是否未读（sig = unreadSigOf 的签名；0 永不未读） */
export function useTaskUnread(spaceId: string, taskId: string, sig: number): boolean {
  const s = useSyncExternalStore(subscribe, read)
  return isUnread(s, spaceId, taskId, sig)
}
export function markTaskRead(spaceId: string, taskId: string, sig: number): void {
  const cur = read()
  const next = markUnread(cur, spaceId, taskId, sig)
  if (next !== cur) write(next)
}
/** 快照变化时调（同 sweepSeenFor）：清掉终态 / （快照完整时）已不存在的任务。离线 / 截断 / 没同步 / 读错 / 房间没了都算不完整 */
export function sweepUnreadFor(spaceId: string, snap: Pick<TasksSnap, 'ready' | 'synced' | 'stale' | 'truncated' | 'error' | 'gone' | 'tasks'>): void {
  if (!snap.ready) return
  const cur = read()
  const next = sweepUnread(cur, spaceId, snap.tasks, snap.synced && !snap.stale && !snap.truncated && !snap.error && !snap.gone)
  if (next !== cur) write(next)
}
