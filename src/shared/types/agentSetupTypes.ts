import type { AgentKind } from './agentTypes.ts'

/** 规则托管状态。codexRegionChars 是刻意暴露出来的——
 *  那一段是 Codex 的常驻上下文，每轮都在花钱，界面上要能看见它有多大。
 *
 *  知识库不再在这里出现：以前 claudeWiki/codexHasWiki/stale 三个字段追踪的是
 *  「知识库路径有没有被烤进某份全局文件」——那条路本身就是问题所在（全局文件
 *  不管在哪个终端起的会话都读得到，知识库变成了「装到这台机器上」而不是
 *  「装到这个 app 里」）。现在知识库完全走 MCP 工具 wiki_query，工具本身
 *  只在 Eas-Term 注入过环境变量的终端里才会出现在 tools/list 里，
 *  没有「装没装」「过没过期」这回事——每次调用都是当场读盘，没有可能过期的缓存。 */
export interface RulesStatus {
  claudeCanvas: boolean
  /** Codex 常驻托管区的字符数 */
  codexRegionChars: number
}

/** 「提交即复盘」钩子在某个 agent 上的安装状态 */
export interface HookAgentStatus {
  hasCli: boolean
  installed: boolean
  /** 装了，但命令里的路径已经对不上（换位置装过 app / 换过 node） */
  outdated: boolean
  /** 用户自己已经配过同一个脚本（不是我们装的）—— 不重复装，避免每次提交跑两遍 */
  foreign: boolean
  /** 写到哪个文件了 —— 界面上要如实告诉用户我们动了他哪份配置 */
  configPath: string
}

export interface HookStatus {
  /** 钩子脚本和 node 都齐了才谈得上装 */
  available: boolean
  claude: HookAgentStatus
  codex: HookAgentStatus
}

// Agent CLI 探测结果：开终端时探测。
// - claude：从 `claude --help` 真实解析模型别名 + effort 档位（随 CLI 升级自动跟随，不写死）。
// - codex：`--help` 不暴露模型/档位（服务端 catalog 驱动），故 models/efforts 是主进程给的已知默认。
/** 每个 CLI 探测到的实况。**用 Record<AgentKind,…> 而不是写死几个键** ——
 *  加 CLI 时编译器会直接指出所有没跟上的消费点（这正是 AgentKind 存在的理由）。 */
export type AgentProbe = Record<AgentKind, { installed: boolean; models: string[]; efforts: string[] }>

/** 某个 AI CLI 的技能包状态 */
export interface AgentStatus {
  /** CLI 装没装（找不到就不用提示装技能包了） */
  hasCli: boolean
  /** 技能包装没装 */
  installed: boolean
  /** 装的是不是当前版本（app 升级后技能包内容可能变） */
  outdated: boolean
}

/** 配套技能包的整体状态：告诉 AI「什么时候该用画板工具」的那份指引 */
export interface SkillStatus {
  claude: AgentStatus
  codex: AgentStatus
  /** 用户点过「永远不要提醒」 */
  muted: boolean
  /** 有任何一个装了 CLI 但没装（或版本旧了）技能包 —— 渲染层据此决定要不要弹窗 */
  needsAttention: boolean
  /** 一个 CLI 都没有：agent 能力整体不可用，界面要降级而不是摆一堆点不动的控件 */
  noCli: boolean
}

/** 一条可执行的安装命令。我们只负责填进终端，回车由用户自己按。 */
export interface InstallOption {
  /** 安装方式的名字（官方安装脚本 / Homebrew / npm / WinGet） */
  via: string
  cmd: string
  /** 这条命令需要的 shell（目前只有 Windows 的 PowerShell 需要标注） */
  shell?: 'powershell'
}

