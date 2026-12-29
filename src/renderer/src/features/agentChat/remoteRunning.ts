// 在跑的远程 AI 子任务进「运行中」（云执行机器库第二期 Task 9）：分屏侧栏的运行中分组、画布项目菜单的「运行中 (n)」、灵动岛的运行列表共用这一份投影。
// 纯函数、零运行时依赖（只引类型与 CLI 名），可单测；数据来自 useRemoteTasks.ts 的共享缓存（useRunningRemoteTasks）。
//
// 几条定下的：
//   · 远程子任务不是会话（没有 pty / 标签），在列表里是自己的一种行，不塞进会话分组；点它 = 跳到对话里那张子任务卡（remoteTaskJump.ts）。
//   · 只认 starting / running 且没丢弃的；结束了就从「运行中」消失，结果留在对话里那张卡上。
//   · 行上只有标题、机器名、CLI、开始时间——**不带任何日志内容**（tail / summary 不出卡片，全局约束「远程日志只进子任务卡与本机日志文件」）。
import type { RemoteCli, RemoteTask } from '../../../../shared/cloudTasks.ts'
import type { IslandRunning } from '../../../../shared/types/islandTypes.ts'
import { CLI_LABEL } from '../workspace/cloudMachinesModel.ts'
import { baseName } from '../../../../shared/baseName.ts'

export interface RemoteRunningRow {
  taskId: string
  /** 派活的那个 AI 对话（= 渲染层 agent 面板的 sessionId，也是 focusTerminal 认的 id） */
  sessionId: string
  toolCallId: string
  /** 派活那段对话的 resumeId：对话关了时按它从历史里重开（remoteTaskOpen.ts） */
  conversationId: string
  /** 本机项目根（账本里的） */
  project: string
  title: string
  /** 机器 id（显示时按机器库换成名字） */
  machine: string
  cli: RemoteCli
  /** 本机项目 id；不认得这个项目路径时为 null（只有 keepUnknown 才会留下） */
  projectId: string | null
  projectName: string
  startedAt: number
}

const norm = (p: string): string => p.replaceAll('\\', '/').replace(/\/+$/, '')

export function isRunningRemoteTask(t: RemoteTask): boolean {
  return (t.state === 'starting' || t.state === 'running') && !t.discarded
}

/** 在跑的远程子任务 → 行（按开始时间先后）。keepUnknown：项目不在给的列表里也留（灵动岛看全部项目；侧栏只看当前空间） */
export function remoteRunningRows(
  tasks: Iterable<RemoteTask>, projects: readonly { id: string; name: string; path: string }[], opts: { keepUnknown?: boolean } = {}
): RemoteRunningRow[] {
  const byPath = new Map(projects.map((p) => [norm(p.path), p]))
  const rows: RemoteRunningRow[] = []
  for (const t of tasks) {
    if (!isRunningRemoteTask(t)) continue
    const p = byPath.get(norm(t.project))
    if (!p && !opts.keepUnknown) continue
    rows.push({
      taskId: t.taskId, sessionId: t.sessionId, toolCallId: t.toolCallId, conversationId: t.conversationId, project: t.project, title: t.title, machine: t.machineId, cli: t.cli,
      projectId: p?.id ?? null, projectName: p?.name ?? baseName(t.project), startedAt: t.startedAt,
    })
  }
  return rows.sort((a, b) => a.startedAt - b.startedAt)
}

/** 灵动岛运行列表里远程子任务的 key 前缀（本机那些 key 是 ptyId，不会以它开头） */
export const REMOTE_KEY_PREFIX = 'remote:'
export function remoteTaskIdOfKey(key: string): string | null {
  return key.startsWith(REMOTE_KEY_PREFIX) && key.length > REMOTE_KEY_PREFIX.length ? key.slice(REMOTE_KEY_PREFIX.length) : null
}

/** 行 → 灵动岛的运行条目。term = 子任务标题，goal（第二行）=「<机器名> · <CLI>」（sub 由调用方用词条拼） */
export function remoteIslandRunning(
  rows: readonly RemoteRunningRow[], machineName: (id: string) => string, sub: (machine: string, cli: string) => string
): IslandRunning[] {
  return rows.map((r) => {
    const machine = machineName(r.machine)
    return {
      key: REMOTE_KEY_PREFIX + r.taskId,
      project: r.projectName,
      projectName: r.projectName,
      term: r.title,
      goal: sub(machine, CLI_LABEL[r.cli]),
      harness: r.cli,
      startedAt: r.startedAt,
      remote: { machine, cli: r.cli, taskId: r.taskId },
    }
  })
}
