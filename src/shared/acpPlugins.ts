// 新接入的 ACP agent（如 OpenCode）能用哪些业务插件、角色限制怎么连插件一起拦。纯数据 + 纯函数，零 electron。
// 规矩：以后新装的插件默认不开；往名单加一行之前必须先问用户。内置三家（claude / codex / omp）不受名单限制。
import { BUILTIN_AGENT_IDS } from './agentIds.ts'
import { acpServerDrops, serverDropped, type RoleBounds } from './roleBinding.ts'
import type { SkippedPlugin } from './chatPlugin.ts'

/** 用户点名放给新 agent 的 16 个插件，逐个写全、不写通配 */
export const ACP_PLUGIN_ALLOW: readonly string[] = [
  'eas:board', 'eas:execution-plan', 'eas:jev', 'eas:publish-desk', 'eas:timeline',
  'eas:amap', 'eas:excel', 'eas:model-3d', 'eas:pomodoro', 'eas:powerpoint',
  'eas:rigor-guides', 'eas:video-studio', 'eas:weather', 'eas:web-fetch', 'eas:wikipedia', 'eas:word'
]

/** read 只看；write 写文件；shell 跑命令；image 出画面 */
export type AcpPluginClass = 'read' | 'write' | 'shell' | 'image'

export const ACP_PLUGIN_CLASS: Readonly<Record<string, AcpPluginClass>> = {
  'eas:board': 'write', 'eas:timeline': 'write', 'eas:pomodoro': 'write', 'eas:execution-plan': 'write',
  'eas:word': 'write', 'eas:excel': 'write', 'eas:powerpoint': 'write', 'eas:publish-desk': 'write',
  'eas:rigor-guides': 'shell',
  'eas:video-studio': 'image', 'eas:model-3d': 'image',
  'eas:jev': 'read', 'eas:amap': 'read', 'eas:weather': 'read', 'eas:web-fetch': 'read', 'eas:wikipedia': 'read'
}

/** 内置三家恒可用；别的 agent 只有名单内的插件可用 */
export function pluginUsableByAgent(cli: string, pluginId: string): boolean {
  if ((BUILTIN_AGENT_IDS as readonly string[]).includes(cli)) return true
  return ACP_PLUGIN_ALLOW.includes(pluginId)
}

/** 名单里的都是 eas 插件：id = `eas:` + 清单名，MCP server 名 = 清单名（mcpBridge.ts 的 easPluginServerFor） */
export function acpPluginServerName(pluginId: string): string {
  return pluginId.startsWith('eas:') ? pluginId.slice(4) : pluginId
}

/** 角色把这类能力关了，对应归类的插件就不接。requireLocalReadOnly 视同 write:false（同 roleBinding.bindRole）。
 *  另外角色按 server 名不连的（denyServers / denyTools 的通配 / 不许生图的图像类通配，即 bindAcp 交给 mcpServers() 的同一份 acpServerDrops）
 *  也算角色拦了：不然 server 晚一步被丢，租约、绑定行、状态徽标、执行清单 / 时间线开关都还当它接着（P2e 终审 I1） */
export function acpPluginRoleBlocked(pluginId: string, bounds: RoleBounds | undefined): boolean {
  const caps = bounds?.caps
  if (!caps) return false
  const drop = acpServerDrops(caps)
  if (serverDropped(acpPluginServerName(pluginId), drop.dropServers, drop.dropServerPatterns)) return true
  const cls = ACP_PLUGIN_CLASS[pluginId]
  if (cls === 'write') return caps.write === false || caps.requireLocalReadOnly === true
  if (cls === 'shell') return caps.shell === false
  if (cls === 'image') return caps.imageGen === false
  return false
}

/** 第三方会话里这个插件装不装得上：在名单里、且角色没关它那类能力（执行清单 / 时间线 / 已接插件同一个判据，`session.ts` 的插件范围 'allowlist' 经它） */
export function acpPluginAssembles(pluginId: string, bounds: RoleBounds | undefined): boolean {
  return ACP_PLUGIN_ALLOW.includes(pluginId) && !acpPluginRoleBlocked(pluginId, bounds)
}

/** 第三方会话把已接插件分三堆（按接入顺序）：名单外 → skipped 'cli'；名单内但角色关了那类能力 → skipped 'role'；其余交给装配 */
export function splitAcpPluginIds(ids: readonly string[], bounds: RoleBounds | undefined): { assemble: string[]; skipped: SkippedPlugin[] } {
  const assemble: string[] = []
  const skipped: SkippedPlugin[] = []
  for (const id of ids) {
    if (!ACP_PLUGIN_ALLOW.includes(id)) skipped.push({ id, reason: 'cli' })
    else if (acpPluginRoleBlocked(id, bounds)) skipped.push({ id, reason: 'role' })
    else assemble.push(id)
  }
  return { assemble, skipped }
}
