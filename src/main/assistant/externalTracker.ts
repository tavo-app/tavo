// 「读过外部内容」标记的对外接口：有对话存档名的按存档名落盘（externalFlags.ts），没有的（只有老数据；无痕对话也有 asst- 存档名）退回按会话 id 的内存标记。
// 纯逻辑，两个依赖注入，单测直接跑。
import type { ExternalFlags } from './externalFlags.ts'

export interface ExternalTracker {
  mark(sessionId: string): void
  isExternal(sessionId: string | undefined): boolean
  /** 进程退出：只清没有存档名的那种内存标记；按存档名落盘的不动 */
  forget(sessionId: string): void
  /** 删对话：按存档名清掉落盘的标记（externalFlags.forget） */
  forgetChat(chatKey: string): void
}

export function createExternalTracker(deps: { flags: () => ExternalFlags; chatKeyOf: (sessionId: string) => string | undefined }): ExternalTracker {
  const memory = new Set<string>()
  return {
    mark(sessionId) {
      const key = deps.chatKeyOf(sessionId)
      if (key) deps.flags().mark(key)
      else memory.add(sessionId)
    },
    isExternal(sessionId) {
      if (!sessionId) return false
      if (memory.has(sessionId)) return true
      const key = deps.chatKeyOf(sessionId)
      return key ? deps.flags().has(key) : false
    },
    forget(sessionId) { memory.delete(sessionId) },
    forgetChat(chatKey) { if (chatKey) deps.flags().forget(chatKey) }
  }
}
