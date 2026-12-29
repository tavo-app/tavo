
import type { HarnessId } from '../../../../shared/types'
import type { CliInfo } from '../../../../shared/agentChat'
import { picksOwnModel, UNATTENDED_AGENT_IDS } from '../../../../shared/agentIds.ts'

export const TEAM_CLIS: readonly HarnessId[] = UNATTENDED_AGENT_IDS

/** ready 包括「登录状态读不到」—— 读不到不等于没登录（CliAuthState.status 注释），不该因此挡人 */
export type CliReadiness = 'ready' | 'missing' | 'logged-out' | 'unsupported'
export type ReadinessMap = Partial<Record<HarnessId, CliReadiness>>

export type PickSource = 'explicit' | 'role' | 'fallback' | 'prefer' | 'last' | 'any'

export interface TeamCliInput {
  /** team_spawn 里给这个成员显式写的 cli */
  explicit?: string
  /** 套的角色卡钉的那家（auto = 没钉） */
  roleKind?: HarnessId | 'auto'
  roleFallback?: HarnessId
  /** team_spawn 的 prefer（软偏好） */
  prefer?: readonly string[]
  lastUsed?: string
}

export interface TeamCliPick {
  cli: HarnessId | null
  source?: PickSource
  /** 排在前面、但没被选中的候选（只记 explicit / role / fallback / prefer 这几种有意图的） */
  skipped: { cli: HarnessId; source: PickSource; state: Exclude<CliReadiness, 'ready'> }[]
}

const isHarness = (v: unknown): v is HarnessId => typeof v === 'string' && (TEAM_CLIS as readonly string[]).includes(v)

export function pickTeamCli(input: TeamCliInput, ready: ReadinessMap): TeamCliPick {
  const order: { cli: HarnessId; source: PickSource }[] = []
  const push = (v: unknown, source: PickSource): void => {
    if (isHarness(v) && !order.some((o) => o.cli === v)) order.push({ cli: v, source })
  }
  push(input.explicit, 'explicit')
  if (input.roleKind && input.roleKind !== 'auto') push(input.roleKind, 'role')
  push(input.roleFallback, 'fallback')
  for (const p of input.prefer ?? []) push(p, 'prefer')
  push(input.lastUsed, 'last')
  for (const c of TEAM_CLIS) push(c, 'any')

  const skipped: TeamCliPick['skipped'] = []
  for (const o of order) {
    const state = ready[o.cli] ?? 'unsupported'
    if (state === 'ready') return { cli: o.cli, source: o.source, skipped }
    // 到这里 state 已不可能是 ready（TS 收窄）
    if (o.source !== 'last' && o.source !== 'any') skipped.push({ cli: o.cli, source: o.source, state })
  }
  return { cli: null, skipped }
}

/** 宿主到点替人开工时：花名册里记着确认卡上写的那家，这会儿挑出来的还是它吗。
 *  退出登录、卸载了就得换一家 —— 用户点头的不是这一家，要把卡再弹一次，上面写着为什么换 */
export const asOnCard = (agents: readonly { cli?: string }[], picks: readonly TeamCliPick[]): boolean => agents.every((a, i) => !a.cli || a.cli === picks[i].cli)

/** 每个成员起会话时带哪个模型；留空 = 交给 CLI 自己的默认。派的这一刻定一次，确认卡、成员窗格、花名册、到点开工都按它。
 *  · 派活方写的只在挑中的正是它指定的那家时算数：模型名换一家就不认识了
 *  · 角色卡给挑中的那家写了就用它（起会话时本来就会用，卡上照写出来）
 *  · TAVO harness 留空时会自己挑：内置的厂商顺序里第一家登录了的、那家的默认款 —— 常常不是用户选的那个，甚至是他没打算用的
 *    另一个账号（2026-12-10 真跑才看见）。所以替它定下来：`follow`（跟着谁，harnessModel.ts）
 *  · Claude / Codex 留空用的是用户自己在 CLI 里配的默认，不替 */
export function memberModels(
  agents: readonly { cli?: string; model?: string; roleId?: string }[],
  picks: readonly TeamCliPick[],
  from: { card: (roleId: string | undefined, cli: HarnessId) => string | undefined; follow?: string }
): (string | undefined)[] {
  return agents.map((a, i) => {
    const { cli } = picks[i]
    if (!cli) return undefined
    return a.model && a.cli === cli ? a.model : from.card(a.roleId, cli) || (picksOwnModel(cli) ? from.follow : undefined)
  })
}

/** CLI 清单 + 登录探测 → 每家能不能用。loggedIn: null = 读不到（按能用算） */
export function readinessFrom(
  list: readonly CliInfo[],
  auth: Partial<Record<HarnessId, { loggedIn: boolean | null }>>
): ReadinessMap {
  const out: ReadinessMap = {}
  for (const id of TEAM_CLIS) {
    const c = list.find((x) => x.id === id)
    out[id] = !c || !c.chatSupported ? 'unsupported' : !c.available ? 'missing' : auth[id]?.loggedIn === false ? 'logged-out' : 'ready'
  }
  return out
}

/** 批次确认卡上的名额账：这一批要占几个名额、现在空几个、几个会先排队。
 *  Codex 一轮一个进程、不计占用（同主进程 sessionBudget.countsTowardBudget），不占名额也不排队 */
export function slotPlan(picks: readonly TeamCliPick[], cap: number, used: number): { need: number; free: number; queued: number } {
  const need = picks.filter((p) => p.cli && p.cli !== 'codex').length
  const free = Math.max(0, Math.max(1, cap) - used)
  return { need, free, queued: Math.max(0, need - free) }
}
