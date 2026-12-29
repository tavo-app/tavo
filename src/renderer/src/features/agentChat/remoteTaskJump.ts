// 从「运行中」（侧栏 / 画布项目菜单 / 灵动岛）跳到对话里那张远程子任务卡（云执行机器库第二期 Task 9）。三处入口都走这一个函数。
//   1. 派活的对话开着：用现成的「跳到对话」（focus = focusTerminal：切空间、切视图、对准节点 / 激活标签）把它摆到眼前；
//   2. 对话已经关了：按它的 conversationId（= 会话的 resumeId）从这个项目的历史里重新打开（reopen = 侧栏点历史行的同一条路，remoteTaskOpen.ts）；
//   3. 都不行：一句人话说「那个对话已经关了」（closed），不能点了没反应。
// 1、2 成功后记一笔待跳并发事件，让那张卡把自己带进对话列表的视口；卡可能这时还没挂上（对话刚被切出来 / 刚重开），
// 卡挂上时取一次（PENDING_JUMP_MS 内有效、只取一次）。按 taskId 认卡：一次 remote_task_start（sessionId + toolCallId）恰好对应一个 taskId。
// 依赖全部注入（不碰 window / store），可单测；接线在 remoteTaskOpen.ts。

export interface RemoteTaskJumpTarget { taskId: string; sessionId: string; toolCallId: string; conversationId: string; project: string }
export type RemoteTaskJumpEvent = Pick<RemoteTaskJumpTarget, 'taskId' | 'sessionId' | 'toolCallId'>
export interface RemoteJumpDeps {
  /** 对话开着就跳过去并回 true；定位不到回 false */
  focus: (sessionId: string) => boolean
  /** 这个会话号现在挂在哪条原生对话上（面板的 resumeId）；没有面板回 undefined。
   *  会话号 ac-N 每次启动重数：重启后任务里存的旧会话号可能正好是另一条开着的对话，只认续的是同一条对话的面板。 */
  resumeOf: (sessionId: string) => string | undefined
  /** 从历史里重开这个对话；找不到 / 打不开回 false（抛错同 false） */
  reopen: (t: RemoteTaskJumpTarget) => Promise<boolean>
  /** 对话找不到了：一句话告诉用户 */
  closed: () => void
  now?: () => number
}

/** 待跳有效期：切空间 / 切视图 / 挂对话列表通常在几百毫秒内，给足 4 秒 */
export const PENDING_JUMP_MS = 4000

const listeners = new Set<(t: RemoteTaskJumpEvent) => void>()
let pending: { taskId: string; at: number } | null = null

export function onRemoteTaskJump(cb: (t: RemoteTaskJumpEvent) => void): () => void {
  listeners.add(cb)
  return () => { listeners.delete(cb) }
}

function arm(t: RemoteTaskJumpTarget, now: number): void {
  pending = { taskId: t.taskId, at: now }
  const ev = { taskId: t.taskId, sessionId: t.sessionId, toolCallId: t.toolCallId }
  for (const l of [...listeners]) l(ev)
}

export async function jumpToRemoteTask(t: RemoteTaskJumpTarget, deps: RemoteJumpDeps): Promise<'focused' | 'reopened' | 'closed'> {
  const now = deps.now ?? Date.now
  // 会话号对得上、而且那个面板续的确实是这条对话才聚焦；否则（重启后会话号换人了 / 没这个面板）走按对话重开（final-fix 2）
  if (deps.resumeOf(t.sessionId) === t.conversationId && deps.focus(t.sessionId)) { arm(t, now()); return 'focused' }
  let ok = false
  try { ok = await deps.reopen(t) } catch { ok = false }
  if (ok) { arm(t, now()); return 'reopened' }
  deps.closed()
  return 'closed'
}

/** 这张卡（taskId）挂上时问一次：是不是刚有人要跳到我。是就消费掉 */
export function takePendingRemoteJump(taskId: string, now = Date.now()): boolean {
  if (!pending || pending.taskId !== taskId) return false
  const fresh = now - pending.at <= PENDING_JUMP_MS
  pending = null
  return fresh
}
