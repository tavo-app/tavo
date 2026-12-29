// 定时任务在渲染层的「手」：主进程到点发 `schedule:fire`，这里开一个**后台**对话标签页去跑；
// 跑完（`schedule:finished`）再把那个标签页收掉。
//
// 为什么是后台标签页而不是画布节点：团队成员（team_spawn）用的就是这条路——`openAgentPane({ background: true })`，
// leaf 照样挂载、进程照样跑、输出照样收，只是不挤占用户的画布，也不抢他当前的标签页。
// 想看过程的入口、固定运行节点和「定时任务」专属空间属于 P3（界面），这里不做。
//
// 边界：能力边界（bounds）、模型、档位、是否询问都**以主进程发来的为准**，渲染层不许改——AgentChatView 起会话时
// 只认 pane 上这几个字段（见它里面的 schedulePane）。

import { useEffect } from 'react'
import { useStore } from '../../store'
import { collectLeaves } from '../../layout'
import { startScheduleSync } from './scheduleStore'

export function useScheduleHost(): void {
  useEffect(() => {
    const offFire = window.api.schedule.onFire((req) => {
      // 同一个 runId 重复到达（排队重发）时只开一次
      const exists = useStore.getState().tabs.some((t) => collectLeaves(t.root).some((l) => l.pane.kind === 'agent' && l.pane.scheduleRunId === req.runId))
      if (exists) return
      void useStore.getState().openAgentPane({
        background: true,
        owner: 'schedule',
        scheduleRunId: req.runId,
        cwd: req.cwd,
        cli: req.cli,
        bounds: req.bounds,
        ...(req.model ? { model: req.model } : {}),
        ...(req.effort ? { effort: req.effort } : {}),
        initialMessage: req.prompt
      })
    })
    const offDone = window.api.schedule.onFinished((info) => {
      const s = useStore.getState()
      const tab = s.tabs.find((t) => collectLeaves(t.root).some((l) => l.pane.kind === 'agent' && l.pane.scheduleRunId === info.runId))
      if (tab) s.closeTab(tab.id) // owner:'schedule' 关标签页会连会话一起停（closePolicy），主进程那边也已经收过一次
    })
    const offSync = startScheduleSync()
    // 监听都挂好了再报到：主进程在这之前不发 fire（发早了事件会被静默丢掉）
    void window.api.schedule.ready()
    return () => { offFire(); offDone(); offSync() }
  }, [])
}
