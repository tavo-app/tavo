// 「会话文件」的数据与事件：画板产物按轮落盘，界面在会话底部聚成一个目录。
// 一个极小的事件总线（mcpHandler 在渲染层执行工具，AgentChatView 在渲染层吃事件：同进程，不必绕主进程；
// 2026-10-22 起另交一份给主进程那份归约器，单向，只为手机看得到）。
// 纯逻辑 2026-10-22 挪到 src/shared/turnOutputOps.ts（归约器挪到 shared 后要用 addOutput），这里转出给原调用方；本文件还把各轮「新增到画板」的产物聚成会话底部那一份。
export * from '../../../../shared/turnOutputOps.ts'
import type { TurnOutput } from '../../../../shared/turnOutput.ts'
import { addOutput } from '../../../../shared/turnOutputOps.ts'

// ── 事件总线 ─────────────────────────────────────────────────────────────────
type Listener = (o: TurnOutput) => void
const listeners = new Map<string, Set<Listener>>()
/** AgentChatView 按自己的会话 id 订阅；返回取消订阅 */
export function subscribeTurnOutputs(sessionId: string, fn: Listener): () => void {
  let set = listeners.get(sessionId)
  if (!set) listeners.set(sessionId, (set = new Set()))
  set.add(fn)
  return () => { set!.delete(fn); if (!set!.size) listeners.delete(sessionId) }
}
export function emitTurnOutput(sessionId: string | undefined, o: TurnOutput): void {
  if (!sessionId) return
  // 同时交一份给主进程（手机对话同源，2026-10-22）；主进程只收不回推，不会二次进渲染层。
  // node --test 里没有 window；IPC 出任何错都不能挡住下面的本地分发（电脑上的产出图标比手机那份要紧）
  if (typeof window !== 'undefined') { try { window.api.agentChat.noteOutput(sessionId, o) } catch { /* 手机那份缺一条，电脑照常 */ } }
  for (const fn of listeners.get(sessionId) ?? []) fn(o)
}

// 其它字段（execs / team 等）故意不读：不是「放进画板」的就不进底部入口
type ConversationTurn = { outputs?: readonly TurnOutput[] }

/** 整个会话底部「会话文件」的内容：只收 AI 新放进画板的产物（Turn.outputs，来源见 mcpHandler.recordOutput），按路径跨轮归并，最新一次覆盖旧节点信息。
 *  助理 assistant_save_file、团队交付路径、过程里返回的图片都不收（它们在消息流里有自己的卡片 / 缩略图）。 */
export function outputsForConversation<T extends ConversationTurn>(turns: readonly T[]): TurnOutput[] {
  let merged: TurnOutput[] = []
  for (const turn of turns) for (const output of turn.outputs ?? []) merged = addOutput(merged, output)
  return merged
}
