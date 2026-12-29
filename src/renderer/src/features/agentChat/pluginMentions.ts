
export interface MentionName { text: string; id: string; ascii: boolean }
export interface MentionHit { start: number; end: number; id: string }
/** 名字所在文本节点的前一个 / 后一个紧邻文本（同一个块级元素内）；点明是插件的字样可能被加粗等标签拆在隔壁节点 */
export interface MentionContext { before?: string; after?: string }

interface Mentionable {
  id: string
  cli: string
  displayName: string
  enabled?: boolean
  system?: boolean
  i18n?: { en?: { displayName?: string } }
}

const ASCII_RE = /^[\x20-\x7e]+$/
const WORD_CH = /[A-Za-z0-9_]/
// 以下三条匹配正文用的固定字，不是界面文字
const SELF_RE = /插件|plugin/i // i18n-allow: 匹配正文用的固定字
const AFTER_RE = /^[」』”’"')）】》]{0,2}\s?(?:插件(?!化)|[Pp]lugins?(?![A-Za-z]))/ // i18n-allow: 匹配正文用的固定字
const BEFORE_RE = /(?:插件|[Pp]lugins?)\s?(?:[:：]\s?[「『“‘"'(（【《]?|[「『“‘"'(（【《])$/ // i18n-allow: 匹配正文用的固定字
const LOOK = 12 // 往两侧各看这么多个字符就够了

export function mentionNames(infos: readonly Mentionable[]): MentionName[] {
  const seen = new Set<string>()
  const out: MentionName[] = []
  for (const p of infos) {
    if (p.cli !== 'eas' || p.enabled === false || p.system) continue
    for (const raw of [p.displayName, p.i18n?.en?.displayName]) {
      const text = raw?.trim()
      if (!text || seen.has(text)) continue
      const ascii = ASCII_RE.test(text)
      if ([...text].length < (ascii ? 3 : 2)) continue
      seen.add(text)
      out.push({ text, id: p.id, ascii })
    }
  }
  return out.sort((a, b) => b.text.length - a.text.length)
}

/** 名字两侧的字样是不是在点明「这是个插件」 */
function named(name: MentionName, before: string, after: string): boolean {
  return SELF_RE.test(name.text) || AFTER_RE.test(after) || BEFORE_RE.test(before)
}

/** 在一段纯文本里找被点明的插件名；返回不重叠的命中（从左到右，同一位置取最长的名字）。ctx 见 MentionContext */
export function findMentions(text: string, names: readonly MentionName[], ctx?: MentionContext): MentionHit[] {
  const hits: MentionHit[] = []
  if (!text || !names.length) return hits
  let i = 0
  outer: while (i < text.length) {
    for (const n of names) {
      if (!text.startsWith(n.text, i)) continue
      const end = i + n.text.length
      if (n.ascii && (WORD_CH.test(text[i - 1] ?? '') || WORD_CH.test(text[end] ?? ''))) continue
      const before = ((ctx?.before ?? '') + text.slice(Math.max(0, i - LOOK), i)).slice(-LOOK)
      const after = (text.slice(end, end + LOOK) + (ctx?.after ?? '')).slice(0, LOOK)
      if (!named(n, before, after)) continue
      hits.push({ start: i, end, id: n.id })
      i = end
      continue outer
    }
    i++
  }
  return hits
}
