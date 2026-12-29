// 登录态探测走哪条路（ACP 通用化 P2b 任务 4）。AgentChatView 的登录预检与 setupEntries 的 probeCliAuth 两处共用，别各写一份判断。
//
// **只看 `CliInfo.auth` 能力位、不按 CLI 名字分支**，而且写成排除式（同 AgentChatView 那段注释）；结论的取值也按能力位起名：
//   · 'provider-key' → 'provider-key'：没有「登录」这件事，只有选服务商 + 填 key（今天是 omp），走 omp 自己的状态通道；
//   · 'acp'          → 'acp-state'：通用 ACP agent，走 `acpAuthProbe.ts` 的 `probeAcp`（主进程的 acpPeek / acpPrecheck，P2c-2 任务 4）。
//                       这次只读还是真的起进程查，由调用方定（'peek' / 'check' / 'force'，规矩见那个文件头）；
//   · 其余一切（含没声明 auth 的老 adapter）→ 'cli-auth'：`cliAuth.check`。
// 新 agent **绝不调 `cliAuth.check`**：那套只认 claude / codex，对不认识的 id 会抛。
// （计划里第一项写作 'omp'；按名字守卫 scripts/check-agent-ids.mjs 只许减，这里按能力位叫 'provider-key'，意思不变。）
//
// 纯逻辑：不读 window（探测的那三条由调用方以 thunk 交进来），`node --test` 裸跑（authProbe.test.ts）。
import type { CliInfo } from '../../../../shared/agentChat.ts'

export type AuthProbeKind = 'provider-key' | 'cli-auth' | 'acp-state'

export function authProbeFor(cli: Pick<CliInfo, 'auth'>): AuthProbeKind {
  if (cli.auth === 'provider-key') return 'provider-key'
  if (cli.auth === 'acp') return 'acp-state'
  return 'cli-auth'
}

/** 按 `authProbeFor` 的结论只调一条 */
export function runAuthProbe<T>(kind: AuthProbeKind, via: { providerKey: () => Promise<T>; cliAuth: () => Promise<T>; acp: () => Promise<T> }): Promise<T> {
  if (kind === 'acp-state') return via.acp()
  return kind === 'provider-key' ? via.providerKey() : via.cliAuth()
}
