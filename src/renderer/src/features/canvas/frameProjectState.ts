// Frame 与项目的关系状态（纯函数、零依赖，可被 node --test 直接加载）。
import type { CanvasFrame } from '../../store/canvas/types'
import type { Project } from '../../../../shared/types'
import { collectDescendants } from '../../store/canvas/deoverlap.ts'

/** ok = 自由 Frame 或项目正常；removed = 项目已从列表移除（Frame 成了空壳）；missing = 项目还在但文件夹找不到 */
export function frameProjectState(
  frame: CanvasFrame,
  projects: Array<Pick<Project, 'id'>>,
  missingIds: readonly string[]
): 'ok' | 'removed' | 'missing' {
  if (!frame.projectId) return 'ok'
  if (!projects.some((p) => p.id === frame.projectId)) return 'removed'
  return missingIds.includes(frame.projectId) ? 'missing' : 'ok'
}

/** 画布上是否已有这个项目的顶层 Frame（排除正在处理的那个空壳） */
export function projectHasTopFrame(frames: CanvasFrame[], projectId: string, exceptFrameId: string): boolean {
  return frames.some((f) => !f.parentId && f.projectId === projectId && f.id !== exceptFrameId)
}

/** 把某顶层 Frame 重新绑到新项目：自身 + 后代里「原本有项目」的 Frame 都改绑，后代里 projectId 为空的保持为空。
 *  还没起 leaf 的 AI 对话占位节点（带 pane 无 leafId）的 pane.cwd 指向旧路径，改绑时丢掉，
 *  materializeCanvas 重建时才会回落到新项目路径 */
export function rebindFrames(frames: CanvasFrame[], frameId: string, projectId: string): CanvasFrame[] {
  const ids = new Set([frameId, ...collectDescendants(frames, frameId)])
  return frames.map((f) => {
    if (!ids.has(f.id)) return f
    const rebound = f.id === frameId || f.projectId
    if (!rebound) return f
    return {
      ...f,
      projectId,
      nodes: f.nodes.map((n) => {
        if (n.leafId || n.pane?.kind !== 'agent' || !n.pane.cwd) return n
        const { cwd: _cwd, ...pane } = n.pane
        return { ...n, pane: pane as typeof n.pane }
      })
    }
  })
}
