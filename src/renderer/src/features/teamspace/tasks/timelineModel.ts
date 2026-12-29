// 任务详情时间线的视觉层级纯逻辑（2026-11-03 改版，设计说明 docs/superpowers/specs/2026-11-03-团队任务-时间线改版-design.md）：
// 三层权重（评论主层 / 事件弱化行 / 已解决附属）的分类、按本地日期分组（插日期分隔、标段首段尾供轨线断开）、
// 相对时间 vs 时分、日期分隔文案、事件行里名字加粗的切段、已解决折叠行的首行摘要。零 react / DOM，node --test 直接测。
// 时区：tz 只给测试注入；不传 = 运行环境本地时区（与 shared/taskDue.ts 同一套 wallOf / localDayNumber）。
import { localDayNumber, wallOf } from '../../../../../shared/taskDue.ts'
import type { TaskEntry, TaskEntryKind } from '../../../../../shared/roomTasks.ts'

/** 信息权重：main = 评论卡（主层）；outcome = 结果类事件（交付 / 退回 / 验收 / 关闭，节点上色、文字 --t-2）；progress = 进展类（派活 / 开始 / 撤回占位，--t-3） */
export type TimelineWeight = 'main' | 'outcome' | 'progress'

const OUTCOME: ReadonlySet<TaskEntryKind> = new Set<TaskEntryKind>(['deliver', 'reject', 'accept', 'cancel', 'decline', 'abandon', 'auto-close'])

/** 条目权重：活评论是主层；撤回 / 房主撤回的评论降成进展类事件行；回执类按是否「结果」分 */
export function weightOf(e: Pick<TaskEntry, 'kind' | 'withdrawn' | 'redacted'>): TimelineWeight {
  if (e.kind === 'comment') return e.withdrawn || e.redacted ? 'progress' : 'main'
  return OUTCOME.has(e.kind) ? 'outcome' : 'progress'
}

/** 渲染形态：comment = 评论卡；resolved = 已解决折叠成一行；dead = 已撤回评论的事件行；event = 回执类事件行 */
export type TimelineRowKind = 'comment' | 'resolved' | 'dead' | 'event'
export function rowKindOf(e: Pick<TaskEntry, 'kind' | 'withdrawn' | 'redacted'>, folded: boolean): TimelineRowKind {
  if (e.kind !== 'comment') return 'event'
  if (e.withdrawn || e.redacted) return 'dead'
  return folded ? 'resolved' : 'comment'
}

/** 时间线的一行：日期分隔（day = 本地日序号，at = 当天第一条的时刻，给文案用），或一条条目（head / tail = 当天这一段的首 / 末条，轨线在段内连续） */
export type TimelineRow = { day: number; at: number } | { e: TaskEntry; head: boolean; tail: boolean }

/** 已按时间线顺序排好（timelineOf）且过滤过的条目 → 插入日期分隔的行。每遇到一个新的本地日期插一条分隔 */
export function timelineRows(entries: readonly TaskEntry[], tz?: string): TimelineRow[] {
  const out: TimelineRow[] = []
  let last: number | null = null
  for (const e of entries) {
    const d = localDayNumber(e.at, tz)
    if (d !== last) { out.push({ day: d, at: e.at }); last = d }
    out.push({ e, head: false, tail: false })
  }
  for (let i = 0; i < out.length; i++) {
    const r = out[i]
    if (!('e' in r)) continue
    const prev = out[i - 1], next = out[i + 1]
    r.head = !prev || 'day' in prev
    r.tail = !next || 'day' in next
  }
  return out
}

/** 条目旁的短时间：当天且 6 小时内 → 刚刚 / n 分钟前 / n 小时前（词典键 + n）；其余 → 本地 HH:mm（日期已经在分隔行里） */
export type RelWhen = { key: 'now' } | { key: 'min' | 'hr'; n: number } | { key: 'hm'; text: string }
export const REL_WINDOW_MS = 6 * 3_600_000
export function relWhen(at: number, now: number, tz?: string): RelWhen {
  const diff = now - at
  if (diff >= 0 && diff < REL_WINDOW_MS && localDayNumber(at, tz) === localDayNumber(now, tz)) {
    const min = Math.floor(diff / 60_000)
    if (min < 1) return { key: 'now' }
    if (min < 60) return { key: 'min', n: min }
    return { key: 'hr', n: Math.floor(min / 60) }
  }
  const w = wallOf(at, tz)
  return { key: 'hm', text: `${pad(w.h)}:${pad(w.mi)}` }
}

/** 日期分隔：「今天 / 昨天」前缀（只有这两个进词典）+ Intl 日期。中文「11月3日 周二」，英文「Tue, Nov 3」；与 now 不同年时带年份 */
export interface DayLabel { pre: 'today' | 'yesterday' | null; date: string }
export function dayLabel(at: number, now: number, lang: string, tz?: string): DayLabel {
  const diff = localDayNumber(now, tz) - localDayNumber(at, tz)
  const pre = diff === 0 ? 'today' : diff === 1 ? 'yesterday' : null
  const sameYear = wallOf(at, tz).y === wallOf(now, tz).y
  const d = new Date(at)
  if (lang === 'en') {
    const date = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) }).format(d)
    return { pre, date }
  }
  const md = new Intl.DateTimeFormat('zh-CN', { timeZone: tz, month: 'long', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) }).format(d)
  const wk = new Intl.DateTimeFormat('zh-CN', { timeZone: tz, weekday: 'short' }).format(d)
  return { pre, date: `${md} ${wk}` }
}

/** 已解决折叠行的摘要：正文第一条非空行（CSS 再按宽度省略） */
export function firstLine(text: string | undefined): string {
  return (text ?? '').split('\n').map((s) => s.trim()).find((s) => s !== '') ?? ''
}

/** 事件行把名字加粗而不改词条原文：用占位记号代入名字参数翻译，再按记号切段。
 *  marks：参数名 → 真名字；fmt 收到的是参数名 → 记号的映射（调用方用它去调 t()）。名字里本身含记号字符时退化成整句不加粗 */
export type Part = { text: string; bold: boolean }
const MARK = '\u0001'
export function boldParts(fmt: (slots: Record<string, string>) => string, marks: Record<string, string>): Part[] {
  const keys = Object.keys(marks)
  const slots = Object.fromEntries(keys.map((k, i) => [k, `${MARK}${i}${MARK}`]))
  const raw = fmt(slots)
  if (keys.some((k) => marks[k].includes(MARK))) return [{ text: fmt(marks), bold: false }]
  const out: Part[] = []
  const re = new RegExp(`${MARK}(\\d+)${MARK}`, 'g')
  let at = 0
  for (let m = re.exec(raw); m; m = re.exec(raw)) {
    if (m.index > at) out.push({ text: raw.slice(at, m.index), bold: false })
    out.push({ text: marks[keys[Number(m[1])]], bold: true })
    at = m.index + m[0].length
  }
  if (at < raw.length) out.push({ text: raw.slice(at), bold: false })
  return out
}

const pad = (n: number): string => String(n).padStart(2, '0')
