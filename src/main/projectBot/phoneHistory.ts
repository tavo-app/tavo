// 手机看一段 Bot 对话的历史（2026-12-24）：只读两份存档，不起会话、不修存档、不碰登录。会话在不在都能看。
// 存档两份：文字账（conversationStore，用户的话 + 文字回复）与工具账（toolConversationStore，完整画面，最多 60 轮）。
// 工具账盖得住的轮次用工具账，盖不住的（更早的、没起过工具会话的）用文字账补在前面（电脑面板的同类逻辑是 botToolPresentation.ts 的 mergedBotTurns）。
import type { BotConversation } from '../../shared/botConversation.ts'
import type { Turn } from '../../shared/chatReduce.ts'
import { coveredToolRequests, type BotToolRecord } from './toolConversationStore.ts'

/** 工具账每重开一次会话，就把新轮次的序号整体加上旧的最大值（toolConversation.ts 的 view），于是越存越大、不再是时刻。
 *  手机拿序号当时间、也拿它和活着的会话对接，这里还原：突然跳到一倍半以上，就是又接了一段 */
export function realSeqs(turns: readonly Turn[]): Turn[] {
  let off = 0, last = 0, raw = 0
  return turns.map((t) => {
    const seq = t.seq
    if (typeof seq !== 'number') return t
    if (last > 0 && seq - off > last * 1.5) off = raw
    raw = seq
    last = seq - off
    return last === seq ? t : { ...t, seq: last }
  })
}

/** live：这段对话此刻有活着的会话。它正在答的那一句会话里已经有了，文字账里那条「等着」的不重复给 */
export function botTurnsForPhone(doc: BotConversation | null, tool: Pick<BotToolRecord, 'view' | 'anchors'> | null, live: boolean): Turn[] {
  const covered = new Set(tool ? coveredToolRequests(tool.view, tool.anchors ?? {}) : [])
  const native = tool ? realSeqs(tool.view.turns) : [], asked = doc?.turns ?? []
  // 说到一半自动压缩过：工具账里那句提问没了、回答还在（同电脑 mergedBotTurns）。提问照补，回答不重复
  const said = (id: string, reply: string): boolean => {
    const i = asked.findIndex((t) => t.requestId === id), from = asked[i].createdAt, to = asked[i + 1]?.createdAt ?? Infinity
    return native.some((t) => t.role === 'assistant' && (t.seq ?? 0) >= from && (t.seq ?? 0) < to && t.text.trim() === reply.trim())
  }
  const text = asked.filter((t) => !covered.has(t.requestId) && !(live && t.status === 'pending')).flatMap((t): Turn[] => [
    { role: 'user', text: t.text, execs: [], seq: t.createdAt },
    // 回复就是计划标题的那种不算它说的话（同电脑 conversationPresentation.ts 的 hasCoordinatorReply）
    ...(t.reply && !said(t.requestId, t.reply) && !(t.proposal && (t.proposal.origin === 'direct' || t.proposal.origin === 'automatic' || t.reply === t.proposal.body.title)) ? [{ role: 'assistant' as const, text: t.reply, execs: [], seq: t.createdAt + 1 }] : [])
  ])
  return [...text, ...native].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))
}
