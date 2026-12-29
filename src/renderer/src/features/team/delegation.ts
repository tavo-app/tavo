// 成员往下派活（协作面板 P2b T28）：闸门、宿主计价的预算、自动放行判据。纯函数，node --test 直接跑。
//
// 方案「上下游协议 · 上游的指派权」：上游可以按自己的安排指派下游，但不越界 ——
//   · 派给谁：只能派自己角色卡 delegates 里写明的岗位（代码判）
//   · 派多深：最多三层，第二层成员不能再派（代码判；主进程 teamIdentity 再兜一层）
//   · 花多少：下游预算从上游切；自动放行只认**宿主按岗位算的价**，不信模型自报的 estimate_tokens（评审 · 正确性）
//   · 要不要再问用户（D7）：已批预算内 + 可下派名单内 + 硬上限内 → 自动放行；任一不满足 → 弹批次确认卡
// 三个硬上限（评审 · 成本：最坏一批 6 人各派 6 人 = 42 个进程）：整棵树进程 ≤ 12、同一层同时在跑 ≤ 4、
// 一棵树自动放行 ≤ 3 次。价格表过期一律不自动放行。

import type { SessionBrief } from '../../../../shared/agentChat'
import type { AgentRole } from '../../../../shared/types'
import { shownCost } from '../../../../shared/teamCost.ts'
import { memberUp, taskOpen } from '../../../../shared/teamProtocol.ts'

export const MAX_TEAM_DEPTH = 2
export const TREE_PROCESS_CAP = 12
export const LAYER_CONCURRENCY_CAP = 4
export const AUTO_RELEASE_CAP = 3
export { DEFAULT_MEMBER_BUDGET_USD, DELEGATION_ALLOWANCE_FACTOR, sliceOf, batchEstimateUsd } from '../../../../shared/teamMemberEstimate.ts'

/** 沿 parentId 往上找到树根（不是成员的那个会话：编排者）。断链返回最后一个能找到的 */
export function rootOf(id: string, briefs: readonly SessionBrief[]): string {
  let cur = briefs.find((b) => b.id === id)
  for (let i = 0; cur && cur.owner === 'team' && cur.parentId && i < 8; i++) {
    const up = briefs.find((b) => b.id === cur!.parentId)
    if (!up) return cur.parentId
    cur = up
  }
  return cur?.id ?? id
}

/** 这个会话下面整棵子树的成员（不含它自己） */
export function subtreeOf(id: string, briefs: readonly SessionBrief[]): SessionBrief[] {
  const out: SessionBrief[] = []
  let frontier = [id]
  for (let i = 0; frontier.length && i < 8; i++) {
    const next = briefs.filter((b) => b.owner === 'team' && b.parentId && frontier.includes(b.parentId))
    out.push(...next)
    frontier = next.map((b) => b.id)
  }
  return out
}

/** 还占着这一批：活没收尾、人也还在（在跑、在排队、交了等着验收）。验收过的不算 —— 进程要过几分钟才回收，
 *  算进来的话，那几分钟里派不了下一批、换不了手 */
export const stillOnTask = (b: SessionBrief): boolean => memberUp(b) && taskOpen(b.teamTask?.state, true)

const spent = (b: SessionBrief): number => shownCost(b.tally).usd ?? 0

/**
 * 成员调 team_spawn 的闸⓪：能不能往下派、派的是不是名册里写明的岗位。返回拒绝原因（发给 AI 的原文）；null = 放行。
 */
