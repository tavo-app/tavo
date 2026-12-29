// plugin_list 每一条的样子（给 AI 看的数据，不是界面）。从 mcpHandler.ts 里的 describe 搬出来，让它能单测；
// 2026-10-17（spec 6.4）加三个字段：useWhen、routeWhen、attachable——AI 据此判断「请求对得上哪个插件、接得上吗」。
// 判「接得上吗」只走 shared/attachEligibility.ts（征询卡 / @ / 路由段同一份），这里不另写一套。
import { ATTACH_VERIFIED_CLIS } from '../../shared/chatPlugin.ts'
import { attachEligibility } from '../../shared/attachEligibility.ts'
import { ROUTE_FALLBACK, stripPluginRefs } from '../../shared/pluginRouteGuidance.ts'
import { userPanels } from '../../shared/pluginPanelSurface.ts'
import type { PluginInfo } from '../../shared/types.ts'

export interface PluginListEntry {
  id: string
  name: string
  description: string
  hasTools: boolean
  attachedToThisChat: boolean
  /** 'tools' = 能摆卡接进对话（重启 CLI 带上它的工具）；'panel' = 只有面板的应用（「接入」= 打开面板）；
   *  null = 不能摆卡接入——系统插件（如电脑视野）卡片不接但仍可由用户 @。一个对话可同时接多个（P2），接了别的不影响这一项 */
  attachable: 'tools' | 'panel' | null
  /** 插件作者写的触发语（已清洗限长）；没写是空串 */
  useWhen: string
  /** 征询卡路由的 when（清单的 route 优先，随包插件清单没写时用宿主兜底表）；没有是空串 */
  routeWhen: string
  panels: { id: string; title: string; open: boolean }[]
  /** 用户自建的插件：'ok' = 台账对得上（AI 会主动用）；'modified' = 安装后被改过，已降为普通本地插件（AI 不会主动用，让用户重新确认安装可恢复）。不是自建的没有这一项 */
  selfBuilt?: 'ok' | 'modified'
}

/** plugin_list 的 hint。total = 开启的插件数；inChat = 调用方是不是某个 AI 对话（终端 PTY 里调用没有对话 pane——卡片必被拒，别建议摆卡）。 */
export function pluginListHint(ctx: { total: number; inChat: boolean; bot?: boolean }): string {
  if (ctx.total === 0) return '用户没有开启任何插件。需要的话告诉用户去「更多 › 插件」装一个。' // i18n-allow: 发给 AI 的话
  if (ctx.bot) return '用 plugin_open_panel 打开插件面板。需要接入工具时，只对 attachable 为 tools 且请求匹配的插件，摆 card_choose 并为选项设置 attachPluginId，等用户选择。attachedToThisChat 表示当前会话已选中且未报告装配错误，实际可调用范围以工具清单为准。' // i18n-allow: 发给 AI 的话
  if (!ctx.inChat) return '要某个插件的工具：请用户在输入框 @ 选插件，或新开一个接好它的对话；面板用 plugin_open_panel。' // i18n-allow: 发给 AI 的话
  return '想让用户操作面板：plugin_open_panel。要某个插件的工具：attachable 不为 null 且请求对得上时，摆征询卡（card_choose 选项带 attachPluginId）让用户一键接入，或请用户在输入框 @ 选插件；attachable 为 null 但 hasTools 为 true、且 attachedToThisChat 为 false 的不能摆卡（如系统插件电脑视野）：请用户在输入框 @ 选它；attachedToThisChat 为 true 的插件工具已在你的清单里（一个对话可以同时接多个插件）。' // i18n-allow: 发给 AI 的话
}

export function describePluginForList(
  p: PluginInfo,
  ctx: { boundIds: readonly string[]; cli?: string; openSet: Set<string> }
): PluginListEntry {
  // card: true —— plugin_list 是给 AI 看的，attachable 就是「能摆卡接入」；系统插件卡片不接（终审 Ruling 14），不能让 AI 摆点了必失败的卡。
  // P2：一个对话可同时接多个插件，接了别的不再让这一项变 null
  // plugin_list 只在进行中的对话里调：这家 agent 没实测过「中途换 MCP」（不在 ATTACH_VERIFIED_CLIS）时，名单内的插件也只能开对话前接，不能让 AI 摆点了必失败的卡
  const midChatBlocked = ctx.cli !== undefined && !ATTACH_VERIFIED_CLIS.includes(ctx.cli)
  const attachable = midChatBlocked ? null : attachEligibility(p, { cli: ctx.cli, card: true }).kind
  return {
    id: p.id, name: p.displayName, description: p.description ?? '',
    hasTools: !!(p.mcp || p.mcpServers || p.remote),
    attachedToThisChat: ctx.boundIds.includes(p.id),
    attachable,
    // useWhen / route.when 是第三方（插件作者）写的文字，AI 会把它当线索读：与路由段、提示行同一道清洗，剥掉 eas:xxx 形式的插件 id 与「」，
    // 免得借 plugin_list 的返回点到别的插件、伪造「名」eas:id 行首（03b「第三方文字」条）
    useWhen: stripPluginRefs(p.useWhen ?? ''),
    routeWhen: stripPluginRefs(p.route?.when ?? ROUTE_FALLBACK[p.id]?.when ?? ''),
    panels: userPanels(p.panels).map((x) => ({ id: x.id, title: x.title, open: ctx.openSet.has(`${p.id}\u0000${x.id}`) })),
    ...(p.authored ? { selfBuilt: 'ok' as const } : p.authoredModified ? { selfBuilt: 'modified' as const } : {})
  }
}
