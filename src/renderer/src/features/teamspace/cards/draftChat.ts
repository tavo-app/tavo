// 对话摘要草稿：只拼「本轮目标」和「最近回复开头」两小段，用户在弹层里再改。
// 只发这段摘要文字——不发对话原文、附件、文件路径（调用方只传这两个字符串）。
import { t } from '../../../i18n.ts'
import { CARD_LIMITS, cleanText, cpLen } from '../../../../../shared/roomCards.ts'

const clip = (s: string, max: number): string => {
  const a = Array.from(s)
  return a.length <= max ? s : a.slice(0, Math.max(0, max - 1)).join('').trimEnd() + '…'
}

export function draftChatSummary(i: { goal?: string; lastReply?: string }): string {
  const goal = cleanText(i.goal ?? '') ?? ''
  const reply = cleanText(i.lastReply ?? '') ?? ''
  if (!goal && !reply) return ''
  const gl = t('teamCards.draft.goal')
  const rl = t('teamCards.draft.lastReply')
  const parts: string[] = []
  let left = CARD_LIMITS.chat
  if (goal) {
    const g = gl + clip(goal, 300)
    parts.push(g); left -= cpLen(g) + 1
  }
  if (reply && left > cpLen(rl) + 1) parts.push(rl + clip(reply, left - cpLen(rl)))
  return parts.join('\n')
}
