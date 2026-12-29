// 甘特图子行叫什么名字。**跟画布节点标题栏同一个口径**（PaneLayer：`n.name ?? tab.title`，
// 状态机 locate() 同样是 node.name 优先）—— 用户在画布上给 AI 对话 / 终端起的名字，
// 甘特图上就该是这个名字，而不是「AI 对话 3」。
//
// 为什么要把名字**记进任务里**（GanttTask.label / nodeId），只查现场不够：
// 重启后画布会给每个节点重建 leaf（canvasSlice 恢复路径 openAgentPane → 新的 uid('leaf')），
// 旧记录上的 leafId 从此在 tabs 里、在画布节点上都查不到了。
// 于是重启前的每一行都掉到序号兜底 —— 甘特图上满屏「AI 对话 N」就是这么来的。
// 节点 id 跨重启不变，所以记 nodeId 能查到用户后来改的名；label 是关掉节点之后的最后一道。
import type { GanttTask } from '../../../../shared/types.ts'
import type { CanvasFrame, TermTab as Tab } from '../../store'
import { collectLeaves } from '../../layout.ts'

type Frames = Pick<CanvasFrame, 'nodes'>[]

/** 节点名：先按 leafId 找（本次运行），再按 nodeId 找（跨重启） */
export function nodeNameOf(frames: Frames, leafId?: string, nodeId?: string): string | undefined {
  for (const f of frames) {
    for (const n of f.nodes) {
      if ((leafId && n.leafId === leafId) || (nodeId && n.id === nodeId)) {
        const name = n.name?.trim()
        if (name) return name
      }
    }
  }
  return undefined
}

/** 标签标题：只在它真有区分度时采信 —— 用户手动改过，或内容不等于项目名
 *  （新开会话的默认标题就是项目名，分组头已经写了一遍，见 GanttStage 顶部注释第 2 条） */
export function tabTitleOf(
  tabs: Pick<Tab, 'title' | 'customTitle' | 'root'>[],
  leafId: string,
  projectName: string
): string | undefined {
  for (const t of tabs) {
    if (!collectLeaves(t.root).some((l) => l.id === leafId)) continue
    const title = t.title?.trim()
    if (title && (t.customTitle || title !== projectName)) return title
    return undefined
  }
  return undefined
}

/** 记录任务时拍下的名字快照，交给 collector 写进 GanttTask */
export function snapshotName(
  s: { canvas: { frames: Frames }; tabs: Pick<Tab, 'title' | 'customTitle' | 'root' | 'projectId'>[]; projects: { id: string; name: string }[] },
  leafId: string
): { label?: string; nodeId?: string } {
  let nodeId: string | undefined
  for (const f of s.canvas.frames) {
    const n = f.nodes.find((x) => x.leafId === leafId)
    if (n) {
      nodeId = n.id
      break
    }
  }
  const tab = s.tabs.find((t) => collectLeaves(t.root).some((l) => l.id === leafId))
  const projectName = s.projects.find((p) => p.id === tab?.projectId)?.name ?? ''
  const label = nodeNameOf(s.canvas.frames, leafId) ?? tabTitleOf(s.tabs, leafId, projectName)
  return { ...(label ? { label } : {}), ...(nodeId ? { nodeId } : {}) }
}

/** 一组任务的显示名：现场节点名 → 现场标签标题 → 记录时的快照（取最新一条有名字的）。
 *  全都没有才返回 undefined，由调用方落到「AI 对话 N / 终端 N」。 */
export function groupName(
  tasks: Pick<GanttTask, 'leafId' | 'nodeId' | 'label' | 'startAt'>[],
  frames: Frames,
  tabs: Pick<Tab, 'title' | 'customTitle' | 'root'>[],
  projectName: string
): string | undefined {
  const latest = [...tasks].sort((a, b) => b.startAt - a.startAt)
  const leafId = latest[0]?.leafId
  const nodeId = latest.find((t) => t.nodeId)?.nodeId
  return (
    nodeNameOf(frames, leafId, nodeId) ??
    (leafId ? tabTitleOf(tabs, leafId, projectName) : undefined) ??
    latest.find((t) => t.label?.trim())?.label?.trim()
  )
}
