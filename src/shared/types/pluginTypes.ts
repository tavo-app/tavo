import type { BuiltinAgentId } from '../agentIds'
import type { PluginRequirements } from '../pluginCompatibility'

/** 插件声明的协作岗位（P3 T35）。只读：要改只能改插件；界面里角色 id 记成 `plugin:<插件 id>:<岗位 id>` */
export interface PluginTeamRole {
  id: string
  name: string
  when: string
  desc?: string
  // 插件团队岗位的 cli 只认内置三家：P2b 放宽 AgentId 时这里不跟着放宽。
  /** 派这个岗位用哪家；不写 = 照常挑（pickTeamCli） */
  cli?: BuiltinAgentId
}

/** 清单里一条指引声明：`id` = 包里 `guides/<id>/` 目录名；`when` = 什么时候读（≤40 字，清洗过，只出现在索引行里） */
export interface PluginGuideDecl { id: string; when: string }

/** 一个**已安装**的 CLI 插件。由 main/plugins/plugins.ts 扫盘得出，只读、不落盘。
 *
 *  两个生态的插件形状不同，这里归一化成一份（差异见 main/plugins/plugins.ts 的文件头）：
 *  Codex 的元数据在 `.codex-plugin/plugin.json` 的 `interface` 块里（很全），
 *  Claude 的只有 name/description（很薄），缺的字段一律留空由 UI 兜底。 */
