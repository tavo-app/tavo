// agent 名单的唯一出处（运行时只引 `acpAgents.ts`（纯数据，它自己只有 `import type`）：主进程、渲染层、预加载、测试都能直接引）。
//
// P0「只拆不加」收拢了散落各处的 'claude' | 'codex' | 'omp' 三元联合；P2b（任务 3）把 `AgentId` 放宽成「内置三家 + 声明表里的 ACP agent」。
// 名单分成三个各有用途的名字，不混用：
//   · `isKnownAgentId`：内置三家 + 声明表里全部 id，静态、不看开关与 release —— 只给存取 / 清洗用（角色卡、个人角色、参数补丁）；
//   · `sessionAgentIds(enabled, decls)`：内置三家 + 开关打开时**已放出**的 —— 选 agent、起会话、adapter 表用；
//   · `UNATTENDED_AGENT_IDS`：就是 `BUILTIN_AGENT_IDS`（同一个引用）—— 定时、团队后台、简报、提炼、个人助理等无人值守场景用。
// 需要「永远只有三家」的类型位置用 `BuiltinAgentId`（总纲领通道、角色回执、影子对账、只认得三家的会话目录）。
import type { AcpAgentDecl } from './acpAgentDecl.ts'
import { ACP_AGENTS, ACP_AGENT_IDS, type AcpAgentId } from './acpAgents.ts'

/** 内置三家。顺序与 `adapters/index.ts` 的 `ADAPTERS` 一致，便于对照（挑选本身依赖 ADAPTERS 与 bundled 位，不依赖这个常量）。 */
export const CLAUDE_AGENT_ID = 'claude' as const
export const BUILTIN_AGENT_IDS = [CLAUDE_AGENT_ID, 'codex', 'omp'] as const

export type BuiltinAgentId = (typeof BUILTIN_AGENT_IDS)[number]

/** 内置三家 + 声明表（`acpAgents.ts`）里的 ACP agent。认得 ≠ 能开会话：能不能开由起会话闸与 `sessionAgentIds` 管。 */
export type AgentId = BuiltinAgentId | AcpAgentId

export function isBuiltinAgentId(v: unknown): v is BuiltinAgentId {
  return typeof v === 'string' && (BUILTIN_AGENT_IDS as readonly string[]).includes(v)
}

const KNOWN_AGENT_IDS: ReadonlySet<string> = new Set<string>([...BUILTIN_AGENT_IDS, ...ACP_AGENT_IDS])

/** 存取层用：内置三家 + 声明表里全部 id（静态，不看开关、不看 release）。不认识的 id 由调用方按「做不到 / 丢掉」处理。 */
export function isKnownAgentId(v: unknown): v is AgentId {
  return typeof v === 'string' && KNOWN_AGENT_IDS.has(v)
}

/** 无人值守场景只认内置三家：就是 `BUILTIN_AGENT_IDS` 这个引用，不再另写一遍字面量。 */
export const UNATTENDED_AGENT_IDS = BUILTIN_AGENT_IDS

/** 同一段对话中途能互相接手的几家（第一版只有这两家，shared/agentRuns.ts） */
export const SWITCH_CLIS = ['claude', 'codex'] as const
export type SwitchCli = (typeof SWITCH_CLIS)[number]
/** 起会话时有没有沙箱档。有的那家不逐次询问，没有的那家靠逐次审批 */
export const HAS_SANDBOX: Readonly<Record<SwitchCli, boolean>> = { claude: false, codex: true }

/** 模型留空时会在已登录的厂商里自己挑一个的那家（TAVO harness）。替人派活、换手时不许给它留空，怎么定见
 *  `features/team/teamCli.ts` 的 `memberModels`；另外两家留空用的是用户自己在 CLI 里配的默认 */
export const picksOwnModel = (id: unknown): boolean => id === 'omp'

/** 一家算不算「放出」：真机实测过（`release`）而且确认拦得住它自带的生图（`imageGenBlocked`，D13，严格 true）。
 *  名单、起会话闸、目录都按它；`main/agentChat/acp/agentsFlag.ts` 规定零运行时 import，那里照写了一遍，`agentsFlag.test.ts` 钉着三处答案一致 */
export function isAcpReleased(d: Pick<AcpAgentDecl, 'release' | 'imageGenBlocked'>): boolean {
  return d.release === 'released' && d.imageGenBlocked === true
}

/** 能开会话的名单：内置三家在前（顺序不变）；开关开时追加已放出（`isAcpReleased`）的 id（顺序照声明）。
 *  没有已放出的就是 `BUILTIN_AGENT_IDS` 本身。产品里 `decls` 用缺省的 `ACP_AGENTS`，
 *  测试可注入测试声明（那时 id 不一定在声明表里，返回类型照 `AgentId` 写是为了调用方好用）。 */
export function sessionAgentIds(enabled: boolean, decls: readonly Pick<AcpAgentDecl, 'id' | 'release' | 'imageGenBlocked'>[] = ACP_AGENTS): readonly AgentId[] {
  if (!enabled) return BUILTIN_AGENT_IDS
  const released = decls.filter(isAcpReleased).map((d) => d.id as AgentId)
  return released.length ? [...BUILTIN_AGENT_IDS, ...released] : BUILTIN_AGENT_IDS
}

/** 能操作电脑的（2026-12-21）：能开会话的都行（内置三家 + 已放出的 ACP agent）。主进程（desktop/service.ts）与输入框「⋯」里的入口共用；
 *  身份、来源、点头都在主进程判，和是哪一家无关 */
const DESKTOP_CLIS: readonly string[] = sessionAgentIds(true)
export const canControlDesktop = (cli: string): boolean => DESKTOP_CLIS.includes(cli)
