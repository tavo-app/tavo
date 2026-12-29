// 每轮对话的「短目标」（2026-10-06）：灵动岛里「这一轮要干什么」的那一句。
// 来源两个：用户这一轮发的话（发出去立刻有）、AI 用 set_turn_goal 工具改写得更准的一句。
// 纯函数、零依赖，有单测；渲染层、MCP 工具、灵动岛都只调这里，别各自再截一遍。

/** 灵动岛一行放得下的字数（按字符，不是字节） */
export const GOAL_MAX = 24

/** 一行、去首尾空白与多余空白、去掉常见的开头客套与 Markdown 记号；截断加省略号 */
export function cleanGoal(raw: unknown, max = GOAL_MAX): string {
  if (typeof raw !== 'string') return ''
  // 只取第一个非空行：用户一大段话的第一行通常就是诉求
  const first = raw.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 0) ?? ''
  const plain = first
    .replace(/^[#>*\-+\s]+/, '')
    .replace(/[`*]/g, '')
    .replace(/^(请|麻烦|帮我|帮忙|能不能|可以|please\s+|pls\s+|can you\s+|could you\s+)+/i, '')
    .replace(/\s+/g, ' ')
    .trim()
  const chars = Array.from(plain)
  return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : plain
}

/** 用户这一轮的话 → 短目标。纯附件 / 空话得不到目标，返回 '' */
export function goalFromAsk(ask: unknown): string {
  return cleanGoal(ask)
}

export type GoalSource = 'ask' | 'ai'
export interface TurnGoal { goal: string; source: GoalSource; at: number }

/** 灵动岛「任务总结」那一行：短目标 → 这轮问的话；都没有就不画这一行（不拿节点名顶替，名称自己有一档） */
export function goalLine(parts: { goal?: string; ask?: string }): string {
  return parts.goal || cleanGoal(parts.ask)
}
// 原来这里还有 askBesideGoal（2026-11-15）：通知卡上「这轮问的话」那一行比上面短目标多出内容才画。
// 2026-11-26 灵动岛第二批起详情卡不再画短目标和问的话两行（标题换成结论第一句，没拿到回答时是问的话），
// 同一句话上下出现两次的情形不存在了，它随之删掉。
