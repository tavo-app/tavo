// 打开 / 关闭任务半屏面板：同时写面板自己的状态（taskPanelStore）和右侧面板仲裁点（store/rightPanel.ts 的 'task'）。
// 入口：成员任务窗口卡（点开 / 点「待验收 n」）、团队面板的「任务」一节、通知点击（room:focusSpace 带 openTask）。
// 逻辑在 taskPanelLogic.ts（可测）；这里只把它接到真实 zustand store。
import { useStore } from '../../../store'
import { closeViaArbiter, openViaArbiter, watchRightPanelForTask, type RightPanelBridge } from './taskPanelLogic.ts'

const bridge: RightPanelBridge = {
  current: () => useStore.getState().rightPanel,
  open: () => useStore.getState().openRightPanel('task', 'user'),
  close: () => useStore.getState().closeRightPanel('task'),
  ensureCanvas: () => {
    if (useStore.getState().viewMode !== 'canvas') useStore.getState().setViewMode('canvas')
    return useStore.getState().viewMode === 'canvas'
  },
  subscribe: (cb) => useStore.subscribe(cb)
}

// 顺序约定：从别的空间的通知 / 状态行进来时，调用方必须「先切空间、再 openTaskWindow」——
// TaskPanel 有个 effect：面板开着而 activeSpace !== 面板的 spaceId 就会自动关；先开再切会被它当成「切走了」关掉。
export function openTaskWindow(spaceId: string, memberId: string | null, opts: { scrollTo?: 'review' | null } = {}): boolean {
  return openViaArbiter(bridge, { type: 'openWindow', spaceId, memberId, scrollTo: opts.scrollTo ?? null })
}
export function openTaskDetail(spaceId: string, taskId: string, memberId?: string | null): boolean {
  return openViaArbiter(bridge, { type: 'openDetail', spaceId, taskId, ...(memberId !== undefined ? { memberId } : {}) })
}
export function openAssignForm(spaceId: string, assignee?: string | null): boolean {
  return openViaArbiter(bridge, { type: 'openAssign', spaceId, assignee: assignee ?? null })
}
export function closeTaskPanel(): void {
  closeViaArbiter(bridge)
}
/** TaskPanel 挂载时调用：右侧面板被别的面板顶掉时同步关闭面板状态 */
export function watchTaskPanelArbitration(): () => void {
  return watchRightPanelForTask(bridge)
}
