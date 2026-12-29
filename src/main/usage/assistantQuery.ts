import type { UsageRow, UsageSnapshot } from '../../shared/usage.ts'
import { tm } from '../../shared/i18n/current.ts'
import { queryLedger, validateQuery } from './storage.ts'

export type AssistantUsageResult = Pick<UsageSnapshot, 'summary' | 'cli' | 'projects' | 'activity' | 'error'>

const DAY_MS = 86_400_000

/** 助理只看聚合，不拿明细分页；原始账本仍由 UsageBook 独占 */
export function queryAssistantUsage(raw: unknown, deps: { now: number; rows: UsageRow[]; since?: number; error?: string }): AssistantUsageResult {
  if (!raw || typeof raw !== 'object' || !('days' in raw)) throw new Error(tm('errCore.usage.badRange'))
  const days = raw.days
  if (typeof days !== 'number' || (days !== 1 && days !== 7 && days !== 30 && days !== 90)) throw new Error(tm('errCore.usage.badRange'))
  const q = validateQuery({ from: Math.max(0, deps.now - days * DAY_MS), to: deps.now })
  const out = queryLedger({ version: 1, since: deps.since ?? 0, rows: deps.rows }, q)
  return {
    summary: out.summary,
    cli: out.cli,
    projects: out.projects,
    activity: out.activity,
    ...(deps.error !== undefined ? { error: deps.error } : {})
  }
}
