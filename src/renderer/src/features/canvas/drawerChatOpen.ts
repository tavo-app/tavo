// 画布左侧抽屉对话层点一行（ACP 通用化 P2c-1 任务 11）。两个模块级函数，CanvasDrawer 原样交给 DrawerChats（引用不变，行不因抽屉重渲染而重渲染）。
//
// · 开着的对话 → focusChatEntry（任务 8 从 CanvasStage 抽出的那份：有会话的走 focusTerminal——切空间 + 镜头到节点 + 清这个对话的提醒；
//   还没起过会话的 ensureSpaceForFrame + focusCanvasNode + 设活动面板）。
// · 历史 → openSidebarHistoryOnce（侧栏同一份：带个人角色快照的记录在打开那一刻再核一次，参数全由 sidebarHistoryPane 给——
//   **不在这里拼 historyKey / resumeId**；同一条连点两下只开一个），open = addAgentNode(该项目第一个顶层 Frame, opts)，
//   addAgentNode 把 historyKey 写成新节点的 chatId（画布节点的存档名认它，见 store/canvas/historyMount.ts），开出来后镜头移过去。
//   Frame 在点的那一刻现取（drawerFrameOf）：没有 Frame 的项目本来就没有对话层（不为开一条历史建 Frame，见 drawerChatsModel.ts 文件头）。
// · 这段记录已经挂着（historyMountOf，口径同 addAgentNode 的检查）：挂在画布节点上 → 切到它的空间、镜头移过去；只在分屏里开着 →
//   失败提示说「已经在分屏里开着」，带一颗「切到分屏」（修正第 2 轮，用户规矩「失败要说人话：一句原因 + 一个有用的按钮」）：
//   点了走现成的定位 focusLeaf（切空间 + 切分屏 + 切到它的项目与标签、设活动面板，同状态胶囊点待办那条路），从画布切走前有报忙的插件面板先确认。
//   提示条的字与按钮由 drawerChatsModel.ts 的 drawerHistoryFailToast 给（纯函数，行为测试在那边）。
//   addAgentNode 中止（它两次检查任一不过就不建、也不留刚开的面板）时同样处理，不会「点了没反应」，也不会开出第二个面板去续接同一个 CLI 会话。
// · 项目不在当前空间：先 confirmCanvasLeave('space', …)（切空间会卸掉这里画布上的插件面板，有报忙的先问），确认后 ensureSpaceForProject 再做，
//   同项目行「点别的空间的项目」的写法。
import { useStore } from '../../store'
import { collectLeaves } from '../../layout.ts'
import { historyMountOf } from '../../store/canvas/historyMount.ts'
import type { T } from '../../../../shared/i18n/index.ts'
import { confirmCanvasLeave } from '../plugins/panelBusyConfirm'
import { focusLeaf } from '../status/useStatus.ts'
import { openSidebarHistoryOnce } from '../workspace/roleHistoryPane.ts'
import type { HistoryRow } from '../workspace/sessionRows.ts'
import { DRAWER_HISTORY_OPEN_IN_SPLIT as ALREADY_OPEN, drawerFrameOf, drawerHistoryFailToast } from './drawerChatsModel.ts'
import { focusChatEntry } from './focusChat.ts'
import type { ChatEntry } from './projectChats.ts'

/** 这段记录已经挂着就把它带到眼前：画布节点 → 切到它的空间 + 镜头移过去，返回 true；只在分屏里开着 → 抛 ALREADY_OPEN（带那个对话的 leafId，
 *  交给失败提示，它的「切到分屏」按这个定位）；没挂着 → false */
function revealMounted(key: string): boolean {
  const s = useStore.getState()
  const m = historyMountOf(s.canvas.frames, s.tabs, key)
  if (!m) return false
  if (m.kind === 'pane') throw Object.assign(Error(ALREADY_OPEN), { leafId: m.leafId })
  s.ensureSpaceForFrame(m.frameId)
  useStore.getState().focusCanvasNode(m.frameId, m.nodeId, { fit: true })
  return true
}

/** 提示条上的「切到分屏」：切到分屏并定位到那条对话（focusLeaf 现取它所在的标签与项目；没带任务 id，不清提醒）。
 *  还在画布上时，画布上有报忙的插件面板先确认（同模式菜单的 setViewModeConfirmed）；那个对话在点之前已经关了，就只切到分屏 */
export function showInSplit(leafId: string): void {
  const go = (): void => {
    const s = useStore.getState()
    const tab = s.tabs.find((t) => collectLeaves(t.root).some((l) => l.id === leafId))
    if (tab) focusLeaf({ leafId, tabId: tab.id, projectId: tab.projectId })
    else s.setViewMode('split')
  }
  if (useStore.getState().viewMode === 'canvas') confirmCanvasLeave('view', go)
  else go()
}

export function openDrawerChat(c: ChatEntry, projectId: string, here: boolean): void {
  if (here) { focusChatEntry(c, projectId); return }
  confirmCanvasLeave('space', () => {
    useStore.getState().ensureSpaceForProject(projectId)
    focusChatEntry(c, projectId)
  })
}

/** tr：失败提示按原因挑字——已经在分屏里开着（带「切到分屏」）/ 带个人角色快照的记录核不上（同侧栏那句） */
export function openDrawerHistory(projectId: string, row: HistoryRow, here: boolean, tr: T): void {
  const run = (): void => {
    if (!here) useStore.getState().ensureSpaceForProject(projectId)
    useStore.getState().touchProject(projectId)
    const frame = drawerFrameOf(projectId, useStore.getState().canvas.frames)
    if (!frame) return
    const open = async (opts: Parameters<Parameters<typeof openSidebarHistoryOnce>[3]>[0]): Promise<void> => {
      // 历史列表读回来之后才被别处开出来的：不再建
      if (revealMounted(opts.historyKey)) return
      const leafId = await useStore.getState().addAgentNode(frame.id, opts)
      if (!leafId) {
        if (!revealMounted(opts.historyKey)) throw Error(ALREADY_OPEN)
        return
      }
      const s = useStore.getState()
      const node = s.canvas.frames.find((f) => f.id === frame.id)?.nodes.find((n) => n.leafId === leafId)
      if (node) s.focusCanvasNode(frame.id, node.id, { fit: true })
    }
    void openSidebarHistoryOnce(projectId, row, window.api.agentChat.loadHistory, open)
      .catch((e: unknown) => useStore.getState().showSpaceToast(drawerHistoryFailToast(e, tr, showInSplit)))
  }
  if (here) run()
  else confirmCanvasLeave('space', run)
}
