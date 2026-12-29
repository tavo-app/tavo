// 点「最近结束」的一行：还开着 → 跳过去；关掉了 → 从存档重新打开（画布里开成节点，别的视图开在分屏）。
// 重新打开全走现成的两条路（drawerChatOpen / roleHistoryPane），不在这里拼续接参数。
import { useStore } from '../../store'
import type { T } from '../../../../shared/i18n/index.ts'
import { chatTitleFrom } from '../agentChat/chatTitle.ts'
import { openDrawerHistory } from '../canvas/drawerChatOpen.ts'
import { drawerFrameOf } from '../canvas/drawerChatsModel.ts'
import { confirmCanvasLeave, switchSpaceConfirmed } from '../plugins/panelBusyConfirm'
import type { RecentChat } from '../status/recentDone.ts'
import { openChatsOf } from '../status/recentStore.ts'
import { focusLeaf } from '../status/useStatus.ts'
import { openSidebarHistoryOnce } from '../workspace/roleHistoryPane.ts'
import { spaceOfProject } from '../../../../shared/spaces.ts'

export async function openRecent(r: RecentChat, tr: T): Promise<void> {
  const s = useStore.getState()
  const open = openChatsOf(s).find((c) => c.key === r.key)
  if (open) { focusLeaf(open); return }
  const project = s.projects.find((p) => p.id === r.projectId)
  if (!project) return
  const home = spaceOfProject(project, s.spaces), here = home === s.canvas.activeSpaceId
  if (r.bot) {
    const bot = { kind: 'botConversation' as const, ...r.bot }
    switchSpaceConfirmed(home, () => {
      const cur = useStore.getState()
      cur.ensureSpaceForProject(project.id)
      if (cur.viewMode === 'board') cur.setViewMode('canvas')
      cur.showBotPane(bot, r.title)
    })
    return
  }
  const item = (await window.api.agentChat.listHistory(project.path, '').catch(() => [])).find((h) => h.leafId === r.key)
  if (!item) { s.showSpaceToast({ text: tr('status.recent.gone'), actions: [] }); return }
  const cur = useStore.getState()
  if (cur.viewMode === 'canvas' && drawerFrameOf(project.id, cur.canvas.frames)) {
    openDrawerHistory(project.id, { ...item, title: r.title || chatTitleFrom(item.preview) || '' }, here, tr)
    return
  }
  const run = (): void => {
    const st = useStore.getState()
    st.ensureSpaceForProject(project.id)
    if (st.viewMode !== 'split') st.setViewMode('split')
    st.setActiveProject(project.id)
    void openSidebarHistoryOnce(project.id, item, window.api.agentChat.loadHistory, st.openAgentPane)
      .catch(() => st.showSpaceToast({ text: tr('chat.view.personalRoleRestoreBlocked'), actions: [] }))
  }
  if (cur.viewMode === 'canvas') confirmCanvasLeave('view', run)
  else run()
}
