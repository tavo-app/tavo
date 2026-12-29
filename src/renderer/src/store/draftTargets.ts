// 按 leafId 登记的「往这个 AI 对话输入框**追加纯文字**」入口（团队任务 2a：交给我的 agent / 导入批注追加进已绑定的对话）。
// 和 chipTargets / inputFocusTargets 同一个键、同一条交接规矩：空态 AgentChatView 与对话态 ChatToolbar 各登记一次，注销只删仍是自己的那个。
// **只填不发**：这里只有 append（写进输入框），没有任何发送入口；发不发由用户按下发送那一刻决定（03b 团队任务「任务永不自动执行」）。
// 模块级 Map 而不是 store：纯命令式入口，不需要触发渲染；node 里能直接测（同 inputFocusTargets.ts）。
export interface DraftTarget {
  /** 追加到输入框末尾：空 → 直接放入；有字 → 空一行后追加，不替换用户已写的字 */
  append: (text: string) => void
  /** 这条对话此刻是否正在回复（按发送会进排队） */
  busy: () => boolean
}
const targets = new Map<string, DraftTarget>()

/** 返回注销函数；注销只删仍是自己的那个（空态 → 对话态交接时新的可能先挂上） */
export function registerDraftTarget(leafId: string, t: DraftTarget): () => void {
  targets.set(leafId, t)
  return () => { if (targets.get(leafId) === t) targets.delete(leafId) }
}
/** 空态输入框的登记体：首条消息正在发送（starting，视图正要切到对话态）时追加会落进 startup:text 而不是用户接下来看到的追问框 →
 *  append 抛错、busy 为 true，appendDraftTo 因此回 null（调用方当「此刻追加不了」处理） */
export function emptyDraftTarget(starting: boolean, apply: (add: string) => void): DraftTarget {
  return { append: (add) => { if (starting) throw new Error('starting'); apply(add) }, busy: () => starting }
}
export const hasDraftTarget = (leafId: string): boolean => targets.has(leafId)
/** 找到登记就追加并返回 { busy }；没登记 / 组件已销毁抛错 → null */
export function appendDraftTo(leafId: string, text: string): { busy: boolean } | null {
  const t = targets.get(leafId)
  if (!t) return null
  try {
    const busy = t.busy()
    t.append(text)
    return { busy }
  } catch {
    return null
  }
}
/** 追加规则（纯）：当前为空白 → 新文字；否则去掉末尾空白后空一行再接 */
export function appendDraftText(cur: string, add: string): string {
  return cur.trim() === '' ? add : `${cur.replace(/\s+$/, '')}\n\n${add}`
}
export function resetDraftTargetsForTest(): void { targets.clear() }
