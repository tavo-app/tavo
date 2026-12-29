import { CloudError, type CloudErrorCode } from './cloudExecution.ts'

/** 远程 AI 子任务的共享类型（第二期）。不依赖 Electron / 文件系统 / 网络。 */
export type RemoteCli = 'claude' | 'codex'
export const REMOTE_CLIS: readonly RemoteCli[] = ['claude', 'codex']
/** worktree = 只在工作树里；open = 放开。 */
export type AiPermission = 'worktree' | 'open'

export type RemoteTaskState = 'starting' | 'running' | 'completed' | 'failed' | 'cancelled'
/** abandoned = 本机删机器时放弃的（只记在本机账本，runner 不会报这个） */
export type RemoteTaskError = 'cli-missing' | 'cli-signed-out' | 'cli-failed' | 'timeout' | 'interrupted' | 'capacity' | 'branch-exists' | 'abandoned'
export interface RemoteTaskResult {
  summary: string
  changedFiles: string[]
  diffStat: { files: number; insertions: number; deletions: number }
  exitCode: number | null
  error?: RemoteTaskError
}
export interface RemoteTask {
  /** 32 位十六进制 */
  taskId: string
  machineId: string
  project: string
  sessionId: string
  conversationId: string
  toolCallId: string
  title: string
  cli: RemoteCli
  /** tavo/<短名> */
  branch: string
  /** 40 或 64 位十六进制提交 */
  base: string
  state: RemoteTaskState
  startedAt: number
  endedAt?: number
  tail: string[]
  result?: RemoteTaskResult
  pulled?: { at: number }
  discarded?: boolean
}

/** 拉回本机的结果：dirty = 涉及的文件本机相对基线已有改动；conflict = 改动应用不上。拒绝时本机工作区一个字节不动。 */
export type RemoteTaskPullRefusal = 'dirty' | 'conflict' | 'restore-failed'
/** restore-failed = 写到一半失败、照基线写回时有文件没写回去：这时工作区**不是**原样，files 是没写回的那些。
 *  界面文案键 `cloud.task.pullRefused.<reason>`（中英同批）。 */
export type RemoteTaskPullResult = { ok: true; files: string[] } | { ok: false; reason: RemoteTaskPullRefusal; files: string[] }
type IpcFail = { ok: false; error: CloudErrorCode }
/** window.api.cloudTasks 的返回（入参只有 taskId，路径一律由主进程从账本 / 机器档案取）。 */
export type RemoteTaskListResult = { tasks: RemoteTask[]; corrupt: boolean }
/** 取回：tip / base 给 diff 视图（git:commitDiff 的 commit / base），project 是账本里的本机项目根。 */
export type RemoteTaskFetchResult = { ok: true; tip: string; base: string; project: string; files: string[] } | IpcFail
export type RemoteTaskLogResult = { ok: true; text: string; next: number; done: boolean } | IpcFail
export type RemoteTaskPullIpcResult = RemoteTaskPullResult | IpcFail
export type RemoteTaskCancelResult = { ok: true; task: RemoteTask } | IpcFail
export type RemoteTaskPlainResult = { ok: true } | IpcFail

/** 宿主自己的远程子任务工具；必须精确到宿主那个 server（同 isOwnCloudExecutionToolName）。 */
export const isOwnRemoteTaskToolName = (name: unknown): boolean => typeof name === 'string' && /^mcp__eas-term__remote_task_(start|status|cancel)$/.test(name)

/** 只在云轮次（本会话 cloudExecution().enabled）才列给模型的工作台工具：隔离命令 execution_* 与远程 AI 子任务 remote_task_*。
 *  mcpBridge 的 tools/list 过滤只用这一份判据（cloudMachineTurn.test.ts 钉着），别再各写一份前缀。 */
export const isCloudTurnToolName = (name: string): boolean => name.startsWith('execution_') || name.startsWith('remote_task_')

const PROMPT_MAX_BYTES = 32768
const TITLE_MAX = 80
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const protocol = (): never => { throw new CloudError('protocol') }

export function parseRemoteTaskStart(raw: unknown): { machine?: string; cli: RemoteCli; prompt: string; title: string } {
  if (!isObj(raw)) return protocol()
  const { machine, cli, prompt, title } = raw
  if (cli !== 'claude' && cli !== 'codex') return protocol()
  // NUL 当场拒（runner 也拒，但那边回的是 rejected → 界面读成「runner 没装好」，误导）
  if (typeof prompt !== 'string' || !prompt || prompt.includes('\0') || Buffer.byteLength(prompt, 'utf8') > PROMPT_MAX_BYTES) return protocol()
  if (typeof title !== 'string' || !title || [...title].length > TITLE_MAX) return protocol()
  if (machine !== undefined && (typeof machine !== 'string' || !machine || machine.length > 80)) return protocol()
  return machine === undefined ? { cli, prompt, title } : { machine, cli, prompt, title }
}

/** 分支短名：[a-z0-9-]，≤ 40，空则 task；撞名加 -2、-3…（后缀算进 40 内）。 */
export function taskShortName(title: string, taken: ReadonlySet<string>): string {
  const base = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'task'
  if (!taken.has(base)) return base
  for (let n = 2; ; n++) {
    const suffix = `-${n}`
    const candidate = base.slice(0, 40 - suffix.length).replace(/-+$/, '') + suffix
    if (!taken.has(candidate)) return candidate
  }
}
