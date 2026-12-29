// 审批卡上那一行「按真值说话」（首启 B 期任务 7）：Claude 自己报的权限模式（view.permissionMode）→ 说哪一句。
//   · default / manual：正常，不说（2.1.302 起 -p 默认是 manual；2.1.332 实测 init 仍报 default）
//   · acceptEdits 且是本对话审批卡设的（主进程标的 setHere）→「你在这段对话里已允许改文件」
//   · 其余（auto / bypassPermissions / dontAsk / plan、不是本卡设的 acceptEdits）→「你在 Claude 里设的是 {mode}，以那边为准」，模式名原样不翻
import type { ChatView } from '../../../../shared/chatReduce.ts'

export type ApprovalModeLine = { key: 'chat.approval.modeEditsAllowed' } | { key: 'chat.approval.modeNote'; mode: string }

const QUIET = new Set(['default', 'manual'])

export function approvalModeLine(pm: ChatView['permissionMode']): ApprovalModeLine | null {
  if (!pm || !pm.mode || QUIET.has(pm.mode)) return null
  if (pm.mode === 'acceptEdits' && pm.setHere) return { key: 'chat.approval.modeEditsAllowed' }
  return { key: 'chat.approval.modeNote', mode: pm.mode }
}
