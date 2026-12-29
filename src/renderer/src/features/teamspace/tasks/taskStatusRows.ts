// 静默入账（规格 §三.7）：别的空间里的任务只露出「空间按钮橙点 + 状态胶囊 +1 + 状态面板一行」，点「查看」才打开面板，绝不弹窗 / 抢焦点 / 自动切空间。
// 做法：状态面板的一行 = 「这个团队空间里有 n 件任务轮到你」（派生状态，不是事件流），和窗口卡上的标记同一口径（needsMe），所以不会对不上。
// 这里是 hook：useTaskNeeds 逐个团队空间订阅任务快照并算出 n（口径在 tasksModel.taskNeedOf）；teamTaskRows（spaceTally.ts）把它们变成状态面板的行。
// room:taskNotice 在渲染层没有任何订阅者——通知只走主进程的系统通知，界面不为它弹层。
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { useStore } from '../../../store'
import { isTeamSpace } from '../../../../../shared/spaces.ts'
import { getRoomStatusSnapshot, useRoomStatusSnapshot } from '../roomStatusStore.ts'
import { getTasksSnapshot, getTasksVersion, subscribeTasks, watchTasks } from './tasksStore.ts'
import { taskNeedsOf } from './tasksModel.ts'

export interface TaskNeed { spaceId: string; n: number; memberId: string; scrollTo: 'review' | null }

/** 非 hook 版：画布双击菜单这类「打开那一刻算一次」的地方用（snapshot 由 useTaskNeeds 的常驻观察者保证已载入） */
export function taskNeedsNow(): TaskNeed[] {
  return taskNeedsOf(useStore.getState().spaces, getRoomStatusSnapshot(), getTasksSnapshot)
}

/** 每个团队空间里轮到我的任务数（0 的不返回；被移出 / 房间关闭的不算）。指纹稳定：数字没变时返回同一个数组引用 */
export function useTaskNeeds(): TaskNeed[] {
  const spaces = useStore((s) => s.spaces)
  const st = useRoomStatusSnapshot()
  const ids = useMemo(() => spaces.filter((s) => isTeamSpace(s)).map((s) => s.id), [spaces])
  const key = ids.join('|')
  useEffect(() => {
    const offs = ids.map((id) => watchTasks(id))
    return () => { for (const off of offs) off() }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps -- ids 由 key 派生
  const ver = useSyncExternalStore(subscribeTasks, getTasksVersion)
  const fp = useMemo(() => JSON.stringify(taskNeedsOf(spaces, st, getTasksSnapshot)), [spaces, st, ver]) // eslint-disable-line react-hooks/exhaustive-deps -- ver 变 = 某个任务快照变了
  const needs = useMemo(() => JSON.parse(fp) as TaskNeed[], [fp])
  return needs
}
