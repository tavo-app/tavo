import type { AgentChatStartParams, CliCapabilities } from '../../../../shared/agentChat.ts'

/** 新对话此刻能不能开「云执行」。三处问同一个答案：没开着时开关显不显示、开着时画不画成灰的、按下发送放不放行（`prepareStart`）。
 *
 *  **不允许时不许悄悄改成在本机跑**：用户开着它就是要命令去云端，首条静默落在本机，等于替他换了执行的机器。
 *  所以首条带的永远是开关的原值，拦只在 `prepareStart` 拦一次、用刚读回来的角色判；开关留着（灰）给用户自己关。
 *
 *  照 CLI 声明的能力判，别写名字（起会话那道闸 `CLOUD_SUPPORTED_CLIS` 在主进程，两边各自收窄）。
 *  不许跑命令 / 锁了 MCP / 带原始参数 / 要求严格本地只读的角色都不允许；`notUserOwned` = 定时 / 团队 / 助理的窗格，主进程同样按归属拒绝。 */
export function startupCloudAllowed(cli: { capabilities: CliCapabilities }, bounds: AgentChatStartParams['roleBounds'], notUserOwned: boolean): boolean {
  const caps = bounds?.caps
  return cli.capabilities.cloudExecution === 'gateway-v1' && !notUserOwned && caps?.shell !== false && !caps?.mcp && !caps?.requireLocalReadOnly && !bounds?.raw
}
