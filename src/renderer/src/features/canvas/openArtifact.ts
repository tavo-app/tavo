import { useStore } from '../../store'
import type { PaneState } from '../../layout'
import { artifactNode } from '../../store/canvas/artifactNode'

const refreshNode = (nodeId: string): void => { window.dispatchEvent(new CustomEvent('eas-artifact-refresh', { detail: { nodeId } })) }

/** 文件在盘上换了内容：画布上开着它的节点（不论在哪个 Frame）换成新的，返回刷新了几个。没开着就什么都不做 ——
 *  给「用户在插件面板里拖一下就存一次」这种高频场合用：走 openArtifact 会在满额时挤掉别的节点。路径由调用方校验。 */
export function refreshArtifact(pane: PaneState): number {
  const open = useStore.getState().canvas.frames.map((f) => artifactNode(f.nodes, pane)).filter((n) => !!n)
  for (const n of open) refreshNode(n.id)
  return open.length
}

/** 仅接收已经通过权限、文件存在性及所属 Frame 校验的明确产物。
 *
 *  **默认安静：不切视图、不聚焦、不选中**（2026-11-18 翻转）。原来默认是「切视图 + 聚焦」，
 *  靠三条 AI 产出路径各自传 QUIET_OPEN 去关掉它 —— 安全的那个要显式写、会抢用户视线的那个是默认，
 *  新增调用方忘了传参就会在用户正干别的事时把画布拽走。现在反过来：抢镜头必须显式写出来。
 *  全仓唯一显式要抢的是代码地图（`codegraph/openFileTarget.ts`：用户点了地图上的文件，当然要带他过去）。 */
export function openArtifact(frameId: string, pane: PaneState, { switchView = false, focus = false }: { switchView?: boolean; focus?: boolean } = {}): { nodeId: string; reused: boolean } {
  const state = useStore.getState()
  const frame = state.canvas.frames.find(f => f.id === frameId)
  if (!frame) throw new Error('目标 Frame 已关闭')
  const existing = artifactNode(frame.nodes, pane)
  if (switchView && state.viewMode !== 'canvas') state.setViewMode('canvas')
  if (existing) {
    refreshNode(existing.id)
    if (focus) state.focusCanvasNode(frameId, existing.id)
    return { nodeId: existing.id, reused: true }
  }
  const before = new Set(frame.nodes.map(n => n.id))
  if (pane.kind === 'web' && pane.url) state.addWebNode(frameId, pane.url, { focus })
  else state.addFileNode(frameId, pane, 0, 0)
  const created = useStore.getState().canvas.frames.find(f => f.id === frameId)?.nodes.find(n => !before.has(n.id))
  if (!created) throw new Error('产物未能添加到目标 Frame')
  if (focus) useStore.getState().focusCanvasNode(frameId, created.id)
  return { nodeId: created.id, reused: false }
}
