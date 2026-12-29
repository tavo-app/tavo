// 聚焦到某个画布上的 AI 对话模块（ACP 通用化 P2c-1 任务 8 从 CanvasStage 原样抽出，逻辑一字未改）。
// 双击项目菜单里 hover 出的对话子菜单点一行走它；画布左侧抽屉的对话层（任务 11）复用。
//   · 有会话 id 的走 focusTerminal：切到它所在的空间 + 对准节点 + 清掉这个对话的提醒（「被聚焦到眼前」才算看到了，见 focusTerminal 的注释）；
//   · 还没起过会话的对话没有状态可清，只做前两件（ensureSpaceForFrame + focusCanvasNode），再把它设成所在标签的活动面板。
// 用户主动打开 / 聚焦了这个项目 —— 项目菜单 recent 档按 touchProject 排。
import { useStore } from '../../store'
import { focusTerminal } from '../status/useStatus.ts'
import type { ChatEntry } from './projectChats.ts'

export function focusChatEntry(c: ChatEntry, projectId: string): void {
  useStore.getState().touchProject(projectId)
  if (c.sessionId) { focusTerminal(c.sessionId); return }
  const s = useStore.getState()
  s.ensureSpaceForFrame(c.frameId)
  const cur = useStore.getState()
  cur.focusCanvasNode(c.frameId, c.nodeId, { fit: true })
  cur.setActiveLeaf(c.tabId, c.leafId)
}
