import { collectLeaves, type LayoutNode } from '../../layout.ts'

/** A history can have only one writable canvas mount. No copy/delete migration. */
export function canMountHistory(frames: {id:string; nodes:{id:string; chatId?:string}[]}[], frameId:string, nodeId:string, chatId:string): boolean {
  if (!/^[a-zA-Z0-9_-]+$/.test(chatId)) return false
  if (!frames.find(f => f.id === frameId)?.nodes.some(n => n.id === nodeId)) return false
  return !frames.some(f => f.nodes.some(n => (f.id !== frameId || n.id !== nodeId) && (n.chatId ?? n.id) === chatId))
}

type MountFrame = { id: string; nodes: readonly { id: string; leafId?: string; chatId?: string }[] }
type MountTab = { root: unknown }

/** 这段存档此刻挂在哪（ACP 通用化 P2c-1 任务 11：画布左侧抽屉从历史开对话前后的检查）。口径同 AgentChatView 的 histKey：
 *  有画布节点的对话 = 节点 `chatId ?? 节点 id`；没有节点的分屏对话 = `pane.historyKey || leafId`（助理对话有自己的存档名，不在这里）。
 *  `exceptLeafId`：刚开、还没放节点的那一个自己不算。没挂着 = null */
export function historyMountOf(frames: readonly MountFrame[], tabs: readonly MountTab[], key: string, exceptLeafId?: string):
  { kind: 'node'; frameId: string; nodeId: string } | { kind: 'pane'; leafId: string } | null {
  for (const f of frames) for (const n of f.nodes) if ((n.chatId ?? n.id) === key) return { kind: 'node', frameId: f.id, nodeId: n.id }
  const onCanvas = new Set(frames.flatMap(f => f.nodes.map(n => n.leafId)))
  for (const t of tabs) for (const l of collectLeaves(t.root as LayoutNode)) {
    if (l.id === exceptLeafId || onCanvas.has(l.id) || l.pane.kind !== 'agent' || l.pane.owner === 'assistant') continue
    if ((l.pane.historyKey || l.id) === key) return { kind: 'pane', leafId: l.id }
  }
  return null
}

/** 新建的 AI 对话节点带不带一段历史（P2c-1 任务 11：画布左侧抽屉把一条历史开到项目 Frame 里，经 addAgentNode）。
 *  画布节点的存档名是 `chatId ?? 节点 id`，`pane.historyKey` 只在没有节点的分屏里认——
 *  所以从历史开到画布上，节点建出来那一刻就得带上 chatId，不能建完再挂（对话视图会先按新节点 id 挂载一次空的）。
 *  没给 historyKey → `{}`（别的入口都不给，行为不变，一个 Frame 都不扫）；给了且哪儿都没挂着 → `{ chatId }`；
 *  名字不合法、或已经挂在画布节点 / 分屏对话上 → `null`（一段记录只许一个可写的挂载点；也不让两个面板续接同一个 CLI 会话）。 */
export function newNodeHistory(frames: readonly MountFrame[], tabs: readonly MountTab[], historyKey: string | undefined, exceptLeafId?: string): { chatId?: string } | null {
  if (!historyKey) return {}
  if (!/^[a-zA-Z0-9_-]+$/.test(historyKey)) return null
  return historyMountOf(frames, tabs, historyKey, exceptLeafId) ? null : { chatId: historyKey }
}
