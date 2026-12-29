// 一段对话能开几个快捷终端、它们的键怎么写（2026-12-28）：纯函数。
// 第一个终端的键就是对话的键（leafId），后面的是 `leafId#2`、`leafId#3`…——只有一个终端时和以前一模一样。
import type { TermMark } from './quickTermMark.ts'

export const QUICK_TERM_MAX = 4

const NO = /#(\d+)$/
/** 这个终端是哪段对话的 */
export const termConvOf = (id: string): string => id.replace(NO, '')
/** 它是这段对话的第几个（页签名字里的号） */
export const termNo = (id: string): number => Number(NO.exec(id)?.[1] ?? 1)
/** 一段对话的终端，按开的先后 */
export const termsOf = (ids: readonly string[], conv: string): string[] => ids.filter((id) => termConvOf(id) === conv)
/** 再开一个用哪个键：最小的空号；开满了 → null */
export function nextTermId(ids: readonly string[], conv: string): string | null {
  for (let n = 1; n <= QUICK_TERM_MAX; n++) {
    const id = n === 1 ? conv : `${conv}#${n}`
    if (!ids.includes(id)) return id
  }
  return null
}
/** 几个终端合成窄轨上的一个小记号：在跑优先 */
export const termsMark = (marks: readonly TermMark[]): TermMark =>
  marks.includes('running') ? 'running' : marks.includes('done') ? 'done' : null
