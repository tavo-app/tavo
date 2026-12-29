// 任务写入的共用核心：路由（参与者）与房主 IPC 都走它，避免两条写路径各写一遍「读账本只读 → 状态机 → 先落盘再前进内存」。
// 不 import electron；依赖全部经 TaskOpHooks 注入。
import type { Task, TaskError, TaskMsg } from '../../shared/roomTasks.ts'
import type { RoomState } from './roomCore.ts'
import { applyTaskMsg, rosterOf, type TaskActor, type TasksState } from './tasksCore.ts'

export interface TaskOpHooks {
  /** 该空间的任务状态（房主内存里的唯一份）；没有任务时给 emptyTasks() */
  tasks(spaceId: string): TasksState
  /** 账本读不出来：为真时所有任务写入都报 store-error，读也不给空快照（D8） */
  tasksReadonly(spaceId: string): boolean
  /** 先落盘再前进内存。changed 为空 = 只更新内存里的去重表、不写账本。返回 false = 落盘失败（内存保持不变） */
  commitTasks(spaceId: string, next: TasksState, changed: readonly Task[]): boolean
  /** 「加载更早的」分页（内存里的终态 + archive 文件，D84） */
  tasksPage(spaceId: string, before: { at: number; id: string } | null, limit: number): { tasks: Task[]; more: boolean; next: { at: number; id: string } | null }
  /** 成员离开（主动退出或被移出）：关闭其在途任务（D10） */
  memberLeft(spaceId: string, memberId: string): void
}

export function runTaskMsg(
  h: Pick<TaskOpHooks, 'tasks' | 'tasksReadonly' | 'commitTasks'>,
  room: RoomState, actor: TaskActor, msg: TaskMsg, now: number, mintId: () => string
): { ok: true; task?: Task; changed: boolean } | { ok: false; error: TaskError; index?: number } {
  if (h.tasksReadonly(room.spaceId)) return { ok: false, error: 'store-error' }
  const cur = h.tasks(room.spaceId)
  const res = applyTaskMsg(cur, actor, msg, now, { roster: rosterOf(room), mintId, closed: room.closed })
  if (!res.ok) return res
  const changed = res.state.rev !== cur.rev
  if (changed) {
    // 账本是留痕：内存不能比盘面新。写失败 → store-error，状态保持原样
    if (!res.task || !h.commitTasks(room.spaceId, res.state, [res.task])) return { ok: false, error: 'store-error' }
  } else if (res.state !== cur) {
    h.commitTasks(room.spaceId, res.state, []) // 重放去重：只刷新 seen 表
  }
  return { ok: true, task: res.task, changed }
}
