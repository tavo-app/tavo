// 「就地接上插件」的名单 `ATTACH_VERIFIED_CLIS` 是自己的一份列表（值同内置三家；P2e 起不再与无人值守名单同一引用）：只有实测过 resume 换 MCP 的才在里面。
import type { PluginInfo } from './types'
import { BUILTIN_AGENT_IDS } from './agentIds.ts'
/** 已接插件在这条对话里的状态（P2，spec 7.2 / 7.8）：selected 正常；missing 已卸载 / 读不到；disabled 已停用；
 *  conflict MCP 名与别的已接插件撞了、本对话没装上；invalid 清单里的 MCP 配置无效、本对话没装上；
 *  unsupported 这家 agent 不接这个插件、本对话没装上（第三方 ACP 会话只装名单内的，P2e；插件仍留在列表里，切回内置三家照常接上）；
 *  role 第三方会话里角色关了这类能力（写文件 / 跑命令 / 出画面），本对话没装上（P2e，`acpPlugins.ts` 的 acpPluginRoleBlocked） */
export type ChatPluginStatus = 'selected' | 'missing' | 'disabled' | 'conflict' | 'invalid' | 'unsupported' | 'role'
export interface ChatPluginState {
  id: string
  name: string
  status: ChatPluginStatus
  note: string
  /** 专线中才有（插件声明了 focus 且用户没点「恢复完整工具」）：保留的宿主工具名、笔纵与执行清单是否还在 */
  focus?: { tools: string[]; bizone: boolean; plan: boolean }
}
/** 已安装清单只能证明存在；不把它伪装成认证/连接/工具可用的事实。 */
export function chatPluginState(id: string, plugin?: Pick<PluginInfo, 'displayName' | 'focus'>, focusOff?: boolean): ChatPluginState {
  return plugin
    ? { id, name: plugin.displayName, status: 'selected', note: '本会话选择的插件；连接与工具可用性以实际调用结果为准',
        ...(plugin.focus && !focusOff ? { focus: { tools: plugin.focus.tools.map(t => t.slice('eas-term:'.length)), bizone: plugin.focus.servers.includes('bizone-canvas'), plan: plugin.focus.keep.includes('execution-plan') } } : {}) }
    : { id, name: id, status: 'missing', note: '未在已安装清单中找到，可能已移除或无法读取' }
}

// 这里的 note 是主进程给界面的兜底说明；界面显示走词典（chat.plug.status.*），见 Task 10
const NOTE: Record<Exclude<ChatPluginStatus, 'selected'>, string> = {
  missing: '未在已安装清单中找到，可能已移除或无法读取', // i18n-allow: 主进程兜底说明，界面走词典
  disabled: '插件已停用，本对话暂时用不了它的工具', // i18n-allow: 主进程兜底说明，界面走词典
  conflict: '它的 MCP 名称与别的已接插件撞了，本对话没装上它', // i18n-allow: 主进程兜底说明，界面走词典
  invalid: '它的 MCP 配置无效，本对话没装上它', // i18n-allow: 主进程兜底说明，界面走词典
  unsupported: '请用 Claude Code、Codex 或 TAVO harness 开对话，这家 agent 接不了这个插件', // i18n-allow: 主进程兜底说明，界面走词典
  role: '这个角色不接这个插件' // i18n-allow: 主进程兜底说明，界面走词典
}
/** 整份状态（P2）：按接入顺序给每个已接插件一条。skipped 是最近一次装配的结果，只取仍在列表里的；
 *  missing / disabled 以当前清单为准（装配结果可能是旧的，插件之后装回 / 启用了就不再报），conflict / invalid / unsupported（skipped 的 'cli'）/ role 只有装配才知道 */
export function chatPluginStates(ids: readonly string[], find: (id: string) => (Pick<PluginInfo, 'displayName' | 'focus'> & { enabled?: boolean }) | undefined,
    skipped: readonly SkippedPlugin[], focusOff?: boolean): ChatPluginState[] {
  return ids.map((id) => {
    const p = find(id)
    const skip = skipped.find((s) => s.id === id)?.reason
    const status: ChatPluginStatus = !p ? 'missing' : p.enabled === false ? 'disabled' : skip === 'conflict' || skip === 'invalid' ? skip : skip === 'cli' ? 'unsupported' : skip === 'role' ? 'role' : 'selected'
    if (status === 'selected') return chatPluginState(id, p, focusOff)
    return { id, name: p?.displayName ?? id, status, note: NOTE[status] }
  })
}

/** 「就地接上插件」只对真机实测过「resume 换 MCP 后上下文保留、新工具出现」的 CLI 开放（2026-10-11 实测：Claude 2.1.293 通过；
 *  2026-10-13 实测：Codex 0.162.1 通过——`exec resume <同一 thread>` 带 `-c mcp_servers.*` 后记得暗号、新工具可调，不带则工具消失、无残留；
 *  2026-10-13 实测：随包 omp 18.1.2 通过——ACP `session/resume` 带 `mcpServers` 后记得暗号、新工具可调，不带则 NO SUCH TOOL、无残留）。
 *  实测通过的恰好就是内置三家；它是自己的一份列表（与无人值守名单 `UNATTENDED_AGENT_IDS` 值相同、引用不同，`pluginAttach.test.ts` 钉着），
 *  新 agent（含新 ACP agent）只有真机实测过「resume 换 MCP、上下文保留」之后才加进来；没加之前，名单内的插件只能在开对话前接好（'mid-session'）。
 *  2026-12-12 实测：OpenCode 2.4.3 通过——本机假模型离线跑 docs/verification/acp-p2d/opencode 用例 25（中英各一遍）：空闲时就地接上维基百科 → 进程关掉，
 *  下一条起新进程续上原来那段（暗号还在、没有「接不回」提示）、维基百科的工具在清单里；再去掉 → 工具消失、暗号还在。
 *  别为了放一家进来去改无人值守名单——那会连带放开定时、团队后台、简报。 */
export const ATTACH_VERIFIED_CLIS: readonly string[] = [...BUILTIN_AGENT_IDS, 'opencode'] // 内置三家 + 实测过的新 agent（OpenCode 见上）

/** 装配时被跳过的已接插件（P2，spec 7.2 / 7.8）：缺失（已卸载 / 读不到）、已停用、server 名与别的撞了、清单 MCP 配置无效；
 *  cli = 这家 agent 不接这个插件（第三方 ACP 会话只装名单内的，`session.ts` 的 `assemblePlugins` 按 `pluginScopeOf` 把名单外的报成它，P2e）；
 *  role = 第三方会话里角色关了这类能力（`acpPlugins.ts` 的 splitAcpPluginIds） */
export type SkipReason = 'missing' | 'disabled' | 'conflict' | 'invalid' | 'cli' | 'role'
export interface SkippedPlugin { id: string; reason: SkipReason }
