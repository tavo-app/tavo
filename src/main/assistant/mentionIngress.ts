// 渲染层在发送那一刻自报的点名项 → 清洗、登记短码与授权、拼进发给 CLI 的原文。
// 模型伪造不了授权，也伪造不了点名块：授权只在这里登记，块只在这里拼（设计 §3.3）。
import { buildMentionBlock, sanitizeMentionRefs } from '../../shared/assistantMention.ts'
import type { ChatCodesHandle } from './chatCodes.ts'

export function composeMentionMessage(message: string, mentions: unknown, deps: { codes: ChatCodesHandle | null }): string {
  const refs = sanitizeMentionRefs(mentions)
  if (!refs.length || !deps.codes) return message
  const items = refs.map((ref) => {
    const code = deps.codes!.codeFor(ref.nodeId, ref.nodeId.startsWith('leaf:') ? { leafId: ref.nodeId.slice(5) } : undefined)
    deps.codes!.authorize(code)
    return { code, ...(ref.projectId ? { projectCode: deps.codes!.projectCode(ref.projectId) } : {}), ref }
  })
  return message + buildMentionBlock(items, deps.codes.nonce())
}
