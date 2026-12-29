// 锚点里 components 字段的规范化与解析：整套选某库 / 逐个组件挑库 / 跟随推导。
import { COMPONENTS, READY_COMPONENTS } from './vocab.mjs'
import { PresetError } from './loader.mjs'

/** web 与 desktop 项目只能用 Web 库，ios 与 android 项目只能用移动库 */
export const platformKind = (platform) => (platform === 'ios' || platform === 'android' ? 'mobile' : 'web')

const KEY_RE = /^(user:)?[a-z][a-z0-9-]{0,31}$|^derive$/

/** 检查并规范化 anchors.components；形状不对抛 PresetError(exit 2) */
export function normalizeSelection(raw) {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new PresetError('components 要是对象：{ "lib": "<库键>", "picks": { "<组件>": "<库键|derive>" } }')
  for (const k of Object.keys(raw)) if (!['lib', 'picks'].includes(k)) throw new PresetError(`components.${k}：词表之外的键（允许：lib / picks）`)
  const out = {}
  if ('lib' in raw) {
    if (typeof raw.lib !== 'string' || !KEY_RE.test(raw.lib)) throw new PresetError(`components.lib：要是库键（例如 antd、user:acme），收到 ${JSON.stringify(raw.lib)}`)
    out.lib = raw.lib
  }
  if ('picks' in raw) {
    if (!raw.picks || typeof raw.picks !== 'object' || Array.isArray(raw.picks)) throw new PresetError('components.picks：要是对象')
    out.picks = {}
    for (const [c, v] of Object.entries(raw.picks)) {
      if (!Object.hasOwn(COMPONENTS, c)) throw new PresetError(`components.picks.${c}：词表之外的组件（允许：${Object.keys(COMPONENTS).join(' / ')}）`)
      if (typeof v !== 'string' || !KEY_RE.test(v)) throw new PresetError(`components.picks.${c}：要是库键或 derive，收到 ${JSON.stringify(v)}`)
      out.picks[c] = v
    }
  }
  return out
}

/** 选择里用到的全部库键（不含 derive），给 loadIndex 的 selected 用 */
export const selectedLibs = (sel) => [...new Set([sel?.lib, ...Object.values(sel?.picks || {})].filter((k) => k && k !== 'derive'))]

/** 每个组件最终用哪个库：picks 优先，其次 lib，都没有或为 derive 就是 null（跟随推导）；只看引擎已就绪的组件 */
export function resolveSelection(sel, libs, platform) {
  const kind = platformKind(platform)
  const picks = {}; const warnings = []
  for (const c of Object.keys(sel?.picks || {})) if (!READY_COMPONENTS.includes(c)) warnings.push(`组件 ${c} 本版本尚未支持，按推导`)
  for (const c of READY_COMPONENTS) {
    const key = sel?.picks?.[c] ?? sel?.lib ?? null
    if (!key || key === 'derive') { picks[c] = null; continue }
    const lib = libs[key]
    if (lib.platform !== kind) throw new PresetError(`${lib.name}是${lib.platform === 'mobile' ? '移动端' : 'Web'}库，项目平台是 ${platform}，不能用`, { details: [`可用：${Object.values(libs).filter((l) => l.platform === kind).map((l) => l.key).join('、') || '无'}`] })
    picks[c] = key
  }
  return { picks, warnings }
}
