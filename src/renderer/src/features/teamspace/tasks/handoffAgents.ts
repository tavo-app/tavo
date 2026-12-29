// 任务交接用哪家 agent：只做纯选择，不读 IPC、不读写存储。
// 名单只看 `TEAM_CLIS`（= 无人值守名单 `UNATTENDED_AGENT_IDS`，P2b 任务 6）：交接出去的活没人盯着，声明表里的 ACP agent 不进选项、记忆里存着也读不回。
import type { HarnessId } from '../../../../../shared/types.ts'
import type { AgentOption } from '../../team/teamCliProbe.ts'
import { TEAM_CLIS } from '../../team/teamCli.ts'

export const PROBE_TIMEOUT_MS = 3000
export const AGENT_KEYS = { work: 'eas-task-handoff-agent', review: 'eas-task-review-agent' } as const
type AgentMemory = { last: string | null; globalLast: string | null }
type ReasonKey = 'teamTasks.picker.agentMissing' | 'teamTasks.picker.agentLoggedOut' | 'teamTasks.picker.agentNotSetUp'

/** 固定三家顺序，去重保留首项。 */
export const agentOptions = (list: readonly AgentOption[]): AgentOption[] =>
  TEAM_CLIS.flatMap((id) => list.filter((o) => o.id === id).slice(0, 1))
export const agentSelectable = (o: AgentOption): boolean => o.state === 'ready' || o.state === 'unknown'
export const parseAgentMemory = (v: string | null): HarnessId | null =>
  (TEAM_CLIS as readonly string[]).includes(v ?? '') ? v as HarnessId : null

export function preselectAgent(opts: readonly AgentOption[], mem: AgentMemory): HarnessId | null {
  const pick = (v: string | null): HarnessId | null => opts.find((o) => o.id === v && agentSelectable(o))?.id ?? null
  return pick(mem.last) ?? pick(mem.globalLast)
    ?? opts.find((o) => !o.bundled && agentSelectable(o))?.id
    ?? opts.find(agentSelectable)?.id ?? null
}

export const keepOrRepick = (cur: HarnessId | null, opts: readonly AgentOption[], mem: AgentMemory): HarnessId | null =>
  cur && opts.some((o) => o.id === cur && agentSelectable(o)) ? cur : preselectAgent(opts, mem)

export function agentReasonKey(o: AgentOption): ReasonKey | null {
  if (o.state === 'missing' || o.state === 'unsupported') return 'teamTasks.picker.agentMissing'
  if (o.state === 'logged-out') return o.id === 'omp' ? 'teamTasks.picker.agentNotSetUp' : 'teamTasks.picker.agentLoggedOut'
  return null
}
