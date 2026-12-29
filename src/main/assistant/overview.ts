// 记忆页的数据快照（纯函数，单测在 overview.test.ts）：把 store 里的东西整理成界面要的一份。
import type { AssistantOverview } from '../../shared/assistantMemory.ts'
import type { MemoryStore } from './store.ts'

export function buildOverview(store: MemoryStore, root: string): AssistantOverview {
  const entries = store.listEntries().sort((a, b) => b.entry.modified.localeCompare(a.entry.modified))
  return {
    root,
    entries,
    archived: store.listArchived().sort((a, b) => b.modified.localeCompare(a.modified)),
    inbox: store.listInbox(),
    pending: store.listPending(),
    index: store.indexInfo()
  }
}
