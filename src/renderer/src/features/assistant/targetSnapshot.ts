// 代发的「目标此刻是什么样」：从画布快照里按节点 id 取一份（纯函数，主进程 assistantTarget 查询的数据）。
// 路由（main/assistant/sendRoute.ts）与「点发送那一刻再核」都读它；带角色 / 工作树 / 插件的未启动对话拉不起（第 3 份 Ruling 3）。
import type { CatalogLeaf, CatalogNode, CatalogPane, CatalogSnapshot } from './chatCatalog.ts'
import type { TargetSnapshot } from '../../../../shared/assistantSend.ts'

const GONE: TargetSnapshot = { exists: false, hasRole: false, hasWorktree: false, hasPlugins: false }

function paneOf(s: CatalogSnapshot, nodeId: string): CatalogPane | null {
  if (nodeId.startsWith('leaf:')) {
    const leaf: CatalogLeaf | undefined = s.leaves.find((l) => l.id === nodeId.slice(5))
    return leaf?.pane.kind === 'agent' ? leaf.pane : null
  }
  for (const f of s.frames) {
    const n: CatalogNode | undefined = f.nodes.find((x) => x.id === nodeId)
    if (!n) continue
    const pane = n.pane ?? (n.leafId ? s.leaves.find((l) => l.id === n.leafId)?.pane : undefined)
    return pane?.kind === 'agent' ? pane : null
  }
  return null
}

export function targetSnapshotOf(s: CatalogSnapshot, nodeId: string): TargetSnapshot {
  const pane = paneOf(s, nodeId)
  if (!pane) return GONE
  return {
    exists: true,
    ...(pane.owner ? { owner: pane.owner } : {}),
    ...(pane.sessionId ? { sessionId: pane.sessionId } : {}),
    ...(pane.cli ?? pane.resumeCli ? { cli: pane.cli ?? pane.resumeCli } : {}),
    ...(pane.resumeId ? { resumeId: pane.resumeId } : {}), ...(pane.resumeCli ? { resumeCli: pane.resumeCli } : {}),
    hasRole: !!pane.roleId, hasWorktree: !!pane.worktree, hasPlugins: (pane.pluginIds?.length ?? 0) > 0,
    ...(s.lastAt[nodeId] !== undefined ? { lastAt: s.lastAt[nodeId] } : {})
  }
}