export interface PluginInfo {
  /** Validated protocol declarations; not a grant of permissions or authorization. */
  requirements?: PluginRequirements
  /** Validated declarations only; actual values remain main-process owned. */
  config?: import('../pluginConfig').PluginConfig
  /** Valid installed package version; absent for legacy/unknown manifests. */
  version?: string
  /** User copy masks a bundled copy; informational, never permission to auto-replace. */
  shadowedBuiltin?: string
  marketSource?: {id:string;url?:string}
  /** 用户自建（经「装给自己」确认框安装）且整棵目录与宿主台账对得上；加载时由宿主盖章，不是清单字段。见 charter/pluginDecl.ts `trustOf`。 */
  authored?: boolean
  /** 台账里有这个插件，但目录与登记时不一致（被改过）：已降回本地手装，AI 不会主动使用；用户重新确认安装可恢复。 */
  authoredModified?: boolean
  /** 给人看的白话说明（已按界面语言取好）：自建插件被改过时写「已降为普通本地插件…」，插件详情里显示 */
  authoredNote?: string
  /** `<cli>:<name>`，唯一。用于 UI key 和「这次会话带哪个插件」的引用 */
  id: string
  /** 属于哪个 CLI —— **决定用哪个 adapter 起会话**，不能猜。
   *  `'eas'` = 自家插件（`~/.eas/plugins/` 或随包的样板），harness 无关：
   *  带它开对话时 CLI 走默认挑选，不像两家的插件那样钉死 */
  cli: 'claude' | 'codex' | 'eas'
  /** 插件自己的名字（codex plugin remove / claude plugin disable 用的那个） */
  name: string
  /** 界面上显示的名字。Codex 取 interface.displayName，Claude 只能退回 name */
  displayName: string
  description?: string
  /** Codex 有分类（Productivity / Developer Tools …），Claude 没有 */
  category?: string
  /** Codex 的 interface.brandColor，形如 `#5E6AD2`。UI 拿它给条目染色 */
  brandColor?: string
  /** 图标的**绝对路径**（已由主进程把相对路径解开）。渲染层不能直接 file://，
   *  要走已注册的自定义协议 —— 同 bizone.ts 的 registerBizoneScheme */
  iconPath?: string
  iconDataUrl?: string
  /** Codex 的 interface.defaultPrompt[0]。选中插件时预填进对话框的首条消息 */
  defaultPrompt?: string
  /** 这个插件带的 MCP server 配置（原样，未做变量替换）。
   *  **只有本地型插件才有**；连接器型（只有远程 app id）为 undefined。 */
  mcpServers?: Record<string, unknown>
  /** 插件目录的绝对路径。`${CLAUDE_PLUGIN_ROOT}` 这类变量靠它替换 */
  root: string
  /** 总闸：是否开启（默认 true）。只有开启的才出现在双击插入面板与输入框 @ 里。
   *  由 `plugins:list` 标注；市场页据它画开关，消费点据它筛。见 pluginEnabledState.ts */
  enabled?: boolean
  // ── 以下只有自家插件（cli === 'eas'）才有；两家的插件一律 undefined ──
  // 设计稿：docs/superpowers/specs/2026-09-05-插件面板宿主-design.md §M
  /** 面板：每个是一份 `ui://` HTML 资源，渲染成画布上的 `plugin-panel` 组件节点 */
  panels?: PluginPanelDef[]
  /** 面板桥 `eas/canvas.call` 的允许集（已经和宿主全局白名单取过交集） */
  permissions?: { canvas?: string[]; events?: string[]; split?: boolean; /** 面板能往绑定的对话发消息（panel/chat.send，仅本地插件、只认真实点击；2026-11-02） */ chatSend?: boolean; project?: boolean; /** 面板里播放 blob 视频（逐面板 CSP 加 media-src blob:）；仅本地插件 */ media?: boolean }
  /** 外部文件拖入（清单 `drop`，2026-10-12）：扩展名白名单 + 项目内目标子目录 + 单文件上限；仅本地插件。见 main/plugins/pluginDrop.ts */
  drop?: { ext: string[]; dest: string; maxBytes: number }[]
  /** 清单的英文名称（manifest `i18n.en`）。plugins:list 按界面语言换上，渲染层直接用 displayName / description */
  i18n?: { en?: { displayName?: string; description?: string; defaultPrompt?: string; panelTitles?: Record<string, string>; toolTitles?: Record<string, string>; teamRoles?: Record<string, { name?: string; when?: string; desc?: string }> } }
  /** 工具的人话标题（manifest `toolTitles`，2026-10-20）：对话里插件执行卡片的标题，键是工具名（不带 server 前缀）。
   *  plugins:list 按界面语言换好：英文界面只用 `i18n.en.toolTitles`，没写就没有（卡片退回整理过的工具名，不露中文）。只给人看，不进提示词 */
  toolTitles?: Record<string, string>
  /** 插件 MCP server 的启动方式。相对路径已按插件目录解成绝对路径；cwd = 插件目录 */
  mcp?: { command: string; args: string[]; env: Record<string, string>; cwd: string }
  /** Main-validated remote descriptor; no credentials. OAuth requires separate capability. */
  remote?: { transport: 'streamable-http'; url: string; approvedOrigins: string[] } & (
    | { auth: 'none'; oauth?: never; bearer?: never }
    | { auth: 'bearer'; bearer: { field: string }; oauth?: never }
    | { auth: 'oauth'; oauth: { issuer: string; authorizationEndpoint: string; tokenEndpoint: string; scope?: string } & (
      | { clientId: string; registrationEndpoint?: never }
      | { registrationEndpoint: string; clientId?: never }
    ) }
  )
  /** 总纲领声明（manifest 的 `useWhen` / `cannotDo` / `guide`）：插件作者写给 AI 看的文字，已清洗、已限长，不翻译。
   *  是否注入、怎么标注由 shared/charter/pluginDecl.ts 的三档信任决定；这里只存。 */
  useWhen?: string
  cannotDo?: string
  guide?: string
  /** 插件指引（manifest `guides`，已清洗限长）：包里 `guides/<id>/` 的方法说明，宿主在绑定行后出一行索引、AI 用虚拟工具 `plugin_guide` 按需读。
   *  清单声明就是白名单。见 main/plugins/pluginGuides.ts、shared/charter/pluginDecl.ts */
  guides?: PluginGuideDecl[]
  /** 征询卡路由（manifest route，已清洗限长，只中文，不翻译）：when = 什么时候该问用户要不要接上它；notFor = 不适用。见 shared/pluginRouteGuidance.ts */
  route?: { when: string; notFor?: string }
  /** 专线（2a，2026-10-11）：绑定本插件的对话把工具集收窄到「本插件 + focus 点名的少数宿主工具」。不是安全边界，只收窄不新增。见 shared/pluginFocus.ts */
  focus?: import('../pluginFocus').PluginFocus
  /** 对话征询卡（二期）：清单声明「哪个工具的返回映射成哪种卡」，见 shared/pluginCards.ts */
  cards?: import('../pluginCards').PluginCardDef[]
  /** 插件岗位（协作面板 P3 T35，manifest `teamRoles`）：出现在专家库，派这个岗位的成员起会话时自带这个插件。
   *  清洗见 main/plugins/pluginManifest.ts parseTeamRoles（≤4 个、限长、cli 只收实测过能接插件的三家）；plugins:list 按界面语言换好名字 */
  teamRoles?: PluginTeamRole[]
  /** 付费声明：true = 本插件所有工具都会花钱；数组 = 点名的工具会花钱。AI 经 shim 调用这些工具时要有用户用口令开的授权窗口（见 main/secrets/spendGate.ts）；面板里用户亲手点的不拦 */
  spends?: true | string[]
  /** 内置样板（随包分发在 resources/plugins/）。用户目录同名的会覆盖它 */
  builtin?: boolean
  /** 系统内置能力（manifest `"system": true`，**只对 builtin 生效**）：不列在抽屉「我的插件」与市场「已安装」，
   *  开关在设置 → MCP 接入「内置插件」。功能入口（@、插入面板、面板嵌入）不受影响。 */
  system?: boolean
}

