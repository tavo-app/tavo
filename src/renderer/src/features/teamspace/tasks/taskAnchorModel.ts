// 2a 评论锚点与多方确认的界面纯逻辑：选区 → 码点偏移与线上锚点、按行切分、确认条的数字与名单、时间线过滤。零 React / DOM，node --test 直接测。
// 「已解决 / 还差谁」的口径只来自 shared/roomTasks.ts 的 isResolved / pendingOf / needOf（核心与界面共用一份）。
import {
  TASK_LIMITS, alive, canConfirmEntry, canUnconfirmEntry, cpSlice, fnv1a32, isResolved, isTerminal, needOf, pendingOf,
  type Task, type TaskEntry, type TaskMe, type WireAnchor
} from '../../../../../shared/roomTasks.ts'
import { importable } from './taskDetailModel.ts'

/** 评论框里选好的锚点：线上形状 + 本机预览用的引文（不发出去，房主自己截） */
export interface AnchorPick { wire: WireAnchor; quote: string }

/** UTF-16 偏移 → 码点偏移（DOM 选区给的是 UTF-16） */
export const cpOf = (s: string, u16: number): number => Array.from(s.slice(0, Math.max(0, Math.min(u16, s.length)))).length

/** 一段文字选区（UTF-16 偏移，两端顺序不限）→ 文字锚。空选区 → empty；超过 2000 码点 → too-long */
export function textAnchor(field: 'brief' | 'delivery', text: string, a16: number, b16: number, round?: number): { ok: true; pick: AnchorPick } | { ok: false; why: 'empty' | 'too-long' } {
  const start = cpOf(text, Math.min(a16, b16)), end = cpOf(text, Math.max(a16, b16))
  if (end <= start) return { ok: false, why: 'empty' }
  if (end - start > TASK_LIMITS.anchorSpan) return { ok: false, why: 'too-long' }
  const hash = fnv1a32(text)
  const wire: WireAnchor = field === 'delivery' ? { kind: 'text', field, round: round ?? 1, start, end, hash } : { kind: 'text', field, start, end, hash }
  return { ok: true, pick: { wire, quote: cpSlice(cpSlice(text, start, end), 0, TASK_LIMITS.quote) } }
}
/** 按行切分（UTF-16 偏移，不含换行符）。说明 / 交付摘要按行渲染，「批注这一行」= 锚整行 */
export function lineRanges(text: string): Array<{ start: number; end: number; text: string }> {
  const out: Array<{ start: number; end: number; text: string }> = []
  let at = 0
  for (const l of text.split('\n')) { out.push({ start: at, end: at + l.length, text: l }); at += l.length + 1 }
  return out
}

/** 选区端点的抽象描述（DOM 适配层读出来，这里只做算术；偏移全是 UTF-16）：
 *  text   = 落在某行的文字里，inLine = 行首到端点的 UTF-16 长度（空行的占位空格会给 1，要夹到行长）
 *  line   = 落在行容器本身，childIdx = 子节点下标（0 = 行首，之后 = 行尾）
 *  block  = 落在整块容器，childIdx = 子节点下标；lines 只列文字行（末尾的「批注这段」行不算）
 *  button = 落在行尾按钮里 → 该行行尾
 *  before / after = 在整块容器之前 / 之后（拖选从外面开始或在外面松手）→ 夹到 0 / 全文长 */
export type SelEnd =
  | { kind: 'text'; lineStart: number; lineLen: number; inLine: number }
  | { kind: 'line'; lineStart: number; lineLen: number; childIdx: number }
  | { kind: 'block'; lines: ReadonlyArray<{ start: number; len: number }>; childIdx: number }
  | { kind: 'button'; lineStart: number; lineLen: number }
  | { kind: 'before' }
  | { kind: 'after'; textLen: number }
