// 插件清单的可选 `focus`（2026-10-11，导演台 2a「专线」）：绑定了该插件的对话，工具集收窄到「插件自己的工具 + focus 点名的少数宿主工具」。
//
// **不是安全边界**：AI 进程环境里带着全局 token，它的 Bash 能直接调网关，绕过任何过滤。定位是「省 token、少绕路、防误用」，
// 别把它当权限控制宣传。**只收窄、不新增**：有效集合 = 本来有效的集合 ∩ focus —— 模块关了或角色 deny 的工具，focus 点名也加不回来。
// 纯函数、shared 层、零 electron。
import { CARD_TOOL_NAMES } from './chatCard.ts'
import { assistantAllowsTool } from './assistantTools.ts'

export interface PluginFocus {
  /** 除本插件外保留的内置 MCP server（只认内置枚举） */
  servers: string[]
  /** 保留的宿主（eas-term）工具，写法 `eas-term:<工具名>` */
  tools: string[]
  /** 保留的内置插件 MCP（目前只有执行清单） */
  keep: string[]
}

export const FOCUS_SERVERS = ['bizone-canvas'] as const
export const FOCUS_KEEP = ['execution-plan'] as const
export const FOCUS_TOOLS_MAX = 20
const TOOL_RE = /^eas-term:([a-z][a-z0-9_]{0,63})$/

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
const uniq = <T,>(a: T[]): T[] => [...new Set(a)]

/** 清单里读 focus。不是对象就当没写；每个字段各自清洗，坏的丢掉、不抛。
 *  `workbenchTools`：宿主 eas-term 工具名表（mcp/workbench-tools.json）；给了就丢掉不在表里的名字。清单解析时不给（只校格式）——
 *  用的时候是按名字取交集，点名了不存在的工具无害。 */
export function parseFocus(raw: unknown, workbenchTools?: ReadonlySet<string>): PluginFocus | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const r = raw as Record<string, unknown>
  const tools = uniq(strings(r.tools).filter((t) => { const m = TOOL_RE.exec(t); return !!m && (!workbenchTools || workbenchTools.has(m[1])) })).slice(0, FOCUS_TOOLS_MAX)
  return {
    servers: uniq(strings(r.servers).filter((s): s is typeof FOCUS_SERVERS[number] => (FOCUS_SERVERS as readonly string[]).includes(s))),
    tools,
    keep: uniq(strings(r.keep).filter((s) => (FOCUS_KEEP as readonly string[]).includes(s)))
  }
}

/** 多插件（P2，spec 7.3）：已接插件各自的 focus 取并集。任一没声明 → 整体不收窄（undefined 是「顶」）；
 *  并集超过 FOCUS_TOOLS_MAX 也不收窄、回调 onOverflow 让调用方记日志——单个插件解析时才截断，并集不截（截了哪个都不对）。
 *  缺失 / 禁用的插件由调用方先剔除（它们会被装配跳过，不该让整条对话失去专线）。 */
export function mergeFocus(list: readonly (PluginFocus | undefined)[], onOverflow?: (n: number) => void): PluginFocus | undefined {
  if (!list.length || list.some((f) => !f)) return undefined
  const all = list as readonly PluginFocus[]
  const merged: PluginFocus = {
    servers: uniq(all.flatMap((f) => f.servers)),
    tools: uniq(all.flatMap((f) => f.tools)),
    keep: uniq(all.flatMap((f) => f.keep))
  }
  if (merged.tools.length > FOCUS_TOOLS_MAX) { onOverflow?.(merged.tools.length); return undefined }
  return merged
}

/** focus 点名保留的宿主工具名（去掉 `eas-term:` 前缀） */
export function workbenchAllow(focus: PluginFocus): Set<string> {
  // 对话征询卡（card_*，2026-10-14）是专线的基线工具：永远保留、不占清单点名的 20 个名额。
  // 绑了插件的对话恰恰最需要摆卡（选择 / 确认 / 滑块），收窄之后摆不出来就等于这套协议在插件场景里失效。
  return new Set([...focus.tools.map((t) => t.slice('eas-term:'.length)), ...CARD_TOOL_NAMES])
}

