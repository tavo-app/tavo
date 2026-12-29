import type { PluginInfo, PluginPanelDef } from './types.ts'
import { isTintableSvg } from './pluginIconTint.ts'

/** 手机表面放行的 面板→宿主 请求（D3＝最小集）。**不在这张表上的一律 method-not-found**，
 *  和电脑上弹窗表面拒 `eas/canvas.call` 是同一种拒法，不是新语义。
 *
 *  · `ui/initialize` / `ping`：握手。hostContext 带 `surface:'phone'` 与视口（见 phonePanelInitializeResult）
 *  · `tools/call`：面板的全部业务都靠它，仍只能调本插件的工具（pluginHost 的 tools/call 分支判）
 *  · `resources/read`：只许 `ui://`（同电脑）
 *  · `eas/panel.resize`：**收下即忽略** —— 手机是全宽全高，不按面板声明的 defaultSize 走。
 *    不放进「拒」是因为拒了面板会以为宿主坏了；给个空结果让它继续跑
 *
 *  刻意不给的（都要电脑上的东西，手机点了看不到结果，或根本没有那个东西）：
 *  `eas/canvas.call`（没有画布）· `panel/split.open`（没有分屏）· `panel/chat.open` / `panel/chat.send`（往对话里发话是另一条权限线）·
 *  `ui/open-link` / `panel/reveal` / `panel/clipboard.write`（都在电脑上发生）· `panel/configuration` / `panel/grant` / `panel/revoke`（要原生对话框）·
 *  `panel/timeline-report` / `panel/resolve-candidate` / 执行清单那几个（要画布回执与项目上下文）· `ui/update-model-context` / `ui/request-display-mode` / `ui/message`。 */
export const PHONE_PANEL_REQUESTS = ['ui/initialize', 'ping', 'tools/call', 'resources/read', 'eas/panel.resize'] as const
export type PhonePanelRequest = (typeof PHONE_PANEL_REQUESTS)[number]

/** 壳页**就地接管**的方法（P2，2026-11-12）：不转发给电脑的 `panelRpc`，由手机界面自己处理。
 *  `panel/chat.send`（把这句话交给 AI 对话：先让用户**选哪条对话、看一眼原文再点发**）与 `panel/chat.open`（在这个项目里新开一条接好本插件的对话：先让用户确认），
 *  这一步只能发生在手机界面上（和电脑上 PluginPanel 自己处理这个方法是同一种做法）。真正的发送走单独的手机动作
 *  `panelChatSend`，闸门在电脑那侧。**`panelRpc` 仍然拒这些方法**（壳页就算把它转过去也不作数，多一道）。 */
export const PHONE_PANEL_LOCAL = ['panel/chat.send', 'panel/chat.open'] as const
export function phonePanelMethodLocal(method: string): boolean {
  return (PHONE_PANEL_LOCAL as readonly string[]).includes(method)
}

/** 这个方法在手机表面上放不放行。**只有 `surface === 'phone'` 的面板走这张表**；电脑两条老路一个字不改。 */
export function phonePanelMethodAllowed(method: string): method is PhonePanelRequest {
  return (PHONE_PANEL_REQUESTS as readonly string[]).includes(method)
}

/** 收下即忽略的那几个：主进程直接回空结果，不转发给插件进程 */
export function phonePanelMethodIgnored(method: string): boolean {
  return method === 'eas/panel.resize'
}

/** 「这一步会花钱，手机上还没授权」的专用 JSON-RPC 错误码（应用自定义区）：
 *  壳页认它 → 弹「输操作口令」→ 输对了重放那次 tools/call。别用通用的 -32602，壳页就分不出该不该弹了。 */
export const JSONRPC_PHONE_PAY_REQUIRED = -32001

/** 一次性票的寿命：壳页与面板文档各换一次，够慢网络走完两跳就行 */
export const PHONE_PANEL_TICKET_TTL_MS = 60_000
/** 手机会断网、关标签页，不保证发 panelClose。**`panelPoll` 当心跳**：这么久没轮询就释放插件引用（不然插件进程被一个没人看的面板吊着） */
export const PHONE_PANEL_IDLE_MS = 90_000
/** 一台设备同时开着的手机面板上限（手机上一次只看一块；留几个是为了换页/重连时的旧会话还没回收） */
export const PHONE_PANEL_MAX_PER_DEVICE = 3
/** 一次 panelPoll 最多带回多少条通知；攒过这个数就丢最旧的（面板该靠 tools/call 自己兜底，不靠通知补齐历史） */
export const PHONE_PANEL_QUEUE_MAX = 50

