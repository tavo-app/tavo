// Shared by the team confirmation sheet and the Bot's main-process preflight. An estimate is not a spend grant.
import type { AgentRole } from './types.ts'

/** 岗位没写单次预算时按这个估（美元） */
export const DEFAULT_MEMBER_BUDGET_USD = 1
/** 能下派的成员额外切出的下派额度 = 每个可下派岗位 × 这个倍数（够派两个帮手） */
export const DELEGATION_ALLOWANCE_FACTOR = 2

const capOf = (roles: readonly AgentRole[], roleId?: string): number =>
  (roleId ? roles.find((r) => r.id === roleId)?.budgetUsd : undefined) ?? DEFAULT_MEMBER_BUDGET_USD

/** 一个成员要切多少预算：自己的单次预算 + 它能下派时的下派额度。批次确认卡上「含下派额度 $X」就是后者 */
export function sliceOf(roles: readonly AgentRole[], roleId?: string): { own: number; allowance: number } {
  const own = capOf(roles, roleId)
  const card = roleId ? roles.find((r) => r.id === roleId) : undefined
  const allowance = (card?.delegates ?? []).reduce((s, d) => s + capOf(roles, d) * DELEGATION_ALLOWANCE_FACTOR, 0)
  return { own, allowance }
}

/** 一批的宿主计价（美元）：每人 own + allowance 之和 */
export function batchEstimateUsd(roles: readonly AgentRole[], agents: readonly { roleId?: string }[]): { total: number; allowance: number } {
  let total = 0, allowance = 0
  for (const a of agents) { const s = sliceOf(roles, a.roleId); total += s.own + s.allowance; allowance += s.allowance }
  return { total: Math.round(total * 100) / 100, allowance: Math.round(allowance * 100) / 100 }
}
