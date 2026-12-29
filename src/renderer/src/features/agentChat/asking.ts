// 「这条对话正等你处理什么」——状态栏「待审批」一档的判据（2026-10-15 状态栏审计 C2/C5），从 AgentChatView 提出来好单测。
//
// 两类：①权限审批（view.pending）；②征询卡（card_choose / card_confirm / …）还在 pending。
// 征询卡的坑（发版审查抓到）：卡片只会在「点回应 / 点取消 / 摆出新卡 / 重开存档」时过期。用户直接在输入框里打字回答、
// 不去点卡片，卡片就一直是 pending——状态栏「待审批」一直挂着，下一轮跑起来时还会把「运行中」盖掉（statusOf 里 asking 排在 running 前）。
// 所以：**某张待回应的卡之后，用户又发过消息，这张卡就不再算「正等你处理」**（用户已经往前走了；卡片本身的显示不动）。
import type { ChatView } from './reduce.ts'
import type { SentMessage } from './userMessages.ts'

export interface Asking { kind: 'approval' | 'card'; title: string }

/** 主进程给的视图（项目 Bot 的快照）里，用户的话本身就是一轮，不必另带一份发送记录。 */
export function askingInView(view: ChatView | null | undefined): Asking | null {
  const trimmed = view?.trimmedFromHead ?? 0
  return askingOf(view, (view?.turns ?? []).flatMap((t, i) => (t.role === 'user' ? [{ text: '', beforeTurnCount: trimmed + i }] : [])))
}

export function askingOf(view: ChatView | null | undefined, sent: readonly SentMessage[]): Asking | null {
  if (view?.pending) return { kind: 'approval', title: view.pending.title }
  const turns = view?.turns ?? []
  const trimmed = view?.trimmedFromHead ?? 0
  for (let i = turns.length - 1; i >= 0; i--) {
    const c = turns[i].cards?.find((x) => x.status === 'pending')
    if (!c) continue
    // beforeTurnCount 是绝对游标（含被砍掉的头部），减去 trimmedFromHead 才是在 view.turns 里的下标——和 mergeUserMessages 同一口径。
    // 位置 > i 说明这条消息发出去时，这张卡所在的轮次已经产生了
    const answeredInText = sent.some((m) => m.beforeTurnCount - trimmed > i)
    if (!answeredInText) return { kind: 'card', title: c.title }
  }
  return null
}
