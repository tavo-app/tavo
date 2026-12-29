// 渲染层共享的团队任务快照：按 spaceId 缓存，引用计数订阅（每个被观察的空间一份），
// 刷新来源 room:tasksChanged（按空间）与 room:changed（全部在看的空间）。写法同 cards/cardsStore.ts。
// 「加载更早的」读来的更早留痕放在这里的 extra 里（房主侧主进程不并入内存，参与者侧主进程也并入，这里按 id 去重合并，谁在都对）。
import { useEffect, useSyncExternalStore } from 'react'
import { isTerminal, type Task, type TasksPageResult, type TasksSnapshotResult } from '../../../../../shared/roomTasks.ts'
import type { TaskErrorLike } from './tasksModel.ts'

/** synced = 已经拿到过房主的真实内容；error = 最近一次读取失败（内容是旧的）；gone = 被移出 / 房间关闭（在途任务已按「房间关闭」展示）；
 *  more = 「更早的留痕」是否还有（undefined = 还没问过） */
export interface TasksSnap { ready: boolean; tasks: Task[]; rev: number; stale: boolean; truncated: boolean; synced: boolean; gone: boolean; error: boolean; more: boolean | undefined }
const EMPTY: TasksSnap = { ready: false, tasks: [], rev: 0, stale: false, truncated: false, synced: false, gone: false, error: false, more: undefined }

interface RoomApi {
  tasks?: (spaceId: string) => Promise<TasksSnapshotResult>
  tasksPage?: (spaceId: string, before: { at: number; id: string } | null) => Promise<TasksPageResult>
  onTasksChanged?: (cb: (e: { spaceId: string }) => void) => () => void
  onChanged?: (cb: () => void) => () => void
}
const roomApi = (): RoomApi | undefined => (globalThis as { window?: { api?: { room?: RoomApi } } }).window?.api?.room

const raw = new Map<string, TasksSnap>()
const extra = new Map<string, Task[]>()
const more = new Map<string, boolean>()
const seqs = new Map<string, number>()
/** 「更早留痕」纪元：每次清掉 extra（rev 回退 / no-room / 最后观察者离开）加一；loadEarlierTasks 返回后纪元变了就丢弃页结果 */
const epochs = new Map<string, number>()
const EXTRA_MAX = 500
const dropExtra = (spaceId: string): void => { extra.delete(spaceId); more.delete(spaceId); views.delete(spaceId); epochs.set(spaceId, (epochs.get(spaceId) ?? 0) + 1) }
const watchers = new Map<string, number>()
const views = new Map<string, { src: TasksSnap; ex: Task[] | undefined; mo: boolean | undefined; view: TasksSnap }>()
const listeners = new Set<() => void>()
let stop: (() => void) | null = null

let version = 0
const notify = (): void => { version++; for (const l of [...listeners]) l() }
/** 任意空间的任务快照变了就加一（给「跨空间汇总」的 hook 当 useSyncExternalStore 的快照用） */
export const getTasksVersion = (): number => version

/** 合并「加载更早的」读来的留痕；内容未变时返回同一个引用（useSyncExternalStore 需要稳定快照） */
export function getTasksSnapshot(spaceId: string | null): TasksSnap {
  if (!spaceId) return EMPTY
  const src = raw.get(spaceId)
  if (!src) return EMPTY
  const ex = extra.get(spaceId)
  const mo = more.get(spaceId)
  const hit = views.get(spaceId)
  if (hit && hit.src === src && hit.ex === ex && hit.mo === mo) return hit.view
  let view = src
  if ((ex && ex.length) || mo !== undefined) {
    // 同 id 取 rev 更大者（同 rev 以主进程快照为准）：快照里的新版不被旧页盖掉，页里读来的新版也能覆盖快照里的旧版
    const exById = new Map((ex ?? []).map((t) => [t.id, t]))
    const inSrc = new Set<string>()
    const merged = src.tasks.map((t) => { inSrc.add(t.id); const e = exById.get(t.id); return e && e.rev > t.rev ? e : t })
    for (const t of ex ?? []) if (!inSrc.has(t.id)) merged.push(t)
    view = { ...src, tasks: merged, more: mo }
  }
  views.set(spaceId, { src, ex, mo, view })
  return view
}

// 约定：任何内容改动都使任务 rev 递增（计划 1/2），所以只比 id + rev 就能判断快照是否相同
function same(a: TasksSnap | undefined, b: TasksSnap): boolean {
  return !!a && a.ready === b.ready && a.rev === b.rev && a.stale === b.stale && a.truncated === b.truncated && a.synced === b.synced &&
    a.gone === b.gone && a.error === b.error && a.tasks.length === b.tasks.length && a.tasks.every((t, i) => t.id === b.tasks[i].id && t.rev === b.tasks[i].rev)
}
function put(spaceId: string, next: TasksSnap): void {
  if (same(raw.get(spaceId), next)) return
  raw.set(spaceId, next)
  notify()
}

