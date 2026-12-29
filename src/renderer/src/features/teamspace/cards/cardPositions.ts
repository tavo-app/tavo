// 团队卡片的本机位置：已保存位置（layoutGet / layoutPut，只在本机、每个空间一份）+ 会话内自动位置
// （findFreeSlot 算一次就记住、不落盘）+ 拖动中的临时位置。优先级：拖动中 > 已保存 > 自动。
// 与 cardsStore 同写法：模块级缓存 + useSyncExternalStore；纯逻辑部分不碰 React，node --test 直接测。
import { useEffect, useSyncExternalStore } from 'react'
import type { Card } from '../../../../../shared/roomCards.ts'
import { canPruneSnap } from './cardsModel.ts'
import { hiddenIds } from './cardsStore.ts'
import { CARD_W, estimateCardHeight, findFreeSlot, type Rect } from './cardLayout.ts'

type Pos = { x: number; y: number }
export interface PositionsSnap { loaded: boolean; pos: Record<string, Pos> }
const EMPTY: PositionsSnap = { loaded: false, pos: {} }

interface RoomApi {
  layoutGet?: () => Promise<Record<string, Record<string, Pos>>>
  layoutPut?: (spaceId: string, pos: Record<string, Pos>) => Promise<{ ok: boolean }>
  layoutPrune?: (spaceId: string, alive: string[]) => Promise<{ ok: boolean }>
}
const roomApi = (): RoomApi | undefined => (globalThis as { window?: { api?: { room?: RoomApi } } }).window?.api?.room

let loaded = false
let loading: Promise<void> | null = null
const saved = new Map<string, Record<string, Pos>>()
const auto = new Map<string, Record<string, Pos>>()
const local = new Map<string, Record<string, Pos>>()
const sizes = new Map<string, Record<string, { w: number; h: number }>>()
const snaps = new Map<string, PositionsSnap>()
const listeners = new Set<() => void>()

const bucket = (m: Map<string, Record<string, Pos>>, spaceId: string): Record<string, Pos> => {
  let b = m.get(spaceId)
  if (!b) { b = Object.create(null) as Record<string, never>; m.set(spaceId, b) }
  return b
}
const invalidate = (spaceId: string): void => { snaps.delete(spaceId); for (const l of [...listeners]) l() }

export function getPositions(spaceId: string | null): PositionsSnap {
  if (!spaceId) return EMPTY
  const hit = snaps.get(spaceId)
  if (hit) return hit
  const snap: PositionsSnap = { loaded, pos: { ...auto.get(spaceId), ...saved.get(spaceId), ...local.get(spaceId) } }
  snaps.set(spaceId, snap)
  return snap
}
export function subscribePositions(cb: () => void): () => void {
  listeners.add(cb)
  return () => { listeners.delete(cb) }
}

/** 读一次本机保存的位置（所有空间）。失败就当没有，全部走自动位置 */
export function loadPositions(): Promise<void> {
  if (loaded) return Promise.resolve()
  if (loading) return loading
  loading = (async () => {
    try {
      const all = await roomApi()?.layoutGet?.()
      if (all && typeof all === 'object') for (const [sid, p] of Object.entries(all)) if (p && typeof p === 'object') saved.set(sid, { ...p })
    } catch { /* 读不出来：全自动 */ }
    loaded = true
    snaps.clear()
    for (const l of [...listeners]) l()
  })()
  return loading
}

/** 给还没有位置的卡片分配空位（一次，之后稳定）。view = 当前视野（世界坐标），extra = 其它要避开的矩形 */
export function placeCards(spaceId: string, cards: Card[], view: Rect, extra: Rect[] = []): void {
  if (!loaded) return
  const sv = saved.get(spaceId) ?? {}
  const au = bucket(auto, spaceId)
  const sz = sizes.get(spaceId) ?? {}
  const rectOf = (c: Card, p: Pos): Rect => ({ x: p.x, y: p.y, w: CARD_W, h: sz[c.id]?.h ?? estimateCardHeight(c) })
  let changed = false
  for (const c of cards) {
    if (sv[c.id] || au[c.id]) continue
    const occupied = [...extra, ...cards.filter((o) => sv[o.id] || au[o.id]).map((o) => rectOf(o, sv[o.id] ?? au[o.id]))]
    au[c.id] = findFreeSlot(occupied, view, { w: CARD_W, h: estimateCardHeight(c) })
    changed = true
  }
  if (changed) invalidate(spaceId)
}

/** 记录卡片真实高度（DOM 量到的），之后自动找空位时更准 */
export function noteCardHeight(spaceId: string, id: string, h: number): void {
  const b = sizes.get(spaceId) ?? {}
  b[id] = { w: CARD_W, h }
  sizes.set(spaceId, b)
}

/** 拖动中：只改内存，不落盘 */
export function setLocalPos(spaceId: string, id: string, x: number, y: number): void {
  bucket(local, spaceId)[id] = { x, y }
  invalidate(spaceId)
}

/** 拖动结束：写入本地缓存并落盘 */
export function commitPos(spaceId: string, id: string, x: number, y: number): void {
  bucket(saved, spaceId)[id] = { x, y }
  delete bucket(local, spaceId)[id]
  invalidate(spaceId)
  void roomApi()?.layoutPut?.(spaceId, { [id]: { x, y } })?.catch?.(() => undefined)
}

