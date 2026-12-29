// gantt:clear 的筛选规则。单独成文件：gantt.ts 引着 electron，node --test 加载不了。
// 加了空间之后，时间线只显示当前范围的项目 —— 「清空」必须只清用户看得到的那些，
// 否则用户以为清了眼前几行，实际把别的空间的记录一起删了。
import type { GanttClearRange, GanttTask } from '../../shared/types'

/** 任务是否落在 [from, to] —— 没结束的任务按「到现在」算结束端（同 GanttStage 的 byProject 口径） */
export function overlapsRange(t: GanttTask, from: number, to: number, now: number): boolean {
  const end = t.endAt ?? now
  return end >= from && t.startAt <= to
}

export function keepAfterClear(
  list: GanttTask[],
  range: GanttClearRange | undefined,
  projectIds: string[] | undefined,
  now: number
): GanttTask[] | null {
  if (range !== undefined && !(Number.isFinite(range?.from) && Number.isFinite(range?.to))) return null
  if (projectIds !== undefined && (!Array.isArray(projectIds) || projectIds.some((x) => typeof x !== 'string'))) return null
  const scope = projectIds ? new Set(projectIds) : null
  return list.filter((t) => {
    const inScope = !scope || scope.has(t.projectId)
    const inRange = range === undefined || overlapsRange(t, range.from, range.to, now)
    return !(inScope && inRange)
  })
}
