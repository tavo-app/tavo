// Sidebar-only projection: the tab bar keeps its original order and classification.
import { sessionRowsOf, type RowTab, type SessionRow } from './sessionRows.ts'
import { collectLeaves } from '../../layout.ts'
import type { CanvasNode } from '../../store/canvas/types.ts'
import type { TabRow } from '../status/machine.ts'
import { isWaiting } from '../status/statusTag.ts'
import type { RemoteRunningRow } from '../agentChat/remoteRunning.ts'

export interface OwnedSessionRow extends SessionRow { projectId: string; projectName: string }
export const NO_SESSIONS: readonly OwnedSessionRow[] = []

export function ownedSessionRows<T extends RowTab>(
  tabs: readonly T[], projects: readonly { id: string; name: string }[], titles: ReadonlyMap<string, string>,
  isAssistant: (tab: T) => boolean, fallback: string
): Map<string, OwnedSessionRow[]> {
  const buckets = new Map(projects.map(p => [p.id, [] as T[]]))
  for (const tab of tabs) if (tab.projectId) buckets.get(tab.projectId)?.push(tab)
  return new Map(projects.map(p => [p.id,
    sessionRowsOf(buckets.get(p.id)!, p.id, titles, isAssistant, fallback).chats
      .map(row => ({ ...row, projectId: p.id, projectName: p.name }))
  ]))
}

/** 侧栏顶上两块磁贴的清单：轮到你 / 运行中。**只是索引**：对话在所属项目下照旧列着（清单可以收起、可以切到另一块，行不能跟着消失）。
 *  一条对话只进一块：在跑但叫了你算「轮到你」（同 statusTag 的判据）。
 *  remote：在跑的远程 AI 子任务（remoteRunningRows），不是会话，单独成一种行进运行中；只留 all 里有的项目（= 当前空间），按项目顺序排 */
export function splitSessionGroups(all: ReadonlyMap<string, OwnedSessionRow[]>, states: readonly Pick<TabRow, 'tabId' | 'top' | 'attn'>[], remote: readonly RemoteRunningRow[] = []) {
  const byTab = new Map(states.map(s => [s.tabId, s]))
  const waiting: OwnedSessionRow[] = [], running: OwnedSessionRow[] = [], remoteRows: RemoteRunningRow[] = []
  // Walk projects and original tabs, not the order in which their signals arrived.
  for (const [id, open] of all) {
    for (const row of open) {
      const st = byTab.get(row.tabId)
      if (!st) continue
      if (isWaiting(st.top, st.attn)) waiting.push(row)
      else if (st.top === 'running') running.push(row)
    }
    for (const r of remote) if (r.projectId === id) remoteRows.push(r)
  }
  return { waiting, running, remote: remoteRows }
}

// Same identity as AgentChatView's history writer. Check every agent leaf of the open tab,
// not just the active one, and never dedup by title (two real chats may have identical titles).
export function openSessionHistoryKeys(
  open: readonly Pick<OwnedSessionRow, 'tabId' | 'chatLeafId'>[], tabs: readonly RowTab[],
  frames: readonly {nodes: readonly Pick<CanvasNode, 'leafId' | 'chatId' | 'id'>[]}[]
): Set<string> {
  const keys = new Set<string>()
  if (!open.length) return keys
  const chatByTab = new Map(open.map(row => [row.tabId, row.chatLeafId]))
  const nodes = new Map<string, string>()
  for (const frame of frames) for (const node of frame.nodes) {
    if (node.leafId && !nodes.has(node.leafId)) nodes.set(node.leafId, node.chatId ?? node.id)
  }
  for (const tab of tabs) {
    const chatLeafId = chatByTab.get(tab.id)
    if (chatLeafId === undefined) continue
    for (const leaf of collectLeaves(tab.root)) {
      const { id, pane } = leaf
      if (pane.kind === 'agent') {
        if (pane.owner !== 'assistant') keys.add(nodes.get(id) ?? (pane.historyKey || id))
      } else if (id === chatLeafId) {
        // Bot 会话/成员等可直接作为行的叶子；没有画布节点时，主线按叶子 id 排除对应存档。
        keys.add(nodes.get(id) ?? id)
      }
    }
  }
  return keys
}
