// 记忆页的行模型（纯函数，单测在 memoryRows.test.ts）：把主进程给的概览整理成「记住的」一页要的几份：
//   「要你看一眼」（待审 + D14A 之前留下的收件箱候选）·最近记下（7 天内助理记的，点开能撤销）·「全部记忆」（按层筛选）。
import { DAY, type AssistantCandidate, type AssistantOverview, type MemoryEntry, type MemoryTier, type MemoryType } from '../../../../shared/assistantMemory.ts'

export type MemoryFilter = 'all' | 'L0' | 'L1' | 'L2' | 'L3' | 'arch'
export const MEMORY_FILTERS: readonly MemoryFilter[] = ['all', 'L0', 'L1', 'L2', 'L3', 'arch']

export interface MemoryRow {
  /** 列表 key / 选中标识：条目用 slug，候选用 id（两者命名空间不会撞：slug 以日期开头，候选 id 以 c- 开头） */
  key: string
  kind: 'entry' | 'archived' | 'inbox' | 'pending'
  type: MemoryType
  title: string
  body: string
  tier: MemoryTier | null
  entry?: MemoryEntry
  cand?: AssistantCandidate
  inIndex?: boolean
}

const candRow = (kind: 'pending' | 'inbox') => (c: AssistantCandidate): MemoryRow => ({ key: c.id, kind, type: c.type, title: c.title, body: c.body, tier: null, cand: c })
const entryRows = (o: AssistantOverview): MemoryRow[] =>
  o.entries.map((x) => ({ key: x.entry.slug, kind: 'entry', type: x.entry.type, title: x.entry.title, body: x.entry.body, tier: x.tier, entry: x.entry, inIndex: x.inIndex }))

/** 「全部记忆」：在用的条目按层筛；归档单独一档 */
export function buildRows(o: AssistantOverview, filter: MemoryFilter): MemoryRow[] {
  if (filter === 'arch') return o.archived.map((e) => ({ key: e.slug, kind: 'archived', type: e.type, title: e.title, body: e.body, tier: 'archive', entry: e }))
  const entries = entryRows(o)
  return filter === 'all' ? entries : entries.filter((r) => r.tier === filter)
}

/** 「要你看一眼」：待审在前，D14A 之前留下的收件箱候选跟在后面（收件箱不再接新内容，见设计第 12 节） */
export function attentionRows(o: AssistantOverview): MemoryRow[] {
  return [...o.pending.map(candRow('pending')), ...o.inbox.map(candRow('inbox'))]
}

/** 「最近记下」：days 天内助理记的（来源不是你自己写的），新的在前 */
export function recentRows(o: AssistantOverview, now: number, days = 7): MemoryRow[] {
  const since = now - days * DAY
  return entryRows(o)
    .filter((r) => r.entry && r.entry.source !== 'user' && Date.parse(r.entry.created) >= since)
    .sort((a, b) => Date.parse(b.entry!.created) - Date.parse(a.entry!.created))
}

export function countsByFilter(o: AssistantOverview): Record<MemoryFilter, number> {
  const c: Record<MemoryFilter, number> = { all: o.entries.length, L0: 0, L1: 0, L2: 0, L3: 0, arch: o.archived.length }
  for (const x of o.entries) if (x.tier !== 'archive') c[x.tier]++
  return c
}

/** 距今天数的整数（用于「3 天前」）。无法解析返回 null */
export function daysSince(iso: string | null, now: number): number | null {
  if (!iso) return null
  const t = Date.parse(iso)
  return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / 86_400_000)) : null
}
