// 手机看一段对话的「插件」「终端」时，主进程来问的那一步：接了哪些插件、快捷终端是哪个 pty。只有主进程问得着，不在手机白名单里。
import { pluginIdsOf } from '../../../../shared/pluginIds.ts'
import type { CanvasFrame } from '../../store/canvas/types'
import type { QuickTermStatus } from '../agentChat/quickTermRegistry.ts'
import type { TermMark } from '../agentChat/quickTermMark.ts'
import { chatNodeOf, type LeafInfo } from './collect.ts'

export interface ChatDockSources {
  paneOf(leafId: string): { pluginIds?: unknown; pluginId?: unknown } | null
  /** 对话快捷终端的登记（按 leafId） */
  term: { ptyIdOf(id: string): string | null; statusOf(id: string): QuickTermStatus | null; markOf(id: string): TermMark }
}
export function chatDockOf(frames: CanvasFrame[], leaves: ReadonlyMap<string, LeafInfo>, projectId: string, ask: { nodeId?: unknown; sessionId?: unknown }, d: ChatDockSources) {
  const n = chatNodeOf(frames, leaves, projectId, ask)
  if (!n) return null
  const leaf = n.leafId ?? ''
  return {
    scope: { projectId, moduleId: n.id, historyKey: n.chatId ?? n.id },
    attached: pluginIdsOf(n.pane ? (n.pane as { pluginIds?: unknown; pluginId?: unknown }) : d.paneOf(leaf)),
    term: { ptyId: d.term.ptyIdOf(leaf), status: d.term.statusOf(leaf), running: d.term.markOf(leaf) === 'running' }
  }
}