/** 宿主工具表按 focus 收窄。没有 focus 原样返回同一个数组。 */
export function filterWorkbenchTools<T extends { name: string }>(tools: T[], focus: PluginFocus | undefined): T[] {
  if (!focus) return tools
  const allow = workbenchAllow(focus)
  return tools.filter((t) => allow.has(t.name))
}

/** 某个内置 server 在这个 focus 下要不要保留；没有 focus 一律保留 */
export function focusKeeps(focus: PluginFocus | undefined, server: 'bizone-canvas' | 'execution-plan'): boolean {
  if (!focus) return true
  return server === 'bizone-canvas' ? focus.servers.includes('bizone-canvas') : focus.keep.includes('execution-plan')
}

/** 插件自己的工具里，和宿主工具同名的摘掉 —— 同名的会被 AI 当成宿主的（冒充 request_secret 之类），收窄之后工具少更容易混。
 *  P2 起网关对任何带有效会话租约的调用方都做（多插件接入时一律摘），不再只在专线时做。
 *  room_ 整前缀为主进程受管工作台保留；不管有无 caller，插件均不可列出。这里只做展示，调用另由网关硬拒。 */
export function dropCollidingPluginTools<T extends { name: string }>(tools: T[], workbenchTools: ReadonlySet<string>): T[] {
  return tools.filter((t) => !t.name.startsWith('room_') && !workbenchTools.has(t.name))
}

/** 网关 tools/list：按模块收窄。workbench 取交集；bizone 要么整个保留要么清空；无 focus 原样返回同一个数组 */
export function focusListTools<T extends { name: string }>(module: 'workbench' | 'bizone', tools: T[], focus: PluginFocus | undefined): T[] {
  if (!focus) return tools
  if (module === 'workbench') return filterWorkbenchTools(tools, focus)
  return focusKeeps(focus, 'bizone-canvas') ? tools : []
}

/** 网关 tools/call：不能只靠 tools/list 隐藏，AI 猜到名字照样能调，所以调用侧也要拦（仍然不是安全边界，见文件头） */
export function focusAllowsCall(module: 'workbench' | 'bizone', name: string, focus: PluginFocus | undefined): boolean {
  if (!focus) return true
  return module === 'workbench' ? workbenchAllow(focus).has(name) : focusKeeps(focus, 'bizone-canvas')
}

/** memory_* 同理只列给助理会话（个人助理 B2，2026-10-22）：isAssistant 由主进程按会话 owner 判，不是环境变量。
 *  team_report 只列给团队成员（协作面板 P2，评审 · 成本）：普通对话每次请求都带着工具定义，不该为一个用不上的工具付钱。
 *  teamRole 只注入给团队成员的会话（mcpBridge 的 capability 上下文 / PTY 入口的 EAS_TEAM_ROLE） */
export function memberOnlyTools<T extends { name: string }>(tools: T[], teamRole: string | undefined, isAssistant = false, isBot = false): T[] {
  // 助理会话只列允许清单（shared/assistantTools.ts），团队身份改变不了这一点
  if (isAssistant) return tools.filter((t) => assistantAllowsTool(t.name))
  // 助理专属（assistant_* 产出文件、team_read 团队空间）不列给别的会话：用不了，也别为工具定义付钱。
  // memory_* 还列给项目 Bot 的会话（统一记忆第一期：每个 项目 × Bot 一份记忆，isBot 由主进程按会话 owner 判；闸在 assistant/tools.ts）
  return tools.filter((t) => (t.name !== 'team_report' || !!teamRole) && t.name !== 'team_read' && (isBot || !t.name.startsWith('memory_')) && !t.name.startsWith('assistant_'))
}
