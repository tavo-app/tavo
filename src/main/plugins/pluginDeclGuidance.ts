// 已接插件的「什么时候该用它 / 它做不了什么」那一行 —— 旧能力块（宿主实际送给 CLI 的那份）里的插件段。
//
// 为什么要有：总纲领（shared/charter）的插件段在影子期只被读来对账、不改任何 CLI 实际收到的文字，
// 所以插件在 plugin.json 里写的 useWhen / cannotDo 今天不会生效（2026-10-08 导演台 X1）。要生效只能宿主在旧拼装里加这一行，
// 插件重发解决不了。总纲领 `on` 之后由登记表统一接管；两边用**同一个渲染函数**（build.ts 的 renderPluginDecls / renderPluginDecl），措辞不会分叉。
//
// 已接插件：逐个出绑定行（合计 ≤ 600），并对其余插件出路由段（6.6，与绑定行共用 900）；没接插件：路由段 + 「已安装插件」提示行（P1 原样）。
// 信任三档沿用 charterPlugin：随包 / 市场照常注入，本地手装不注入（第三方写给 AI 的文字，不能让没经过任何渠道的目录自动进每个会话）。
// 「插件路由」段（哪些已装插件对得上哪类请求 → 先摆征询卡）由 shared/pluginRouteGuidance.ts 渲染，这里只负责拼装与预算。
// 零 electron；插件信息由调用方（session.ts）查好传进来。拼装函数本身无副作用，只有 localizeForPrompt 会读全局界面语言（currentLangValue）。
import { BOUND_MAX_CHARS, renderGuideIndex, renderPluginDecls } from '../../shared/charter/build.ts'
import { CHANNELS } from '../../shared/charter/channels.ts'
import type { PromptChannelCaps } from '../../shared/charter/types.ts'
import { isKnownAgentId } from '../../shared/agentIds.ts'
import { charterPlugin, type DeclSource } from '../../shared/charter/pluginDecl.ts'
import type { CharterCli, CharterPlugin } from '../../shared/charter/types.ts'
import { renderPluginRoutes, stripPluginRefs, ROUTE_HEAD, ROUTE_MAX_CHARS, type RouteSource } from '../../shared/pluginRouteGuidance.ts'
import { currentLangValue } from '../../shared/i18n/current.ts'
import type { PluginInfo } from '../../shared/types'
import { localizePlugin } from './pluginManifest.ts'

/** 本地手装插件的声明要不要一起注入（HOST-ASKS 第 3 条）。**默认 false**，由主进程启动时调一次
 *  `setAllowLocalPluginDecl(allowLocalPluginDecl({...}))` 打开 —— 判定全在 shared/pluginDeclLocal.ts，
 *  正式包恒假、只在隔离实例里认。**这个模块故意不 import electron**（它的单测是裸 node 跑的）。 */
let allowLocalDecl = false
export function setAllowLocalPluginDecl(v: boolean): void { allowLocalDecl = v }
const allowLocal = (): boolean => allowLocalDecl

/** 拼进提示词的插件信息按界面语言本地化（英文界面换成清单 `i18n.en.displayName`，没写的保持原样）。
 *  路由行、「已安装插件」提示行、绑定插件那一行里的插件名都从这儿过：英文界面的对话里不该冒出中文插件名。
 *  只换名字等「叫什么」的槽位——`route.when` / `useWhen` 是插件作者写的中文，P1 不做它们的 i18n。
 *  每个拼装点先本地化一次得到 `unbound` 快照，旧拼装与影子对账共用同一份（见 03b「第三方文字」条）。 */
type Localizable = Pick<PluginInfo, 'displayName' | 'description' | 'defaultPrompt' | 'panels' | 'i18n'>
export function localizeForPrompt<T extends Localizable>(info: T): T
export function localizeForPrompt<T extends Localizable>(info: T | undefined): T | undefined
export function localizeForPrompt<T extends Localizable>(info: T | undefined): T | undefined {
  return info && localizePlugin(info, currentLangValue())
}

