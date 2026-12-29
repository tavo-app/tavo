// 「已导入」提示：哪些批注我导进过自己的 agent——**只存本机**（localStorage `eas-task-imported`），不进房间、对别人不可见（D-U5）。
// 键 = spaceId:taskId:entryId（评论 id），值 = 导入时那条评论的「版本串」：editedAt ?? at、确认人数、豁免人数、确认人 / 豁免人 id 名单的哈希
// （预填文字里带「已确认 / 待确认」，所以确认状态变了也算变；名单哈希让「A 确认后撤销、B 再确认」这种人数不变的变化也认得出；
//  只存 id、数字与哈希，不含评论正文和名字）。之后评论被编辑或确认状态变了 → 「导入后有修改」。导入 ≠ 确认。
import { fnv1a32, isTerminal, type Task, type TaskEntry } from '../../../../../shared/roomTasks.ts'

export type ImportedMap = Record<string, string>
const KEY = 'eas-task-imported'
/** 评论版本串：编辑时间（没编辑过用发表时间）+ 已确认人数 + 豁免人数 + 名单哈希（id 排序后拼接，与顺序无关） */
export function versionOf(e: TaskEntry): string {
  const by = (e.confirm?.by ?? []).map((x) => x.id).sort()
  const waived = [...(e.confirm?.waived ?? [])].sort()
  return `${e.editedAt ?? e.at}.${by.length}.${waived.length}.${fnv1a32(`${by.join(',')}|${waived.join(',')}`)}`
}
const keyOf = (spaceId: string, taskId: string, entryId: string): string => `${spaceId}:${taskId}:${entryId}`

export function parseImported(raw: string | null): ImportedMap {
  if (!raw) return {}
  let x: unknown
  try { x = JSON.parse(raw) } catch { return {} }
  if (!x || typeof x !== 'object' || Array.isArray(x)) return {}
  const out: ImportedMap = {}
  for (const [k, v] of Object.entries(x as Record<string, unknown>).slice(0, 20000)) {
    if (k.length <= 400 && typeof v === 'string' && v.length > 0 && v.length <= 64) out[k] = v
  }
  return out
}
export function markImportedIn(m: ImportedMap, spaceId: string, taskId: string, entries: readonly TaskEntry[]): ImportedMap {
  const next = { ...m }
  for (const e of entries) next[keyOf(spaceId, taskId, e.id)] = versionOf(e)
  return next
}
/** none：没导入过；imported：导入过且之后没改；changed：导入后被编辑过 */
export function importedStateIn(m: ImportedMap, spaceId: string, taskId: string, e: TaskEntry): 'none' | 'imported' | 'changed' {
  const v = m[keyOf(spaceId, taskId, e.id)]
  if (v === undefined) return 'none'
  return versionOf(e) === v ? 'imported' : 'changed'
}
/** 清理：该空间里已终态的任务清；快照完整时已不存在的任务也清 */
export function sweepImported(m: ImportedMap, spaceId: string, tasks: readonly Task[], complete: boolean): ImportedMap {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  let changed = false
  const out: ImportedMap = {}
  for (const [k, v] of Object.entries(m)) {
    if (k.startsWith(`${spaceId}:`)) {
      const taskId = k.slice(spaceId.length + 1).split(':')[0]
      const t = byId.get(taskId)
      if (t ? isTerminal(t.state) : complete) { changed = true; continue }
    }
    out[k] = v
  }
  return changed ? out : m
}

/** 清理：键不属于任何现存空间的条目（团队空间已删 / 已离开）。键以 `spaceId:` 开头，按前缀判断，空间 id 里带冒号也不误删 */
export function pruneImportedSpaces(m: ImportedMap, alive: readonly string[]): ImportedMap {
  const keep = Object.entries(m).filter(([k]) => alive.some((id) => k.startsWith(`${id}:`)))
  return keep.length === Object.keys(m).length ? m : Object.fromEntries(keep)
}

let mem: ImportedMap | null = null
const listeners = new Set<() => void>()
const read = (): ImportedMap => (mem ??= parseImported((() => { try { return localStorage.getItem(KEY) } catch { return null } })()))
const write = (m: ImportedMap): void => { mem = m; try { localStorage.setItem(KEY, JSON.stringify(m)) } catch { /* 存不了就只在本次有效 */ } for (const l of listeners) l() }

export const getImported = (): ImportedMap => read()
export const subscribeImported = (cb: () => void): (() => void) => { listeners.add(cb); return () => { listeners.delete(cb) } }
export function markImported(spaceId: string, taskId: string, entries: readonly TaskEntry[]): void { if (entries.length) write(markImportedIn(read(), spaceId, taskId, entries)) }
export function sweepImportedFor(spaceId: string, snap: { ready: boolean; synced: boolean; stale: boolean; truncated: boolean; error: boolean; gone: boolean; tasks: readonly Task[] }): void {
  if (!snap.ready) return
  const cur = read()
  const next = sweepImported(cur, spaceId, snap.tasks, snap.synced && !snap.stale && !snap.truncated && !snap.error && !snap.gone)
  if (next !== cur) write(next)
}
/** 空间表确实读出来之后调用（spacesLoadedOk）：清掉已不存在的空间留下的「已导入」 */
export function pruneImportedFor(alive: readonly string[]): void {
  const cur = read()
  const next = pruneImportedSpaces(cur, alive)
  if (next !== cur) write(next)
}
export function resetImportedForTest(): void { mem = null; listeners.clear() }
