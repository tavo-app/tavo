// 助理会话的启动参数覆盖（纯函数，单测在 startParams.test.ts）。
// 渲染层自报的 cwd / 权限 / 系统提示 / 插件 / 团队 / 定时身份一律不认，由主进程重算；渲染层只决定「要不要无痕」。

import type { AgentChatStartParams } from '../../shared/agentChat.ts'
import { safeHistoryKey } from '../chatHistory/agentHistoryKey.ts'
import { assistantBounds } from './bounds.ts'
import { assistantContract } from './contract.ts'

/** 已经验过 cli / cwd / message 是字符串的启动参数（session.ts 的 `agentChat:start` 入口先验再用） */
export type StartParamsChecked = Partial<AgentChatStartParams> & { cli: string; cwd: string; message: string }

export function applyAssistantOverrides(raw: StartParamsChecked, ctx: { root: string; index: string; teamBlock?: string }): StartParamsChecked {
  const incognito = raw.assistantIncognito === true
  return {
    ...raw,
    owner: 'assistant',
    assistantIncognito: incognito,
    assistantChatKey: typeof raw.assistantChatKey === 'string' ? safeHistoryKey(raw.assistantChatKey) ?? undefined : undefined,
    cwd: ctx.root,
    roleBounds: assistantBounds({ incognito }),
    roleContract: assistantContract(ctx.index, { incognito, teamBlock: ctx.teamBlock }),
    roleId: undefined,
    role: undefined,
    scheduleRunId: undefined,
    batchId: undefined,
    parentId: undefined,
    teamAssign: undefined,
    pluginIds: undefined,
    pluginId: undefined
  }
}
