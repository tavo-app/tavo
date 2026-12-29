// 远程 AI 子任务卡（云执行机器库第二期 Task 8）：认出这一行工具调用是不是一次成功的 remote_task_start，卡上要的字段。
// 纯判断（零依赖、可单测），照 assistant/assistantFileOf.ts 的做法：没成功的不画卡，照旧留在工具摘要里，失败要看得见。
// 只认宿主自己那个 server（同 isOwnRemoteTaskToolName）；omp 的 ACP 更新里没有工具名，那时只认「结果长得就是 remote_task_start 的回执」。
// 即便回执被伪造，卡上的动作只带 taskId 走 window.api.cloudTasks，任务、机器、项目路径一律由主进程从账本取，伪造不出越界操作。
// 返回字段对齐主进程 main/agentChat/remoteTaskTools.ts 的 remote_task_start 返回值，改字段两边一起改。
import { REMOTE_CLIS, type RemoteCli, type RemoteTaskState } from '../../../../shared/cloudTasks.ts'

export interface RemoteTaskRef {
  taskId: string
  /** 机器 id（界面按机器库换成显示名） */
  machine: string
  branch: string
  state: RemoteTaskState
  /** 来自工具入参（账本里有就以账本为准） */
  title?: string
  cli?: RemoteCli
  folderCreated?: string
}

interface ExecLike { tool?: { server?: string; name: string }; state?: string; output?: string; detail?: string }

const TASK_ID = /^[0-9a-f]{32}$/
const MACHINE_ID = /^[a-z0-9][a-z0-9-]{0,62}$/
const BRANCH = /^tavo\/[a-z0-9-]{1,40}$/
const STATES: readonly RemoteTaskState[] = ['starting', 'running', 'completed', 'failed', 'cancelled']

/** 工具结果 JSON（可能包在 MCP 的 content 里）；认不出返回 null */
export function toolResultJson(output: string | undefined): Record<string, unknown> | null {
  if (!output) return null
  try {
    let v: unknown = JSON.parse(output)
    if (v && typeof v === 'object' && Array.isArray((v as { content?: unknown }).content)) {
      const text = ((v as { content: { text?: unknown }[] }).content.find((c) => typeof c?.text === 'string')?.text) as string | undefined
      v = text === undefined ? null : JSON.parse(text)
    }
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null
  } catch { return null }
}

export type RemoteToolName = 'remote_task_start' | 'remote_task_status' | 'remote_task_cancel'
/** 宿主自己的远程子任务工具：Codex / omp 报 `{server:'eas-term', name}`，Claude 只给全名 `mcp__eas-term__remote_task_*`。 */
export function remoteToolOf(e: Pick<ExecLike, 'tool'>): RemoteToolName | null {
  const tool = e.tool
  if (!tool) return null
  const bare = tool.server === 'eas-term' ? tool.name : tool.server === undefined ? /^mcp__eas-term__(remote_task_(?:start|status|cancel))$/.exec(tool.name)?.[1] : undefined
  return bare === 'remote_task_start' || bare === 'remote_task_status' || bare === 'remote_task_cancel' ? bare : null
}

export function remoteTaskOf(e: ExecLike): RemoteTaskRef | null {
  if (e.state !== 'ok') return null
  if (e.tool && remoteToolOf(e) !== 'remote_task_start') return null
  const r = toolResultJson(e.output)
  if (!r) return null
  const { taskId, machine, branch, state } = r
  if (typeof taskId !== 'string' || !TASK_ID.test(taskId) || typeof machine !== 'string' || !MACHINE_ID.test(machine)) return null
  if (typeof branch !== 'string' || !BRANCH.test(branch) || !STATES.includes(state as RemoteTaskState)) return null
  const input = toolResultJson(e.detail)
  const title = typeof input?.title === 'string' && input.title ? input.title : undefined
  const cli = REMOTE_CLIS.find((c) => c === input?.cli)
  const f = r.folderCreated
  const folderCreated = typeof f === 'string' && f.length > 0 && f.length <= 512 && !/[\x00-\x1f]/.test(f) ? f : undefined
  return { taskId, machine, branch, state: state as RemoteTaskState, ...(title ? { title } : {}), ...(cli ? { cli } : {}), ...(folderCreated ? { folderCreated } : {}) }
}
