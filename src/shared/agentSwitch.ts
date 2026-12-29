// 换 agent 的请求结果（主进程 agentChat/switchAgent.ts ↔ 渲染层）。文案由渲染层按 reason 查词典 `chat.switch.no.<reason>`。
import { HAS_SANDBOX, type SwitchCli } from './agentIds.ts'

export const SWITCH_REASONS = [
  'off', 'kind', 'same', 'role', 'cloud', 'switching', 'busy', 'waiting', 'background', 'crew',
  'missing', 'login', 'account', 'readonly', 'history', 'record', 'timeout', 'closed', 'failed', 'unsaved'
] as const
export type SwitchReason = (typeof SWITCH_REASONS)[number]
/** unsaved：消息已经发出、可能已开始执行，但没能记下来，所以没换成 */
export type SwitchResult = { ok: true; sessionId: string } | { ok: false; reason: SwitchReason; error?: string }

export type SandboxPlan = { ok: true; sandbox: string | undefined } | { ok: false }
/** 权限不对等，不假装一样：
 *  · 换回用过的那家 → 照它原来的
 *  · 第一次换到 Codex → 最高「可改工作区」（Codex 不逐次询问，完全放开不自动带过去）
 *  · 第一次从只读的 Codex 换到 Claude → 拒（Claude 没有等价的只读档） */
export function sandboxFor(target: SwitchCli, i: { requested?: string | null; from?: string | null; used?: { sandbox: string | null } | null }): SandboxPlan {
  if (!HAS_SANDBOX[target]) return !i.used && i.from === 'read-only' ? { ok: false } : { ok: true, sandbox: undefined }
  if (i.used?.sandbox) return { ok: true, sandbox: i.used.sandbox }
  return { ok: true, sandbox: i.requested === 'read-only' ? 'read-only' : 'workspace-write' }
}