/** A catalog record without an installable package; never pass to the installer. */
export interface PluginUnavailableEntry {
  name: string
  displayName: string
  description?: string
  category?: string
  brandColor?: string
  source?: string
  reason: string
}

/** 官方插件目录 `registry.json` 里的一条（主进程 parseRegistry 校验后的形状，展示给市场 UI）。
 *  设计稿 docs/superpowers/specs/2026-09-15-插件市场-第一步-design.md。 */
export interface PluginRegistryEntry {
  detail?: import('../pluginDetail').PluginDetail
  requirements?: PluginRequirements
  name: string
  displayName: string
  description?: string
  category?: string
  brandColor?: string
  iconDataUrl?: string
  version: string
  url: string
  sha256: string
  size: number
  permissions?: Record<string, string[]>
  /** 付费声明，同 RegistryEntry.spends：市场卡片据此标「会花钱」 */
  spends?: true | string[]
}

export interface PluginPanelDef {
  id: string
  title: string
  /** 带 `_meta["ui/resourceUri"]` 的那个工具名（可选，仅作展示/跳转） */
  tool?: string
  /** `ui://…`（经 server 的 resources/read 取）或插件目录内相对路径（主进程直接读盘） */
  entry: string
  defaultSize: { w: number; h: number }
  /**
   * 不出现在任何让用户挑面板的地方（抽屉选择、插入菜单、市场详情）——只供宿主按 panelId 嵌入
   * （如发布台分屏格子的头条 `cell`，2026-10-02）。清单里只认 `true`。
   */
  hidden?: boolean
  /**
   * 绑定了本插件的 AI 对话调用插件工具时，若同一项目里没开着这个面板，宿主在那个对话所在的 Frame 里自动打开它
   * （视频导演台：渲染在面板里做，面板没开任务就没人领，2026-10-06）。清单里只认 `true`，隐藏面板不认，只取第一个。
   */
  autoOpen?: boolean
  /**
   * 这块面板适配过手机，可以在手机网页上打开（2026-11-11，E2＝要声明才暴露）。清单里只认 `true`，隐藏面板不认。
   * **不声明就不在手机上列出** —— 电脑版式直接塞进 390px 只会糊。判定与裁剪在 shared/phonePanel.ts。
   */
  mobile?: boolean
  /**
   * 插件声明自己的视觉风格，不要被宿主覆盖圆角/字号/行高/段落间距（2026-11-19）。清单里只认 `true`。
   * 和隐藏/自动打开没有语义关联，任何面板（包括隐藏面板）都可以独立声明。
   */
  customTheme?: boolean
}
