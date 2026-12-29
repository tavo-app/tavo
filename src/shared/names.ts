// src/shared/names.ts
// 名字的归一化与上限（2026-10-11，决策 cap=100）。纯函数、零 import（Intl 是全局），node --test 直接跑。
//
// 为什么放 shared、为什么按字素：
//  · 节点名与标签页标题双向同步（renameNode ↔ renameTab），上限只能在 store 层做一次，放在某个输入框里两边会各截各的；
//  · `maxLength` 按 UTF-16 计，会切断 ZWJ 表情序列、丢组合字符的重音；按码点也不行（ZWJ 序列是多个码点一个字）。
// 存量更长的名字不动：读盘路径不经过这里，只有新输入和新写入受限。空间名仍是 shared/spaces.ts 的 40，不归这里管。

export const NAME_MAX_GRAPHEMES = 100

/** C0 / C1 控制字符（含换行、制表）与行 / 段分隔符 U+2028 / U+2029（它们在 JS 里是换行，名字里不该有）。
 *  **不含** U+200D 零宽连接符、U+FE0F 变体选择符等格式字符：表情序列靠它们 */
const CONTROL_RUN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g
/** 双向文字的嵌入 / 覆盖 / 隔离控制（U+202A–202E、U+2066–2069）：AI 经 MCP 写入的名字可以用 RLO 把显示伪装成别的字
 *  （`unicode-bidi: plaintext` 拦不住内嵌的方向覆盖）。**保留** U+200E / U+200F（LRM / RLM）：那是阿拉伯文、希伯来文名字混排时正经在用的标记，不改变字序 */
const BIDI_OVERRIDES = /[\u202a-\u202e\u2066-\u2069]/g

let segmenter: Intl.Segmenter | null = null
function graphemes(s: string): string[] {
  segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  return Array.from(segmenter.segment(s), (x) => x.segment)
}

/** 控制字符 / 行段分隔符（一串）→ 一个空格，方向覆盖控制去掉，再去掉首尾空白。
 *  MCP 可以写入换行 / 制表，输入框又会静默吞掉换行，统一在这里归一 */
export function normalizeName(s: string): string {
  return s.replace(CONTROL_RUN, ' ').replace(BIDI_OVERRIDES, '').trim()
}

/** 写入名字之前过这一道：归一化 + 按字素截到 max（不加省略号，末尾空白去掉）。
 *  空串返回空串——「空 = 恢复自动标题」由调用方决定，这里不做策略 */
export function clampName(s: string, max: number = NAME_MAX_GRAPHEMES): string {
  const n = normalizeName(s)
  const g = graphemes(n)
  return g.length <= max ? n : g.slice(0, max).join('').trimEnd()
}

/** 显示用的截断：总长（含省略号）不超过 max 个字素，超出就切并加省略号。
 *  `status/machine.ts` 的 cleanTitle 用它——与旧的 `slice(0, 39) + '…'`（共 40）一致，只是按字素切，不切坏表情和重音 */
export function truncateGraphemes(s: string, max: number, ellipsis = '…'): string {
  const g = graphemes(s)
  if (g.length <= max) return s
  const keep = Math.max(0, max - graphemes(ellipsis).length)
  return g.slice(0, keep).join('') + ellipsis
}

/** 悬停提示里名字最多放多少个字素（新名字本来就 ≤100；存量的超长名字在这里再截一道，免得提示框被一个名字撑满、把原有提示挤出去） */
export const NAME_TIP_MAX_GRAPHEMES = 120

/** 悬停提示：名字被截断时把名字放最前面（超过 NAME_TIP_MAX_GRAPHEMES 的再截一道）、换行再接原有提示（没截断就不重复名字）。
 *  是否被截断由 ui/useTruncated 量出来，这里只拼文字。**不在 `.app-tooltip` 上做全局行数限制**——
 *  它会把别处的长提示（CLI 登录帮助 8 行）截掉；只钳名字这一段 */
export function nameTip(name: string, truncated: boolean, hint: string): string {
  if (!truncated || !name) return hint
  const shown = truncateGraphemes(name, NAME_TIP_MAX_GRAPHEMES)
  return hint ? `${shown}\n${hint}` : shown
}
