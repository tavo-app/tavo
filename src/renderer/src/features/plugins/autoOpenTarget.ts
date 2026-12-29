// 插件面板自动打开 · 选 Frame 与落点（纯函数，单测直接跑；autoOpenPanel.ts 调用它）。背景见 autoOpenPanel.ts 文件头。
import type { CanvasFrame } from '../../store/canvas/types'
import { frameRoot } from '../canvas/pluginChatFrame.ts'

/** dockOf：「移到画布」（P2 Task 13）时带上发起的那条对话的 leafId——新节点 props.dockOf = 它（收回按钮、徽标 ↗ 认这个），
 *  也让开面板入口跳过「先查停靠」（不然会被送回页签） */
export interface AutoOpenRequest { pluginId: string; panelId: string; project: string; agentNodeId?: string; agentLeafId?: string; flash?: boolean; dockOf?: string; botConversation?:import('../../../../shared/botConversation').BotConversationKey;agentSessionId?:string }
export type AutoOpenTarget =
  | { kind: 'existing'; frameId: string; nodeId: string }
  | { kind: 'new'; frameId: string; x: number; y: number }
  /** 项目在画布上一个 Frame 都没有（对话开在分屏里）：在视口中间给它建一个，再把面板放进去 */
  | { kind: 'new-frame'; projectId: string; x: number; y: number }

/** A node-only lease can still identify its own conversation. Never borrow a different leaf. */
export function panelCaller(frames: readonly CanvasFrame[], req: Pick<AutoOpenRequest, 'agentNodeId' | 'agentLeafId'>): { leafId?: string } | null {
  if (!req.agentNodeId) return { leafId: req.agentLeafId }
  for (const f of frames) {
    const n = f.nodes.find(n => n.id === req.agentNodeId)
    if (n) return req.agentLeafId && req.agentLeafId !== n.leafId ? null : { leafId: n.leafId }
  }
  return null
}

const GAP = 24

/** 选 Frame，按这个顺序（2026-10-06 补强：原先找不到就放弃，分屏里的对话、同项目多个 Frame 都开不出来）：
 *  ① 调用方画布节点 id 所在的 Frame ② 调用方 leaf 挂在哪个画布节点上（分屏和画布共享 leaf）
 *  ③ 项目根相同的 Frame：先挑里面有绑定该插件的对话的（P2：对话接着的插件列表里有它就算），再挑离视口中心最近的
 *  ④ 都没有：给这个项目在视口中间建一个 Frame
 *  「已有」：同 Frame 里同插件同面板的节点；带 dockOf（移到画布）时只认 dockOf 指向同一条对话的那个——别的面板节点不是它要的移出节点 */
export function pickAutoOpenTarget(input: {
  frames: readonly CanvasFrame[]
  projects: readonly { id: string; path: string }[]
  req: AutoOpenRequest
  pluginsOfLeaf: (leafId: string) => readonly string[]
  viewport?: { x: number; y: number; scale: number }
  view?: { w: number; h: number }
}): AutoOpenTarget | null {
  const { frames, projects, req } = input
  const boundChat = (f: CanvasFrame) => f.nodes.find((n) => n.leafId && input.pluginsOfLeaf(n.leafId).includes(req.pluginId))
  const vp = input.viewport ?? { x: 0, y: 0, scale: 1 }, view = input.view ?? { w: 0, h: 0 }
  const cx = (view.w / 2 - vp.x) / vp.scale, cy = (view.h / 2 - vp.y) / vp.scale
  const dist = (f: CanvasFrame) => Math.hypot(f.x + f.w / 2 - cx, f.y + f.h / 2 - cy)
  const nearest = (fs: CanvasFrame[]) => fs.reduce<CanvasFrame | undefined>((a, b) => (!a || dist(b) < dist(a) ? b : a), undefined)
  let frame: CanvasFrame | undefined
  let anchor: CanvasFrame['nodes'][number] | undefined
  if (req.agentNodeId) frame = frames.find((f) => f.nodes.some((n) => n.id === req.agentNodeId))
  if (frame) anchor = frame.nodes.find((n) => n.id === req.agentNodeId)
  if (!frame && req.agentLeafId) {
    frame = frames.find((f) => f.nodes.some((n) => n.leafId === req.agentLeafId))
    anchor = frame?.nodes.find((n) => n.leafId === req.agentLeafId)
  }
  if (!frame) {
    const same = frames.filter((f) => frameRoot(f, projects) === req.project)
    const withChat = same.filter((f) => boundChat(f))
    frame = nearest(withChat.length ? withChat : same)
    anchor = frame && boundChat(frame)
  }
  if (!frame) {
    const project = projects.find((p) => p.path === req.project)
    return project ? { kind: 'new-frame', projectId: project.id, x: cx, y: cy } : null
  }
  const existing = frame.nodes.find((n) => n.component?.type === 'plugin-panel' && n.component.props?.pluginId === req.pluginId && n.component.props?.panelId === req.panelId
    && (req.dockOf ? n.component.props?.dockOf === req.dockOf : !n.component.props?.dockOf || (!!req.agentLeafId && n.component.props.dockOf === req.agentLeafId)))
  if (existing) return { kind: 'existing', frameId: frame.id, nodeId: existing.id }
  return anchor ? { kind: 'new', frameId: frame.id, x: anchor.x + anchor.w + GAP, y: anchor.y } : { kind: 'new', frameId: frame.id, x: GAP, y: GAP }
}


/** A Bot can open a panel only in its verified node's Frame or its one project root Frame. */
export function botPanelFrame(frames:readonly CanvasFrame[],req:AutoOpenRequest):CanvasFrame|undefined {
 if(!req.botConversation||!req.agentLeafId)return undefined
 if(req.agentNodeId){
  const nodes=frames.filter(f=>f.nodes.some(n=>n.id===req.agentNodeId))
  return nodes.length===1&&nodes[0].projectId===req.botConversation.projectId&&
   nodes[0].nodes.some(n=>n.id===req.agentNodeId&&n.leafId===req.agentLeafId)?nodes[0]:undefined
 }
 const roots=frames.filter(f=>f.projectId===req.botConversation!.projectId&&!f.parentId)
 return roots.length===1?roots[0]:undefined
}
