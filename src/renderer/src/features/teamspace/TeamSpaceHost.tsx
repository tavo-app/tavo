import { handoffScopes } from './tasks/handoffScope.ts'
import { roomSendController } from './tasks/roomSendController.ts'
import { RoomSendHost } from './tasks/RoomSendHost.tsx'
import { managedPaneConfig } from '../agentChat/managedPaneConfig.ts'
import { bindReviewDraftIntentHost, openReviewDraftIntent, reviewDraftIntent } from './tasks/reviewDraftAdoption.ts'
// 团队空间的全局宿主（挂在 App.tsx，整个应用一份）：
//  · 批准弹窗：**只**按 store.teamReview 挂载（它只由 reviewJoinRequest 置位 = 用户点了「查看」）；别的任何事件都不开它。
//  · room:joined（主进程只在用户自己发起的 room:join 被批准后发一次）→ syncPeerSpaces 建 / 绑参与者空间 → 切过去。
//    这是两处「远端房间影响空间列表」的入口之一，另一处是 App.tsx 启动时的对账；轮询 / room:changed 永远不走这里（Review Focus 2）。
//  · 发布 / 编辑内容的弹层（TeamComposerHost）：任何入口（团队面板、卡片菜单）经 composerStore 唤起。
//  · room:focusSpace（用户点了团队系统通知）→ 切到那个空间并打开它的团队面板（不开批准弹窗）；任务通知（带 openTask）→ 直接打开那条任务。
import { bindHandoffScopeHost } from './tasks/handoffScopeHost.ts'
import { useEffect } from 'react'
import { useStore } from '../../store'
import { switchSpaceConfirmed } from '../plugins/panelBusyConfirm'
import { closeProjectBoard } from '../team/openProjectBoard'
import { TeamApproveDialog } from './TeamApproveDialog'
import { TeamComposerHost } from './cards/TeamComposer.tsx'
import { openTaskDetail } from './tasks/taskPanelActions.ts'
import { getTasksSnapshot } from './tasks/tasksStore.ts'

export function TeamSpaceHost(): JSX.Element | null {
  useEffect(bindHandoffScopeHost, [])
  useEffect(() => handoffScopes.subscribe(() => roomSendController.refreshValidity()), [])
  useEffect(() => window.api.room.onSendGlobalsInvalidated(() => managedPaneConfig.revokeLocal()), [])
  useEffect(() => bindReviewDraftIntentHost((intent, current) => openReviewDraftIntent(intent, {
    current, exists: id => useStore.getState().spaces.some(space => space.id === id),
    switchSpace: switchSpaceConfirmed, setSpace: id => useStore.getState().setActiveSpace(id),
    openDetail: (spaceId, taskId) => openTaskDetail(spaceId, taskId, getTasksSnapshot(spaceId).tasks.find(task => task.id === taskId)?.assignee),
    intents: reviewDraftIntent, now: Date.now
  })), [])
  const review = useStore((s) => s.teamReview)
  const clear = useStore((s) => s.clearTeamReview)

  useEffect(() => {
    const room = window.api.room
    const offJoined = room.onJoined((r) => {
      void useStore.getState().syncPeerSpaces([{ tunnelId: r.tunnelId, hostName: r.hostName }]).then((ids) => {
        const id = ids[0]
        // 批准后本机出现参与者空间并切过去（spec 二.2）；切走前同样先问报忙的插件面板
        if (id) switchSpaceConfirmed(id, () => useStore.getState().setActiveSpace(id))
      }, (e) => console.warn('[teamspace] 建参与者空间失败，下次启动再对账', e))
    })
    const offFocus = room.onFocusSpace((r) => {
      const st = useStore.getState()
      if (!st.spaces.some((x) => x.id === r.spaceId)) return
      switchSpaceConfirmed(r.spaceId, () => {
        closeProjectBoard() // 协作看板盖着整个窗口，不先收起来跳过去了也看不见
        useStore.getState().setActiveSpace(r.spaceId)
        // 任务通知被点：先切空间（上一行），再直接打开那条任务（右侧半屏面板）；别的通知照旧开团队面板
        // 带上接活人：详情「返回」回到他的窗口列表，而不是「我的窗口」里找不到这条任务；打不开（切不到画布）就退回团队面板
        const assignee = r.openTask ? getTasksSnapshot(r.spaceId).tasks.find((x) => x.id === r.openTask)?.assignee : undefined
        if (!r.openTask || !openTaskDetail(r.spaceId, r.openTask, assignee)) useStore.getState().openTeamPopover(r.spaceId)
      })
    })
    return () => { offJoined(); offFocus() }
  }, [])

  return (
    <>
      {review && <TeamApproveDialog key={`${review.spaceId}:${review.reqId}`} spaceId={review.spaceId} reqId={review.reqId} onClose={clear} />}
      <TeamComposerHost />
      <RoomSendHost />
    </>
  )
}
