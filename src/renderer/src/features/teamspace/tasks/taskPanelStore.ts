// 任务半屏面板「开给谁、看什么」的小状态：纯 reducer + 外部 store（useSyncExternalStore）。
// 它**不碰**右侧面板仲裁（store/rightPanel.ts）——开合仲裁由 taskPanelActions.ts 调 useStore.openRightPanel('task')；
// 这里只记：哪个空间、哪位成员的窗口、列表还是详情还是派活表单、哪个页签。零 electron，node --test 直接测。
import { useSyncExternalStore } from 'react'

// 视图约定（Task 4+ 的视图落实）：openDetail 的任务找不到 → 由视图自己 dispatch back；memberId 不在成员表里 → 回退显示「我自己」的窗口。
export type PanelView = 'list' | 'detail' | 'assign'
export type PanelTab = 'active' | 'done'
export interface TaskPanelState {
  open: boolean
  spaceId: string | null
  /** 房间级身份（'host' | peerId）；null = 我自己的窗口（面板按视角补上） */
  memberId: string | null
  taskId: string | null
  view: PanelView
  tab: PanelTab
  /** 派活表单预选的接活人（从某人窗口的「＋ 给他派活」进来时有值） */
  assignee: string | null
  /** 打开后列表要滚到哪（点窗口卡上的「待验收 n」= 滚到第一条待验收） */
  scrollTo: 'review' | null
  /** 每次 open* 加一：同一内容重复点也能触发「滚动 / 高亮」副作用 */
  seq: number
}
export const CLOSED_PANEL: TaskPanelState = { open: false, spaceId: null, memberId: null, taskId: null, view: 'list', tab: 'active', assignee: null, scrollTo: null, seq: 0 }

export type PanelAction =
  | { type: 'openWindow'; spaceId: string; memberId: string | null; scrollTo?: 'review' | null }
  | { type: 'openDetail'; spaceId: string; taskId: string; memberId?: string | null }
  | { type: 'openAssign'; spaceId: string; assignee?: string | null; memberId?: string | null }
  | { type: 'back' }
  | { type: 'tab'; tab: PanelTab }
  | { type: 'scrolled' }
  | { type: 'close' }

export function reducePanel(s: TaskPanelState, a: PanelAction): TaskPanelState {
  switch (a.type) {
    case 'openWindow': {
      // 换了空间 / 换了人：回到「进行中」页签；同一个人再点（如点「待验收」徽标）保留页签
      const same = s.open && s.spaceId === a.spaceId && s.memberId === a.memberId
      return { ...s, open: true, spaceId: a.spaceId, memberId: a.memberId, taskId: null, view: 'list', tab: same ? s.tab : 'active', assignee: null, scrollTo: a.scrollTo ?? null, seq: s.seq + 1 }
    }
    case 'openDetail':
      return { ...s, open: true, spaceId: a.spaceId, memberId: a.memberId !== undefined ? a.memberId : s.spaceId === a.spaceId ? s.memberId : null, taskId: a.taskId, view: 'detail', assignee: null, scrollTo: null, seq: s.seq + 1 }
    case 'openAssign':
      return { ...s, open: true, spaceId: a.spaceId, memberId: a.memberId !== undefined ? a.memberId : s.spaceId === a.spaceId ? s.memberId : null, taskId: null, view: 'assign', assignee: a.assignee ?? null, scrollTo: null, seq: s.seq + 1 }
    case 'back':
      return s.view === 'list' ? s : { ...s, view: 'list', taskId: null, assignee: null }
    case 'tab':
      return s.tab === a.tab ? s : { ...s, tab: a.tab, scrollTo: null }
    case 'scrolled':
      return s.scrollTo === null ? s : { ...s, scrollTo: null }
    case 'close':
      return s.open ? { ...s, open: false, taskId: null, view: 'list', assignee: null, scrollTo: null } : s
  }
}

let state: TaskPanelState = CLOSED_PANEL
const listeners = new Set<() => void>()
export const getPanelState = (): TaskPanelState => state
export function dispatchPanel(a: PanelAction): void {
  const next = reducePanel(state, a)
  if (next === state) return
  state = next
  for (const l of [...listeners]) l()
}
export function subscribePanel(cb: () => void): () => void {
  listeners.add(cb)
  return () => { listeners.delete(cb) }
}
export const useTaskPanelState = (): TaskPanelState => useSyncExternalStore(subscribePanel, getPanelState)
/** 测试用 */
export function resetPanelForTest(): void { state = CLOSED_PANEL; listeners.clear() }
