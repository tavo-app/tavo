import { dueOfDate, dueOfInstant, instantOfWall, localDayNumber, parseDue, wallOf } from '../../../../../shared/taskDue.ts'

export interface Ymd { y: number; mo: number; d: number }
export interface PickerState { view: { y: number; mo: number }; sel: Ymd; h: number; mi: number }
export interface DayCell extends Ymd { inMonth: boolean }

export const MINUTE_STEP = 5
const STEP_MS = MINUTE_STEP * 60_000

/** 向上取整到 5 分钟（整点 / 5 分整的且秒为 0 不动）。时区偏移都是 5 分钟的整数倍，所以按 UTC 取整与按本地取整一致 */
export const ceilTo5 = (ms: number): number => Math.ceil(ms / STEP_MS) * STEP_MS

/** 周起始：中文周一（1）、英文周日（0） */
export const weekStartOf = (lang: string): 0 | 1 => (lang === 'en' ? 0 : 1)

const daysIn = (y: number, mo: number): number => new Date(Date.UTC(y, mo, 0)).getUTCDate()
const fromUtc = (t: Date): Ymd => ({ y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate() })
export const addDays = (a: Ymd, n: number): Ymd => fromUtc(new Date(Date.UTC(a.y, a.mo - 1, a.d + n)))
/** 加减月份，日子夹到目标月的最后一天（1/31 + 1 月 = 2/28 或闰年 2/29） */
export function addMonths(a: Ymd, n: number): Ymd {
  const t = new Date(Date.UTC(a.y, a.mo - 1 + n, 1))
  const y = t.getUTCFullYear()
  const mo = t.getUTCMonth() + 1
  return { y, mo, d: Math.min(a.d, daysIn(y, mo)) }
}
export const sameYmd = (a: Ymd, b: Ymd): boolean => a.y === b.y && a.mo === b.mo && a.d === b.d
const dayNo = (a: Ymd): number => Date.UTC(a.y, a.mo - 1, a.d) / 86_400_000
/** 星期几（0 = 周日） */
const weekday = (a: Ymd): number => new Date(Date.UTC(a.y, a.mo - 1, a.d)).getUTCDay()

/** 月历：固定 6 行 × 7 列 = 42 格（高度不随月份跳），首格是该月 1 号所在周的周起始日；不在本月的格 inMonth = false */
export function monthGrid(y: number, mo: number, weekStart: 0 | 1): DayCell[] {
  const first = { y, mo, d: 1 }
  const lead = (weekday(first) - weekStart + 7) % 7
  const start = addDays(first, -lead)
  return Array.from({ length: 42 }, (_, i) => {
    const c = addDays(start, i)
    return { ...c, inMonth: c.y === y && c.mo === mo }
  })
}
/** 一周七天的星期序号（表头用），按周起始排 */
export const weekdayOrder = (weekStart: 0 | 1): number[] => Array.from({ length: 7 }, (_, i) => (i + weekStart) % 7)

/** 月历键盘：← → 一天、↑ ↓ 一周、PageUp / PageDown 一个月、Home / End 本周首尾。别的键 → null（不处理） */
export function moveByKey(a: Ymd, key: string, weekStart: 0 | 1): Ymd | null {
  switch (key) {
    case 'ArrowLeft': return addDays(a, -1)
    case 'ArrowRight': return addDays(a, 1)
    case 'ArrowUp': return addDays(a, -7)
    case 'ArrowDown': return addDays(a, 7)
    case 'PageUp': return addMonths(a, -1)
    case 'PageDown': return addMonths(a, 1)
    case 'Home': return addDays(a, -((weekday(a) - weekStart + 7) % 7))
    case 'End': return addDays(a, 6 - ((weekday(a) - weekStart + 7) % 7))
    default: return null
  }
}

/** 某天的本地日期（tz 只给测试注入） */
export function todayOf(now: number, tz?: string): Ymd {
  const w = wallOf(now, tz)
  return { y: w.y, mo: w.mo, d: w.d }
}
/** 这一天是不是已经过去（早于今天；今天不算「已过」） */
export const isPastDay = (a: Ymd, now: number, tz?: string): boolean => dayNo(a) < localDayNumber(now, tz)

/** 打开弹层时的初始状态：有合法值 → 定位到它（纯日期的时间位预置为「现在取整」，旧值没有时刻）；空 / 非法 → 今天 + 现在向上取整到 5 分钟 */
export function pickerInit(value: string, now: number, tz?: string): PickerState {
  const p = parseDue(value)
  const r = wallOf(ceilTo5(now), tz)
  if (p?.kind === 'time') {
    const w = wallOf(p.ms, tz)
    return { view: { y: w.y, mo: w.mo }, sel: { y: w.y, mo: w.mo, d: w.d }, h: w.h, mi: w.mi }
  }
  const sel = p?.kind === 'date' ? { y: p.y, mo: p.mo, d: p.d } : { y: r.y, mo: r.mo, d: r.d }
  return { view: { y: sel.y, mo: sel.mo }, sel, h: r.h, mi: r.mi }
}

/** 选中的本地日期 + 时分 → 存储写法。dateOnly（旧房主）→ 'YYYY-MM-DD'；否则按 tz 换成 UTC 'YYYY-MM-DDTHH:mmZ' */
export function composeDue(s: Pick<PickerState, 'sel' | 'h' | 'mi'>, dateOnly: boolean, tz?: string): string {
  if (dateOnly) return dueOfDate(s.sel.y, s.sel.mo, s.sel.d)
  return dueOfInstant(instantOfWall(s.sel.y, s.sel.mo, s.sel.d, s.h, s.mi, tz))
}
/** 「现在」快捷：当前时间向上取整到 5 分钟；dateOnly → 今天（纯日期） */
export function nowDue(now: number, dateOnly: boolean, tz?: string): string {
  if (!dateOnly) return dueOfInstant(ceilTo5(now))
  const t = todayOf(now, tz)
  return dueOfDate(t.y, t.mo, t.d)
}

export const HOURS: readonly number[] = Array.from({ length: 24 }, (_, i) => i)
/** 分钟列表：5 分钟步进；当前值不在步进上（别处写进来的）也列出来，免得选中项消失 */
export function minuteOptions(cur: number): number[] {
  const base = Array.from({ length: 60 / MINUTE_STEP }, (_, i) => i * MINUTE_STEP)
  return base.includes(cur) || cur < 0 || cur > 59 ? base : [...base, cur].sort((a, b) => a - b)
}
/** 时 / 分列表里的键盘：↑ ↓ 一格、Home / End 首尾；到头不绕回。别的键 → null */
export function moveInList(list: readonly number[], cur: number, key: string): number | null {
  const i = Math.max(0, list.indexOf(cur))
  const j = key === 'ArrowUp' ? i - 1 : key === 'ArrowDown' ? i + 1 : key === 'Home' ? 0 : key === 'End' ? list.length - 1 : null
  if (j === null) return null
  return list[Math.min(list.length - 1, Math.max(0, j))]
}

/** 选中的时刻是不是已经过去（预览行提示「所选时间已过」用）；dateOnly 按当天 23:59 算 */
export function selectionPast(s: Pick<PickerState, 'sel' | 'h' | 'mi'>, now: number, dateOnly: boolean, tz?: string): boolean {
  const at = dateOnly ? instantOfWall(s.sel.y, s.sel.mo, s.sel.d, 23, 59, tz, 59, 999) : instantOfWall(s.sel.y, s.sel.mo, s.sel.d, s.h, s.mi, tz)
  return at < now
}
