// 待处理审批的登记表——不是「缝合器」。
// 背景（2026-08-14 实测证伪见 task-3 brief）：原计划假设审批信息分两路到达、按
// tool_use_id 缝合；实测流里的 hook 事件只有 hook_id，hook 脚本那一路才有
// tool_use_id，两路没有共同的关联键，缝不了。
//
// 所以这里只有一个输入源：hook 脚本回调的 HookPayload。
// - approval.request 只从 fromHook() 产生，approvalId 取 tool_use_id
// - approval.resolved 在我们自己调用 resolve() 回传决定时产生——我们知道回了
//   什么，不需要、也没有办法从流里读
// - Claude 流里的 PreToolUse hook 事件（system:hook_started / hook_response）
//   不经过这个模块，在 claudeEvents.ts 里就已经当噪音丢弃

import path from 'node:path'
import type { ChatEvent } from '../../shared/agentChat.ts'
import { headCut } from '../../shared/textCut.ts'

export interface HookPayload {
  session_id: string
  cwd: string
  tool_name: string
  tool_input: unknown
  tool_use_id: string
  /** Eas-Term 自己的会话标记（=spawn 时注入的 EAS_AGENT_CHAT_SESSION），由 hook 脚本
   *  附加在 Claude 原生 payload 之外，不是 Claude 协议的一部分。session.ts 用它直接点名
   *  找到会话，不必再靠 session_id 反查 resumeId（2026-08-14 全分支评审 C1 ①：那条路径
   *  在 session.ready 事件把 resumeId 落进 SessionRecord 之前会找不到会话）。
   *  本文件的 fromHook() 不使用这个字段——它只关心 tool_use_id/tool_name/tool_input/cwd。 */
  eas_session_id?: string
}

interface PendingApproval {
  kind: 'exec' | 'patch' | 'tool'
  title: string
  detail: string
  cwd: string
}

export interface ApprovalRegistry {
  /** 喂一条 hook payload。已登记过的 tool_use_id 返回空数组（不重复弹卡片）。 */
  fromHook(p: HookPayload): ChatEvent[]
  /** 审批工具 permission_prompt 那一路（首启 B 期任务 5，permissionPrompt.ts）：approvalId 由主进程生成（不是 tool_use_id）。
   *  额外产出 canPersist（只有改文件类为真 → 卡上出第三颗按钮）与 fullText（「查看详情」给的原文）。已登记过的 id 返回空数组 */
  fromPrompt(p: { approvalId: string; toolName: string; input: unknown; cwd: string }): ChatEvent[]
  /** 回传决定。不在表里的 approvalId 返回空数组、不抛。scope 给了才带进事件（审批工具那一路） */
  resolve(approvalId: string, decision: 'allow' | 'deny', scope?: 'once' | 'session-edits'): ChatEvent[]
  pendingCount(): number
  /** 这个 id 是不是 hook 这条路登记、还在等的（ACP 那路的审批不进这张表） */
  has(approvalId: string): boolean
}

const PATCH_TOOLS = new Set(['Write', 'Edit', 'NotebookEdit'])

export function createApprovalRegistry(): ApprovalRegistry {
  const pending = new Map<string, PendingApproval>()

  function fromHook(p: HookPayload): ChatEvent[] {
    if (!p || typeof p !== 'object') return []
    const approvalId = p.tool_use_id
    if (typeof approvalId !== 'string' || !approvalId) return []
    if (pending.has(approvalId)) return []

    const kind = kindOf(p.tool_name)
    const title = titleOf(kind, p.tool_name, p.tool_input)
    const detail = safeStringify(p.tool_input)
    const cwd = typeof p.cwd === 'string' ? p.cwd : ''

    pending.set(approvalId, { kind, title, detail, cwd })
    return [{ k: 'approval.request', approvalId, kind, title, detail, cwd }]
  }

  function fromPrompt(p: { approvalId: string; toolName: string; input: unknown; cwd: string }): ChatEvent[] {
    if (!p || typeof p.approvalId !== 'string' || !p.approvalId || pending.has(p.approvalId)) return []
    const kind = kindOf(p.toolName)
    const title = titleOf(kind, p.toolName, p.input)
    const detail = safeStringify(p.input)
    const cwd = typeof p.cwd === 'string' ? p.cwd : ''
    pending.set(p.approvalId, { kind, title, detail, cwd })
    const full = fullTextOf(kind, p.input)
    return [{
      k: 'approval.request', approvalId: p.approvalId, kind, title, detail, cwd,
      ...(canPersistTool(p.toolName) ? { canPersist: true } : {}),
      ...(full ? { fullText: full } : {})
    }]
  }

  function resolve(approvalId: string, decision: 'allow' | 'deny', scope?: 'once' | 'session-edits'): ChatEvent[] {
    if (typeof approvalId !== 'string' || !approvalId) return []
    if (!pending.has(approvalId)) return []
    pending.delete(approvalId)
    return [{ k: 'approval.resolved', approvalId, decision, ...(scope ? { scope } : {}) }]
  }

  function pendingCount(): number {
    return pending.size
  }

  return { fromHook, fromPrompt, resolve, pendingCount, has: (id) => pending.has(id) }
}

// ---- 纯函数小工具 ----

/** 「这段对话里改文件都不用再问」只给 kindOf 为 patch 的工具（permissionPrompt.ts 敲定时也按它认 session-edits） */
export function canPersistTool(toolName: unknown): boolean {
  return kindOf(toolName) === 'patch'
}

/** 「查看详情」的原文：命令给全文（标题只截 60 字），改文件给完整路径；别的工具不给（退回 detail 的 JSON） */
function fullTextOf(kind: 'exec' | 'patch' | 'tool', input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>
  if (kind === 'exec') return typeof i.command === 'string' ? i.command : ''
  if (kind === 'patch') return typeof i.file_path === 'string' ? i.file_path : (typeof i.notebook_path === 'string' ? i.notebook_path : '')
  return ''
}

function kindOf(toolName: unknown): 'exec' | 'patch' | 'tool' {
  if (toolName === 'Bash') return 'exec'
  if (typeof toolName === 'string' && PATCH_TOOLS.has(toolName)) return 'patch'
  return 'tool'
}

function titleOf(kind: 'exec' | 'patch' | 'tool', toolName: unknown, toolInput: unknown): string {
  const i = (toolInput ?? {}) as Record<string, unknown>
  switch (kind) {
    case 'exec':
      return `运行 ${commandPreview(i.command)}`
    case 'patch':
      return `修改 ${baseNameOf(i.file_path)}`
    default:
      return typeof toolName === 'string' ? toolName : ''
  }
}

function commandPreview(command: unknown): string {
  // headCut：切点落在一对表情中间就少取一个码元（标题会进手机的「在等你」提示，半个表情让 iOS 把整份回包判坏，终审 F4 / R39）
  return typeof command === 'string' ? headCut(command, 60) : ''
}

function baseNameOf(filePath: unknown): string {
  return typeof filePath === 'string' && filePath.length > 0 ? path.basename(filePath) : ''
}

function safeStringify(v: unknown): string {
  try {
    return JSON.stringify(v ?? {})
  } catch {
    return String(v)
  }
}
