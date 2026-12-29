// 远程 AI 子任务的三个工作台工具（云执行机器库第二期 Task 5）：remote_task_start / status / cancel 的执行体。
// session.ts 的 callRemoteTaskFromBridge 只做会话校验（同 callCloudToolFromBridge：受理的 CLI、正在跑、有原生对话、不是 owner 会话）
// 然后把会话身份与几样依赖交进来——session.ts 只减不增（check-session-size），逻辑放这里。不引 electron，node --test 直接跑。
//
// 几条不能改回去的：
//   · 身份只认宿主给的 sessionId / conversationId / toolCallId（租约解析 + 宿主派生的调用 id），参数里不收任何身份。
//   · status / cancel 只看本条原生对话（conversationId）派出的任务，向账本也按 conversationId 问：会话号 ac-N 每次启动重数，
//     按会话号问的话重启后看不到、停不了自己的，还会撞上别人的（整支终审 final-fix 1）。
//   · 同意卡的回应 → Task 4 的 'agree' | 'decline' | 'unshown'：只有确认卡点了「同意」（accepted:true）才算 agree；作废 / 到点没答 = decline。
import { CloudError, type CloudTurn } from '../../shared/cloudExecution.ts'
import type { RemoteTask } from '../../shared/cloudTasks.ts'
import type { CardAnswer, CardSpec } from '../../shared/chatCard.ts'
import type { RemoteTaskService } from '../cloudExecution/remoteTasks.ts'

/** 同意卡最多等这么久（网关长等待 10 分钟，留出推基线与开工的时间）；到点没答按没同意，卡标过期。 */
export const REMOTE_TASK_CONSENT_WAIT_MS = 5 * 60_000
const TASK_ID_RE = /^[0-9a-f]{32}$/

export interface RemoteTaskToolDeps {
  sessionId: string
  conversationId: string
  /** 宿主派生的调用 id（mcpBridge 按租约 + 连接 + callId 哈希，64 位十六进制）；只有 start 要 */
  toolCallId?: string
  /** 本轮（同 run() 的归属校验，不是云轮次就 policy）；只有 start 才取 */
  turn: () => CloudTurn
  tasks: Pick<RemoteTaskService, 'start' | 'status' | 'cancel'>
  /** 摆一张卡等回应（session.ts 的 askChatCard） */
  ask: (spec: CardSpec, timeoutMs: number) => Promise<CardAnswer | null | 'unshown'>
}

/** 给 AI 看的子任务：不带账本内部字段（会话号、基线、调用号），尾巴只留最后 5 行。 */
export function remoteTaskView(t: RemoteTask): Record<string, unknown> {
  return {
    taskId: t.taskId, machine: t.machineId, title: t.title, cli: t.cli, branch: t.branch, state: t.state, startedAt: t.startedAt,
    ...(t.endedAt !== undefined ? { endedAt: t.endedAt } : {}), tail: t.tail.slice(-5),
    ...(t.result ? { summary: t.result.summary, changedFiles: t.result.changedFiles, diffStat: t.result.diffStat, exitCode: t.result.exitCode, ...(t.result.error ? { error: t.result.error } : {}) } : {}),
    ...(t.pulled ? { pulled: true } : {}), ...(t.discarded ? { discarded: true } : {}),
  }
}

/** 同意卡的回应 → Task 4 的三态。 */
export function consentOf(answer: CardAnswer | null | 'unshown'): 'agree' | 'decline' | 'unshown' {
  if (answer === 'unshown') return 'unshown'
  return answer && 'accepted' in answer && answer.accepted === true ? 'agree' : 'decline'
}

export async function callRemoteTaskTool(name: string, args: unknown, d: RemoteTaskToolDeps): Promise<unknown> {
  const mine = (t: RemoteTask): boolean => t.conversationId === d.conversationId
  const a = args && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : {}
  // 三个工具都先认本条对话的云轮次（同 execution_* 经 service current()）：常驻进程留着上一轮的工具表，本机轮里照样能调到，不在云轮次就 policy、一次账本调用都不发
  const turn = d.turn()
  if (name === 'remote_task_start') {
    if (!d.toolCallId || !/^[a-f0-9]{64}$/.test(d.toolCallId)) throw new CloudError('protocol')
    const ask = async (spec: CardSpec): Promise<'agree' | 'decline' | 'unshown'> => consentOf(await d.ask(spec, REMOTE_TASK_CONSENT_WAIT_MS))
    const task = await d.tasks.start(turn, { sessionId: d.sessionId, conversationId: d.conversationId, toolCallId: d.toolCallId }, args, ask)
    // folderCreated 同 execution_run：这次派活顺带在那台机器上建了项目文件夹时带上远端路径
    return { taskId: task.taskId, machine: task.machineId, branch: task.branch, state: task.state, ...(task.folderCreated ? { folderCreated: task.folderCreated } : {}) }
  }
  if (name === 'remote_task_status') {
    if (a.taskId !== undefined && (typeof a.taskId !== 'string' || !TASK_ID_RE.test(a.taskId))) throw new CloudError('protocol')
    return { tasks: d.tasks.status(d.conversationId, a.taskId as string | undefined).filter(mine).map(remoteTaskView) }
  }
  if (name === 'remote_task_cancel') {
    if (typeof a.taskId !== 'string' || !TASK_ID_RE.test(a.taskId)) throw new CloudError('protocol')
    if (!d.tasks.status(d.conversationId, a.taskId).some(mine)) throw new CloudError('policy')
    return remoteTaskView(await d.tasks.cancel(d.conversationId, a.taskId))
  }
  throw new CloudError('protocol')
}
