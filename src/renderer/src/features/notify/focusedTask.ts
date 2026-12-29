// 「用户此刻正盯着哪个任务」——小E 语音用它判断要不要开口（盯着的那个不念）。
// 提示音不看这个（老规矩：主窗口在前台也响）。窗口没有系统焦点（切去别的 app）时一个都不算聚焦：人不在屏幕前，更该念。
import { collectLeaves } from '../../layout.ts'
import type { LayoutNode } from '../../layout.ts'

interface TabLike {
  id: string
  root: LayoutNode
  activeLeafId?: string
}
export interface FocusState {
  viewMode: string
  tabs: readonly TabLike[]
  activeTabId: string | null
  canvasSel: readonly string[]
  canvas: { frames: readonly { id: string; nodes: readonly { id: string; leafId?: string }[] }[] }
}

function taskIdOfLeaf(tabs: readonly TabLike[], leafId: string | undefined): string | null {
  if (!leafId) return null
  for (const t of tabs) {
    const leaf = collectLeaves(t.root).find((l) => l.id === leafId)
    if (!leaf) continue
    const p = leaf.pane as { kind: string; ptyId?: string; sessionId?: string }
    if (p.kind === 'terminal') return p.ptyId ?? null
    if (p.kind === 'agent') return p.sessionId ?? null
    return null
  }
  return null
}

/** 返回聚焦中的任务 id（终端 ptyId / 对话 sessionId），没有则 null */
export function focusedTaskId(s: FocusState, windowFocused: boolean): string | null {
  if (!windowFocused) return null
  if (s.viewMode === 'canvas') {
    if (s.canvasSel.length !== 1 || !s.canvasSel[0].startsWith('n:')) return null
    const [, fid, nid] = s.canvasSel[0].split(':')
    const leafId = s.canvas.frames.find((f) => f.id === fid)?.nodes.find((n) => n.id === nid)?.leafId
    return taskIdOfLeaf(s.tabs, leafId)
  }
  const tab = s.tabs.find((t) => t.id === s.activeTabId)
  return taskIdOfLeaf(s.tabs, tab?.activeLeafId)
}
