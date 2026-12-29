// 面板桥的**判断层**：方法白名单、握手结果、`eas/canvas.call` 的双白名单、消息路由。
// **纯函数，不 import React / store。** 方法名的唯一出处是 shared/pluginProtocol.ts。
// 设计稿 §B。
import type { PluginPanelDef } from '../../../../shared/types'
import { panelCanvasCapabilities, type PanelSurfaceContext } from '../../../../shared/pluginPanelSurface.ts'
import { PANEL_DATA_PREFIX } from '../../../../shared/panelDataUrl.ts'
import {
  APPS_PROTOCOL_VERSION,
  CANVAS_CALL_ALLOWLIST,
  DROP_MAX_FILES,
  DROP_MAX_TOTAL_BYTES,
  HOST_TO_VIEW,
  JSONRPC_METHOD_NOT_FOUND,
  PANEL_SIZE_MAX,
  PANEL_SIZE_MIN,
  RESOURCE_URI_META_KEY,
  VIEW_NOTIFICATIONS,
  VIEW_REQUESTS
} from '../../../../shared/pluginProtocol.ts'

/** 面板拿到的上下文——和 CanvasComponentCtx 同形，故意不 import 它（那个文件是 tsx） */
export interface PanelCtx extends PanelSurfaceContext {
  nodeId: string
  frameId: string
  projectId: string | null
  cwd: string
  /** 分屏头条面板的实例参数（2026-10-02）：只进 ui/initialize 的 hostContext，不发给主进程 */
  params?: Record<string, unknown>
}

export type ViewRequest = (typeof VIEW_REQUESTS)[number]
export type ViewNotification = (typeof VIEW_NOTIFICATIONS)[number]
export type HostMethod = (typeof HOST_TO_VIEW)[number]

export type Routed =
  | { kind: 'request'; id: number | string; method: ViewRequest; params: unknown }
  | { kind: 'notification'; method: ViewNotification; params: unknown }
  | { kind: 'drop'; why: string; id?: number | string }

/** 面板发来的一条 postMessage 该怎么处理。握手前只放 `ui/initialize` 与 `ping`。 */
export function routeViewMessage(msg: unknown, initialized: boolean): Routed {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return { kind: 'drop', why: '不是对象' }
  const m = msg as Record<string, unknown>
  if (m.jsonrpc !== '2.0') return { kind: 'drop', why: '缺 jsonrpc:"2.0"' }
  const method = m.method
  if (typeof method !== 'string') return { kind: 'drop', why: '缺 method' }
  const hasId = typeof m.id === 'number' || typeof m.id === 'string'
  if (hasId) {
    if (!(VIEW_REQUESTS as readonly string[]).includes(method)) return { kind: 'drop', why: `未知方法 ${method}`, id: m.id as number | string }
    if (!initialized && method !== 'ui/initialize' && method !== 'ping') return { kind: 'drop', why: '未握手', id: m.id as number | string }
    return { kind: 'request', id: m.id as number | string, method: method as ViewRequest, params: m.params }
  }
  if (!(VIEW_NOTIFICATIONS as readonly string[]).includes(method)) return { kind: 'drop', why: `未知通知 ${method}` }
  return { kind: 'notification', method: method as ViewNotification, params: m.params }
}

/**
 * 这个面板能不能用 `panel/split.open`（2026-10-02 终审）：抽屉弹窗没有所在 Frame、网页节点头条（嵌入，带 params）本身就是分屏格子，
 * 两者都不声明 split —— 声明了插件就不走 `ui/open-link` 降级，点「打开发布页」只会拿到宿主的拒绝。PluginPanel 的执行侧闸门同此。
 */
export function panelMaySplit(ctx: PanelCtx): boolean {
  return ((ctx.surface ?? 'canvas') === 'canvas' && ctx.params === undefined) || isDockPanel(ctx)
}

/** 挂在对话右边的页签侧面板：params 只有 `{dock:true}`（带别的参数 = 嵌入头条，本身就是格子，不算）。
 *  画布节点里的对话：落到画布子 Frame（applySplit）；分屏模式（popup、没有画布 Frame）：落到当前分屏标签里并排开网页格子（tabsSlice.openWebPanes）。 */
export function isDockPanel(ctx: PanelCtx): boolean {
  const keys = ctx.params ? Object.keys(ctx.params) : []
  return keys.length === 1 && ctx.params?.dock === true
}

/** `ui/initialize` 的响应。`_meta.eas` 是我们的扩展，别的宿主没有，面板要能没有它也跑。
 *  `experimental.eas.jevInplace`（2026-10-07）：本宿主有终端 / AI 回复右键「用 Jev 判断…」。Jev 面板据此才显示
 *  「也可在就地判断里用」与右键提示 —— 已发布的旧宿主（≤0.4.129）没有这个入口，也就不声明。 */
/** 握手能力位 `experimental.eas.drop`：面板据此显示「拖进来」的提示。限额与主进程复制共用 pluginProtocol 的常量 */
export const DROP_CAP_LIMITS = { maxFiles: DROP_MAX_FILES, maxTotalBytes: DROP_MAX_TOTAL_BYTES } as const
export function dropCapability(rules: { ext: string[]; maxBytes: number }[]): { rules: { ext: string[]; maxBytes: number }[]; maxFiles: number; maxTotalBytes: number } {
  return { rules: rules.map((r) => ({ ext: [...r.ext], maxBytes: r.maxBytes })), ...DROP_CAP_LIMITS }
}

