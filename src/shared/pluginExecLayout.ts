// 插件执行卡片（2026-10-20，交互稿 docs/prototypes/plugin-exec-card-v1.html）的纯逻辑：零 import，node --test 直接跑。
//   · execArgs        —— 从执行项的 detail 里取出这次调用的参数（Claude 是入参本身，Codex 是整条 mcp_tool_call 记录）
//   · layoutArgs      —— 参数按「长相」自动排版：媒体路径 → 缩略图、长文字 → 段落、短值 → 芯片、对象数组 → 摘要行；插件什么都不用改
//   · maskedArgsJson  —— 展开「原始参数」时给人看的 JSON，密钥类字段遮住
//   · bareToolName / toolTitle —— 卡片标题：清单 toolTitles 声明的优先，没写就把工具名整理成可读文字
// 规则表与样张见交互稿 ②；改规则先改那里的表、再改这里，两边说的要一样。

export type MediaKind = 'image' | 'audio' | 'video'
export interface LayoutThumb { value: string; kind: MediaKind }
/** labelled：段落上方用参数名当小标签；false = 只有一段且是提示词 / 正文这类常见键，标签由界面按语言给（「提示词」/「文本」） */
export interface LayoutPara { key: string; text: string; labelled: boolean }
export type ChipIcon = 'model' | 'ratio' | 'duration' | 'audio'
export interface LayoutChip {
  /** 参数名；常见字段（模型、比例、时长…）只显示值，key 留空 */
  key?: string
  value: string
  icon?: ChipIcon
  /** 布尔值：界面按语言写「是 / 否」，false 的那枚变淡 */
  bool?: boolean
  /** 密钥类字段：只显示遮罩，不显示值 */
  secret?: boolean
}
export interface ArgsLayout {
  thumbs: LayoutThumb[]
  /** 媒体超过上限没画出来的个数 */
  moreThumbs: number
  paras: LayoutPara[]
  /** 对象数组的摘要行（最多 ROWS_MAX 行）；rowsTotal = 那个数组的总项数 */
  rows: string[]
  rowsTotal: number
  chips: LayoutChip[]
  /** 芯片超过上限折叠的个数（显示成「+N」） */
  moreChips: number
  /** 没排进卡片的参数个数（嵌套对象、混合数组）——原始参数里照样有，显示成「其余 N 项」 */
  rest: number
}

