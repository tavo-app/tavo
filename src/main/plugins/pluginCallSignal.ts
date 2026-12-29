// 「这条对话正在调某个插件的工具」（2026-10-19）：宿主网关转发插件工具调用的前后，经这里给调用方那条对话推 plugin.call。
// 为什么要它：徽标「正在调用」的状态点原先只靠 exec 事件里的工具名认插件——Claude 的 mcp__server__tool、Codex 的 server 都够用，
// 但 omp 的 ACP tool_call 不带工具名（omp 拿模型填的 __intent 当标题，实测出过「0」），认不出。网关本来就知道是哪个会话（会话租约）、
// 哪个插件，由它报最准。会话层（session.ts）启动时注册 emitter；没注册 / 会话已关就什么都不做——这只是界面提示，绝不影响调用本身。
// 每次调用一个 callId：用户点停后旧调用的 active:false 可能晚到（网关要等插件回包或超时），归约器按 callId 认，晚到的不会把下一轮
// 同一插件的新调用一起熄掉（审查 2026-10-19）。零 electron，可单测。
import { randomUUID } from 'node:crypto'
import type { ChatEvent } from '../../shared/agentChat.ts'

type Emitter = (sessionId: string, e: ChatEvent) => boolean
let emitter: Emitter | null = null
export function setPluginCallEmitter(fn: Emitter | null): void { emitter = fn }

export function signalPluginCall(sessionId: string | undefined, pluginId: string, callId: string, active: boolean): void {
  if (!sessionId || !emitter) return
  try { emitter(sessionId, { k: 'plugin.call', id: pluginId, callId, active }) } catch { /* 界面提示出错不能影响插件调用 */ }
}

/** 包住一次插件工具调用：开始报 active:true，结束（成功、isError、抛错都算）报 active:false，同一个 callId。fn 的结果 / 异常原样传出 */
export async function withPluginCallSignal<T>(sessionId: string | undefined, pluginId: string, fn: () => Promise<T>): Promise<T> {
  const callId = randomUUID()
  signalPluginCall(sessionId, pluginId, callId, true)
  try { return await fn() } finally { signalPluginCall(sessionId, pluginId, callId, false) }
}
