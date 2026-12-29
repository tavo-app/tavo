// 项目协作预算的提醒（P3 T34）：全应用只挂一个，跟看板开没开无关 ——
// 节点在别的空间、所在 Frame 折叠或被删时，组件里的提醒就不跑了（P3 评审）。
// 每个设了预算的顶层 Frame：已用 = 主进程花费账 − 设预算时的基数；跨过 80% / 用完各提醒一次。
// **提醒过哪一档记在本机 localStorage，不写画布**（2026-10-21 发版前审查：写进 Frame 会被撤销记成一步，撤销到那一步又被这里写回去、
// 撤销卡死并反复提醒；判定与理由在 teamBudget.ts 的 alertedOf）。
// 提醒走 flagAttention（标题栏铃铛 + 项目徽标 + 提示音 + 灵动岛），落在这个项目最近发起协作的那段对话上。
// **不自动停**任何东西（D6 = A）。

import { useEffect } from 'react'
import { useStore } from '../../store'
import { teamBudgetOf } from '../canvas/teamMode'
import { alertedOf, budgetLevel, reminderDue, remindOn, teamSpentUsd, withAlerted, type AlertedLevel } from './teamBudget'
import { useTeamBriefs } from './useTeamBriefs'

const STORAGE_KEY = 'eas.team.budgetAlerted'

function readAlerts(): unknown {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') } catch { return null }
}
function writeAlert(frameId: string, usd: number, base: number, level: AlertedLevel): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(withAlerted(readAlerts(), frameId, usd, base, level))) } catch { /* 写不进就只是重启后可能再提醒一次 */ }
}

export function TeamBudgetWatcher(): null {
  const briefs = useTeamBriefs()
  const frames = useStore((s) => s.canvas.frames)
  const projects = useStore((s) => s.projects)
  // 有设了预算的 Frame 才干活；快照里花费变了就重查一次账
  const watched = frames.filter((f) => f.projectId && teamBudgetOf(frames, f.id).usd !== undefined)
  const stamp = watched.map((f) => {
    const path = projects.find((p) => p.id === f.projectId)?.path ?? ''
    const b = teamBudgetOf(frames, f.id)
    return `${f.id}:${b.usd}:${b.base}:${b.alerted ?? ''}:${teamSpentUsd(briefs ?? [], path)}`
  }).join('|')
  useEffect(() => {
    let live = true
    for (const f of watched) {
      const path = projects.find((p) => p.id === f.projectId)?.path
      if (!path) continue
      const b = teamBudgetOf(frames, f.id)
      const usd = b.usd
      if (usd === undefined) continue
      void window.api.agentChat.teamSpendTotal(path).then((total) => {
        if (!live) return
        // 提醒过的档位在账回来这一刻现读：同一份预算的两次查账前后脚回来，只有先到的那次提醒
        const due = reminderDue(budgetLevel(Math.max(0, total - b.base), usd).level, alertedOf(readAlerts(), f.id, usd, b.base, b.alerted))
        if (!due) return
        // 先有落点再记档位：这一刻没有哪段对话在带队（刚重启、派活的那段关了），记了就等于提醒过、再也不提醒了
        const at = remindOn(briefs ?? [], path)
        if (!at) return
        writeAlert(f.id, usd, b.base, due)
        useStore.getState().flagAttention(at)
      }).catch(() => undefined)
    }
    return () => { live = false }
  }, [stamp])
  return null
}
