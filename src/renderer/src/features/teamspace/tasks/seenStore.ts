// 「已看过」的本机存储（localStorage，只存本机，不进房间；D91）。内存里留一份，改动写回；任务终态 / 消失后由 TaskPanel 清理。
import { markSeen, parseSeen, sweepSeen, type SeenMap } from './goReviewModel.ts'
import type { TasksSnap } from './tasksStore.ts'

const KEY = 'eas-task-seen'
let seen: SeenMap | null = null
const read = (): SeenMap => (seen ??= parseSeen((() => { try { return localStorage.getItem(KEY) } catch { return null } })()))
const write = (m: SeenMap): void => { seen = m; try { localStorage.setItem(KEY, JSON.stringify(m)) } catch { /* 存不了就只在本次有效 */ } }

export const getSeen = (): SeenMap => read()
export function markTargetSeen(spaceId: string, taskId: string, key: string): void {
  const cur = read()
  const next = markSeen(cur, spaceId, taskId, key)
  if (next !== cur) write(next)
}
/** 快照变化时调：清掉终态 / （快照完整时）已不存在的任务的「已看过」。离线（stale）/ 截断 / 没同步 / 读错 / 房间没了都算不完整，只清已知终态的 */
export function sweepSeenFor(spaceId: string, snap: Pick<TasksSnap, 'ready' | 'synced' | 'stale' | 'truncated' | 'error' | 'gone' | 'tasks'>): void {
  if (!snap.ready) return
  const cur = read()
  const next = sweepSeen(cur, spaceId, snap.tasks, snap.synced && !snap.stale && !snap.truncated && !snap.error && !snap.gone)
  if (next !== cur) write(next)
}
