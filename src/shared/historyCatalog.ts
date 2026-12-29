import { stripHostMarkers } from './assistantMention.ts'
import { lastAskOf } from './chatTitle.ts'
/** History catalog metadata only; full-text matching stays in the main process. */
export interface HistorySummary {
  leafId: string
  resumeId: string | null
  /** resumeId 的签发者（CLI id）。个人助理从历史里点开一段时按它挑 CLI，不去磁盘上猜（老记录没有 = null） */
  resumeCli: string | null
  savedAt: number
  turns: number
  preview: string
  /** 最近一次提问，口径见 chatTitle.ts 的 lastAskOf；没有就不带 */
  lastAsk?: string
  moduleId: string | null
  pinned: boolean
  /** Presence only. No prompt, role values or filesystem metadata in catalog/search results. */
  hasPersonalRoleSnapshot?: true
}
type Snapshot = { personalRoleSnapshot?: unknown; cwd?: unknown; moduleId?: unknown; pinned?: unknown; savedAt?: unknown; resumeId?: unknown; resumeCli?: unknown; turns?: {role?: string; text?: string}[] }
export function historyMatches(raw: Snapshot, cwd: string, query: string): boolean {
  if (raw.cwd !== cwd || !Array.isArray(raw.turns) || !raw.turns.length) return false
  const q = query.trim().toLocaleLowerCase()
  return !q || raw.turns.some(t => typeof t?.text === 'string' && (t.role === 'user' ? stripHostMarkers(t.text) : t.text).toLocaleLowerCase().includes(q))
}
export function historySummary(key: string, raw: Snapshot): HistorySummary {
  const turns = Array.isArray(raw.turns) ? raw.turns : []
  const first = turns.find(t => t?.role === 'user') ?? turns[0]
  const lastAsk = lastAskOf(turns.flatMap(t => t?.role === 'user' && typeof t.text === 'string' ? [t.text] : []))
  return { leafId: key, ...(Object.hasOwn(raw, 'personalRoleSnapshot') ? {hasPersonalRoleSnapshot:true as const} : {}), resumeId: typeof raw.resumeId === 'string' ? raw.resumeId : null,
    resumeCli: typeof raw.resumeCli === 'string' && raw.resumeCli ? raw.resumeCli : null,
    savedAt: typeof raw.savedAt === 'number' ? raw.savedAt : 0, turns: turns.length,
    preview: typeof first?.text === 'string' ? (first.role === 'user' ? stripHostMarkers(first.text) : first.text).trimStart().slice(0, 100) : '',
    ...(lastAsk ? { lastAsk } : {}),
    moduleId: typeof raw.moduleId === 'string' ? raw.moduleId : null, pinned: raw.pinned === true }
}
