// 插件「能不能接进对话」的唯一判据（2026-10-17，spec 6.1）。主进程闸门（pluginAttach.ts）、征询卡（cardAttach.ts）、
// 输入框 @（composerSources.ts）、路由段（pluginRouteGuidance.ts）都调它——以前四处各写一套，focus 一身兼三职。
// focus 现在只管「工具收窄 + 停靠」，不再决定能不能接。纯函数，shared 层，零 electron。
// 系统插件照旧可接（电脑视野 eas:computer 的工具只能靠绑定 pluginId 拿到，@ 是它唯一的对话内入口），只是不进路由段；AI 发起的入口（卡片 / 兜底 / plugin_list）传 ctx.card 把系统插件挡掉。
import { pluginUsableByAgent } from './acpPlugins.ts'
import { trustOf } from './charter/pluginDecl.ts'
import { userPanels } from './pluginPanelSurface.ts'

export type AttachKind = 'tools' | 'panel'
export type IneligibleReason = 'missing' | 'not-eas' | 'disabled' | 'no-tools' | 'cli' | 'system'
export interface EligibilitySource { id: string; cli: string; enabled?: boolean; system?: boolean; builtin?: boolean; marketSource?: unknown; authored?: boolean; mcp?: unknown; mcpServers?: unknown; remote?: unknown; panels?: readonly { hidden?: boolean }[] }
export interface Eligibility { kind: AttachKind | null; routable: boolean; reason?: IneligibleReason }

/** kind：'tools' = 接进对话（重启 CLI 带上它的工具）；'panel' = 只有面板的应用，「接入」= 打开面板、不重启 CLI。
 *  routable：能不能进「插件路由」段——本地手装的（trust local）和系统插件不进（第三方文字不能没经任何渠道就进每个会话；系统插件不是给 AI 挑着用的），但仍可手动接。
 *  ctx.card：**AI 发起的入口**（征询卡、兜底入口、plugin_list 的 attachable）——系统插件不可接（reason 'system'）。
 *  @ 与主进程闸门（pluginAttach.ts）不传它：@ 是用户亲手选的，闸门只认判据本身；卡片是 AI 摆的，网页注入等能让 AI 摆出「继续 ⇢ 电脑视野」诱点截屏类系统插件（终审 Ruling 14）。 */
export function attachEligibility(p: EligibilitySource | undefined, ctx: { cli?: string; card?: boolean }): Eligibility {
  const no = (reason: IneligibleReason): Eligibility => ({ kind: null, routable: false, reason })
  if (!p) return no('missing')
  if (p.cli !== 'eas') return no('not-eas')
  if (p.enabled === false) return no('disabled')
  if (ctx.card && p.system) return no('system')
  if (ctx.cli !== undefined && !pluginUsableByAgent(ctx.cli, p.id)) return no('cli')
  const kind: AttachKind | null = p.mcp || p.mcpServers || p.remote ? 'tools' : userPanels(p.panels).length ? 'panel' : null
  if (!kind) return no('no-tools')
  return { kind, routable: trustOf(p) !== 'local' && !p.system }
}
