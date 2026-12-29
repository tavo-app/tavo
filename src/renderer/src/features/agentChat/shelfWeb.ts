// 把 shelfWebRegistry.ts 接上 store：哪个画布节点算哪段对话、关掉窗口后清理、对话里点网址走哪儿。
import { useSyncExternalStore } from 'react'
import { useStore, type AppState } from '../../store'
import { collectLeaves } from '../../layout'
import { createShelfWebRegistry, type ShelfWebState } from './shelfWebRegistry.ts'

let serial = 0
const registry = createShelfWebRegistry(
  () => globalThis.localStorage,
  () => 'web-' + Date.now().toString(36) + '-' + (serial++).toString(36)
)
export const shelfWeb = registry

/** 工作栏的身份：画布节点 id + 这段对话的 id。ConversationShelf 用它的 owner / history 拼出同一个 */
export const shelfWebKeyOf = (owner: string, history: string): string => owner + '|' + history

/**
 * 这个节点的对话有没有右挂菜单，有就给它的键。认的条件和工作栏自己一样（shelfOwner / BotConversationShelf）：
 * 个人对话与项目 Bot 的对话有；团队成员、定时任务的对话（pane.owner）和终端没有，它们打开的网页照旧放画布。
 */
export function shelfWebTarget(s: AppState, at: { nodeId?: string; leafId?: string }): { key: string; frameId: string; nodeId: string } | null {
  if (!at.nodeId && !at.leafId) return null
  for (const f of s.canvas.frames) {
    const n = f.nodes.find((x) => (at.nodeId ? x.id === at.nodeId : x.leafId === at.leafId))
    if (!n) continue
    const pane = n.leafId ? s.tabs.flatMap((t) => collectLeaves(t.root)).find((l) => l.id === n.leafId)?.pane : n.pane
    const history = pane?.kind === 'agent' && !pane.owner ? (n.chatId ?? n.id) : pane?.kind === 'botConversation' ? pane.conversationId : null
    return history ? { key: shelfWebKeyOf(n.id, history), frameId: f.id, nodeId: n.id } : null
  }
  return null
}

let watching = false
/** 第一次用到才订阅（这个模块被工作栏静态引进来，导入时不许有副作用，同 quickTerm.ts）：画布节点没了，它的网页一起清 */
function watchStore(): void {
  if (watching) return
  watching = true
  let timer = 0
  useStore.subscribe((s, prev) => {
    if (s.canvas.frames === prev.canvas.frames || timer) return
    timer = window.setTimeout(() => {
      timer = 0
      const nodes = new Set(useStore.getState().canvas.frames.flatMap((f) => f.nodes.map((n) => n.id)))
      // 一个节点都没有 = 画布还没读进来，别把存着的清掉
      if (nodes.size) registry.sweep((k) => nodes.has(k.slice(0, k.indexOf('|'))))
    }, 1000)
  })
}

export function openInShelf(key: string, url: string, byUser: boolean): { id: string; reused: boolean } {
  watchStore()
  return registry.open(key, url, byUser)
}
/** 「+」与没有网页时点窄轨「网页」：开一个空页签（满了返回 null） */
export function blankInShelf(key: string): string | null {
  watchStore()
  return registry.blank(key)
}
export function useShelfWeb(key: string): ShelfWebState {
  return useSyncExternalStore(registry.subscribe, () => registry.of(key))
}