export function initializeResult(
  ctx: PanelCtx,
  theme: 'dark' | 'light',
  canvasAllow: readonly string[],
  hostVersion: string,
  /** split=false 只给验收用（模拟 0.4.120–0.4.123 旧宿主不声明分屏），见 PluginPanel 读 window.__easVerifyNoSplit；
   *  locale：界面语言（MCP Apps hostContext.locale，BCP 47，如 zh-CN / en-US），面板据此出中文或英文 */
  opts: { split?: boolean; /** 清单声明了 permissions.chatSend（本地插件）：面板可以用 panel/chat.send 往绑定的对话发消息 */ chatSend?: boolean; locale?: string; /** 宿主给这个面板放开了 media-src blob:（permissions.media 且本地插件） */ media?: boolean; /** 外部文件拖入的规则（清单 drop，本地插件）；不给 dest —— 面板只需要知道收哪些扩展名、多大 */ drop?: { ext: string[]; maxBytes: number }[] | null } = {}
): Record<string, unknown> {
  const canvasCall = panelCanvasCapabilities(ctx, canvasAllow)
  return {
    protocolVersion: APPS_PROTOCOL_VERSION,
    hostInfo: { name: 'eas-term', version: hostVersion },
    hostCapabilities: {
      openLinks: {},
      serverTools: {},
      serverResources: {},
      // panelBusy（2026-10-19）：本宿主认 eas/panel.busy，面板忙时关闭 / 移动 / 移除会先确认（panelBusy.ts）；旧宿主不声明，面板别发
      // dataUrl（2026-11-13）：本面板可以直接 `<img src="/data/<相对路径>">` 读**自己插件数据目录**里的文件。
      // **手机表面没有这个能力位**（那边的面板是 HTTP 壳页托管的，`/data/` 不通）——
      // 面板要么探到它再用，要么退回原来的「经 RPC 取 base64」那条路，别写死。
      // canvasRefresh（2026-12-11）：本宿主的 canvas_open_file 认 `refresh_only:true`（只刷新画布上已开着这个文件的节点，不新开）。
      // 旧宿主不认这个参数、会照常新开节点，所以面板没看到这个能力位就别发
      experimental: { eas: { canvasCall, ...(canvasCall.includes('canvas_open_file') ? { canvasRefresh: {} } : {}), panelResize: {}, chatOpen: {}, jevInplace: {}, panelBusy: {}, dataUrl: { base: PANEL_DATA_PREFIX }, ...(opts.split === false || !panelMaySplit(ctx) ? {} : { split: {} }), ...(opts.chatSend && panelMaySplit(ctx) ? { chatSend: {} } : {}), ...(opts.media ? { media: {} } : {}), ...(opts.drop?.length ? { drop: dropCapability(opts.drop) } : {}) } }
    },
    hostContext: {
      theme,
      ...(opts.locale ? { locale: opts.locale } : {}),
      displayMode: 'inline',
      availableDisplayModes: ['inline'],
      _meta: { eas: { context: { ...ctx } } }
    }
  }
}

/** `eas/canvas.call` 双白名单：宿主全局允许集 ∩ 清单声明。少一边都不放。 */
export function canvasCallAllowed(tool: string, manifestAllow: readonly string[] | undefined, hostAllow: readonly string[] = CANVAS_CALL_ALLOWLIST): boolean {
  return hostAllow.includes(tool) && !!manifestAllow && manifestAllow.includes(tool)
}

/** 工具定义上的 UI 指针：先看 1.7.x 的 `_meta["ui/resourceUri"]`，再看老写法 `_meta.ui.resourceUri` */
export function resourceUriOfTool(tool: { _meta?: unknown }): string | null {
  const meta = tool._meta
  if (!meta || typeof meta !== 'object') return null
  const m = meta as Record<string, unknown>
  const flat = m[RESOURCE_URI_META_KEY]
  if (typeof flat === 'string' && flat.startsWith('ui://')) return flat
  const ui = m.ui
  if (ui && typeof ui === 'object') {
    const legacy = (ui as Record<string, unknown>).resourceUri
    if (typeof legacy === 'string' && legacy.startsWith('ui://')) return legacy
  }
  return null
}

/** 面板请求的尺寸夹在范围内；不是数字就用当前值 */
export function clampPanelSize(req: { w?: unknown; h?: unknown }, cur: { w: number; h: number }): { w: number; h: number } {
  const c = (v: unknown, d: number): number => {
    const n = typeof v === 'number' && Number.isFinite(v) ? v : d
    return Math.min(PANEL_SIZE_MAX, Math.max(PANEL_SIZE_MIN, Math.round(n)))
  }
  return { w: c(req.w, cur.w), h: c(req.h, cur.h) }
}

/** 这个面板的 entry 是不是要经 server 的 resources/read 取（否则主进程直接读盘） */
export function entryViaServer(p: Pick<PluginPanelDef, 'entry'>): boolean {
  return p.entry.startsWith('ui://')
}

export function errorResponse(id: number | string, code: number, message: string): Record<string, unknown> {
  return { jsonrpc: '2.0', id, error: { code, message } }
}
export function methodNotFound(id: number | string, method: string): Record<string, unknown> {
  return errorResponse(id, JSONRPC_METHOD_NOT_FOUND, `Method not found: ${method}`)
}
export function resultResponse(id: number | string, result: unknown): Record<string, unknown> {
  return { jsonrpc: '2.0', id, result }
}
export function notification(method: HostMethod, params: unknown): Record<string, unknown> {
  return { jsonrpc: '2.0', method, params }
}
