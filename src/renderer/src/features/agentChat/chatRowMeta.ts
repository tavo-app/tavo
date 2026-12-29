// 对话行上显示哪家 agent、什么模型、多久前（ACP 通用化 P2c-1 任务 4）。
// **侧栏、节点标题、项目菜单、状态面板、抽屉的对话行只调 `chatRowMetaOf`**（这些读者在任务 6–11 才接，现在还没有），
// 不许各处自己拼 `pane.cli ?? pane.resumeCli`（pane.cli 只在建面板时写一次，下拉换过它不变——行上会冒充别家）。
// 纯函数：`live`（chatLive 表）与 `briefs`（useTeamBriefs）由调用方订阅好传进来，这里不订阅。
// 历史行不调它（历史目录不带会话与角色）；项目 Bot 的三种行不填这些字段（长相与今天相同）；抽屉行用它但不显示时间。
//
// 先后（先中先出）：
//   cli          活会话的 brief.cli（按 sessionId 找、alive）→ 表里发布的 cli（下拉此刻选的）→ resumeCli → paneCli → 不填
//                发布的压过 resumeCli：重启后恢复的对话是「有 resumeId、没活会话」的空态，下拉照样能换，而 pane.resumeCli
//                要等 session.ready 才改写；没挂载的对话表里没这一项，自然照旧按 resumeCli（修正第 1 轮改）
//   model        表里发布的 model（就是芯片那串）→ brief.model 过一遍 modelBadgeLabel（兜底 ''）→ 不填；最后过 rowModelText
//   lastActiveAt 这条会话的 brief.lastActiveAt；没有 brief 不填
// 已知局限：没挂载过的对话 brief 里可能只有别名（`opus`），照显示、不编版本；空态的行不显示模型（ACV 空态不发布 model）。
import type { SessionBrief } from '../../../../shared/agentChat.ts'
import { modelBadgeLabel, rowModelText } from '../../../../shared/modelBadge.ts'

export interface ChatRowMeta {
  cli?: string
  model?: string
  lastActiveAt?: number
}

export function chatRowMetaOf(o: {
  leafId: string
  sessionId?: string
  paneCli?: string
  resumeCli?: string
  live: ReadonlyMap<string, { cli?: string; model?: string }>
  briefs: readonly SessionBrief[] | null
}): ChatRowMeta {
  const brief = o.sessionId ? o.briefs?.find((b) => b.id === o.sessionId) : undefined
  const pub = o.live.get(o.leafId)
  const cli = (brief?.alive ? brief.cli : '') || pub?.cli || o.resumeCli || o.paneCli || ''
  const label = pub?.model || modelBadgeLabel({ selectedLabel: undefined, actualId: brief?.model, pending: false, fallback: '' })
  const model = label ? rowModelText(label) : ''
  return {
    ...(cli ? { cli } : {}),
    ...(model ? { model } : {}),
    ...(brief ? { lastActiveAt: brief.lastActiveAt } : {})
  }
}
