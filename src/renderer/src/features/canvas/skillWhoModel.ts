// 「最近几次是谁用的」的视图模型（2026-12-21）：把扫描结果按范围（全局 / 某个项目）并进用量表，并摊平成一行行记录。纯逻辑，直接单测。
import type { SkillUse, SkillWhoData, UsageTable } from '../../../../shared/types'
import type { UsageScope } from './skillUsageModel'

export const WHO_SHOWN = 10
export interface WhoLine extends SkillUse { projectId: string | null }

const buckets = (who: SkillWhoData, name: string, scope: UsageScope, projectId: string | null): [string, SkillWhoData['skills'][string][string]][] =>
  Object.entries(who.skills[name] ?? {}).filter(([pid]) => scope === 'global' || (projectId !== null && pid === projectId))

/** 用量表 + 扫描结果。实时计数从装上统计那天才有、记录文件又会被 CLI 清掉，两边都可能偏少，所以次数取大的那个；最近一次取晚的那个 */
export function mergeWhoTable(table: UsageTable, who: SkillWhoData | null, scope: UsageScope, projectId: string | null): UsageTable {
  if (!who) return table
  const out: UsageTable = { ...table }
  for (const name of Object.keys(who.skills)) {
    const list = buckets(who, name, scope, projectId)
    if (!list.length) continue
    const n = list.reduce((s, [, b]) => s + b.n, 0)
    const approx = list.reduce((s, [, b]) => s + b.approx, 0)
    const last = Math.max(...list.map(([, b]) => b.recent[0]?.at ?? 0))
    const live = Object.hasOwn(table, name) ? table[name] : null
    out[name] = live && live.n >= n ? { ...live, last: Math.max(live.last, last) } : { n, approx, last: Math.max(live?.last ?? 0, last) }
  }
  return out
}

/** 某个 skill 最近几次，新的在前 */
export function whoLines(who: SkillWhoData | null, name: string, scope: UsageScope, projectId: string | null): WhoLine[] {
  if (!who) return []
  return buckets(who, name, scope, projectId)
    .flatMap(([pid, b]) => b.recent.map((u) => ({ ...u, projectId: pid || null })))
    .sort((a, b) => b.at - a.at)
    .slice(0, WHO_SHOWN)
}
