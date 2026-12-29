import { tm } from '../../shared/i18n/current.ts'
import type { PluginRequirements } from '../../shared/pluginCompatibility.ts'
import { parsePluginRequirements } from './pluginCompatibility.ts'
import { parseSpends } from '../../shared/pluginSpends.ts'
import { parsePluginDetail, type PluginDetail } from '../../shared/pluginDetail.ts'
// 官方插件目录 `registry.json` → 校验后的条目。**纯函数，零 electron，`node --test` 裸跑。**
//
// registry 是「目录」:哪些插件、下载地址、哈希、展示元数据。它**不是**插件清单——
// 真正的 `plugin.json` 校验在插件装完后走 `pluginManifest.parseManifest`。这里只保证:
//   · 下载地址是 https 且在允许域名内(第一步 eas.biily.top;切阿里云 OSS 时把 CDN 域名加进 allowedHosts)
//   · sha256 / version / size 格式正确(下载校验与更新比对要用)
//   · 展示字段(displayName/brandColor…)带过给 UI
// 原则同 parseManifest:**坏条目丢弃记 warning,整份格式错才拒**——一个拼错的条目
// 不该把整个市场藏起来。
export interface RegistryEntry {
  detail?: PluginDetail
  requirements?: PluginRequirements
  name: string
  displayName: string
  description?: string
  category?: string
  brandColor?: string
  /** `data:image/(svg+xml|png|webp|jpeg);base64,…`，随 registry 到达；非法则整字段丢弃。 */
  iconDataUrl?: string
  version: string
  url: string
  /**
   * CDN 镜像地址（registry 里的 `cdn` 字段，2026-11-13）。**只是另一条取同一份字节的路**：
   * sha256 仍然只看 `sha256` 字段，所以镜像换了内容也装不上（当场校验失败，退回主地址重下）。
   * 不合格就只丢这个字段 —— 条目照旧可用，走主地址。**主地址永远保留**：老宿主不认识 `cdn`。
   */
  cdnUrl?: string
  sha256: string
  size: number
  permissions?: Record<string, string[]>
  /** 付费声明（`true` = 全部工具；数组 = 点名的工具）。只用于市场卡片的「会花钱」提示，不是闸；坏值当没写 */
  spends?: true | string[]
  /** 英文界面用的名称 / 说明 / 详情（2026-10-05）；旧宿主忽略这个字段。坏值只丢字段，不连累条目。 */
  i18n?: { en?: { displayName?: string; description?: string; detail?: PluginDetail } }
}
export type RegistryResult =
  | { ok: true; entries: RegistryEntry[]; warnings: string[] }
  | { ok: false; errors: string[] }

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,39}$/       // 同 pluginManifest,落盘目录名
const SEMVER_RE = /^\d+\.\d+\.\d+$/                // 简化 semver（major.minor.patch）
const SHA256_RE = /^[a-f0-9]{64}$/
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/
const ICON_DATA_RE = /^data:image\/(?:svg\+xml|png|webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/
const ICON_MAX_CHARS = 48 * 1024
/** 图标只认白名单 data: URL；不合格只丢这个字段，不连累条目。 */
const normalizeIcon = (v: unknown): string | undefined =>
  typeof v === 'string' && v.length <= ICON_MAX_CHARS && ICON_DATA_RE.test(v) ? v : undefined
const rec = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined)

function httpsHostAllowed(url: string, allowedHosts: readonly string[]): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && allowedHosts.includes(u.hostname)
  } catch {
    return false
  }
}

/** 插件包的 CDN 镜像域名。和安装包那条共用同一套基础设施（`updateManifest.TRUSTED_MIRROR_HOSTS` / OSS 桶 `eas-term-dl`）。 */
export const PLUGIN_MIRROR_HOSTS: readonly string[] = ['eas-dl.biily.top']

/**
 * 镜像地址合不合格。三条，照抄安装包那条镜像的规矩（`updateManifest.ts`）：
 *   ① https + 域名在镜像白名单里；
 *   ② **路径必须和主地址逐字相同** —— 镜像只换门牌号，不换要取的东西（不然镜像能把你导到另一个包上）；
 *   ③ 不带查询串 / 片段 / 用户名密码。
 * 不合格返回 undefined：**只丢这个字段，不连累条目**（条目照旧走主地址）。
 */
function normalizeMirror(v: unknown, url: string, mirrorHosts: readonly string[]): string | undefined {
  const cdn = str(v)
  if (!cdn || !mirrorHosts.length) return undefined
  try {
    const m = new URL(cdn), primary = new URL(url)
    if (m.protocol !== 'https:' || !mirrorHosts.includes(m.hostname)) return undefined
    if (m.username || m.password || m.search || m.hash) return undefined
    if (m.pathname !== primary.pathname) return undefined
    return m.href
  } catch {
    return undefined
  }
}

