import { CloudError, type CloudErrorCode, type CloudNode } from '../../shared/cloudExecution.ts'
import type {
  RemoteTask, RemoteTaskCancelResult, RemoteTaskFetchResult, RemoteTaskListResult, RemoteTaskLogResult, RemoteTaskPlainResult, RemoteTaskPullIpcResult, RemoteTaskPullResult,
} from '../../shared/cloudTasks.ts'
import type { CloudMachineStore } from './machines.ts'
import type { RemoteTaskService } from './remoteTasks.ts'
import { changedTaskFiles, deleteTaskRef, fetchTaskBranch, localTaskTip, pullTask } from './taskPull.ts'

/** 远程子任务 IPC 的处理体（window.api.cloudTasks；不依赖 Electron，index.ts 只负责挂通道）。
 *  入参只认 taskId（日志多一个 offset）：任务必须在账本里；本机项目根、机器、远端仓库一律从账本与机器档案取，渲染层多传什么都不看。
 *  永不抛给渲染层，失败只回固定错误码。 */
export interface TaskIpcDeps {
  service: Pick<RemoteTaskService, 'list' | 'isCorrupt' | 'get' | 'log' | 'cancel' | 'discard' | 'markPulled'>
  store: Pick<CloudMachineStore, 'get' | 'machineNode'>
  /** 本机项目根校验（guardDir + realpath）：账本里的路径也要还是个已知项目目录。 */
  project(root: string): string
  /** 生产不传；测试换成指向本地裸仓库的取回（R-5：钩子只经注入，不读环境变量）。 */
  fetch?: (project: string, node: Pick<CloudNode, 'transport'>, task: RemoteTask) => Promise<string>
  pull?: (project: string, task: RemoteTask, tip: string) => Promise<RemoteTaskPullResult>
}
type Fail = { ok: false; error: CloudErrorCode }
const TASK_ID_RE = /^[0-9a-f]{32}$/
const terminal = (t: RemoteTask): boolean => t.state === 'completed' || t.state === 'failed' || t.state === 'cancelled'
const fail = (e: unknown): Fail => ({ ok: false, error: e instanceof CloudError ? e.code : 'configuration' })

export function createTaskIpc(deps: TaskIpcDeps) {
  const fetch = deps.fetch ?? ((project, node, task) => fetchTaskBranch(project, node, task))
  const pull = deps.pull ?? pullTask
  /** 同一个本机项目同时只跑一个取回 / 拉回 / 丢弃（两次拉回并发会各自核对通过、再各应用一次）。 */
  const locks = new Map<string, Promise<unknown>>()
  const serial = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const prev = locks.get(key) ?? Promise.resolve()
    const next = prev.then(fn, fn)
    const settled = next.catch(() => {})
    locks.set(key, settled)
    void settled.then(() => { if (locks.get(key) === settled) locks.delete(key) })
    return next
  }

  const taskOf = (taskId: unknown): RemoteTask => {
    if (typeof taskId !== 'string' || !TASK_ID_RE.test(taskId)) throw new CloudError('protocol')
    const task = deps.service.get(taskId)
    if (!task) throw new CloudError('policy')
    return task
  }
  /** 能看 / 拉回的任务：已结束、没丢弃。 */
  const reviewable = (taskId: unknown): RemoteTask => {
    const task = taskOf(taskId)
    if (task.discarded) throw new CloudError('policy')
    if (!terminal(task)) throw new CloudError('pending')
    return task
  }
  const nodeOf = (task: RemoteTask): CloudNode => {
    const machine = deps.store.get(task.machineId)
    if (!machine) throw new CloudError('policy')
    const node = deps.store.machineNode(machine, task.project)
    if (!node) throw new CloudError('not-ready')
    return node
  }

  return {
    list(): RemoteTaskListResult {
      try { return { tasks: deps.service.list(), corrupt: deps.service.isCorrupt() } } catch { return { tasks: [], corrupt: true } }
    },

    async log(taskId: unknown, offset: unknown): Promise<RemoteTaskLogResult> {
      try {
        const task = taskOf(taskId)
        if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) throw new CloudError('protocol')
        return { ok: true, ...await deps.service.log(task.taskId, offset) }
      } catch (e) { return fail(e) }
    },

    async cancel(taskId: unknown): Promise<RemoteTaskCancelResult> {
      try {
        const task = taskOf(taskId)
        return { ok: true, task: await deps.service.cancel(task.conversationId, task.taskId) }
      } catch (e) { return fail(e) }
    },

    async fetch(taskId: unknown): Promise<RemoteTaskFetchResult> {
      try {
        const task = reviewable(taskId)
        const project = deps.project(task.project)
        return await serial(project, async () => {
          const tip = await fetch(project, nodeOf(task), task)
          return { ok: true as const, tip, base: task.base, project, files: await changedTaskFiles(project, task.base, tip) }
        })
      } catch (e) { return fail(e) }
    },

    async pull(taskId: unknown): Promise<RemoteTaskPullIpcResult> {
      try {
        const task = reviewable(taskId)
        const project = deps.project(task.project)
        return await serial(project, async () => {
          // 用户看 diff 时取回过就用那一份（拉回的正是看过的那份）；没取回过先取
          const tip = await localTaskTip(project, task) ?? await fetch(project, nodeOf(task), task)
          const result = await pull(project, task, tip)
          // 记账失败不改结论：工作区已经改了
          if (result.ok) try { deps.service.markPulled(task.taskId) } catch { /* 账本写不进去：界面仍按这次的结果显示 */ }
          return result
        })
      } catch (e) { return fail(e) }
    },

    /** 远端删工作树与分支、本机标记已丢弃，再删本机的取回引用（项目目录没了就算了）。 */
    async discard(taskId: unknown): Promise<RemoteTaskPlainResult> {
      try {
        const task = taskOf(taskId)
        await deps.service.discard(task.taskId)
        let project: string | undefined
        try { project = deps.project(task.project) } catch { /* 项目不在了：没有本机引用可删 */ }
        if (project) { const root = project; await serial(root, () => deleteTaskRef(root, task)).catch(() => {}) }
        return { ok: true }
      } catch (e) { return fail(e) }
    },
  }
}