export interface PhoneMobilePanel {
  /** `<cli>:<name>`，开面板时原样回传 */
  pluginId: string
  pluginName: string
  pluginTitle: string
  panelId: string
  /** 已按界面语言取好的面板标题（localizePlugin 的结果） */
  panelTitle: string
  /** 清单声明了 `permissions.project`：这块面板的数据属于某个项目（看板 / 执行清单 / 时间线这类，写在 `<项目>/.eas/`）。
   *  手机上的入口**在项目里**，开的时候必带那个项目的 id；没有项目上下文时宿主会拒（errPlugin.host.projectOnly）。 */
  needsProject: boolean
  /** 插件图标的 data URL（清单 `composerIcon`，主进程 `pluginIconData` 已做过「必须在插件目录内 + 限 128KB」两道校验）。
   *  太大的不带（见 PHONE_ICON_MAX_BYTES）——手机上一行图标不值得为它把回包撑大，手机页会退回中性占位。 */
  icon?: string
  /** 这个图标是**单色线条**（SVG 里用 currentColor，内置插件都是这种）：手机页要用 CSS mask 按文字颜色上色，
   *  直接 `<img>` 显示的话 currentColor 只能是黑色，暗色主题上就看不见了（同电脑 PluginLogo 的判断，shared/pluginIconTint.ts）。 */
  iconMono?: boolean
}

/** 进手机清单的图标上限。`pluginIconData` 那边已经限了 128KB；手机这条链路（列表一次回全部 + 壳页再带一次）更紧一档 */
export const PHONE_ICON_MAX_BYTES = 64 * 1024

/** 这个图标能不能带给手机：只收 data URL（图片，不是任意 URL），且不超上限 */
export function phonePanelIcon(iconDataUrl: string | undefined): { icon: string; iconMono: boolean } | null {
  if (typeof iconDataUrl !== 'string' || !iconDataUrl.startsWith('data:image/')) return null
  if (iconDataUrl.length > PHONE_ICON_MAX_BYTES) return null
  return { icon: iconDataUrl, iconMono: isTintableSvg(iconDataUrl) }
}

/**
 * 手机上能列出来的面板（E2＝要声明才暴露）。三条都得满足：
 * ① 自家插件（`cli === 'eas'`，只有它才有面板）② 没被关掉 ③ 清单里 `panels[].mobile === true` 且不是 `hidden`。
 *
 * **连接器型（remote）插件 2026-11-12 起也列**（原 D2「只做本机」放开）：面板文档与工具都经**电脑**转给远端 MCP server，
 * 手机仍然只跟自己的电脑说话 —— 所以这不等于「电脑睡着也能用」，电脑照样得醒着。
 * 远端插件本来就拿不到的那几样（`permissions.media` / `drop` 在清单解析时就丢了、剪贴板 / 访达在最小集外）保持不变；
 * 往对话里发话（chatSend / chatOpen）仍只给本地插件。
 *
 * **存量 8 块面板一个都不自动暴露** —— 电脑布局直接塞进 390px 只会糊，得作者自己声明适配过了。
 */
export function phoneMobilePanels(plugins: readonly PluginInfo[]): PhoneMobilePanel[] {
  const out: PhoneMobilePanel[] = []
  for (const info of plugins) {
    if (info.cli !== 'eas' || info.enabled === false) continue
    for (const panel of info.panels ?? []) {
      if (panel.mobile !== true || panel.hidden === true) continue
      const icon = phonePanelIcon(info.iconDataUrl)
      out.push({ pluginId: info.id, pluginName: info.name, pluginTitle: info.displayName, panelId: panel.id, panelTitle: panel.title, needsProject: info.permissions?.project === true, ...(icon ?? {}) })
    }
  }
  return out
}

/** 这块面板是不是声明了上手机（panelOpen 的闸门：手机只能开声明过的，不能按 id 猜一个没适配的） */
export function phonePanelDeclared(panels: readonly PluginPanelDef[] | undefined, panelId: string): boolean {
  const p = (panels ?? []).find((x) => x.id === panelId)
  return !!p && p.mobile === true && p.hidden !== true
}

