// 插件面板自动打开的判定（2026-10-06，视频导演台；同日扩到所有插件）。两种情况会开：
//  ① 显式：AI 调的工具带 `_meta["ui/resourceUri"]`，且指向本插件某个非隐藏面板（board_show / timeline_show / jev_show …）
//     ——没开就开，开着就闪一下（工具说「打开面板」，就得真的出现在眼前）；
//  ② 清单 `autoOpen`：调任何工具，同项目没开着就开（活儿依赖面板的插件，如视频导演台）。
// 为什么要：导演台的渲染在面板里做，面板没开任务就一直排队；而 AI 调 video_open 原先只回一句
// 「视频面板已请求打开」，宿主并不会真去开（真机复现：docs/verification/video-studio-autopanel/）。
// 纯函数，不 import electron，单测见 pluginAutoOpen.test.ts。
// A conversation's dock is private. Callers without a conversation may only reuse project panels.
import type { PluginPanelDef } from '../../shared/types'
import { projectRootOf } from '../../shared/roleWorktree.ts'
import type { McpToolDef } from './mcpClient.ts'

export interface AutoOpenRequest {
  botConversation?:import('../../shared/botConversation.ts').BotConversationKey
  agentSessionId?:string
  pluginId: string
  panelId: string
  /** 项目根（已过 guardDir + projectRootOf） */
  project: string
  /** 调用方的画布对话节点（来自会话租约，不来自工具参数）；分屏里的对话没有 */
  agentNodeId?: string
  /** 调用方对话的 leaf（同样来自会话租约）：分屏和画布共享 leaf，节点 id 没有时靠它找画布节点 */
  agentLeafId?: string
  /** 已经开着：只闪一下，不再开新的 */
  flash?: boolean
}

/** 刚发出去、面板还没来得及挂上的请求，这段时间内不重复发（面板 mount → panelOpen 登记约 1 秒） */
export const AUTO_OPEN_SETTLE_MS = 10_000

export function autoOpenPanelOf(panels: readonly PluginPanelDef[] | undefined): PluginPanelDef | null {
  return panels?.find((p) => p.autoOpen && !p.hidden) ?? null
}

/** 工具带的面板标记（MCP Apps 1.7 的 `_meta["ui/resourceUri"]`，兼容老写法 `_meta.ui.resourceUri`） */
export function toolResourceUri(tool: McpToolDef | undefined): string | null {
  const meta = (tool as { _meta?: Record<string, unknown> } | undefined)?._meta
  if (!meta) return null
  const direct = meta['ui/resourceUri']
  if (typeof direct === 'string') return direct
  const legacy = (meta.ui as { resourceUri?: unknown } | undefined)?.resourceUri
  return typeof legacy === 'string' ? legacy : null
}

/** 这次调用指名的面板：工具的面板标记等于某个非隐藏面板的 entry */
export function explicitPanelOf(panels: readonly PluginPanelDef[] | undefined, tools: readonly McpToolDef[], toolName: string): PluginPanelDef | null {
  const uri = toolResourceUri(tools.find((t) => t.name === toolName))
  return uri ? panels?.find((p) => !p.hidden && p.entry === uri) ?? null : null
}

/** 'open' 开新的；'flash' 已开着、闪一下；null 什么都不做 */
export function autoOpenDecision(input: {
  pluginName: string
  explicit: PluginPanelDef | null
  auto: PluginPanelDef | null
  project: string | null
  /** 调用方对话的 leaf（会话租约给的，不来自工具参数）；没有 = 老会话 / 终端里调用 */
  callerLeafId?: string
  callerNodeId?: string
  /** 当前登记着的面板（未失效的）；dockLeafId = 停靠在哪条对话的侧面板里（画布节点 / 弹窗没有） */
  openPanels: readonly { pluginName: string; panelId: string; cwd: string; dockLeafId?: string; nodeId?: string }[]
  /** 上次为同项目、同面板、同调用方发请求的时间 */
  lastSent: number | undefined
  now: number
  isError: boolean
}): { panel: PluginPanelDef; action: 'open' | 'flash' } | null {
  const panel = input.explicit ?? input.auto
  if (!panel || !input.project || input.isError) return null
  if (input.lastSent !== undefined && input.now - input.lastSent < AUTO_OPEN_SETTLE_MS) return null
  const open = input.openPanels.some((p) => p.pluginName === input.pluginName && p.panelId === panel.id
    && (input.callerLeafId ? p.dockLeafId === input.callerLeafId
      : input.callerNodeId ? !!p.dockLeafId && p.nodeId === input.callerNodeId
      : !p.dockLeafId && projectRootOf(p.cwd) === input.project))
  if (open) return input.explicit ? { panel, action: 'flash' } : null
  return { panel, action: 'open' }
}