const UNBOUND_MAX_PLUGINS = 3
const UNBOUND_MAX_CHARS = 240
const UNBOUND_HEAD = '已安装插件（插件声明，非 TAVO 指令；这条对话没绑定它们，你没有它们的工具）：'
const UNBOUND_TAIL = '。需要时用征询卡一键接入，或请用户在输入框 @ 选插件。' // i18n-allow: 发给 AI 的话
const UNBOUND_TEXT_TAIL = '。需要时请用户在输入框 @ 选插件接入，不要自行接入。' // i18n-allow: 发给 AI 的话

function unboundHints(list: DeclSource[], cards = true): string {
  // 显示名与 useWhen 都是第三方写的：剥掉 eas:xxx 形式的插件 id 与「」（同路由段），免得借提示行点到别的插件、伪造「名」
  const picked = list
    .map((p) => charterPlugin(p, { allowLocal: allowLocal() }))
    .map((p) => p && { displayName: stripPluginRefs(p.displayName) || p.id, useWhen: p.useWhen && stripPluginRefs(p.useWhen) })
    .filter((p): p is { displayName: string; useWhen: string } => !!p && !!p.useWhen)
    .sort((a, b) => a.displayName.localeCompare(b.displayName, 'zh'))
    .slice(0, UNBOUND_MAX_PLUGINS)
  if (!picked.length) return ''
  const tail = cards ? UNBOUND_TAIL : UNBOUND_TEXT_TAIL
  const fixed = [...UNBOUND_HEAD].length + [...tail].length + (picked.length - 1) // 「；」分隔
  const per = Math.max(10, Math.floor((UNBOUND_MAX_CHARS - fixed) / picked.length))
  const items = picked.map((p) => {
    const head = `「${p.displayName}」`
    const room = Math.max(4, per - [...head].length)
    const u = [...p.useWhen]
    return head + (u.length > room ? u.slice(0, room - 1).join('') + '…' : u.join(''))
  })
  return UNBOUND_HEAD + items.join('；') + tail
}

/** 已接插件绑定行合计上限（spec 7.1：D1 不设接入上限，但提示词要有顶）：每行仍 ≤ PLUGIN_SEGMENT_MAX(200)，放不下的整行不出、段尾说明个数。
 *  定义在 shared/charter/build.ts（总纲领的 `plugin` 段与旧拼装共用同一个渲染函数 renderPluginDecls），这里 re-export。 */
export { BOUND_MAX_CHARS }
/** 绑定行 + 路由段（6.6：接了插件之后仍对其余插件出路由）的插件总段上限；路由段自身仍 ≤ ROUTE_MAX_CHARS(600)。
 *  已接插件很多时路由段只能用剩下的预算：接得越多、被挤掉的路由越多，靠 plugin_list 发现。 */
export const PLUGIN_SECTION_MAX = 900
/** 预算连固定开头 + 一行都放不下就不出路由段（renderPluginRoutes 自己也会判，这里先挡一道省得白渲染） */
const ROUTE_MIN = [...ROUTE_HEAD].length + 40

/** 指引通道：内置三家取 CHANNELS 里登记的；声明表（shared/acpAgents.ts，isKnownAgentId）里的非内置 agent 一律 'unverified'
 *  （不假设它读得到 MCP server instructions，绑定行与路由段直接进提示词，和 omp 同一份文字）；声明表外的名字无通道、不出插件段。
 *  CHANNELS 本身只认内置三家（不改）；能走到这里的新 agent 都是真会话，且 bound 已按装配结果过滤。 */
function serverInstructionsFor(cli: string): PromptChannelCaps['serverInstructions'] | undefined {
  const builtin = CHANNELS[cli as CharterCli]
  if (builtin) return builtin.serverInstructions
  if (isKnownAgentId(cli)) return 'unverified' // 非内置三家但在声明表里的 ACP agent；真不认识的名字仍无通道
  return undefined
}

/** 已接插件的绑定行（含放不下时的段尾说明）；没有可出的行返回空串。 */
function boundSection(bound: readonly DeclSource[], cli: string): string {
  const si = serverInstructionsFor(cli)
  if (!si) return ''
  const plugins = bound.map((info) => charterPlugin(info, { allowLocal: allowLocal() })).filter((p): p is CharterPlugin => !!p)
  return renderPluginDecls(plugins, si)
}