/** permissions 只做结构校验(值须为字符串数组);真正的权限白名单在 parseManifest。展示用。 */
function normalizePermissions(v: unknown): Record<string, string[]> | undefined {
  const m = rec(v)
  if (!m) return undefined
  const out: Record<string, string[]> = {}
  for (const [k, val] of Object.entries(m)) {
    if (Array.isArray(val) && val.every((x) => typeof x === 'string')) out[k] = val as string[]
  }
  return out
}

const EN_TEXT_MAX = 1000
/** registry 条目的 `i18n.en`：只收有内容的字符串（≤1000 字）与合规详情；全坏就整个丢。 */
function normalizeI18n(v: unknown, name: string, warnings: string[]): RegistryEntry['i18n'] {
  const en = rec(rec(v)?.en)
  if (!en) return undefined
  const text = (x: unknown) => { const t = str(x); return t && t.length <= EN_TEXT_MAX ? t : undefined }
  const out: NonNullable<NonNullable<RegistryEntry['i18n']>['en']> = {}
  const displayName = text(en.displayName), description = text(en.description)
  if (displayName) out.displayName = displayName
  if (description) out.description = description
  if (en.detail !== undefined) {
    try { const d = parsePluginDetail(en.detail); if (d) out.detail = d } catch (error) { warnings.push(tm('errPlugin.registry.e10', { name, error: String(error) })) }
  }
  return Object.keys(out).length ? { en: out } : undefined
}

/** 按界面语言换上 registry 条目的英文名称 / 说明 / 详情；中文或没有英文时原样返回。 */
export function localizeRegistryEntry<T extends RegistryEntry>(entry: T, lang: 'zh' | 'en'): T {
  const en = lang === 'en' ? entry.i18n?.en : undefined
  if (!en) return entry
  return { ...entry, displayName: en.displayName ?? entry.displayName, description: en.description ?? entry.description, detail: en.detail ?? entry.detail }
}

export function parseRegistry(raw: unknown, opts: { allowedHosts: readonly string[]; /** 认哪些 CDN 镜像域名；不传＝不认任何镜像（发布脚本与第三方来源都走这条） */ mirrorHosts?: readonly string[] }): RegistryResult {
  const m = rec(raw)
  if (!m) return { ok: false, errors: [tm('errPlugin.registry.e01')] }
  if (m.schema !== 1) return { ok: false, errors: [tm('errPlugin.registry.e02',{schema:String(m.schema)})] }
  if (!Array.isArray(m.plugins)) return { ok: false, errors: [tm('errPlugin.registry.e03')] }
  const entries: RegistryEntry[] = []
  const warnings: string[] = []
  const seen = new Set<string>()
  for (const p of m.plugins) {
    const e = rec(p)
    const name = str(e?.name)
    if (!name || !NAME_RE.test(name)) { warnings.push(tm('errPlugin.registry.e04',{name:String(e?.name)})); continue }
    if (seen.has(name)) { warnings.push(tm('errPlugin.registry.e05',{name})); continue }
    const version = str(e?.version)
    if (!version || !SEMVER_RE.test(version)) { warnings.push(tm('errPlugin.registry.e06',{name})); continue }
    const url = str(e?.url)
    if (!url || !httpsHostAllowed(url, opts.allowedHosts)) { warnings.push(tm('errPlugin.registry.e07',{name})); continue }
    const sha256 = str(e?.sha256)
    if (!sha256 || !SHA256_RE.test(sha256)) { warnings.push(tm('errPlugin.registry.e08',{name})); continue }
    const size = e?.size
    if (typeof size !== 'number' || !Number.isInteger(size) || size <= 0) { warnings.push(tm('errPlugin.registry.e09',{name})); continue }
    const requirementResult = parsePluginRequirements(e?.requirements)
    if (!requirementResult.ok) { warnings.push(name + ":" + requirementResult.reason); continue }
    const brandColor = str(e?.brandColor)
    let detail:PluginDetail|undefined
    try{detail=parsePluginDetail(e?.detail)}catch(error){warnings.push(tm('errPlugin.registry.e10',{name,error:String(error)}))}
    seen.add(name)
    entries.push({
      name,
      requirements: requirementResult.requirements,
      displayName: str(e?.displayName) ?? name,
      description: str(e?.description),
      category: str(e?.category),
      brandColor: brandColor && HEX_COLOR_RE.test(brandColor) ? brandColor : undefined,
      iconDataUrl: normalizeIcon(e?.iconDataUrl),
      version, url, sha256, size,
      ...(() => { const cdnUrl = normalizeMirror(e?.cdn, url, opts.mirrorHosts ?? []); return cdnUrl ? { cdnUrl } : {} })(),
      permissions: normalizePermissions(e?.permissions),
      spends: parseSpends(e?.spends),
      detail
    })
    const i18n = normalizeI18n(e?.i18n, name, warnings)
    if (i18n) entries[entries.length - 1].i18n = i18n
  }
  return { ok: true, entries, warnings }
}
