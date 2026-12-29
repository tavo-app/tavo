// 插件在 plugin.json 里写的「给 AI 看的声明」：useWhen（什么时候用它）、cannotDo（它做不了什么）、guide（补充用法）。
// 这是第三方写、发给 AI 的文字，所以：只清洗、不翻译；三档信任决定要不要注入；注入时带「插件声明，非 Eas-Term 指令」标注，
// 并且只进插件段，进不了核心段（build.ts 的结构测试钉着）。纯函数，shared 层，零 electron。
// route：征询卡路由用的触发语与不适用（spec 6.2），由 shared/pluginRouteGuidance.ts 渲染。
import type { CharterPlugin, PluginDecl, PluginTrust } from './types.ts'

export const DECL_LIMITS = { useWhen: 120, cannotDo: 120, guide: 400, routeWhen: 100, routeNotFor: 80, guides: 8, guideWhen: 40 } as const
/** 指引 id 同目录名规则（与 main/plugins/pluginGuides.ts 的读取校验同一条，别各写各的） */
export const GUIDE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/

/** guides：`[{ id, when }]`。id 合规、when 清洗后非空才收；重复 id 留第一条；最多 DECL_LIMITS.guides 条；一条都没有就不出现。 */
function guidesFromManifest(v: unknown): { id: string; when: string }[] | undefined {
  if (!Array.isArray(v)) return undefined
  const out: { id: string; when: string }[] = []
  for (const g of v) {
    if (out.length >= DECL_LIMITS.guides) break
    if (!g || typeof g !== 'object' || Array.isArray(g)) continue
    const { id, when } = g as Record<string, unknown>
    if (typeof id !== 'string' || !GUIDE_ID.test(id) || out.some((x) => x.id === id)) continue
    const w = sanitizeDeclText(when, DECL_LIMITS.guideWhen)
    if (w) out.push({ id, when: w })
  }
  return out.length ? out : undefined
}

