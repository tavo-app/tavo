// 从协作页或项目协作看板打开一段对话（2026-12-10）。落点跟着此刻的视图走，保证点了看得见：
//   · 分屏：跳到它的标签；
//   · 画布上有模块正最大化：正是这段就什么都不用做；是成员的，它的节点被盖着，用浮窗贴在眼前（PaneLayer 只在画布里给浮窗让位，
//     分屏用不了）；是用户自己的对话（派活的那段），退出最大化过去；
//   · 其余：挂回画布并滑过去。
import type { SessionBrief } from '../../../../shared/agentChat'
import { collectLeaves } from '../../layout'
import { useStore } from '../../store'
import { focusTerminal } from '../status/useStatus.ts'
import { openMemberFloat } from './memberFloatState'

const leafOf = (id: string): string | undefined =>
  useStore
    .getState()
    .tabs.flatMap((t) => collectLeaves(t.root))
    .find((l) => l.pane.kind === 'agent' && l.pane.sessionId === id)?.id

export function openMemberChat(m: SessionBrief): void {
  const s = useStore.getState(),
    leafId = leafOf(m.id),
    max = s.maximizedNode,
    member = m.owner === 'team'
  if (s.viewMode === 'split' && leafId) { focusTerminal(m.id); return }
  if (s.viewMode === 'canvas' && max) {
    const shown = s.canvas.frames.find((f) => f.id === max.frameId)?.nodes.find((n) => n.id === max.nodeId)
    if (leafId && shown?.leafId === leafId) return
    // 找不到它的窗格（比如换手后的旧会话）就走最后那条
    if (leafId && member) return openMemberFloat({ leafId, sessionId: m.id, label: m.role ?? m.id })
    s.setMaximizedNode(null)
  }
  void s.revealAgentSession(m.id, { cwd: m.cwd, role: m.role, owner: member ? 'team' : undefined })
}