/** 端点 → 原文 UTF-16 偏移；描述不出位置（空的整块容器）→ null */
export function selEndU16(p: SelEnd): number | null {
  switch (p.kind) {
    case 'text': return p.lineStart + Math.max(0, Math.min(p.inLine, p.lineLen))
    case 'line': return p.childIdx <= 0 ? p.lineStart : p.lineStart + p.lineLen
    case 'button': return p.lineStart + p.lineLen
    case 'before': return 0
    case 'after': return p.textLen
    case 'block': {
      if (p.lines.length === 0) return null
      if (p.childIdx < p.lines.length) return p.lines[Math.max(0, p.childIdx)].start
      const last = p.lines[p.lines.length - 1]
      return last.start + last.len
    }
  }
}

export interface ConfirmView {
  /** 已确认 + 已豁免 */ n: number
  /** 必需人数 */ m: number
  done: string[]; left: string[]; waived: string[]
  resolved: boolean
  /** 最后一个确认的时间（已解决折叠行用） */ lastAt: number | null
  canConfirm: boolean; canUnconfirm: boolean
}
export function confirmView(t: Task, e: TaskEntry, me: TaskMe): ConfirmView {
  const need = needOf(t, e)
  const left = pendingOf(t, e)
  const by = e.confirm?.by ?? []
  return {
    n: need.length - left.length, m: need.length,
    done: need.filter((id) => by.some((c) => c.id === id)), left, waived: need.filter((id) => e.confirm?.waived?.includes(id) && !by.some((c) => c.id === id)),
    resolved: isResolved(t, e), lastAt: by.length ? Math.max(...by.map((c) => c.at)) : null,
    canConfirm: canConfirmEntry(t, e, me), canUnconfirm: canUnconfirmEntry(t, e, me)
  }
}

/** 确认条里的名字列表：每项后面跟分隔符（最后一项不跟）。分隔符去掉首尾空白——项与项之间的间距由 flex gap 给，
 *  不然英文「, 」会成「Bob , Host」；没有分隔符时「Bob Host」读起来像一个人名（终审 I2） */
export function sepList<T>(items: readonly T[], sep: string): Array<{ item: T; after: string }> {
  const s = sep.trim()
  return items.map((item, i) => ({ item, after: i < items.length - 1 ? s : '' }))
}

export type CommentFilter = 'all' | 'unresolved' | 'mine'
/** 顶部过滤芯片的计数：未解决 n（活评论）、待我确认 k（我在还差名单里；终态 0） */
export function filterCounts(t: Task, me: string): { unresolved: number; mine: number } {
  const live = t.entries.filter(alive)
  return { unresolved: live.filter((e) => !isResolved(t, e)).length, mine: isTerminal(t.state) ? 0 : live.filter((e) => pendingOf(t, e).includes(me)).length }
}
/** 过滤开着时只显示匹配的活评论；回执与撤回的条目隐藏 */
export function passesFilter(t: Task, e: TaskEntry, me: string, f: CommentFilter): boolean {
  if (f === 'all') return true
  if (!alive(e)) return false
  return f === 'unresolved' ? !isResolved(t, e) : !isTerminal(t.state) && pendingOf(t, e).includes(me)
}

/** 已解决的评论此刻是不是折成一行：房主支持 2a、已解决、本次详情里没点开过 */
export const isFolded = (t: Task, e: TaskEntry, caps2a: boolean, opened: ReadonlySet<string>): boolean => caps2a && isResolved(t, e) && !opened.has(e.id)
/** 选择批注模式里此刻「有勾选框」的条目：过滤后可见 ∧ 活评论 ∧ 没折叠。勾选计数与导入都先和它取交集——
 *  过滤藏起来的、折叠着看不见勾选框的，即使之前勾过也不算（不然「已选 n」与看得见的对不上） */
export function pickableIds(t: Task, me: string, f: CommentFilter, caps2a: boolean, opened: ReadonlySet<string>): Set<string> {
  return new Set(t.entries.filter((e) => importable(e) && passesFilter(t, e, me, f) && !isFolded(t, e, caps2a, opened)).map((e) => e.id))
}
