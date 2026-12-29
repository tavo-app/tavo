// 分屏侧栏「运行中」分组里的远程 AI 子任务行（云执行机器库第二期 Task 9）。单独一个文件：侧栏的会话行 / 历史行由 sidebarRows.test.mjs 按 Sidebar.tsx 的源码钉着，
// 这里是第三种行（不是会话），别混进 SessionList。
import { useT, useLang } from '../../i18n.ts'
import { ConversationRow, fmtChatRowTime } from '../../ui/ConversationRow'
import { useNowTick } from '../team/useTeamBriefs'
import { chatRowTime } from '../../../../shared/chatRowTime.ts'
import { statusTagOf } from '../status/statusTag.ts'
import { isCommitEnter } from '../../ui/imeEnter.ts'
import { useCloudMachineViews, machineNameOf } from '../agentChat/useCloudMachineViews.ts'
import type { RemoteRunningRow } from '../agentChat/remoteRunning.ts'
import { openRemoteTask } from '../agentChat/remoteTaskOpen.ts'
import { CLI_LABEL } from './cloudMachinesModel.ts'

/** 运行中分组里的远程 AI 子任务行（云执行第二期 Task 9）：和会话行同一个 ConversationRow，状态格「在跑」、头像是 CLI 图标、
 *  标题是子任务标题、模型那一格写「<机器名> · <CLI>」、时间是开工时间。不是会话：没有 ×、不能改名；点一下跳到对话里那张子任务卡。
 *  结束了就从这里消失（结果在卡上），状态格换图标走 ConversationRow 的 SwapIcon。 */
export function RemoteTaskList({ rows }: { rows: readonly RemoteRunningRow[] }): JSX.Element | null {
  const tr = useT()
  const lang = useLang()
  const views = useCloudMachineViews()
  const now = useNowTick(60_000)
  if (!rows.length) return null
  const running = statusTagOf('running', 0)
  const status = { tier: running.tier, tone: running.tone, glyph: running.glyph, label: tr(running.labelKey) }
  return (
    <div className="session-list" role="list" data-remote-running="">
      {rows.map((r) => {
        const sub = tr('cloud.task.runningSub', { machine: machineNameOf(views, r.machine), cli: CLI_LABEL[r.cli] })
        return (
          <ConversationRow
            key={r.taskId}
            density="sidebar"
            className="session-item"
            rootProps={{
              role: 'listitem',
              'data-remote-task-row': r.taskId,
              'data-tip': tr('cloud.task.runningTip'),
              tabIndex: 0,
              onKeyDown: (e) => {
                if (e.target === e.currentTarget && (isCommitEnter(e) || e.key === ' ')) { e.preventDefault(); e.currentTarget.click() }
              },
              onClick: () => openRemoteTask(r)
            }}
            status={status}
            cliId={r.cli}
            title={r.title}
            titleExtra={r.projectName ? <span className="sidebar-search-project" data-tip={r.projectName}>{r.projectName}</span> : undefined}
            model={sub}
            time={fmtChatRowTime(chatRowTime(r.startedAt, now), tr, lang)}
          />
        )
      })}
    </div>
  )
}