export interface AgentInstallInfo {
  name: string
  vendor: string
  /** 候选安装方式，最合适的排第一 */
  options: InstallOption[]
  /** 装完之后用来登录 / 启动的命令 */
  loginHint: string
  /**
   * 装了之后能用在哪。**由数据声明，不在 UI 里按 CLI 名字判断** ——
   * 否则加一个 CLI 就要去界面里补一条 if，而那种补丁必然漏。
   *
   * 存在的理由：有的 CLI 在终端里能用（MCP 工具、skill、AGENTS.md 指引全生效），
   * 却**不能用于 AI 对话面板** —— headless 模式只打印最终消息、没有流式和工具事件
   * 的那种，写不出 adapter。用户装完发现对话框里选不了它，会以为装坏了。
   */
  scope: {
    /** 能被 Eas-Term 直接驱动跑对话（面 6：agentChat 的 adapter） */
    chat: boolean
    /** 能在终端里用上 Eas-Term 的能力（面 1/2/3：指引 + skill + MCP） */
    terminal: boolean
    /** 一句话说明，写给用户看的。空 = 全都支持，不用额外解释 */
    note?: string
  }
}

export interface InstallPlan {
  platform: string
  hasNode: boolean
  hasBrew: boolean
  /** 按 CLI 给的安装建议。**用 Record<AgentKind,…>**：加 CLI 时漏填这里，
   *  界面上那个 CLI 就永远显示不出安装入口，而这种漏不报错。 */
  claude: AgentInstallInfo
  codex: AgentInstallInfo
}

// ---------- CLI 安装 / 登录（分发侧引导） ----------
export interface CliAuthStatus {
  loggedIn: boolean
  /** 用什么方式登的。拿不到就 undefined，不编 */
  method?: string
  account?: string
}

export interface CliAuthState {
  cli: 'claude' | 'codex'
  accountId?: string
  /** 命令在不在。**和「登没登录」是两件事** */
  installed: boolean
  /** **null = 读不到，不是「没登录」** —— 两者界面上说的话完全不同：
   *  没登录要引导登录；读不到说明我们跟 CLI 脱节了，推人去重登只会白走一趟 */
  status: CliAuthStatus | null
  error?: string
  /** **还没查**（首启 C 期任务 6 修订 1）：首启选择确认之前，主进程不起 `claude auth status` / `codex login status`，
   *  回 installed:true + status:null（「读不到」口径：不拦、不推去装）＋ 这个标记。**别把它当最终结论缓存**：
   *  确认成功后会发一次「配置变了」（renderer cliSetupSignal），拿到过它的界面听这个信号重查。见 main/firstRunAdmission.ts */
  unchecked?: true
}

export interface LoginState {
  cli: 'claude' | 'codex'
  /** 在登哪个账号（多账号）；默认账号不带 */
  accountId?: string
  phase: 'starting' | 'waiting' | 'submitting' | 'done' | 'failed' | 'canceled'
  prompt?: {
    /** 要用户打开的网址。**界面上给「点我去登录」按钮 + 右键复制，不自动跳** */
    url?: string
    /** 设备码（codex 走 --device-auth 时有；claude 没有） */
    code?: string
    /** CLI 在等我们把授权码写回 stdin（claude 是这样） */
    needsCode?: boolean
  }
  error?: string
}

export interface InstallState {
  cli: 'claude' | 'codex'
  /** running=装着；verifying=装完在核实命令真的在了；done=安装验证通过（不代表登录）；failed=没成 */
  phase: 'running' | 'verifying' | 'done' | 'failed' | 'stopping' | 'canceled'
  /** 安装器自己最后打出来的那句话。**原样透传** ——
   *  不编百分比：curl|bash 和 npm 都不给可解析的进度，凑一个数字是在骗人 */
  step?: string
  error?: string
  /** 已脱敏、去控制序列的安装器输出尾部；安装中供实时活动与展开详情使用，
   *  失败时保留最近 40 行。不能把这里的文字当作可信百分比。 */
  output?: string[]
  startedAt?: number
  updatedAt?: number
  taskId?: number
  /** 这次在跑的那条命令（主进程从方案表里查出来的原文，不含凭证）：从别处接上这个任务时，界面「看安装过程」第一行显示它（首启 C 期任务 5 修订 1） */
  cmd?: string
}
