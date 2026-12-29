// 每个项目 Frame 的协作预算（协作面板 P3 T34，D6 = A：80% 提醒、不自动停）。纯函数，node --test 直接跑。
//
// · 预算设在顶层 Frame 上（`teamBudgetUsd`，没设 = 不限），子 Frame 继承（同 teamMode）
// · 已用 = 这个项目下所有团队成员的花费之和（报价优先、没报价按单价估，shownCost）
// · 跨过 80%、100% 各提醒一次（重启不重复；改了预算从头算）。**提醒过哪一档不记在画布上**（见下面 alertedOf）
// · **不自动停**：到顶只提醒；但到顶之后成员往下派一律不自动放行（delegation.ts 的 why: 'frame'）

import type { SessionBrief } from '../../../../shared/agentChat'
import { shownCost } from '../../../../shared/teamCost.ts'
import { belongsToProject } from '../../../../shared/teamWorktree.ts'
import { statusIdOf } from '../status/botActivity.ts'

export type BudgetLevel = 'ok' | 'warn' | 'over'
export const WARN_AT = 0.8

/** 快照里这个项目团队成员此刻的花费合计（美元）。**只当「什么时候该重取累计」的信号用** ——
 *  真正的已用来自主进程的花费账（会话停了不掉，useTeamSpend） */
export function teamSpentUsd(briefs: readonly SessionBrief[], projectPath: string): number {
  let sum = 0
  for (const b of briefs) if (b.owner === 'team' && belongsToProject(b.cwd, projectPath)) sum += shownCost(b.tally).usd ?? 0
  return Math.round(sum * 100) / 100
}

export function budgetLevel(spent: number, cap: number | undefined): { level: BudgetLevel; pct?: number } {
  if (cap === undefined || !(cap > 0)) return { level: 'ok' }
  const pct = Math.round((spent / cap) * 100)
  return { level: spent >= cap ? 'over' : spent >= cap * WARN_AT ? 'warn' : 'ok', pct }
}

const RANK: Record<BudgetLevel, number> = { ok: 0, warn: 1, over: 2 }

/** 这一刻要不要提醒：比上次提醒过的档位高才提醒（每档一次）。返回要提醒的档位，或 null */
export function reminderDue(level: BudgetLevel, alerted: BudgetLevel | undefined): 'warn' | 'over' | null {
  return level !== 'ok' && RANK[level] > RANK[alerted ?? 'ok'] ? level : null
}

/** 提醒打在哪段对话上：这个项目最近派活的那段（成员的上级里不是成员的那个）。返回它在状态栏里的编号（statusIdOf）——
 *  项目 Bot 拿会话号去提醒只会响一声，状态栏、灵动岛、项目徽标都找不到它在哪 */
export function remindOn(briefs: readonly SessionBrief[], projectPath: string): string | undefined {
  const lead = briefs.filter((x) => x.owner === 'team' && x.parentId && belongsToProject(x.cwd, projectPath))
    .sort((x, y) => y.startedAt - x.startedAt)
    .map((x) => briefs.find((p) => p.id === x.parentId && p.owner !== 'team'))
    .find(Boolean)
  return lead && statusIdOf(lead)
}

// ── 提醒过哪一档（2026-10-21 发版前审查改）──
// 原来记在 Frame 的 `teamBudgetAlerted` 上：写画布 = 被撤销订阅（store/index.ts，单点记录）记成一步；撤销到那一步 → 档位还原 →
// TeamBudgetWatcher 又判该提醒 → 再写一步并 flagAttention：撤销卡死在这一步、提醒一遍遍响。
// 现在挪出画布快照，存本机 localStorage（TeamBudgetWatcher 读写；同看板 / 时间线的空间范围那类界面状态：不进存档、不进撤销），重启照样不重复。
// 每条带上「是哪一份预算」（金额 + 设预算那一刻的基数）：改了预算 = 换了一份，从头算（原来 setTeamBudget 清档位的语义）。

export type AlertedLevel = 'warn' | 'over'
interface AlertRec { usd: number; base: number; level: AlertedLevel }

/** 这份预算提醒过哪一档。`all` 是 localStorage 里读出来的整份（不可信，逐项校验）；
 *  `legacy` = 旧存档（2026-10-21 前的开发版）Frame 上的 teamBudgetAlerted，只读不写 —— 它本来就跟着当时那份预算（改预算会清掉），两边取高的 */
export function alertedOf(all: unknown, frameId: string, usd: number, base: number, legacy?: AlertedLevel): AlertedLevel | undefined {
  const rec = all && typeof all === 'object' ? (all as Record<string, unknown>)[frameId] as Partial<AlertRec> | undefined : undefined
  const mine = rec && rec.usd === usd && rec.base === base && (rec.level === 'warn' || rec.level === 'over') ? rec.level : undefined
  if (!mine) return legacy
  if (!legacy) return mine
  return RANK[mine] >= RANK[legacy] ? mine : legacy
}

/** 记下这份预算提醒到了哪一档，返回新的整份（坏的整份当空的；别的 Frame 的记录原样留着） */
export function withAlerted(all: unknown, frameId: string, usd: number, base: number, level: AlertedLevel): Record<string, AlertRec> {
  const prev = all && typeof all === 'object' && !Array.isArray(all) ? all as Record<string, AlertRec> : {}
  return { ...prev, [frameId]: { usd, base, level } }
}

/** 预算输入框的值 → 存进 Frame 的值。空 / 非正数 = 不限（undefined），上限 1000 */
export function parseBudgetInput(raw: string): number | undefined {
  const n = Number(raw.trim())
  return raw.trim() && Number.isFinite(n) && n > 0 ? Math.min(1000, Math.round(n * 100) / 100) : undefined
}
