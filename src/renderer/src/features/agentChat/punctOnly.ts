
/** 标点与空白。**故意不含数字/字母/emoji**：`.5`、`a.b`、`1.` 都是内容。 */
const PUNCT_ONLY = /^[\s.。,，、;；:：!！?？…·\-—–_~～"'“”‘’`^&*+=|\\/<>()[\]{}]+$/

/** 这段文字是不是只有标点与空白。空串返回 false —— 空由调用方另行处理。 */
export function isPunctOnly(text: string): boolean {
  return text.length > 0 && PUNCT_ONLY.test(text)
}
