// 测试夹具：给假 RoomHooks 补上任务钩子，并能检查提交 / 模拟只读 / 模拟落盘失败。只被 *.test.ts 引用。
import type { Task } from '../../shared/roomTasks.ts'
import { closeForMember, emptyTasks, terminalPage, type TasksState } from './tasksCore.ts'
import type { TaskOpHooks } from './tasksOps.ts'

export function fakeTaskHooks(now: () => number = () => Date.now()) {
  const states = new Map<string, TasksState>()
  const readonly = new Set<string>()
  const commits: Array<{ spaceId: string; changed: readonly Task[] }> = []
  let fail = false
  const hooks: TaskOpHooks = {
    tasks: (id) => states.get(id) ?? emptyTasks(),
    tasksReadonly: (id) => readonly.has(id),
    commitTasks: (id, next, changed) => {
      if (fail && changed.length > 0) { fail = false; return false }
      states.set(id, next); commits.push({ spaceId: id, changed }); return true
    },
    tasksPage: (id, before, limit) => terminalPage((states.get(id) ?? emptyTasks()).tasks, before, limit),
    memberLeft: (id, memberId) => {
      const cur = states.get(id)
      if (!cur || readonly.has(id)) return
      const r = closeForMember(cur, memberId, now())
      if (r.changed.length) hooks.commitTasks(id, r.state, r.changed)
    }
  }
  return { hooks, states, commits, lock: (id: string) => { readonly.add(id) }, failNext: () => { fail = true } }
}
