// 「acceptEdits 是本对话审批卡设的」（首启 B 期任务 7）。
//
// 用户在审批卡上点「这段对话里改文件都不用再问」→ permissionPrompt.ts 回给 Claude setMode acceptEdits → Claude 从此不再问改文件。
// 审批卡要据此说「你在这段对话里已允许改文件」，而不是「你在 Claude 里设的是 acceptEdits，以那边为准」——
// 这件事只有主进程知道（session.ts 的 live.editsSetHere：敲定时置位、起新 CLI 进程时清掉，acceptEdits 随进程失效），
// 所以由主进程在事件出去之前标上，渲染层只照着说、不猜。
import type { ChatEvent } from '../../shared/agentChat.ts'

// Claude 报了别的模式（用户在 Claude 里切回 default / 换成 auto…）= 本卡设的 acceptEdits 已经不在了：清掉标记，
// 之后哪怕又报 acceptEdits，也不是本卡设的，不再标 setHere（任务 7 复核 Minor 1）。所以这里收 live（会改它的 editsSetHere）。
export function markPermissionMode(e: ChatEvent, live: { editsSetHere?: boolean }): ChatEvent {
  const reported = e.k === 'permission.mode' ? e.mode : e.k === 'session.ready' ? e.permissionMode : undefined
  if (reported !== undefined && reported !== 'acceptEdits') live.editsSetHere = false
  if (live.editsSetHere !== true) return e
  if (e.k === 'permission.mode' && e.mode === 'acceptEdits') return { ...e, setHere: true }
  if (e.k === 'session.ready' && e.permissionMode === 'acceptEdits') return { ...e, permissionModeSetHere: true }
  return e
}