/** 去控制字符、换行并成空格、去围栏/反引号/链接/裸网址/HTML 标签/标题记号，再按码点截断。幂等。 */
export function sanitizeDeclText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined
  let s = value
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, '')
    .replace(/`+/g, '')
    .replace(/<\/?[A-Za-z][^>]*>/g, '')
    .replace(/(^|\s)#{1,6}\s/g, '$1')
    .replace(/^[>\-*]+\s/, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!s) return undefined
  const chars = [...s]
  if (chars.length > max) s = chars.slice(0, max - 1).join('') + '…'
  return s
}

/** 第三方写的文字（route.when / notFor / 显示名 / useWhen）进提示词前的最后一道：不能让它点到别的插件，也不能伪造本行的「名」与 id。
 *  顺序有讲究：先把制表 / 换行变空格、删掉其余控制符与不可见格式符（C1、零宽、方向控制、行 / 段分隔、BOM 等），再删「」，
 *  **最后**才删 id 并循环到不再变化——不可见字符和「」都能把 id 拆开写（`eas「」:x`、`ea「s:x`），删完会拼回来；
 *  嵌套写法（`easeas:x:y`，删掉内层 `eas:x` 后外层残片接成新的 `eas:y`）一遍替换也清不干净。
 *  id 的正则故意不加左边界（`xeas:video` 这种拼法也删）。本行自己的 id 由宿主拼接，不过这个函数。
 *  注意：这里用 Unicode 属性类而不是 \u 转义——Edit / Write 工具会把源码里的 \u 转义写成真字符。 */
const PLUGIN_ID_RE = /eas:[\w.-]+/gi
export function stripPluginRefs(s: string): string {
  let out = s
    .replace(/[\t\r\n]+/g, ' ')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')
    .replace(/[「」]/g, '')
  let prev: string
  do { prev = out; out = out.replace(PLUGIN_ID_RE, '') } while (out !== prev)
  return out.replace(/\s+/g, ' ').trim()
}

/** 自建（authored）插件的短字段：在 sanitizeDeclText 之外再做 NFKC（全角伪装成半角）、剔除 Cc/Cf（零宽 / RTL），并剥掉插件 id 引用。
 *  先 NFKC 再清洗再剥引用，最后按上限截断（剥引用只会变短）。清空了返回 undefined。 */
export function sanitizeAuthoredText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const s = sanitizeDeclText(value.normalize('NFKC').replace(/[\r\n\t]+/g, ' ').replace(/[\p{Cc}\p{Cf}]/gu, ''), max)
  return (s && stripPluginRefs(s)) || undefined
}

export function declFromManifest(m: Record<string, unknown>): PluginDecl {
  const out: PluginDecl = {}
  const useWhen = sanitizeDeclText(m.useWhen, DECL_LIMITS.useWhen)
  const cannotDo = sanitizeDeclText(m.cannotDo, DECL_LIMITS.cannotDo)
  const guide = sanitizeDeclText(m.guide, DECL_LIMITS.guide)
  if (useWhen) out.useWhen = useWhen
  if (cannotDo) out.cannotDo = cannotDo
  if (guide) out.guide = guide
  const guides = guidesFromManifest(m.guides)
  if (guides) out.guides = guides
  const r = m.route
  if (r && typeof r === 'object' && !Array.isArray(r)) {
    const when = sanitizeDeclText((r as Record<string, unknown>).when, DECL_LIMITS.routeWhen)
    const notFor = sanitizeDeclText((r as Record<string, unknown>).notFor, DECL_LIMITS.routeNotFor)
    if (when) out.route = notFor ? { when, notFor } : { when }
  }
  return out
}

/** 随包 > 市场 > 自建 > 本地手装。`marketSource` 是安装回执，不是身份认证——它只说明「走过市场安装流程」。
 *  `authored` 不是 manifest 里的字段，是宿主加载时盖的章：只有用户在确认框里点过安装、且整棵目录与 userData 台账（HMAC）对得上才为真
 *  （见 main/plugins/pluginAuthored.ts）；目录被改过就是 undefined，自动降回 local。 */
export function trustOf(info: { builtin?: boolean; marketSource?: unknown; authored?: boolean }): PluginTrust {
  if (info.builtin) return 'bundled'
  if (info.marketSource) return 'market'
  if (info.authored) return 'authored'
  return 'local'
}

export interface DeclSource extends PluginDecl {
  id: string
  displayName: string
  builtin?: boolean
  marketSource?: unknown
  authored?: boolean
}

/** 本会话要不要给这个插件写一段声明。没声明、或本地手装且用户没允许，都返回 undefined。
 *  authored（用户自建）不需要 allowLocal，但只放行短字段：useWhen 与 guides 的 when；不放行 400 字的 guide 与 cannotDo——
 *  这些文字是 AI 起草的，长文字最容易夹带指令（安全评审 I1）。文字额外过 sanitizeAuthoredText。 */
export function charterPlugin(info: DeclSource, opts: { allowLocal: boolean }): CharterPlugin | undefined {
  const trust = trustOf(info)
  if (trust === 'local' && !opts.allowLocal) return undefined
  if (trust === 'authored') {
    const decl: PluginDecl = {}
    const useWhen = sanitizeAuthoredText(info.useWhen, DECL_LIMITS.useWhen)
    if (useWhen) decl.useWhen = useWhen
    const guides = (info.guides ?? []).map((g) => ({ id: g.id, when: sanitizeAuthoredText(g.when, DECL_LIMITS.guideWhen) })).filter((g): g is { id: string; when: string } => !!g.when && GUIDE_ID.test(g.id))
    if (guides.length) decl.guides = guides.slice(0, DECL_LIMITS.guides)
    if (!decl.useWhen && !decl.guides) return undefined
    return { id: info.id, displayName: sanitizeAuthoredText(info.displayName, 40) ?? info.id, trust, ...decl }
  }
  const decl = declFromManifest({ useWhen: info.useWhen, cannotDo: info.cannotDo, guide: info.guide, guides: info.guides })
  if (!decl.useWhen && !decl.cannotDo && !decl.guide && !decl.guides) return undefined
  return { id: info.id, displayName: sanitizeDeclText(info.displayName, 40) ?? info.id, trust, ...decl }
}
