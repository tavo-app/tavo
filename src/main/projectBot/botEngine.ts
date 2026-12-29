// 项目 Bot 的协调引擎认哪几家（零 electron，`native.ts` 把它交给 `createBotRepository` 的 `knownEngine`；单测在 botEngine.test.ts）。
// 只认内置三家（= 无人值守名单 `UNATTENDED_AGENT_IDS` 那一批，P2b 任务 6，评审 S11）：ACP adapter 开关开着时也进注册表，
// 光看 `getAdapter` 就能建出协调引擎是第三方 agent 的 Bot；可 Bot 的文字通道只认 claude / omp，建得出来、用不了。
import { isBuiltinAgentId } from '../../shared/agentIds.ts'

/** 内置三家、且注册表里查得到 adapter（今天的判据）才认；声明表里的 ACP id 与不认识的一律不认 */
export function knownBotEngine(id: string, getAdapter: (id: string) => unknown): boolean {
  return isBuiltinAgentId(id) && getAdapter(id) !== undefined
}
