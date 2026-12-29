// 手机 @ 点名对话（2026-11-03，P-A A2）：手机只报节点 id，名字 / 项目 / CLI / 状态一律用电脑渲染层的目录重算（MentionChat，
// 同电脑 @ 候选的那份：只含用户自己画布上的 AI 对话，助理自己 / 团队成员 / 定时任务的后台会话本来就不在里面）。
// 目录里没有的 id（已关闭、不是你的对话、乱填的）整条拒——不悄悄少点名（用户以为 @ 了，其实助理不知道）。
// 授权（短码 / 可代发）不在这里登记：refs 交给 composeAssistantMessage / composeAssistantStartMessage（主进程拼点名块、登记授权），
// 手机伪造不了。纯函数，node --test 直接跑。
import { MENTION_MAX, toMentionRef, type MentionChat, type MentionRef } from '../../shared/assistantMention.ts'

export type VetResult = { ok: true; refs: MentionRef[] } | { ok: false; error: 'bad-mentions' | 'mention-gone' }

export function vetMentions(raw: unknown, chats: readonly MentionChat[]): VetResult {
  if (raw === undefined || raw === null) return { ok: true, refs: [] }
  if (!Array.isArray(raw) || raw.length > MENTION_MAX) return { ok: false, error: 'bad-mentions' }
  const refs: MentionRef[] = []
  const seen = new Set<string>()
  for (const r of raw) {
    const id = typeof r === 'string' ? r : typeof r === 'object' && r !== null && typeof (r as { nodeId?: unknown }).nodeId === 'string' ? (r as { nodeId: string }).nodeId : null
    if (!id) return { ok: false, error: 'bad-mentions' }
    if (seen.has(id)) continue
    const c = chats.find((x) => x.nodeId === id)
    if (!c) return { ok: false, error: 'mention-gone' }
    refs.push(toMentionRef(c))
    seen.add(id)
  }
  return { ok: true, refs }
}
