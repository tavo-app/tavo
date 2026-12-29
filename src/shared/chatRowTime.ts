// 对话行上的相对时间分档（P2c-1 任务 5）。纯函数、零依赖；按本地时区的自然日算「同一天 / 昨天」。
// 只分档不出字：写法（中「刚刚 / 5 分钟 / 1 小时 / 昨天 / 11-27」，英「now / 5m / 1h / 1d / Nov 27」，跨年 YYYY-MM-DD）
// 在 ui/ConversationRow.tsx 的 fmtChatRowTime。列表层用 useNowTick(60_000) 取一次「现在」，整张列表同一个 now。
// 不复用 features/canvas/skillUsageModel 的 relativeTime（没有「昨天 / 日期」档）和 features/team/agentAge 的 fmtAge（那是时长）。

export type ChatRowTimeParts =
  | { k: 'now' }
  | { k: 'min' | 'hour'; n: number }
  | { k: 'yesterday' }
  | { k: 'date'; at: number; sameYear: boolean }

const MIN = 60_000
const HOUR = 3_600_000

/** 本地时区里 t 那一天的 0 点；days 往前 / 往后挪几天（按日历挪，不按 24 小时，夏令时那天也对） */
function dayStart(t: number, days = 0): number {
  const d = new Date(t)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime()
}

/**
 * 不足 1 分钟（含将来时刻：两边时钟有偏差时不出负数）→ now；不足 1 小时 → min；同一自然日 → hour；
 * 前一自然日 → yesterday；其余 → date。先看时长、再看日历：昨天 23:30 在今天 00:10 看是「40 分钟」，不是「昨天」。
 * at / now 不是有限数（NaN、Infinity、解析失败的日期）→ null：时间不知道就不画（fmtChatRowTime 给空串，行里不出时间元素）。
 */
export function chatRowTime(at: number, now: number): ChatRowTimeParts | null {
  if (!Number.isFinite(at) || !Number.isFinite(now)) return null
  const diff = now - at
  if (diff < MIN) return { k: 'now' }
  if (diff < HOUR) return { k: 'min', n: Math.floor(diff / MIN) }
  const today = dayStart(now)
  if (at >= today) return { k: 'hour', n: Math.floor(diff / HOUR) }
  if (at >= dayStart(now, -1)) return { k: 'yesterday' }
  return { k: 'date', at, sameYear: new Date(at).getFullYear() === new Date(now).getFullYear() }
}
