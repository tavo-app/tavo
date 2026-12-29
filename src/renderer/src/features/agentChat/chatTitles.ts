// 会话标题注册表（2026-11-01，一期 1a）：叶子 id → 标题。
// AgentChatView 在第一条用户消息出现 / 变化时发布，卸载时清掉；侧栏订阅它列会话行。
// 照 chatInUse.ts 的写法：只在渲染层内存里，不进持久化 store，不走 IPC——标题随对话内容来，存档里本来就有。
// 快照每次变化换一份新的（订阅者按引用判断要不要重渲染），标题没变不通知。
import { useSyncExternalStore } from 'react'

let snapshot: ReadonlyMap<string, string> = new Map()
const subs = new Set<() => void>()

/** 发布一个叶子的标题；null / 空 = 清除。没变化什么都不做 */
export function publishChatTitle(leafId: string, title: string | null): void {
  const next = title || null
  const cur = snapshot.get(leafId) ?? null
  if (cur === next) return
  const m = new Map(snapshot)
  if (next === null) m.delete(leafId)
  else m.set(leafId, next)
  snapshot = m
  for (const cb of subs) cb()
}

export function getChatTitles(): ReadonlyMap<string, string> {
  return snapshot
}

export function subscribeChatTitles(cb: () => void): () => void {
  subs.add(cb)
  return () => subs.delete(cb)
}

/** 侧栏用：订阅整张表（会话行数量有限，按引用换快照，不需要按叶子细分） */
export function useChatTitles(): ReadonlyMap<string, string> {
  return useSyncExternalStore(subscribeChatTitles, getChatTitles)
}

/** 仅测试用 */
export function __resetChatTitles(): void {
  snapshot = new Map()
  subs.clear()
}
