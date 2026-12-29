// 总纲领（Charter）的类型。纯类型，不 import electron / fs / net（shared 层铁律）。
// 设计：docs/reports/2026-10-07-cli-charter-design.html；实施计划：docs/superpowers/plans/2026-10-07-charter-shadow.md。

import type { BuiltinAgentId } from '../agentIds.ts'

/** 总纲领通道只有内置三家（`CHANNELS`）；影子对账也只认它们。AgentId 放宽到声明表之后这里不跟着放宽（ACP 通用化 P2b 任务 3） */
export type CharterCli = BuiltinAgentId
/** chat = AI 对话（受管会话，带角色/协同板）；terminal = 画布终端里手敲起的 CLI（只带精简段） */
export type CharterRun = 'chat' | 'terminal'
export type CharterModule = 'workbench' | 'bizone' | 'always'
export type CharterMode = 'legacy' | 'shadow' | 'on'

/** 一个 CLI 通道能做什么——按能力位分支，不按 CLI 名字分支。 */
export interface PromptChannelCaps {
  id: CharterCli
  deliver: {
    kind: 'append-flag' | 'config-instructions' | 'acp-flag'
    /** 送达的那条参数能不能带换行（Codex 的 `-c instructions=` 不能） */
    multiline: boolean
    /** 这条参数是「追加」还是「替换 CLI 自带的基础提示」（Codex 现在是替换） */
    replacesBase: boolean
  }
  /** MCP 服务端的 instructions 块会不会进模型上下文 */
  serverInstructions: 'visible' | 'not-at-start' | 'unverified'
  /** 工具是延迟加载（按名字搜出来）还是一次性全部列出 */
  toolDiscovery: 'deferred' | 'eager'
  /** 这个通道的总纲领里带不带「回答显示在对话气泡里」的输出风格约定 */
  outputStyle: boolean
  /** 设置里打开「先问再做」时，这个通道带不带那段文字 */
  askFirst: boolean
}

export interface RegistryRow {
  id: string
  module: CharterModule
  /** 触发条件：什么时候用 */
  when: string
  /** 动作：做什么 */
  do: string
  /** 指引目录里的单个文件名；细节在那里，常驻文字只写名字 */
  read?: string
  modes: CharterRun[]
  /** 按 CLI 覆盖 do 文字（例如 omp 的笔纵按需载入） */
  cli?: Partial<Record<CharterCli, string>>
  /** 认领的 MCP 工具：完整工具名，或以 `_` 结尾的前缀 */
  claims: string[]
  /** 认领的旧规则 id（legacyRules.ts）；影子对账用 */
  covers: string[]
  origin: 'legacy' | 'new'
  /** 模块被用户关掉时替代这一行的文字 */
  off?: string
  /** 依赖缺失时替代这一行的文字（笔纵没装） */
  missing?: string
  /** 该通道按需载入这个模块时追加的一句（omp 的笔纵） */
  onDemand?: string
  /** 终端精简版保留这一行 */
  lite?: boolean
}

export interface Registry {
  schemaVersion: 1
  core: {
    /** 所有运行方式都带的行 */
    lines: string[]
    /** 只有 AI 对话带的行（回答显示在对话气泡里——终端里不成立） */
    chatLines: string[]
    /** 终端精简版的核心句 */
    lite: string
    /** 能力块的开头；{dir} 换成指引目录 */
    capHeader: string
    capFooter: string
    /** core / 表头 / 表尾 / 透传段认领的旧规则 id */
    covers: string[]
  }
  rows: RegistryRow[]
  /** 明确交给工具自己的 description 说明、不进常驻文字的工具（必须写理由） */
  deferred: { claim: string; why: string }[]
}

/** 插件自己写的声明——发给 AI 的文字，不翻译。 */
export interface PluginDecl {
  useWhen?: string
  cannotDo?: string
  guide?: string
  /** 指引声明（manifest `guides`）：包里 `guides/<id>/` 的方法说明，`when` = 什么时候读。已清洗限长；索引行自己的预算，见 build.ts `renderGuideIndex` */
  guides?: { id: string; when: string }[]
  /** 征询卡路由（manifest `route`）：when = 什么时候该问用户要不要接上它；notFor = 不适用。已清洗限长，不翻译 */
  route?: { when: string; notFor?: string }
}
export type PluginTrust = 'bundled' | 'market' | 'authored' | 'local'

export interface CharterPlugin extends PluginDecl {
  id: string
  displayName: string
  trust: PluginTrust
}

export interface CharterInput {
  registry: Registry
  channel: PromptChannelCaps
  run: CharterRun
  /** 已经算好的「回答语言」提示（中文界面是空串）；保持函数纯，不在这里读全局语言 */
  replyLanguage: string
  /** 「先问再做」文字；设置没开传空串 */
  askFirst: string
  /** 内置能力三个开关 */
  prefs: { workbench: boolean; bizone: boolean; guidance: boolean }
  guidanceDir: string
  version: string
  /** 已连接的知识库名称（只有名字，没有路径）；没连传空或不传 */
  wikiBaseNames?: string[]
  bizone: { installed: boolean; onDemand: boolean }
  /** 已接的插件（按接入顺序，P2 起可多个）；本地手装的 trust='local' 默认不注入。逐个出绑定行，合计 ≤ BOUND_MAX_CHARS（build.ts 的 renderPluginDecls，旧拼装共用） */
  plugins?: CharterPlugin[]
  /** 已渲染好的「插件路由」段（shared/pluginRouteGuidance.ts renderPluginRoutes 的 text；与旧拼装同一个函数、同一份预算，措辞不会分叉）；
   *  对其余（没接的）插件出，已接了插件的对话也有（spec 6.6）；后台会话（团队 / 定时）不传 */
  routes?: string
  /** 执行清单是否启用，以及它的那段文字（来源 executionPlanGuidance，原样透传） */
  executionPlan: string
  /** 绑定时间线插件时的那段文字（来源 timelineGuidance，原样透传） */
  timeline: string
  /** 角色契约 / 协同板 / 角色文档：原样透传，位置与旧拼装一致 */
  role: { contract: string; boardText: string; roleDocs: string }
}

export interface CharterPart {
  id: 'outputStyle' | 'replyLanguage' | 'askFirst' | 'core' | 'role' | 'board' | 'roleDocs' | 'capabilities' | 'plugin' | 'pluginRoutes' | 'executionPlan' | 'timeline'
  text: string
}

export interface CharterResult {
  /** 成品：已按通道拼好（Codex 为单行） */
  text: string
  parts: CharterPart[]
  /** 编译器自己产出的（不含透传的角色/协同板）部分的长度，按字符计 */
  ownedChars: number
  /** 被预算上限截掉的段 id（理想情况永远是空） */
  overBudget: string[]
}
