// 「协作」页里，正在看的那一批的总览：一条细进度（CrewBatchBar），和标题行尾的「⋯」（CrewBatchTools：花费、协作预算、全部叫停）。
// 2026-12-11 从画布上的团队面板收进来；看板里每一批的抬头用的是同一组工具（team/BatchTools.tsx）。
// 只有这一批的人还有会话时才有这一行：重启之后只剩记录，没有谁可停，也说不出此刻花了多少。
import type { SessionBrief } from '../../../../shared/agentChat'
import { fmtCost } from '../../../../shared/teamCost'
import type { Roster } from '../../../../shared/teamRoster'
import { useT } from '../../i18n'
import { stateTextOf } from '../team/agentAge'
import { BatchTools } from '../team/BatchTools'
import { cliLabel } from '../team/TeamMemberCard'
import { batchStats, latestActive, memberTone, type TeamBatch } from '../team/teamTreeModel'
import { useNowTick, useTeamBriefs } from '../team/useTeamBriefs'
import { useTeamBudget } from '../team/useTeamSpend'

export function CrewBatchTools({ batch, cwd, frameId }: {
  batch: TeamBatch
  cwd: string
  /** 协作预算记在它上面；只给最新一批 */
  frameId?: string
}): JSX.Element {
  const now = useNowTick(),
    budget = useTeamBudget(cwd, frameId, useTeamBriefs())
  return <BatchTools batch={batch} cwd={cwd} now={now} budget={budget} compact />
}

export function CrewBatchBar({ batch, roster }: { batch: TeamBatch; roster: Roster | null }): JSX.Element {
  const tr = useT(),
    now = useNowTick()
  const s = batchStats(batch, now),
    last = latestActive(batch)
  const nameOf = (m: SessionBrief): string => m.role ?? cliLabel(m.cli, tr)
  // 你点头批过多少；成员在那个数以内自己往下派、没再问你的，也得看得见
  const approved = roster?.batches.find((b) => b.id === batch.id)?.budgetUsd
  const auto = roster?.batches
    .filter((b) => b.auto && batch.members.some((m) => m.id === b.parentId))
    .sort((x, y) => y.at - x.at)[0]
  const autoBy = auto && batch.members.find((m) => m.id === auto.parentId)
  const done = tr('teamUi.tree.statDone', { done: s.done, total: s.total })
  const tip = [
    [
      done,
      s.running > 0 && tr('teamUi.tree.statRunning', { n: s.running }),
      s.queued > 0 && tr('teamUi.tree.statQueued', { n: s.queued })
    ]
      .filter(Boolean)
      .join(' · '),
    approved !== undefined && tr('teamUi.tree.budgetOf', { approved: fmtCost(approved) }),
    auto && autoBy && tr('teamUi.tree.autoLine', { who: nameOf(autoBy), n: auto.agents.length }),
    last &&
      tr('teamUi.tree.latest', { who: nameOf(last), state: stateTextOf(memberTone(last, now).health, true, last.retries) })
  ]
    .filter(Boolean)
    .join('\n')
  return (
    <span
      className="cs-batch-bar"
      data-crew-live={batch.id}
      role="progressbar"
      aria-label={done}
      aria-valuemin={0}
      aria-valuemax={s.total}
      aria-valuenow={s.done}
      aria-valuetext={tip}
      data-tip={tip}
      tabIndex={0}
    >
      <i style={{ transform: `scaleX(${s.done / Math.max(1, s.total)})` }} />
    </span>
  )
}
