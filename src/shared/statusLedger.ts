// 状态账的类型与清洗。纯函数、零依赖：主进程读写、渲染层都用同一份规则。
export type LedgerKind = 'done' | 'unfinished'
export type LedgerWas = 'done' | 'approval' | 'card' | 'running' | 'background'
export interface LedgerMark { kind: LedgerKind; title: string; at: number; was: LedgerWas }
export type LedgerMarks = Record<string, LedgerMark>

export const LEDGER_TTL_MS = 30 * 24 * 3600_000
export const LEDGER_MAX = 200
const TITLE_MAX = 200
const KINDS = new Set<string>(['done', 'unfinished'])
const WAS = new Set<string>(['done', 'approval', 'card', 'running', 'background'])
const KEY_RE = /^[^|]+\|[^|]+$/

/** 丢非法项 / 过期项，标题截断，时钟超前的 at 按 now 算，超上限丢最旧。永不抛。 */
export function sanitizeMarks(raw: unknown, now: number): LedgerMarks {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const kept: [string, LedgerMark][] = []
  for (const [key, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!KEY_RE.test(key) || !v || typeof v !== 'object') continue
    const m = v as Record<string, unknown>
    if (!KINDS.has(m.kind as string) || !WAS.has(m.was as string)) continue
    if (typeof m.title !== 'string' || typeof m.at !== 'number' || !Number.isFinite(m.at)) continue
    // 类别与来源必须自洽（手改文件可能写出 unfinished+done，说明条会露出没有的词典键）
    if ((m.kind === 'done') !== (m.was === 'done')) continue
    const at = Math.min(m.at, now)
    if (now - at > LEDGER_TTL_MS) continue
    kept.push([key, { kind: m.kind as LedgerKind, title: m.title.slice(0, TITLE_MAX), at, was: m.was as LedgerWas }])
  }
  kept.sort((a, b) => b[1].at - a[1].at)
  return Object.fromEntries(kept.slice(0, LEDGER_MAX))
}