const IMAGE_RE = /\.(png|jpe?g|webp|gif|bmp|avif|svg)(\?.*)?$/i
const AUDIO_RE = /\.(mp3|wav|m4a|aac|flac|ogg|opus)(\?.*)?$/i
const VIDEO_RE = /\.(mp4|mov|webm|mkv|m4v)(\?.*)?$/i
const DATA_IMAGE_RE = /^data:image\/(png|jpe?g|webp|gif);base64,/i
/** 密钥类字段名：先把驼峰拆成下划线，再看结尾是不是这些词（access_token / apiKey / password 命中；max_tokens / keyword / monkey 不命中） */
const SECRET_TAIL_RE = /(^|[_\-.])(api_?key|key|token|secret|password|passwd|authorization|cookie|credentials?|private_key)$/i
/** 值本身长得像密钥（即使字段名看不出来） */
const SECRET_VALUE_RE = /^(sk|pk|rk)[-_][A-Za-z0-9_-]{12,}$|^(ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{12,}$|^xox[abpr]-[A-Za-z0-9-]{10,}$|^AKIA[A-Z0-9]{12,}$/
/** 只显示值、不显示名字的常见字段（名字本身就是废话：model: Seedance 2.5 → 「Seedance 2.5」） */
const VALUE_ONLY: Record<string, ChipIcon | undefined> = {
  model: 'model', ratio: 'ratio', aspect_ratio: 'ratio', aspectratio: 'ratio', resolution: 'ratio', size: 'ratio',
  duration: 'duration', length: 'duration', quality: undefined, mode: undefined, voice: 'audio', language: undefined, platform: undefined, style: undefined
}
/** 长文字里排在前面的键（提示词 / 正文最先看） */
const LONG_FIRST = ['prompt', 'text', 'content', 'description', 'query', 'copy', 'script', 'message', 'instruction', 'instructions']
export const THUMBS_MAX = 8
export const CHIPS_MAX = 12
export const ARRAY_CHIPS_MAX = 8
export const ROWS_MAX = 3
export const CHIP_VALUE_MAX = 40
/** 视觉宽度达到这么多（中日韩字符按 2 算）或带换行，就当段落 */
export const LONG_WEIGHT = 40

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** 中日韩与全角字符按 2、其余按 1：一句 28 个字的中文和 56 个字母一样宽，同样该排成段落 */
export function textWeight(s: string): number {
  let n = 0
  for (const ch of s) n += /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/.test(ch) ? 2 : 1
  return n
}

export function isSecretKey(key: string): boolean {
  const snake = key.replace(/([a-z0-9])([A-Z])/g, '$1_$2')
  return SECRET_TAIL_RE.test(snake)
}

export function mediaKindOf(v: unknown): MediaKind | null {
  if (typeof v !== 'string' || !v || v.length > 2048) return null
  if (DATA_IMAGE_RE.test(v)) return 'image'
  if (/\s/.test(v) && !/^[a-z]+:\/\//i.test(v)) {
    // 带空白的只认绝对路径（macOS 目录名常带空格）；相对路径带空格多半是一句话
    if (!(v.startsWith('/') || /^[A-Za-z]:[\\/]/.test(v))) return null
  }
  if (IMAGE_RE.test(v)) return 'image'
  if (AUDIO_RE.test(v)) return 'audio'
  if (VIDEO_RE.test(v)) return 'video'
  return null
}

/** 执行项 detail → 这次调用的参数对象；认不出来返回 null（卡片只画标题，原始区照样给原文）。
 *  Claude：detail = 入参 JSON；Codex：detail = 整条 mcp_tool_call 记录，参数在 arguments（可能是对象，也可能是 JSON 字符串）。 */
export function execArgs(detail: string | undefined): Record<string, unknown> | null {
  if (!detail) return null
  let v: unknown
  try { v = JSON.parse(detail) } catch { return null }
  if (!isRec(v)) return null
  if (v.type === 'mcp_tool_call') {
    const a = v.arguments
    if (typeof a === 'string') { try { const p: unknown = JSON.parse(a); return isRec(p) ? p : null } catch { return null } }
    return isRec(a) ? a : null
  }
  return v
}

const clip = (s: string, n: number): string => ([...s].length > n ? [...s].slice(0, n - 1).join('') + '…' : s)

function looksSecretValue(v: unknown): boolean {
  return typeof v === 'string' && SECRET_VALUE_RE.test(v.trim())
}

/** 参数按长相排版。不丢数据：排不进来的计入 rest，原始参数里照样有。 */
export function layoutArgs(args: Record<string, unknown> | null): ArgsLayout {
  const out: ArgsLayout = { thumbs: [], moreThumbs: 0, paras: [], rows: [], rowsTotal: 0, chips: [], moreChips: 0, rest: 0 }
  if (!args) return out
  const rank = (k: string): number => { const i = LONG_FIRST.indexOf(k.toLowerCase()); return i < 0 ? 99 : i }
  const keys = Object.keys(args).filter((k) => !k.startsWith('__')).sort((a, b) => rank(a) - rank(b))
  const chips: LayoutChip[] = []
  const pushThumb = (value: string, kind: MediaKind): void => {
    if (out.thumbs.length < THUMBS_MAX) out.thumbs.push({ value, kind })
    else out.moreThumbs++
  }
  const paras: { key: string; text: string }[] = []
  for (const k of keys) {
    const v = args[k]
    if (v === null || v === undefined || v === '') continue
    if (isSecretKey(k) || looksSecretValue(v)) { chips.push({ key: k, value: '', secret: true }); continue }
    const media = mediaKindOf(v)
    if (media) { pushThumb(v as string, media); continue }
    if (Array.isArray(v) && v.length && v.every((x) => mediaKindOf(x))) { for (const x of v) pushThumb(x as string, mediaKindOf(x)!); continue }
    if (typeof v === 'string') {
      if (textWeight(v) >= LONG_WEIGHT || v.includes('\n')) { paras.push({ key: k, text: v }); continue }
      const lk = k.toLowerCase()
      chips.push(lk in VALUE_ONLY ? { value: clip(v, CHIP_VALUE_MAX), ...(VALUE_ONLY[lk] ? { icon: VALUE_ONLY[lk] } : {}) } : { key: k, value: clip(v, CHIP_VALUE_MAX) })
      continue
    }
    if (typeof v === 'number') {
      const lk = k.toLowerCase()
      chips.push(lk in VALUE_ONLY ? { value: String(v), ...(VALUE_ONLY[lk] ? { icon: VALUE_ONLY[lk] } : {}) } : { key: k, value: String(v) })
      continue
    }
    if (typeof v === 'boolean') { chips.push({ key: k, value: String(v), bool: v }); continue }
    if (Array.isArray(v) && v.length && v.every((x) => typeof x === 'string' || typeof x === 'number')) {
      for (const x of v.slice(0, ARRAY_CHIPS_MAX)) chips.push({ value: clip(String(x), CHIP_VALUE_MAX) })
      if (v.length > ARRAY_CHIPS_MAX) out.moreChips += v.length - ARRAY_CHIPS_MAX
      continue
    }
    if (Array.isArray(v) && v.length && v.every(isRec) && !out.rows.length) {
      out.rowsTotal = v.length
      for (const o of v.slice(0, ROWS_MAX)) {
        const parts = Object.entries(o as Record<string, unknown>)
          .filter(([kk, x]) => !isSecretKey(kk) && !looksSecretValue(x) && (typeof x === 'string' || typeof x === 'number' || typeof x === 'boolean'))
          .slice(0, 4).map(([, x]) => clip(String(x), CHIP_VALUE_MAX))
        out.rows.push(parts.join(' · '))
      }
      continue
    }
    out.rest++
  }
  if (chips.length > CHIPS_MAX) { out.moreChips += chips.length - CHIPS_MAX; chips.length = CHIPS_MAX }
  out.chips = chips
  out.paras = paras.map((p) => ({ ...p, labelled: paras.length > 1 || rank(p.key) >= 2 }))
  return out
}

/** 「原始参数」给人看的 JSON：密钥类字段与长得像密钥的值换成遮罩（卡片上不遮、原始区却露出来就白遮了） */
export function maskedArgsJson(args: Record<string, unknown>): string {
  return JSON.stringify(args, (k, v) => (k && (isSecretKey(k) || looksSecretValue(v)) && typeof v === 'string' ? '••••' : v), 2)
}

/** 工具名去掉 server 前缀：Claude `mcp__<server>__<tool>`、omp / Codex 常见 `<server>__<tool>` 或 `<server>.<tool>`；Codex 本来就是裸名 */
export function bareToolName(name: string): string {
  if (name.startsWith('mcp__')) {
    const rest = name.slice(5)
    const i = rest.indexOf('__')
    return i >= 0 ? rest.slice(i + 2) : rest
  }
  const m = /^[^_.]+(?:__|\.)(.+)$/.exec(name)
  return m ? m[1] : name
}

/** generate_video / generateVideo / generate-video → 「Generate video」 */
export function humanizeToolName(name: string): string {
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_\-.]+/g, ' ').trim().toLowerCase()
  return words ? words[0].toUpperCase() + words.slice(1) : name
}

/** 卡片标题：清单 toolTitles（已按界面语言换好）里写了就用它，没写就把工具名整理成可读文字 */
export function toolTitle(toolName: string, titles?: Readonly<Record<string, string>>): string {
  const bare = bareToolName(toolName)
  return titles?.[bare] ?? titles?.[toolName] ?? humanizeToolName(bare)
}