// ── 任务窗口卡（features/teamspace/tasks）共用这份位置存储：位置 id = tw:<成员>，同一个 layoutGet / Put / Prune 文件 ──
let protectedIds = new Map<string, string[]>()
/** 声明「这些位置 id 不是卡片，清理时别删」（任务窗口卡的 tw:<成员>）。每次窗口集合变化时调一次 */
export function protectPositionIds(spaceId: string, ids: string[]): void { protectedIds.set(spaceId, ids) }

/** 给还没有位置的非卡片方块（任务窗口卡）分配空位，规矩同 placeCards：只算一次，之后稳定；会避开已有的卡片 / 方块位置（cards 用来估已有卡片的高度）。
 *  自动位置只在会话内，不落盘：没拖过的窗口卡重启后会重新找空位，拖过（commit）才保存。 */
export function placeBoxes(spaceId: string, boxes: Array<{ id: string; w: number; h: number }>, view: Rect, extra: Rect[] = [], cards: Card[] = []): void {
  if (!loaded) return
  const sv = saved.get(spaceId) ?? {}
  const au = bucket(auto, spaceId)
  const sz = sizes.get(spaceId) ?? {}
  const cardById = new Map(cards.map((c) => [c.id, c]))
  const dim = new Map(boxes.map((b) => [b.id, b]))
  const rectOf = (id: string, p: Pos): Rect => ({ x: p.x, y: p.y, w: dim.get(id)?.w ?? CARD_W, h: sz[id]?.h ?? dim.get(id)?.h ?? (cardById.get(id) ? estimateCardHeight(cardById.get(id) as Card) : 160) })
  let changed = false
  for (const b of boxes) {
    if (sv[b.id] || au[b.id]) continue
    const taken = [...Object.entries(sv), ...Object.entries(au)].map(([id, p]) => rectOf(id, p))
    au[b.id] = findFreeSlot([...extra, ...taken], view, { w: b.w, h: b.h })
    changed = true
  }
  if (changed) invalidate(spaceId)
}

let pruneTimers = new Map<string, ReturnType<typeof setTimeout>>()
/** 卡片集合变化：清掉已不存在卡片的位置（内存立即、落盘由调用方去抖） */
export function prunePositions(spaceId: string, alive: string[]): void {
  // 任务窗口卡的位置 id（tw:<成员>）不在卡片列表里，但要当作还活着（D27）
  const keep = new Set([...alive, ...(protectedIds.get(spaceId) ?? [])])
  let changed = false
  for (const m of [saved, auto, local, sizes as Map<string, Record<string, unknown>>]) {
    const b = m.get(spaceId)
    if (!b) continue
    for (const id of Object.keys(b)) if (!keep.has(id)) { delete b[id]; changed = true }
  }
  if (changed) invalidate(spaceId)
  void roomApi()?.layoutPrune?.(spaceId, [...keep])?.catch?.(() => undefined)
}
/** 取消还没到点的去抖清理（卡片列表变得不可信 / 组件卸载时用，免得旧计时器拿着旧的「存活列表」去删位置） */
export function cancelPrune(spaceId: string): void {
  const t = pruneTimers.get(spaceId)
  if (t) { clearTimeout(t); pruneTimers.delete(spaceId) }
}
/** 按当前卡片快照决定：可信 → 排一次去抖清理；不可信 → 取消已排的（卡片列表变得不可信时旧计时器不能再动手） */
export function reconcilePrune(spaceId: string, snap: Parameters<typeof canPruneSnap>[0] & { cards: Card[] }, stale: boolean): void {
  if (canPruneSnap(snap, stale)) prunePositionsLater(spaceId, snap.cards.map((c) => c.id))
  else cancelPrune(spaceId)
}
/** 去抖版：卡片被撤回后留一段时间给「撤销」，别立刻丢位置；到点时撤回提示条里（本地隐藏）的卡片也算还活着，超过 8 秒才撤销也能回到原位 */
export function prunePositionsLater(spaceId: string, alive: string[], ms = 8000): void {
  const t = pruneTimers.get(spaceId)
  if (t) clearTimeout(t)
  pruneTimers.set(spaceId, setTimeout(() => { pruneTimers.delete(spaceId); prunePositions(spaceId, [...alive, ...hiddenIds()]) }, ms))
}

export function useCardPositions(spaceId: string | null): PositionsSnap & {
  place: (cards: Card[], view: Rect, extra?: Rect[]) => void
  /** 非卡片方块（任务窗口卡）的自动摆位 */
  placeBoxes: (boxes: Array<{ id: string; w: number; h: number }>, view: Rect, extra?: Rect[], cards?: Card[]) => void
  commit: (id: string, x: number, y: number) => void
  setLocal: (id: string, x: number, y: number) => void
} {
  useEffect(() => { void loadPositions() }, [])
  const snap = useSyncExternalStore(subscribePositions, () => getPositions(spaceId))
  return {
    ...snap,
    place: (cards, view, extra) => { if (spaceId) placeCards(spaceId, cards, view, extra) },
    placeBoxes: (boxes, view, extra, cards) => { if (spaceId) placeBoxes(spaceId, boxes, view, extra, cards) },
    commit: (id, x, y) => { if (spaceId) commitPos(spaceId, id, x, y) },
    setLocal: (id, x, y) => { if (spaceId) setLocalPos(spaceId, id, x, y) }
  }
}

export function resetPositionsForTest(): void {
  loaded = false; loading = null
  saved.clear(); auto.clear(); local.clear(); sizes.clear(); snaps.clear(); listeners.clear(); protectedIds = new Map()
  for (const t of pruneTimers.values()) clearTimeout(t)
  pruneTimers = new Map()
}
