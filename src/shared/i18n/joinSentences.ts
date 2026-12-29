// 把几句话拼成一条提示（确认框正文这类「按条件挑几句」的场景）。
//
// 为什么不能直接 parts.join('')：中文句子之间不要空格，英文要。词条是一句一条，末尾不带空格，
// 直接拼接会在英文里变成「…from the list?Its frame on the canvas…」。拼接分隔符属于「语言」，不属于词条，
// 所以统一走这里：中文逐字等同 join('')，英文跳过空片段并在句子之间补一个空格。
//
// 分隔符按 Record<Lang, string> 穷举：以后加语言，这里不补分隔符 typecheck 就会拦住，
// 不会悄悄落进「不是中文就当英文」。零依赖（只引类型），node --test 里直接跑。
import type { Lang } from './index.ts'

const SEPARATOR: Record<Lang, string> = { zh: '', en: ' ' }

export function joinSentences(parts: readonly string[], lang: Lang): string {
  const sep = SEPARATOR[lang]
  if (sep === '') return parts.join('')
  return parts
    .map((p) => p.trim())
    .filter(Boolean)
    .join(sep)
}
