// 手机在电脑渲染层里「起 / 切」助理对话的纯逻辑（2026-11-03，P-A）。store / IPC 的部分在 provider.ts，这里只拼参数、清洗输入，单测直接跑。
// 起会话的启动参数很多（选 CLI、守卫、沙箱……），**不在主进程重写**：渲染层照 provider.startSession 的做法起，这里只管助理特有的那几项。

import type { AgentChatStartParams } from '../../../../shared/agentChat'
import { mentionLabelsOf, type MentionChat, type MentionRef, type MentionStatus } from '../../../../shared/assistantMention.ts'

export interface AssistantLeafLite { leafId: string; key?: string; incognito: boolean }

const SAFE_KEY = /^[A-Za-z0-9_-]{1,120}$/

/** 助理会话的 start 参数里属于「助理」的部分 + 通用部分（cli / 守卫 / 模型）。
 *  attachKey = 助理叶子 id（同电脑 AgentChatView：助理没有画布节点，nodeRef 为空时取 leafId）——没有它手机传图片 / 文件会 409；
 *  没有 agentNodeId（助理不是画布节点）。手机不起无痕助理。 */
export function buildAssistantStart(i: {
  root: string
  message: string
  leaf: AssistantLeafLite
  cli: string
  guards: Partial<AgentChatStartParams>
  launch?: { model?: string; effort?: string }
  resumeId?: string
  /** 电脑核对过的点名项（主进程在 asstStart 里用渲染层目录重算的）；主进程 start 时再清洗、登记短码与授权、拼点名块 */
  mentions?: MentionRef[]
}): AgentChatStartParams {
  if (i.leaf.incognito) throw new Error('phone never starts an incognito assistant chat')
  return {
    cwd: i.root,
    message: i.message,
    agentLeafId: i.leaf.leafId,
    attachKey: i.leaf.leafId,
    cli: i.cli,
    ...i.guards,
    origin: 'assistant',
    ...(i.launch?.model ? { model: i.launch.model } : {}),
    ...(i.launch?.effort ? { effort: i.launch.effort } : {}),
    owner: 'assistant',
    assistantIncognito: false,
    ...(i.leaf.key ? { assistantChatKey: i.leaf.key } : {}),
    ...(i.resumeId ? { resumeId: i.resumeId } : {}),
    ...(i.mentions?.length ? { mentions: i.mentions } : {})
  }
}

export interface PhoneMentionItem {
  nodeId: string; label: string; name: string; status: MentionStatus
  projectId?: string; projectName?: string; space?: string; spaceId?: string; cli?: string; ask?: string; lastAt?: number
}

/** 手机 @ 点名候选：电脑画布上的 AI 对话目录里只取手机要的字段（**没有项目路径 / 会话 id / 历史键 / 叶子 id**），带唯一标签（同名对话自动补成唯一） */
export function phoneMentionItems(chats: readonly MentionChat[]): PhoneMentionItem[] {
  const labels = mentionLabelsOf(chats)
  return chats.map((c) => ({
    nodeId: c.nodeId, label: labels.get(c.nodeId) ?? c.name, name: c.name, status: c.status,
    ...(c.projectId ? { projectId: c.projectId } : {}), ...(c.projectName ? { projectName: c.projectName } : {}),
    ...(c.space ? { space: c.space } : {}), ...(c.spaceId ? { spaceId: c.spaceId } : {}),
    ...(c.cli ? { cli: c.cli } : {}), ...(c.ask ? { ask: c.ask } : {}), ...(c.lastAt !== undefined ? { lastAt: c.lastAt } : {})
  }))
}

export type AssistantSwitch = { fresh: true; incognito: false } | { ensure: true; incognito: false } | { open: { key: string; resumeId?: string; resumeCli?: string }; incognito: false }

/** 主进程转来的切换请求 → ensureAssistantChat 的参数。形状不对 = null；**强制非无痕**（当前是无痕时「新开」也不能开成无痕） */
export function assistantSwitchArg(raw: unknown): AssistantSwitch | null {
  const o = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : null
  if (!o) return null
  if (o.fresh === true) return { fresh: true, incognito: false }
  if (o.ensure === true) return { ensure: true, incognito: false }
  const op = typeof o.open === 'object' && o.open !== null ? (o.open as Record<string, unknown>) : null
  if (!op || typeof op.key !== 'string' || !SAFE_KEY.test(op.key)) return null
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v && v.length <= 200 ? v : undefined)
  const resumeId = str(op.resumeId), resumeCli = str(op.resumeCli)
  return { open: { key: op.key, ...(resumeId ? { resumeId } : {}), ...(resumeCli ? { resumeCli } : {}) }, incognito: false }
}
