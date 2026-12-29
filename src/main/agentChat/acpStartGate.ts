import type { AcpAgentDecl } from '../../shared/acpAgentDecl.ts'
import { acpDecl } from '../../shared/acpAgents.ts'
import type { AgentChatStartParams } from '../../shared/agentChat.ts'
import { isBuiltinAgentId, sessionAgentIds } from '../../shared/agentIds.ts'
import type { I18nKey } from '../../shared/i18n/index.ts'

export interface AcpStartRefusal {
  key: I18nKey
  /** 拼进词条 `{agent}` 的显示名 */
  agent: string
}

/** 会话主人逐个写明是不是无人值守（true = 定时任务、团队后台成员、个人助理，新 agent 不许）。键和 `AgentChatStartParams['owner']` 的取值
 *  一一对上（`satisfies`：少一个、多一个都过不了 typecheck）—— 以后加新的 owner（比如项目 Bot 引擎），漏了这里 typecheck 就拦（任务 9 复核 ④） */
const OWNER_UNATTENDED = { schedule: true, team: true, assistant: true, bot: true } as const satisfies Record<NonNullable<AgentChatStartParams['owner']>, boolean>
const UNATTENDED_OWNERS: ReadonlySet<string> = new Set(Object.entries(OWNER_UNATTENDED).flatMap(([owner, unattended]) => (unattended ? [owner] : [])))

export function acpStartRefusal(cli: string, owner: string | undefined, enabled: boolean, decls: readonly AcpAgentDecl[]): AcpStartRefusal | null {
  if (typeof cli !== 'string' || isBuiltinAgentId(cli)) return null
  // 来源里混进来的坏条目（null、不是对象）不认，也不许让闸抛错
  const listed = (Array.isArray(decls) ? decls : []).filter((d): d is AcpAgentDecl => typeof d === 'object' && d !== null)
  const decl = listed.find((d) => d.id === cli) ?? acpDecl(cli)
  if (!decl) return null
  const agent = decl.displayName
  if (typeof owner === 'string' && UNATTENDED_OWNERS.has(owner)) return { key: 'errCore.acp.unattended', agent }
  if (!enabled) return { key: 'errCore.acp.disabled', agent }
  if (!(sessionAgentIds(enabled, listed) as readonly string[]).includes(cli)) return { key: 'errCore.acp.unverified', agent }
  return null
}
