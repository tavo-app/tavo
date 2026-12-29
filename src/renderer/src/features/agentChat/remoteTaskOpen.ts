// 「运行中」三处入口（侧栏 RemoteTaskList、画布项目菜单、灵动岛）点远程子任务那一行的接线（云执行第二期 Task 9）。判断流程在 remoteTaskJump.ts（可单测），
// 这里只把现成的路接上：
//   · focus：focusTerminal（同灵动岛点运行行）；只在那个会话号的面板续的正是任务那条对话时才用（resumeOf，重启后会话号会换人）；
//   · reopen：先找开着的、续的是同一段对话（pane.resumeId = 任务的 conversationId）的面板——重启后会话 id 换了、对话其实还开着；
//     再不行就从这个项目的历史里找 resumeId 对得上的那份，走侧栏点历史行的同一条路（openSidebarHistoryOnce）重开；
//   · closed：空间提示条一句「那个对话已经关了」（showSpaceToast，同侧栏重开历史失败的提示）。
import { useStore } from '../../store'
import { collectLeaves } from '../../layout'
import { t } from '../../i18n.ts'
import { focusTerminal } from '../status/useStatus.ts'
import { openSidebarHistoryOnce } from '../workspace/roleHistoryPane.ts'
import { jumpToRemoteTask, type RemoteTaskJumpTarget } from './remoteTaskJump.ts'

const norm = (p: string): string => p.replaceAll('\\', '/').replace(/\/+$/, '')

/** 这个会话号现在挂在哪条原生对话上（面板 resumeId）；没有这个面板 → undefined。 */
function resumeOf(sessionId: string): string | undefined {
  for (const tab of useStore.getState().tabs) for (const leaf of collectLeaves(tab.root)) {
    const pane = leaf.pane
    if (pane.kind === 'agent' && pane.sessionId === sessionId) return pane.resumeId || undefined
  }
  return undefined
}

async function reopen(target: RemoteTaskJumpTarget): Promise<boolean> {
  const st = useStore.getState()
  for (const tab of st.tabs) for (const leaf of collectLeaves(tab.root)) {
    const pane = leaf.pane
    if (pane.kind === 'agent' && pane.owner !== 'assistant' && pane.resumeId === target.conversationId && pane.sessionId && focusTerminal(pane.sessionId)) return true
  }
  const project = st.projects.find((p) => norm(p.path) === norm(target.project))
  if (!project) return false
  const list = await window.api.agentChat.listHistory(project.path, '')
  const row = list.find((h) => h.resumeId === target.conversationId)
  if (!row) return false
  await openSidebarHistoryOnce(project.id, row, window.api.agentChat.loadHistory, st.openAgentPane)
  return true
}

export function openRemoteTask(target: RemoteTaskJumpTarget): void {
  void jumpToRemoteTask(target, {
    focus: focusTerminal,
    resumeOf,
    reopen,
    closed: () => useStore.getState().showSpaceToast({ text: t('cloud.task.jumpClosed'), actions: [] }),
  })
}