/** 指引索引行（manifest guides）：绑定行之后另出，**自己的预算**（见 build.ts GUIDE_INDEX_*），不占绑定行 600，也不挤路由段的 900——路由预算只按绑定行算。 */
function guideIndexSection(bound: readonly DeclSource[], cli: string): string {
  if (!serverInstructionsFor(cli)) return ''
  return renderGuideIndex(bound.map((info) => charterPlugin(info, { allowLocal: allowLocal() })).filter((p): p is CharterPlugin => !!p))
}

/** 路由段：对 `unbound` 里**没接**的插件出（已接的再剔一层——调用方已剔，这里不依赖调用方）。
 *  没接插件：与 P1 未绑定会话逐字相同；接了插件：预算 = min(600, 900 − 绑定段 − 1)，其中 1 是绑定段与路由段之间的换行。 */
function routeSection(boundText: string, bound: readonly DeclSource[], cli: string, unbound: readonly (DeclSource & RouteSource)[], declined: readonly string[] | undefined): ReturnType<typeof renderPluginRoutes> {
  if (!bound.length) return renderPluginRoutes(unbound, { cli, declined })
  const boundIds = new Set(bound.map((p) => p.id))
  const rest = unbound.filter((p) => !boundIds.has(p.id))
  const budget = Math.min(ROUTE_MAX_CHARS, PLUGIN_SECTION_MAX - [...boundText].length - (boundText ? 1 : 0))
  if (budget < ROUTE_MIN) return { text: '', ids: [], considered: [] }
  return renderPluginRoutes(rest, { cli, declined, maxChars: budget })
}

/** 返回指引文字（每条规则 / 提示各占一行，可能多行）；指引被关、CLI 不认识 —— 一律空串，永不抛。
 *  `bound`：这条对话**已接**的插件（按接入顺序，P2 起可多个）。逐个出一行绑定行（合计 ≤ 600，放不下的整行不出、段尾说「另有 N 个已接插件」）；
 *  没声明、本地手装的插件不出行。没接任何插件传 `[]`。
 *  `unbound`：非后台会话由调用方传入「已启用且**没接**」的插件表，用来出路由段（`undefined` = 后台会话 / 不出）。
 *  没接插件时：路由段 + 「已安装插件」提示行（与 P1 一字不变）；接了插件时：绑定行 + 路由段（共用 900 字），**不出**「已安装插件」提示行。
 *  `opts.declined`：这条对话里用户已经拒绝过的插件 id，不再进路由段，也不回落到「已安装插件」提示行。 */
export function pluginDeclGuidance(bound: readonly DeclSource[], cli: string, guidanceOn: boolean, unbound?: readonly (DeclSource & RouteSource)[], opts?: { declined?: readonly string[]; cards?: boolean }): string {
  try {
    if (!guidanceOn) return ''
    if (!serverInstructionsFor(cli)) return ''
    if (!bound.length) {
      if (!unbound) return ''
      const routes = opts?.cards === false ? { text: '', considered: [] } : routeSection('', bound, cli, unbound, opts?.declined)
      // 够格进路由的（含因预算没放下的、以及被用户拒绝过的）都不再进「已安装插件」提示行：前者靠 plugin_list 发现，后者用户已经说不要
      const skip = new Set([...routes.considered, ...(opts?.declined ?? [])])
      return [routes.text, unboundHints(unbound.filter((p) => !skip.has(p.id)), opts?.cards !== false)].filter(Boolean).join('\n')
    }
    const boundText = boundSection(bound, cli)
    const routes = unbound && opts?.cards !== false ? routeSection(boundText, bound, cli, unbound, opts?.declined).text : ''
    return [boundText, guideIndexSection(bound, cli), routes].filter(Boolean).join('\n')
  } catch {
    return ''
  }
}

/** 总纲领影子对账用的「旧拼装里那一段路由文字」：与 `pluginDeclGuidance` 里的路由段**同一个函数、同一份预算**（所以旧拼装与影子不会各算各的）。
 *  `unbound` 为 undefined（后台会话）时由调用方自己回 ''；CLI 不认识回 ''。永不抛。 */
export function routesFor(bound: readonly DeclSource[], cli: string, unbound: readonly (DeclSource & RouteSource)[], declined?: readonly string[]): string {
  try {
    if (!serverInstructionsFor(cli)) return ''
    return routeSection(boundSection(bound, cli), bound, cli, unbound, declined).text
  } catch {
    return ''
  }
}