export function memberDelegationRefusal(
  caller: SessionBrief,
  callerRole: AgentRole | undefined,
  agents: readonly { role: string; roleId?: string }[]
): string | null {
  if ((caller.depth ?? 1) >= MAX_TEAM_DEPTH) {
    return `团队最多三层：你是第 ${caller.depth ?? 1} 层成员，不能再派活。需要的东西超出这份任务，用 team_report（type: ask）告诉上级。` // i18n-allow: 发给 AI 的原文
  }
  const allowed = callerRole?.delegates ?? []
  if (!allowed.length) {
    return '你的角色卡没有写「可以往下派」的岗位，不能再派活。需要人手就用 team_report（type: ask）告诉上级。' // i18n-allow: 发给 AI 的原文
  }
  const bad = agents.filter((a) => !a.roleId || !allowed.includes(a.roleId))
  if (bad.length) {
    return `只能派你角色卡里写明的岗位（role_id 填：${allowed.join(' / ')}）。不合规的：${bad.map((a) => `${a.role}${a.roleId ? `[${a.roleId}]` : '[没填 role_id]'}`).join('、')}` // i18n-allow: 发给 AI 的原文
  }
  return null
}

export type AutoVerdict = { ok: true; remaining: number; slice: number } | { ok: false; why: 'budget' | 'tree' | 'layer' | 'count' | 'price' | 'no-slice' | 'frame'; detail: string }

/**
 * 成员这一批能不能**不问用户**直接放行（D7）。全部满足才 ok：
 * 有已批的预算切片、宿主计价 ≤ 剩余（切片 − 它与它子树已花的）、整棵树进程数、这一层同时在跑数、这棵树自动放行次数都在上限内、价格表没过期。
 */
export function autoReleaseVerdict(input: {
  caller: SessionBrief
  briefs: readonly SessionBrief[]
  /** 已批给 caller 的预算切片（花名册里派它那一批记的 budgetUsd）；没有 = 不是经确认卡派出来的，不自动放 */
  sliceUsd?: number
  estimateUsd: number
  newCount: number
  /** 这棵树已经自动放行过几次（花名册里同根、标了 auto 的批次数） */
  autoCount: number
  priceStale: boolean
  /** 这个项目的协作预算已经用完（P3 T34）：到顶只提醒、不自动停，但不再自动放行 */
  frameOver?: boolean
}): AutoVerdict {
  const { caller, briefs, sliceUsd, estimateUsd, newCount, autoCount, priceStale, frameOver } = input
  if (frameOver) return { ok: false, why: 'frame', detail: '项目协作预算已经用完' } // i18n-allow: 写进日志与工具结果
  if (priceStale) return { ok: false, why: 'price', detail: '价格表过期，估不准' } // i18n-allow: 写进日志与工具结果
  if (sliceUsd === undefined) return { ok: false, why: 'no-slice', detail: '没有已批的预算' } // i18n-allow: 同上
  const used = spent(caller) + subtreeOf(caller.id, briefs).reduce((s, b) => s + spent(b), 0)
  const remaining = Math.max(0, Math.round((sliceUsd - used) * 100) / 100)
  if (estimateUsd > remaining) return { ok: false, why: 'budget', detail: `要 $${estimateUsd}，剩 $${remaining}` } // i18n-allow: 同上
  const root = rootOf(caller.id, briefs)
  const tree = subtreeOf(root, briefs).filter(memberUp).length
  if (tree + newCount > TREE_PROCESS_CAP) return { ok: false, why: 'tree', detail: `整棵树会有 ${tree + newCount} 个进程（上限 ${TREE_PROCESS_CAP}）` } // i18n-allow: 同上
  const depth = (caller.depth ?? 1) + 1
  const layer = subtreeOf(root, briefs).filter((b) => memberUp(b) && (b.depth ?? 1) === depth).length
  if (layer + newCount > LAYER_CONCURRENCY_CAP) return { ok: false, why: 'layer', detail: `第 ${depth} 层会同时有 ${layer + newCount} 个在跑（上限 ${LAYER_CONCURRENCY_CAP}）` } // i18n-allow: 同上
  if (autoCount >= AUTO_RELEASE_CAP) return { ok: false, why: 'count', detail: `这棵树已经自动放行 ${autoCount} 次（上限 ${AUTO_RELEASE_CAP}）` } // i18n-allow: 同上
  return { ok: true, remaining, slice: sliceUsd }
}