function refresh(spaceId: string): void {
  const api = roomApi()
  if (!api?.tasks) return
  const my = (seqs.get(spaceId) ?? 0) + 1
  seqs.set(spaceId, my)
  // 乱序回包只认最后一次请求
  void api.tasks(spaceId).then((r) => {
    if (seqs.get(spaceId) !== my) return
    if (r.ok) {
      // 房主 rev 回退（重建 / 回档）：整快照取胜，之前读来的更早留痕作废（同计划 2 的 reset 语义）
      if (r.rev < (raw.get(spaceId)?.rev ?? 0)) dropExtra(spaceId)
      put(spaceId, { ready: true, tasks: r.tasks, rev: r.rev, stale: r.stale, truncated: r.truncated, synced: r.synced !== false, gone: r.gone, error: false, more: undefined })
    }
    // 房间没了（退出 / 关闭后被清）：旧任务不再有意义，清掉；其余错误保留最后的内容但标过期
    else if (r.error === 'no-room') { dropExtra(spaceId); put(spaceId, { ...EMPTY, ready: true, stale: true, error: true }) }
    else { const prev = raw.get(spaceId) ?? EMPTY; put(spaceId, { ...prev, ready: true, stale: true, error: true }) }
  }).catch(() => {
    // IPC 自己 reject（主进程没起来等）当作 {ok:false}：别让 ready 永远是 false 卡在加载态
    if (seqs.get(spaceId) !== my) return
    const prev = raw.get(spaceId) ?? EMPTY
    put(spaceId, { ...prev, ready: true, stale: true, error: true })
  })
}

function start(): void {
  const api = roomApi()
  if (!api) return
  const offs: Array<() => void> = []
  if (api.onTasksChanged) offs.push(api.onTasksChanged((e) => { if (watchers.has(e.spaceId)) refresh(e.spaceId) }))
  if (api.onChanged) offs.push(api.onChanged(() => { for (const id of watchers.keys()) refresh(id) }))
  stop = () => { for (const o of offs) o() }
}

/** 开始观察一个空间（引用计数）；返回取消函数。首个观察者拉起全局监听，最后一个走后撤掉 */
export function watchTasks(spaceId: string): () => void {
  const n = watchers.get(spaceId) ?? 0
  watchers.set(spaceId, n + 1)
  if (!stop) start()
  if (n === 0) refresh(spaceId)
  let done = false // 取消函数幂等：重复调用不误扣其他观察者
  return () => {
    if (done) return
    done = true
    const left = (watchers.get(spaceId) ?? 1) - 1
    if (left > 0) { watchers.set(spaceId, left); return }
    watchers.delete(spaceId)
    dropExtra(spaceId) // 留着 raw 当首屏缓存；更早留痕下次再翻
    seqs.set(spaceId, (seqs.get(spaceId) ?? 0) + 1) // 作废在途请求
    if (watchers.size === 0 && stop) { stop(); stop = null }
  }
}

export function subscribeTasks(cb: () => void): () => void {
  listeners.add(cb)
  return () => { listeners.delete(cb) }
}

export function useTeamTasks(spaceId: string | null): TasksSnap {
  useEffect(() => (spaceId ? watchTasks(spaceId) : undefined), [spaceId])
  return useSyncExternalStore(subscribeTasks, () => getTasksSnapshot(spaceId))
}

/** 「加载更早的留痕」：以已载入的最老一条终态任务为游标翻一页。成功后并入快照、记下「是否还有」 */
export async function loadEarlierTasks(spaceId: string): Promise<{ ok: true; added: number; more: boolean } | { ok: false; error: TaskErrorLike }> {
  const api = roomApi()
  const epoch = epochs.get(spaceId) ?? 0
  if (!api?.tasksPage) return { ok: false, error: 'offline' }
  const done = getTasksSnapshot(spaceId).tasks.filter((t) => isTerminal(t.state) && t.endedAt !== undefined)
    .sort((a, b) => (a.endedAt ?? 0) - (b.endedAt ?? 0) || (a.id < b.id ? -1 : 1))
  const oldest = done[0]
  const before = oldest ? { at: oldest.endedAt ?? 0, id: oldest.id } : null
  let r: TasksPageResult
  try { r = await api.tasksPage(spaceId, before) } catch { return { ok: false, error: 'offline' } }
  if (!r.ok) return { ok: false, error: r.error }
  // await 期间快照回退 / 房间没了 / 观察者走光：这一页属于旧世界，丢弃（不写幽灵任务）
  if ((epochs.get(spaceId) ?? 0) !== epoch || !raw.get(spaceId)?.ready) return { ok: false, error: 'offline' }
  const known = new Set(getTasksSnapshot(spaceId).tasks.map((t) => t.id))
  const exById = new Map((extra.get(spaceId) ?? []).map((t) => [t.id, t]))
  let added = 0
  for (const t of r.tasks) {
    if (!known.has(t.id)) added++
    const cur = exById.get(t.id)
    if (!cur || t.rev > cur.rev) exById.set(t.id, t)
  }
  // 超上限淘汰最先读入的（离快照最近的），保住最老端：游标取最老终态任务，淘汰最老端会让翻页原地打转
  extra.set(spaceId, [...exById.values()].slice(-EXTRA_MAX))
  more.set(spaceId, r.more)
  notify()
  return { ok: true, added, more: r.more }
}

/** 测试用：清空一切 */
export function resetTasksStoreForTest(): void {
  raw.clear(); epochs.clear(); extra.clear(); more.clear(); seqs.clear(); watchers.clear(); views.clear()
  listeners.clear(); version = 0
  if (stop) { stop(); stop = null }
}