/** 壳页自报的视口 / 主题：**一律当不可信输入**，夹一遍再进握手（手机页是不可信客户端，这几个数字直接交给插件）。
 *  不合法就用一台普通手机的缺省值，不抛错 —— 握手挂了面板整块打不开，而这几个数字只影响版式。 */
export function phonePanelViewOf(view: unknown): { theme: 'dark' | 'light'; viewport: { w: number; h: number; insetTop: number; insetBottom: number } } {
  const v = (view && typeof view === 'object' && !Array.isArray(view) ? view : {}) as Record<string, unknown>
  const num = (x: unknown, d: number, max: number): number => {
    const n = typeof x === 'number' && Number.isFinite(x) ? Math.round(x) : d
    return Math.min(max, Math.max(0, n))
  }
  return {
    theme: v.theme === 'dark' ? 'dark' : 'light',
    viewport: { w: num(v.w, 390, 4096), h: num(v.h, 700, 4096), insetTop: num(v.insetTop, 0, 200), insetBottom: num(v.insetBottom, 0, 200) }
  }
}

export interface PhoneHandshakeOpts {
  hostVersion: string
  /** 清单声明了 `permissions.chatSend` 的本地插件：面板可以用 `panel/chat.send` 把一句话交给 AI 对话（手机上由壳页弹「选对话 + 确认」） */
  chatSend?: boolean
  /** 自家本地插件、有 mcp、面板有项目：面板可以用 `panel/chat.open` 在这个项目里新开一条接好本插件的对话（手机上由壳页弹确认） */
  chatOpen?: boolean
  /** 界面语言（BCP 47，MCP Apps 的 hostContext.locale）：跟电脑当前界面语言一致 */
  locale: string
  /** 这块面板在手机上的静态资源前缀（`/panel/data/<会话>/`，见 panelDataUrl 的 `phonePanelDataBase`）。
   *  **必传** —— 这条通道两个表面都得有，不然就又是一条「电脑好好的、手机上空白」的半截通道（03b 那条护栏）。 */
  dataBase: string
  theme: 'dark' | 'light'
  /** 壳页量到的视口（CSS 像素）与安全区内边距：面板据此自适应，**不再读 defaultSize** */
  viewport: { w: number; h: number; insetTop: number; insetBottom: number }
  /** 交给插件的上下文（原样进 `_meta.eas.context`，和电脑同形） */
  ctx: Record<string, unknown>
}

/**
 * 手机表面的 `ui/initialize` 响应。**故意和电脑那份（renderer appsProtocol.initializeResult）分开写**：
 * 不是重复，是**另一张能力表** —— 画布调用 / 分屏 / 剪贴板 / 访达 / 拖入 / 开对话一个都不声明（手机上没有那些东西），
 * 面板据此知道自己正跑在手机上，该出单列版式。协议版本与方法名仍只来自 shared/pluginProtocol.ts。
 *
 * `dataUrl` 是个例外：**它两个表面都给**（P2，2026-11-13）。只给电脑那半条是上一轮的临时做法，
 * 后果是插件作者在电脑上测通就不会想到手机，面板到手机上一片空白。base 两边不同（手机的会话号在路径里），
 * 所以面板运行时拼 URL 必须读这个 base，不要自己写死 `/data/`。
 */
export function phonePanelInitializeResult(opts: PhoneHandshakeOpts, protocolVersion: string): Record<string, unknown> {
  return {
    protocolVersion,
    hostInfo: { name: 'eas-term', version: opts.hostVersion },
    // 手机上只有「调工具 / 读资源」两样；experimental.eas 里只报 surface、视口与静态资源 base，不报任何电脑专属能力位
    hostCapabilities: { serverTools: {}, serverResources: {}, experimental: { eas: { surface: 'phone', viewport: { ...opts.viewport }, dataUrl: { base: opts.dataBase }, ...(opts.chatSend ? { chatSend: {} } : {}), ...(opts.chatOpen ? { chatOpen: {} } : {}) } } },
    hostContext: {
      theme: opts.theme,
      locale: opts.locale,
      displayMode: 'fullscreen',
      availableDisplayModes: ['fullscreen'],
      _meta: { eas: { context: { ...opts.ctx }, surface: 'phone', viewport: { ...opts.viewport } } }
    }
  }
}
