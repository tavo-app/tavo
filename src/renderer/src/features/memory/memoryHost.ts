// 对话里的记忆入口归谁（统一记忆第一期 Task 7）：「记住了 N 条」的撤销、「用到 N 条记忆」点开，都要知道是哪份记忆、记忆页开在哪。
// 默认 = 个人助理（打开助理面板的记忆页）；Bot 对话面板用 Provider 换成那个 Bot 的范围，点开去 Bot 右挂的「记忆」页。
import { createContext, useContext } from 'react'
import type { MemoryScope } from '../../../../shared/assistantMemory.ts'
import { requestAssistantMemory } from '../assistant/assistantUi.ts'

export interface MemoryHost {
  scope: MemoryScope
  /** 打开这份记忆的记忆页；给了 slug 就定位到那条（条目 slug 或召回库经历 id） */
  open(slug?: string): void
}

export const ASSISTANT_MEMORY_HOST: MemoryHost = { scope: { kind: 'assistant' }, open: (slug) => requestAssistantMemory(slug) }
export const MemoryHostContext = createContext<MemoryHost>(ASSISTANT_MEMORY_HOST)
export const useMemoryHost = (): MemoryHost => useContext(MemoryHostContext)
/** 调 IPC 时带的范围：助理不带（老调用原样），Bot 带上 */
export const ipcScope = (s: MemoryScope): MemoryScope | undefined => (s.kind === 'bot' ? s : undefined)
