// src/renderer/src/features/agentChat/pasteText.ts
// 粘贴进对话输入框的长文本：超过 3 行就不在输入框里铺开，折成一个「变量芯片」（DictChip，和辞典 / 创作参考同一套）：
// 输入框里只留 `@粘贴文本 · N 行`，发送的一刻才在消息末尾附上全文（chips.ts 的 expandChips）。不落文件、发完即抛。
// 纯函数，node --test 直接跑。
import type { DictChip } from './chips.ts'

/** 超过这个行数（不含）就折成芯片 */
export const PASTE_CHIP_MIN_LINES = 3

/** 行数：末尾的换行不算一行（复制整段时常带一个收尾换行） */
export function countLines(text: string): number {
  const t = text.replace(/(\r\n|\r|\n)+$/, '')
  return t === '' ? 0 : t.split(/\r\n|\r|\n/).length
}

export function shouldChipPaste(text: string): boolean {
  return countLines(text) > PASTE_CHIP_MIN_LINES
}

/** 造芯片。`label(n)` 是界面语言的名字；已有同名（行数相同）的加 ` #2` 区分——展开时按名字对，重名会串 */
export function pasteChip(text: string, existing: readonly DictChip[], label: (lines: number) => string, now = Date.now()): DictChip {
  const base = label(countLines(text))
  const taken = new Set(existing.map((c) => c.label))
  let name = base
  for (let i = 2; taken.has(name); i++) name = `${base} #${i}`
  return { id: `paste:${now.toString(36)}-${existing.length}`, label: name, text: text.replace(/(\r\n|\r|\n)+$/, '') }
}

/** 在选区处插入引用，名字前后按需补空格（紧挨着字母 / 汉字时 `@` 不算引用，所以前面要有分隔）。返回新文本与光标 */
export function insertRef(value: string, start: number, end: number, ref: string): { text: string; caret: number } {
  const s = Math.max(0, Math.min(start, value.length)), e = Math.max(s, Math.min(end, value.length))
  const lead = s > 0 && !/\s/.test(value[s - 1]) ? ' ' : ''
  const ins = `${lead}${ref} `
  return { text: value.slice(0, s) + ins + value.slice(e), caret: s + ins.length }
}

/** 连续插入多个引用（一次加了好几张图）：每个都接在上一个后面，返回最终文本与最后一个引用之后的光标 */
export function insertRefs(value: string, start: number, end: number, refs: readonly string[]): { text: string; caret: number } {
  let text = value, s = start, e = end, caret = Math.max(0, Math.min(start, value.length))
  for (const ref of refs) { const at = insertRef(text, s, e, ref); text = at.text; s = e = at.caret; caret = at.caret }
  return { text, caret }
}
