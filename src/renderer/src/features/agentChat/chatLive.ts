// 对话行上的 agent 与模型（ACP 通用化 P2c-1 任务 4）：叶子 id → { cli, model }。
// 照 chatTitles.ts 逐项对应：只在渲染层内存里，不进持久化 store，不走 IPC；快照每次变化换一份新的，两个字段都没变不通知。
//
// **发布方只有 AgentChatView**（发布标题那两个 effect 旁；Bot 对话面板不发布；个人助理面板也不发布、先清掉——它的工具栏不画模型芯片，
//   「与芯片同源」不成立，助理也不在任何对话列表里，P2c-1 任务 14）：
//   - cli   = 下拉此刻选中的那家（`selected?.id`），起会话前后都发，下拉一换就跟着变——pane.cli 只在建面板时写一次，换过它不变；
//   - model = 会话中输入框模型芯片上那串（`knownModelLabel(chipModelInputs(…))`，与芯片同一个算法）；空态不发（空态芯片的清单
//             是 StartupModelPicker 自己拉的，ACV 手上没有），不知道（''）也不发；
//   - 卸载时清掉。
// **读者不直接读这张表拼行**，一律走 chatRowMeta.ts 的 `chatRowMetaOf`（先后在那里）。
import { useSyncExternalStore } from 'react'

export interface ChatLive {
  cli?: string
  model?: string
}

let snapshot: ReadonlyMap<string, ChatLive> = new Map()
const subs = new Set<() => void>()

/** 发布一个叶子的 agent 与模型；null / 两个字段都空 = 清除。两个字段都没变什么都不做 */
export function publishChatLive(leafId: string, value: ChatLive | null): void {
  const cli = value?.cli || undefined
  const model = value?.model || undefined
  const cur = snapshot.get(leafId)
  if (cur?.cli === cli && cur?.model === model) return
  const m = new Map(snapshot)
  if (!cli && !model) m.delete(leafId)
  else m.set(leafId, { ...(cli ? { cli } : {}), ...(model ? { model } : {}) })
  snapshot = m
  for (const cb of subs) cb()
}

export function getChatLive(): ReadonlyMap<string, ChatLive> {
  return snapshot
}

export function subscribeChatLive(cb: () => void): () => void {
  subs.add(cb)
  return () => subs.delete(cb)
}

/** 列对话行的地方用：订阅整张表（行数有限，按引用换快照，不需要按叶子细分） */
export function useChatLive(): ReadonlyMap<string, ChatLive> {
  return useSyncExternalStore(subscribeChatLive, getChatLive)
}

/** 只订阅一个叶子那一项（画布节点头用，P2c-1 任务 7：每个面板都挂着它，别的对话换 agent / 模型时不让所有面板重渲染）。
 *  publish 时别的叶子的对象原样搬进新表，引用不变，所以这里按引用比就够。读到的照样交给 chatRowMetaOf，不自己拼行 */
export function useChatLiveOf(leafId: string): ChatLive | undefined {
  return useSyncExternalStore(subscribeChatLive, () => snapshot.get(leafId))
}

/** 仅测试用 */
export function __resetChatLive(): void {
  snapshot = new Map()
  subs.clear()
}
