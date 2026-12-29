// 项目团队的累计花费与协作预算（P3 T34）：已用 = 主进程花费账（只增不减）减去设预算时的基数。
// 快照里成员花费一变就重取一次 —— 主进程在每轮结束时记账，所以「快照变了」正好是「账可能变了」。

import { useEffect, useMemo, useState } from 'react'
import type { SessionBrief } from '../../../../shared/agentChat'
import { useStore } from '../../store'
import { teamBudgetOf } from '../canvas/teamMode'
import type { TeamBudgetView } from './BatchTools'
import { budgetLevel, teamSpentUsd } from './teamBudget'

export function useTeamSpend(projectPath: string | undefined, briefs: readonly SessionBrief[] | null, base: number): number {
  const [total, setTotal] = useState(0)
  const stamp = projectPath ? teamSpentUsd(briefs ?? [], projectPath) : 0
  useEffect(() => {
    if (!projectPath) return
    let live = true
    void window.api.agentChat.teamSpendTotal(projectPath).then((t) => { if (live) setTotal(t) }).catch(() => undefined)
    return () => { live = false }
  }, [projectPath, stamp])
  return Math.max(0, Math.round((total - base) * 100) / 100)
}

/** 预算记在 Frame 上：没有 Frame 就没有预算可看、可设。到 80% / 用完的提醒在全应用的 TeamBudgetWatcher 里做，不靠谁开着这一页 */
export function useTeamBudget(projectPath: string, frameId: string | undefined, briefs: readonly SessionBrief[] | null): TeamBudgetView | undefined {
  // 选 frames（稳定引用）再算：选择器里直接返回 teamBudgetOf 的新对象，zustand 每次都判「变了」→ 无限重渲染（React #185，整个应用白屏）
  const frames = useStore((s) => s.canvas.frames)
  const { usd, base } = useMemo(() => teamBudgetOf(frames, frameId ?? null), [frames, frameId])
  const spent = useTeamSpend(frameId ? projectPath : undefined, briefs, base)
  return frameId ? { frameId, cap: usd, ...budgetLevel(spent, usd) } : undefined
}
