// 角色编辑器里和「新 agent」（声明表里的 ACP agent）有关的判断，不碰 React 与 IPC（ACP 通用化 P2c-2 任务 10）。
//
// 口径：「用哪个 CLI / 备选」决定 AI 角色协作派给谁，那里只派内置三家（`pickTeamCli`），所以新 agent **不**作为可选项加进去；
// 卡上已经写着一家（手改 roles.json、插件带的）时只把那一项补出来，看得见、存得住。
// 能力矩阵是给人看的「在这家上会落成什么」：除内置三家外，只列用户亲手选过的（`agentChat/chosenAcp.ts`），没选过就是原来那三列。
import { isBuiltinAgentId, isKnownAgentId, type AgentId } from '../../../../shared/agentIds.ts'
import { matrixAgents } from '../../../../shared/roleBinding.ts'

/** 卡上写的这一家是不是新 agent：是就回它，不是（跟随 / 内置三家 / 谁都不认识）回 null */
export function pinnedAcp(kind: string | undefined): AgentId | null {
  return isKnownAgentId(kind) && !isBuiltinAgentId(kind) ? kind : null
}

/** 三块「模型 / 思考」按谁灰掉：钉着内置的一家 → 另两块灰；钉着新 agent 和没钉一样，三块都能填（派活仍从这三家里挑） */
export function kindForModels(kind: string): string {
  return isBuiltinAgentId(kind) ? kind : 'auto'
}

/** 能力矩阵的列：内置三家 + 列表里现有、而且亲手选过的新 agent（顺序照列表；开关关着时列表里本来就没有） */
export function matrixColumns(clis: readonly { id: string; acp?: unknown }[], chosen: readonly string[]): AgentId[] {
  const mine = clis.filter((c) => c.acp && chosen.includes(c.id))
  // 列表只列已放出的（真机实测过、自带生图也拦得住），这里照实写给 matrixAgents
  return matrixAgents(mine.length > 0, mine.map((c) => ({ id: c.id, release: 'released', imageGenBlocked: true })))
}

// 上一次看到的列表，只记在这次启动里、不落盘。编辑器一打开就要画矩阵，列表要过一会儿才来：
// 从三列跳到四列，整张表会高出一大截。有上次的就先照上次的画，列表来了再以它为准
let lastClis: Parameters<typeof matrixColumns>[0] = []
export function rememberClis(clis: typeof lastClis): void { lastClis = clis }
/** 编辑器刚打开时的列：上次的列表 × 现在选过的。这次启动里第一次打开没有上次，就是内置三家 */
export function openingColumns(chosen: readonly string[]): AgentId[] {
  return matrixColumns(lastClis, chosen)
}
