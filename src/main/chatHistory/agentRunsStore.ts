// 换 agent 用的存档读写口（主进程内部）：存档名 → 路径 + 校验，内容规则在 agentHistoryArchive.ts。
import type { AgentRuns } from '../../shared/agentRuns.ts'
import type { Turn } from '../../shared/chatReduce.ts'
import { normalizeSummaryNodes, type SummaryNode } from '../../shared/summaryNodes.ts'
import { assignLegacySeq } from '../../shared/historyArchive.ts'
import { archiveWriter, historyFileOf } from './agentHistoryRole.ts'
import { readArchiveRuns, readRaw, updateArchiveRuns, type Raw } from './agentHistoryArchive.ts'

/** 交接、换 agent 都要看最新内容：自动保存还在存档线程里的，先当场写完 */
const fileOf = (key: string): string | null => {
  const f = historyFileOf(key)
  if (f) archiveWriter.settleNow(f)
  return f
}
export function readHistoryRuns(key: string): AgentRuns | null {
  const f = fileOf(key)
  return f ? readArchiveRuns(f) : null
}
/** 只在真有变化时写盘 */
export function updateHistoryRuns(key: string, change: (runs: AgentRuns | null, raw: Raw) => AgentRuns | null, append?: Turn): boolean {
  const f = fileOf(key)
  return f ? updateArchiveRuns(f, change, append) : false
}
export interface HandoffSource { turns: Turn[]; summaryNodes: SummaryNode[]; resumeId: string | null; resumeCli: string | null; accountId: string | null; model: string | null; roleLocked: boolean }
/** 整份对话（全量，不是界面那一窗）。没有 / 读不出来 / 没有内容 → null */
export function readHistoryForHandoff(key: string): HandoffSource | null {
  const f = fileOf(key), raw = f ? readRaw(f) : null
  if (!raw || !Array.isArray(raw.turns) || !raw.turns.length) return null
  const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
  return {
    turns: assignLegacySeq(raw.turns as Turn[]).map((t) => ({ ...t, text: typeof t.text === 'string' ? t.text : '', execs: Array.isArray(t.execs) ? t.execs : [] })),
    summaryNodes: normalizeSummaryNodes(raw.summaryNodes), resumeId: text(raw.resumeId), resumeCli: text(raw.resumeCli), accountId: text(raw.accountId), model: text(raw.model),
    roleLocked: Object.hasOwn(raw, 'personalRoleSnapshot')
  }
}
