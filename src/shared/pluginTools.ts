// 工具调用 → 插件 id 的纯判定（2026-10-22 从 renderer/features/agentChat/pluginBadges.ts 挪来：主进程整理手机视图也要认插件调用）。
// 徽标视图模型 pluginBadges 本身留在渲染层（它依赖 DockState / dockPanelOf），那边转出这里的导出。只 import 类型，node --test 直接加载。
import type { PluginInfo } from './types'

export type ToolOwner = Pick<PluginInfo, 'id' | 'name' | 'mcpServers'>
/** 这个插件在会话里可能用的 MCP server 名：自家插件是清单 name（mcpBridge easPluginServerFor），声明 mcpServers 的是各个键（selectedNativeServers） */
function ownsServer(p: ToolOwner, server: string): boolean {
  return p.name === server || Object.prototype.hasOwnProperty.call(p.mcpServers ?? {}, server)
}

/** 工具名 → 插件 id：Claude `mcp__<server>__<tool>`、omp / Codex 常见 `<server>__<tool>` 或 `<server>.<tool>`；server = 插件清单 name 或 mcpServers 的键 */
export function pluginOfTool(toolName: string, infos: readonly ToolOwner[]): string | undefined {
  const server = toolName.startsWith('mcp__') ? toolName.slice(5).split('__')[0] : toolName.split(/__|\./)[0]
  return infos.find((p) => ownsServer(p, server))?.id
}

/** ChatView 轮次里本函数要用的那点形状（不 import chatReduce.ts，免得把归约器拖进测试） */
interface RunExec { state: string; label: string; kind?: string; tool?: { server?: string; name: string } }
interface RunTurn { role: string; execs: readonly RunExec[] }
/** 不是插件工具调用的执行类型：标签是命令 / 路径，碰巧带插件名也不算（omp 没有工具信息时才看标签） */
const NOT_TOOL_KINDS = new Set(['terminal', 'edit', 'read', 'search'])

/** 一条执行项属于哪个插件：Codex 带 server → 按 server 认；Claude 的 `mcp__server__tool` 走工具名；
 *  byLabel = 没有工具信息（omp）时退到看标签——徽标状态点要它，插件执行卡片不要（omp 的标签是模型写的意图，参数也拿不到，宁可画成普通工具行） */
export function execPluginId(e: RunExec, infos: readonly ToolOwner[], byLabel = false): string | undefined {
  const server = e.tool?.server
  return server ? infos.find((p) => ownsServer(p, server))?.id
    : e.tool ? pluginOfTool(e.tool.name, infos)
    : byLabel && !(e.kind && NOT_TOOL_KINDS.has(e.kind)) ? pluginOfTool(e.label, infos) : undefined
}

/** 正在被调用的插件（徽标状态点 tone=run）：最近一轮助手消息里还没结束的工具调用，按工具名映射到插件 id，排序去重（调用方拿它做稳定键）。
 *  一轮结束时归约器把没收尾的执行项标成 failed，所以只看 state === 'running' 就够。
 *  Codex 带 server → 直接按 server 认；Claude 的 `mcp__server__tool` 与 omp 的标签（没有 tool 字段）走 pluginOfTool。
 *  ⚠️ 归约器**原地**改 turns（view().turns 每次是同一个数组），调用方的 memo 要依赖每个事件都换新的 view 对象，别只依赖 turns。 */
export function runningPluginIds(turns: readonly RunTurn[], infos: readonly ToolOwner[]): string[] {
  let last: RunTurn | undefined
  for (let i = turns.length - 1; i >= 0; i--) if (turns[i].role === 'assistant') { last = turns[i]; break }
  if (!last) return []
  const out = new Set<string>()
  for (const e of last.execs) {
    if (e.state !== 'running') continue
    const id = execPluginId(e, infos, true)
    if (id) out.add(id)
  }
  return [...out].sort()
}
