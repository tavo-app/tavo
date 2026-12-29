// 「就地接上」插件（导演台 2a / D-10）：给一条已经在跑的普通对话挂上一个插件，不丢上下文。
// 这里只回答「能不能接」，真正的动作（改 rec.pluginIds、停进程、下一条消息带 resumeId 重起）在 session.ts。
// 纯函数、不碰 electron，测得了。能不能接的判据统一在 shared/attachEligibility.ts（征询卡 / @ / 路由段同一份）。
import { ATTACH_VERIFIED_CLIS } from '../../shared/chatPlugin.ts'
import { attachEligibility, type EligibilitySource } from '../../shared/attachEligibility.ts'
export { ATTACH_VERIFIED_CLIS }
import { acpPluginRoleBlocked, pluginUsableByAgent } from '../../shared/acpPlugins.ts'
import type { RoleBounds } from '../../shared/roleBinding.ts'
import { isBuiltinAgentId } from '../../shared/agentIds.ts'
/** 'cli' = 这家 agent 不接这个插件；'mid-session' = 这家能接、但没实测过「中途换 MCP 不丢上下文」，要在开对话前接好；
 *  'role' = 第三方 agent、名单内，但这条对话的角色把它拦了（acpPluginRoleBlocked：写文件 / 跑命令 / 出画面三类，或按 server 名不连；P2e 终审 M2）。消费方按 'cli' 对待 */
export type AttachVerdict = 'ok' | 'already' | 'team' | 'unavailable' | 'cli' | 'mid-session' | 'role'

/** 能不能把插件 id 接进这条对话（P2：可以同时接多个，spec 7.1）。已经接着 = 'already'（调用方当成功、不重复停进程）；
 *  忙不再拒绝——操作队列标脏，本轮结束再停进程（spec 7.4）；只有面板的应用也进列表（范围裁决 2，不重启 CLI）。 */
export function attachVerdict(
  rec: { pluginIds?: readonly string[]; owner?: 'team' | 'schedule' | 'assistant' | 'bot'; roleBounds?: RoleBounds },
  id: string,
  plugin: EligibilitySource | undefined,
  enabled: boolean,
  cli: string | undefined
): AttachVerdict {
  if (!cli || !pluginUsableByAgent(cli, id)) return 'cli'
  if (!isBuiltinAgentId(cli) && acpPluginRoleBlocked(id, rec.roleBounds)) return 'role'
  if (!ATTACH_VERIFIED_CLIS.includes(cli)) return 'mid-session'
  // 团队成员、定时任务与助理会话（助理不接插件：外部内容会污染记忆，P0 不放开）都是后台 / 受限会话，不允许中途换工具面（定时会话没人点，这里只是兜底）
  if (rec.owner === 'team' || rec.owner === 'schedule' || rec.owner === 'assistant') return 'team'
  if (rec.pluginIds?.includes(id)) return 'already'
  if (attachEligibility(plugin && { ...plugin, enabled: plugin.enabled !== false && enabled }, { cli }).kind === null) return 'unavailable'
  return 'ok'
}

/** 团队成员**起会话时**自带的插件（协作面板 P3 T35：派插件岗位）。运行中挂插件对成员仍然不开（上面的 'team'），
 *  起会话时带是唯一放开的口子 —— 判据与就地接上同一份（CLI 实测过、插件装着启用着、可接），只是不看 owner。
 *  返回第一个接不上的插件 id 与原因；全都行返回 null。 */
export function memberStartPluginRefusal(
  ids: readonly string[],
  installed: readonly (EligibilitySource & { id: string; enabled?: boolean })[],
  cli: string | undefined
): { id: string; reason: Exclude<AttachVerdict, 'ok' | 'already' | 'team' | 'mid-session' | 'role'> } | null {
  for (const id of ids) {
    const p = installed.find((x) => x.id === id)
    const v = attachVerdict({}, id, p, !!p && p.enabled !== false, cli)
    // 成员起会话带插件只对内置三家放开（新 agent 的接线在后续任务）；'mid-session' 在这里等同「这家接不了」
    // OpenCode 进了 ATTACH_VERIFIED_CLIS（2026-12-12，只证明它能中途换 MCP），团队成员起会话带插件仍只认内置三家
    if (v === 'mid-session' || v === 'role' || (v === 'ok' && !isBuiltinAgentId(cli))) return { id, reason: 'cli' }
    if (v === 'cli' || v === 'unavailable') return { id, reason: v }
  }
  return null
}
