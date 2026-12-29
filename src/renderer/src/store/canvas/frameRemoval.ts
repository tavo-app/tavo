// 删 Frame 前的影响面计算（纯函数、零依赖，可被 node --test 直接加载）。
import type { CanvasFrame } from './types'
import { collectDescendants } from './deoverlap.ts'

/** 删某 Frame 会波及的东西：自身 + 全部后代 Frame 的 id，以及其中所有节点的非空 leafId */
export function frameRemovalImpact(
  frames: CanvasFrame[],
  frameId: string
): { frameIds: string[]; leafIds: string[] } {
  const ids = new Set([frameId, ...collectDescendants(frames, frameId)])
  const frameIds = frames.filter((f) => ids.has(f.id)).map((f) => f.id)
  const leafIds = frames
    .filter((f) => ids.has(f.id))
    .flatMap((f) => f.nodes.map((n) => n.leafId))
    .filter((x): x is string => !!x)
  return { frameIds, leafIds }
}

/** 删 Frame 要确认的只有终端与 AI 对话；预览类面板（图片 / 代码 / 网页…）不计 */
export function removalCounts(panes: Array<{ kind: string; ptyId?: string }>): { ptyIds: string[]; chats: number } {
  const ptyIds = panes.filter((p) => p.kind === 'terminal' && !!p.ptyId).map((p) => p.ptyId as string)
  const chats = panes.filter((p) => p.kind === 'agent').length
  return { ptyIds, chats }
}

/** 去掉某项目名下的所有 Frame 及其后代（后代可能是 projectId 为空的子 Frame），其余保持原顺序 */
export function framesWithoutProject(frames: CanvasFrame[], projectId: string): CanvasFrame[] {
  const gone = new Set<string>()
  for (const f of frames) {
    if (f.projectId !== projectId) continue
    gone.add(f.id)
    for (const d of collectDescendants(frames, f.id)) gone.add(d)
  }
  return frames.filter((f) => !gone.has(f.id))
}
