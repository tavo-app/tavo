// 派活前探一次本机三家 CLI 能不能用（装没装、能不能跑会话、登没登录）。
// 判定规则在 teamCli.ts（纯函数）；这里只读 listClis / cliAuth.check / omp.status。
// 旧团队派活保留「读不到登录态按 ready」；新任务选择器保留 unknown，二者都不误挡人。
// 列哪几家只看 `TEAM_CLIS`（= 无人值守名单 `UNATTENDED_AGENT_IDS`，P2b 任务 6）：清单里出现的 ACP agent 不进团队 / 交接的选项。
import type { HarnessId } from '../../../../shared/types.ts'
import type { CliInfo } from '../../../../shared/agentChat.ts'
import { readinessFrom, TEAM_CLIS, type ReadinessMap, type CliReadiness } from './teamCli.ts'
import { readLastCli } from '../agentChat/pickCli.ts'

export type AgentState = CliReadiness | 'unknown'
export interface AgentOption { id: HarnessId; displayName: string; bundled: boolean; state: AgentState }
type AuthProbe = Partial<Record<HarnessId, { loggedIn: boolean | null }>>

const readClis = (): Promise<CliInfo[]> => window.api.agentChat.listClis().catch(() => [])

/** 一次清单快照对应一批登录探测。null = 失败 / 读不到，不伪装成确定未登录。 */
async function probeAuth(list: readonly CliInfo[]): Promise<AuthProbe> {
  const has = (id: HarnessId): boolean => list.some((c) => c.id === id && c.available && c.chatSupported)
  const [claude, codex, omp] = await Promise.all([
    has('claude') ? window.api.cliAuth.check('claude').then((s) => s.status?.loggedIn ?? null).catch(() => null) : null,
    has('codex') ? window.api.cliAuth.check('codex').then((s) => s.status?.loggedIn ?? null).catch(() => null) : null,
    has('omp') ? window.api.omp.status().then((s) => (s ? s.step?.k === 'ready' : null)).catch(() => null) : null
  ])
  return { claude: { loggedIn: claude }, codex: { loggedIn: codex }, omp: { loggedIn: omp } }
}

/** 旧团队派活口径保持不变：没有清单为 unsupported，登录态未知按 ready。 */
export async function probeTeamReadiness(): Promise<ReadinessMap> {
  const list = await readClis()
  return readinessFrom(list, await probeAuth(list))
}

function optionsOf(list: readonly CliInfo[]): AgentOption[] {
  return TEAM_CLIS.flatMap((id) => {
    const c = list.find((item) => item.id === id && item.chatSupported)
    return c ? [{ id, displayName: c.displayName, bundled: !!c.bundled, state: 'unknown' as const }] : []
  })
}

/** 首屏只读清单：没安装的也列出来，探测完成前一律 unknown。 */
export async function listTeamAgents(): Promise<AgentOption[]> {
  return optionsOf(await readClis())
}

/** 与旧入口共用登录探测，只读一次清单；清单失败抛给加载器，保留它已有的 unknown 列表，不能伪装成确定空清单。 */
export async function probeTeamAgents(): Promise<AgentOption[]> {
  const list = await window.api.agentChat.listClis()
  const auth = await probeAuth(list)
  const ready = readinessFrom(list, auth)
  return optionsOf(list).map((o) => ({
    ...o,
    state: ready[o.id] === 'ready' && auth[o.id]?.loggedIn == null ? 'unknown' : ready[o.id] ?? 'unknown'
  }))
}

/** 任务选择器只读既有全局偏好，不把本次交接写回全局。 */
export const globalLastTeamAgent = (): string | null => readLastCli() ?? null
