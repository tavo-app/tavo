// 渲染层共享的团队卡片快照：按 spaceId 缓存，引用计数订阅（每个被观察的空间一份），
// 刷新来源 room:cardsChanged（按空间）与 room:changed（全部在看的空间）。写法同 roomStatusStore。
import { useEffect, useSyncExternalStore } from 'react'
import type { Card } from '../../../../../shared/roomCards.ts'

/** synced = 已经拿到过房主的真实内容（刚启动还没副本时主进程报 false，此时空列表不代表没卡片）；error = 最近一次读取失败（内容是旧的） */
export interface CardsSnap { ready: boolean; cards: Card[]; rev: number; stale: boolean; truncated: boolean; synced: boolean; error: boolean }
const EMPTY: CardsSnap = { ready: false, cards: [], rev: 0, stale: false, truncated: false, synced: false, error: false }

type CardsResult = { ok: true; rev: number; cards: Card[]; stale: boolean; truncated: boolean; synced?: boolean } | { ok: false; error: string }
interface RoomApi {
  cards?: (spaceId: string) => Promise<CardsResult>
  onCardsChanged?: (cb: (e: { spaceId: string }) => void) => () => void
  onChanged?: (cb: () => void) => () => void
}
const roomApi = (): RoomApi | undefined => (globalThis as { window?: { api?: { room?: RoomApi } } }).window?.api?.room

const raw = new Map<string, CardsSnap>()
const seqs = new Map<string, number>()
const watchers = new Map<string, number>()
const hidden = new Set<string>()
let hiddenVer = 0
const views = new Map<string, { src: CardsSnap; ver: number; view: CardsSnap }>()
const listeners = new Set<() => void>()
let stop: (() => void) | null = null

const notify = (): void => { for (const l of [...listeners]) l() }

/** 过滤本地隐藏项；内容未变时返回同一个引用（useSyncExternalStore 需要稳定快照） */
export function getCardsSnapshot(spaceId: string | null): CardsSnap {
  if (!spaceId) return EMPTY
  const src = raw.get(spaceId)
  if (!src) return EMPTY
  const hit = views.get(spaceId)
  if (hit && hit.src === src && hit.ver === hiddenVer) return hit.view
  const view = hidden.size && src.cards.some((c) => hidden.has(c.id)) ? { ...src, cards: src.cards.filter((c) => !hidden.has(c.id)) } : src
  views.set(spaceId, { src, ver: hiddenVer, view })
  return view
}

function same(a: CardsSnap | undefined, b: CardsSnap): boolean {
  return !!a && a.ready === b.ready && a.rev === b.rev && a.stale === b.stale && a.truncated === b.truncated && a.synced === b.synced && a.error === b.error &&
    a.cards.length === b.cards.length && a.cards.every((c, i) => c.id === b.cards[i].id && c.rev === b.cards[i].rev)
}
function put(spaceId: string, next: CardsSnap): void {
  if (same(raw.get(spaceId), next)) return
  raw.set(spaceId, next)
  notify()
}

function refresh(spaceId: string): void {
  const api = roomApi()
  if (!api?.cards) return
  const my = (seqs.get(spaceId) ?? 0) + 1
  seqs.set(spaceId, my)
  // 乱序回包只认最后一次请求
  void api.cards(spaceId).then((r) => {
    if (seqs.get(spaceId) !== my) return
    if (r.ok) put(spaceId, { ready: true, cards: r.cards, rev: r.rev, stale: r.stale, truncated: r.truncated, synced: r.synced !== false, error: false })
    // 房间没了（退出 / 被撤销 / 关闭）：旧卡片不再有意义，清掉；其余错误保留最后的内容但标过期
    else if (r.error === 'no-room') put(spaceId, { ...EMPTY, ready: true, stale: true, error: true })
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
  if (api.onCardsChanged) offs.push(api.onCardsChanged((e) => { if (watchers.has(e.spaceId)) refresh(e.spaceId) }))
  if (api.onChanged) offs.push(api.onChanged(() => { for (const id of watchers.keys()) refresh(id) }))
  stop = () => { for (const o of offs) o() }
}

/** 开始观察一个空间（引用计数）；返回取消函数。首个观察者拉起全局监听，最后一个走后撤掉 */
export function watchSpace(spaceId: string): () => void {
  const n = watchers.get(spaceId) ?? 0
  watchers.set(spaceId, n + 1)
  if (!stop) start()
  if (n === 0) refresh(spaceId)
  return () => {
    const left = (watchers.get(spaceId) ?? 1) - 1
    if (left > 0) { watchers.set(spaceId, left); return }
    watchers.delete(spaceId)
    seqs.set(spaceId, (seqs.get(spaceId) ?? 0) + 1) // 作废在途请求
    if (watchers.size === 0 && stop) { stop(); stop = null }
  }
}

export function subscribeCards(cb: () => void): () => void {
  listeners.add(cb)
  return () => { listeners.delete(cb) }
}

/** 撤回提示条期间本地隐藏；unhide 还原 */
export function hideCard(id: string): void { if (!hidden.has(id)) { hidden.add(id); hiddenVer++; notify() } }
/** 当前被本地隐藏（撤回提示条期间）的卡片 id：位置清理要把它们当作还活着 */
export const hiddenIds = (): string[] => [...hidden]
export function unhideCard(id: string): void { if (hidden.delete(id)) { hiddenVer++; notify() } }

export function useTeamCards(spaceId: string | null): CardsSnap {
  useEffect(() => (spaceId ? watchSpace(spaceId) : undefined), [spaceId])
  return useSyncExternalStore(subscribeCards, () => getCardsSnapshot(spaceId))
}

/** 测试用：清空一切 */
export function resetCardsStoreForTest(): void {
  raw.clear(); seqs.clear(); watchers.clear(); hidden.clear(); views.clear(); hiddenVer = 0
  listeners.clear()
  if (stop) { stop(); stop = null }
}
