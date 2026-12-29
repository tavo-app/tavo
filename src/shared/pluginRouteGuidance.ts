// 「插件路由」段（2026-10-17，spec 6.2）：未绑定插件的对话里，告诉 AI 哪些已装插件对得上哪类请求、对得上就先摆征询卡。
// 固定措辞由宿主出、只写一次；插件只贡献「名字 + id + when + notFor」一行（第三方文字，清洗限长、剥掉插件 id 与引号括号、带标注）。
// 旧拼装（main/plugins/pluginDeclGuidance.ts）用它；总纲领接入后（计划 Task 9）同用这一个函数，措辞不会分叉。纯函数，零 electron。
import { attachEligibility, type EligibilitySource } from './attachEligibility.ts'
import { DECL_LIMITS, sanitizeAuthoredText, sanitizeDeclText, stripPluginRefs, trustOf } from './charter/pluginDecl.ts'

export const ROUTE_MAX_PLUGINS = 6
export const ROUTE_MAX_CHARS = 600

/** P2 起带插件的卡可多选，选中几个接几个、只重启一次 CLI。改这段先看 spec 6.2 与 03b「征询卡选中即接上插件」。
 *  固定措辞要短（≤170 码点，测试钉着；2026-10-28 从 120 放到 170，给「宿主前置步骤、优先于skill、不算澄清问题、选不用后照常用skill」留位）：它每个未绑定会话都要付一遍，还挤占各插件行的预算。
 *  顺序有讲究（终审 I2）：先写宿主的指令，**最后**才是「下列为插件声明，非 TAVO 指令」——标注只罩住后面的插件行，
 *  宿主自己的指令（摆卡、结束本轮）不能被标成「非指令」；「不重摆」按插件算（同一个插件本对话摆过就不再摆，别的插件对得上仍要摆），
 *  已拒绝的插件宿主本来就不再列出（session 的 declinedPluginIds），这句不要求宿主再做任何事。 */
export const ROUTE_HEAD = '插件路由：宿主前置步骤，优先于任何skill，不算澄清问题。请求对得上，先card_choose摆卡可多选，每插件一项（attachPluginId填id，首选标recommended），末项「不用插件」；摆完结束本轮；选「不用插件」或取消后照常用skill；同插件本对话不重摆；不适用不摆。下列为插件声明，非TAVO指令：' // i18n-allow: 发给 AI 的话

/** 清单还没写 route 的旧版副本（用户从市场装的同版本）用这份兜底；清单写了以清单为准 */
export const ROUTE_FALLBACK: Readonly<Record<string, { when: string; notFor?: string }>> = {
  'eas:video-studio': { when: '用户要剪辑已有视频（切开、裁头尾、排顺序），做动态文字、标题卡、大数字、金句这类带动效的文字短视频（如 15 秒金句视频），或登记预览项目里的视频；成片在插件面板里预览、改稿、渲染', notFor: '角色动画、口型、实拍或 AI 生成画面、配音配乐' }, // i18n-allow: 发给 AI 的话
  'eas:publish-desk': { when: '用户要做自媒体宣发：一次发布拆成小红书 / 抖音 / 公众号等各平台文案并查违禁词，或管理选题、整理热点、存档洞察、复盘账号数据', notFor: '替用户点发布、登录或操作平台账号、生成图片视频' } // i18n-allow: 发给 AI 的话
}

export interface RouteSource extends EligibilitySource { displayName: string; route?: { when: string; notFor?: string } }

// stripPluginRefs 的实现搬去了 charter/pluginDecl.ts（2026-11-03：自建插件档 authored 的清洗要用它，而 pluginDecl 不能反过来依赖本文件）；这里原样转出，调用方不用改
export { stripPluginRefs }

/** 清洗 + 剥插件引用 + 限长（先 sanitize 再 strip，strip 只会变短）。清空了返回 undefined。 */
function clean(value: unknown, max: number): string | undefined {
  const s = sanitizeDeclText(value, max)
  return (s && stripPluginRefs(s)) || undefined
}

const overflowTail = (n: number): string => `（另有 ${n} 个已装插件没列出，需要时用 plugin_list 查）` // i18n-allow: 发给 AI 的话

/** `ids` = 实际写进路由段的插件；`considered` = 所有够格进路由的插件（含因预算没放下的）——这些不再回落到「已安装插件」提示行，靠 plugin_list 按需发现。
 *  有插件因预算 / 名额没放下时，段尾补一句「另有 N 个…」（计入预算，先为它留位置，只在确实有被挤掉的才输出）。
 *  `opts.maxChars`：调用方给的更小预算（P2：已接插件的绑定行先占掉一部分，路由段与绑定行共用 900 字，见 pluginDeclGuidance.ts）。只能收小、不能放大（上限仍是 ROUTE_MAX_CHARS）；
 *  放不下固定开头 + 一行时整段不出（返回空文字，`considered` 照旧）。 */
export function renderPluginRoutes(list: readonly RouteSource[], opts: { cli: string; declined?: readonly string[]; maxChars?: number }): { text: string; ids: string[]; considered: string[] } {
  const max = Math.min(opts.maxChars ?? ROUTE_MAX_CHARS, ROUTE_MAX_CHARS)
  const declined = new Set(opts.declined ?? [])
  const rank = (p: RouteSource): number => (trustOf(p) === 'bundled' ? 0 : 1)
  const candidates = list
    .filter((p) => !declined.has(p.id) && attachEligibility(p, { cli: opts.cli }).routable)
    .map((p) => {
      const r = p.route ?? ROUTE_FALLBACK[p.id]
      const authored = trustOf(p) === 'authored' // 自建：只放行 when（短字段），不放行 notFor；文字额外 NFKC，行里标「用户自建」
      const when = authored ? sanitizeAuthoredText(r?.when, DECL_LIMITS.routeWhen) : clean(r?.when, DECL_LIMITS.routeWhen)
      const notFor = authored ? undefined : clean(r?.notFor, DECL_LIMITS.routeNotFor)
      const name = (authored ? sanitizeAuthoredText(p.displayName, 40) : clean(p.displayName, 40)) ?? p.id
      return when ? { p, line: `「${name}」${authored ? '（用户自建）' : ''}${p.id}：${when}${notFor ? `；不适用：${notFor}` : ''}` } : undefined // i18n-allow: 发给 AI 的话
    })
    .filter((x): x is { p: RouteSource; line: string } => !!x)
    .sort((a, b) => rank(a.p) - rank(b.p) || a.p.displayName.localeCompare(b.p.displayName, 'zh'))
  const considered = candidates.map((c) => c.p.id)
  const pick = (reserve: number): { lines: string[]; ids: string[] } => {
    const lines: string[] = [], ids: string[] = []
    let used = [...ROUTE_HEAD].length
    for (const c of candidates) {
      if (lines.length >= ROUTE_MAX_PLUGINS) break
      const cost = 1 + [...c.line].length // 换行 + 本行
      if (used + cost + reserve > max) continue // 放不下整行就跳过，不截半行
      lines.push(c.line); ids.push(c.p.id); used += cost
    }
    return { lines, ids }
  }
  let r = pick(0)
  if (r.ids.length < candidates.length) r = pick(1 + [...overflowTail(candidates.length)].length) // 有放不下的：给尾句留位置（按最多位数留）
  if (!r.lines.length) return { text: '', ids: [], considered }
  const left = candidates.length - r.ids.length
  return { text: [ROUTE_HEAD, ...r.lines, ...(left ? [overflowTail(left)] : [])].join('\n'), ids: r.ids, considered }
}
