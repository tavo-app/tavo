// 投递列表「这一屏画哪几格」的纯计算（2026-12-21）。岛的高度固定，对话再多也不长高：多的翻页。
import { byUrgency, inQueue, isBusy, type DropChat, type DropTargets } from '../../shared/islandDrop.ts'

/** 左列选中的是「状态队列」（跨项目：等审批 → 正在跑 → 刚说完）；其他值是项目 id */
export const QUEUE = 'queue'
export const PER_QUEUE = 6
export const PER_PROJECT = 8

export interface DropScreen {
  /** 左列此刻选中的 */
  proj: string
  /** 大格（状态队列） */
  big: boolean
  chats: DropChat[]
  page: number
  pages: number
  total: number
}

export const queueOf = (t: DropTargets): DropChat[] => t.chats.filter(inQueue).sort(byUrgency)

/** 打开岛先看哪一页：队列里有东西看队列，空的就看最近用过的项目 */
export function firstProj(t: DropTargets): string {
  if (t.chats.some(inQueue) || !t.projects.length) return QUEUE
  let best = t.projects[0].id
  let at = -1
  for (const c of t.chats) if ((c.at ?? 0) > at) { at = c.at ?? 0; best = c.project }
  return best
}

export function screenOf(t: DropTargets, picked: string | null, page: number, query: string): DropScreen {
  const known = picked === QUEUE || t.projects.some((p) => p.id === picked)
  const proj = picked && known ? picked : firstProj(t)
  const q = query.trim().toLowerCase()
  const names = new Map(t.projects.map((p) => [p.id, p.name]))
  const all = q
    ? t.chats.filter((c) => `${names.get(c.project) ?? ''} ${c.name} ${c.goal}`.toLowerCase().includes(q)).sort(byUrgency)
    : proj === QUEUE ? queueOf(t) : t.chats.filter((c) => c.project === proj).sort(byUrgency)
  const big = !q && proj === QUEUE
  const per = big ? PER_QUEUE : PER_PROJECT
  const pages = Math.max(1, Math.ceil(all.length / per))
  const at = Math.min(Math.max(0, page), pages - 1)
  return { proj, big, chats: all.slice(at * per, at * per + per), page: at, pages, total: all.length }
}

export const projectStats = (t: DropTargets, id: string): { chats: number; busy: number } => {
  let chats = 0, busy = 0
  for (const c of t.chats) if (c.project === id) { chats++; if (isBusy(c)) busy++ }
  return { chats, busy }
}

/** 多久以前：分 / 时 / 天 */
export function agoOf(at: number | undefined, now: number): { unit: 'm' | 'h' | 'd'; n: number } | null {
  if (!at) return null
  const m = Math.max(1, Math.floor((now - at) / 60_000))
  if (m < 60) return { unit: 'm', n: m }
  const h = Math.floor(m / 60)
  return h < 24 ? { unit: 'h', n: h } : { unit: 'd', n: Math.floor(h / 24) }
}
